// "다른 맥 연결" 2단계: 따로 켜는 권한, 파일 보기, 터미널. 가짜 상대 맥은 127.0.0.1에만 뜬다.
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { WebSocket } from 'ws'
import { join } from 'node:path'
import { DATA_DIR } from '../../src/main/paths'
import { DeviceStore } from '../../src/main/remote/devices'
import { AccessLog } from '../../src/main/remote/access-log'
import { MacFiles } from '../../src/main/remote/mac-files'
import { checkMacRpc } from '../../src/main/remote/mac-scope'
import { MacTerminals, STALE_MS, WINDOW } from '../../src/main/remote/mac-terminals'
import { makeCall, RemoteService, type RemoteBackend } from '../../src/main/remote/service'
import type { AttachStore } from '../../src/main/remote/attach'
import { saveTarget } from '../../src/main/remote-mac/save'
import { pdfPage, PDF_WRAP } from '../../src/main/remote-mac/pdf'
import { userPresent } from '../../src/main/user-presence'
import type { MacEvent, MacTermEvent } from '../../src/shared/mac-remote'
import { client, cleanUp, FakeMac, FakePty, join2, PROJECT, until, wait, type Client } from './helpers/fake-mac'
import { makePdf } from './helpers/pdf'

afterEach(cleanUp)

type On = ('files' | 'terminal')[]
async function pairUp(on: On = [], o: Parameters<typeof client>[0] = {}, m: ConstructorParameters<typeof FakeMac>[0] = {}) {
  const mac = await new FakeMac(m).start()
  const c = client(o)
  const id = await join2(mac, c)
  for (const w of on) mac.grant(w)
  const view = async () => (await c.hub.views()).find((v) => v.id === id)!
  await until(async () => ((v) => on.every((w) => v.grants?.[w]))(await view()), '권한')
  return { mac, c, id, view, evs: (term: string) => termEvents(c, term) }
}
const termEvents = (c: Client, term: string): MacTermEvent[] => c.events.filter((e): e is Extract<MacEvent, { k: 'term' }> => e.k === 'term' && e.term === term).map((e) => e.ev)
const last = <T extends MacTermEvent['t']>(l: MacTermEvent[], t: T) => l.filter((e): e is Extract<MacTermEvent, { t: T }> => e.t === t).at(-1)
const text = (l: MacTermEvent[]) => l.map((e) => (e.t === 'data' ? e.data : e.t === 'screen' ? `[${e.screen.tail}]` : '')).join('')
const code = (c: string) => (e: Error & { code?: string }) => e.code === c

// ── 권한 ──

test('권한은 모두 꺼진 채 시작하고, 꺼져 있으면 파일도 터미널도 거절한다', async () => {
  const { mac, c, id, view } = await pairUp()
  assert.deepEqual((await view()).grants, { files: false, terminal: false, work: false, approve: false })
  mac.pty.add(mac.folder)
  await assert.rejects(c.hub.files(id, PROJECT, ''), code('mac-grant'))
  await assert.rejects(c.hub.terms(id), code('mac-grant'))
  await assert.rejects(c.hub.termOpen(id, PROJECT, 80, 24), code('mac-grant'))
  mac.grant('files')
  await until(async () => (await view()).grants?.files)
  await c.hub.files(id, PROJECT, '')
  await assert.rejects(c.hub.terms(id), code('mac-grant'), '하나를 켜도 다른 것은 꺼져 있다')
  assert.equal(mac.pty.all.size, 1)
})

test('연결된 맥이나 폰은 원격으로 권한을 켤 수 없다', async () => {
  const { mac, c, id } = await pairUp()
  const conn = (c.hub as unknown as { conns: Map<string, { call(m: string, a: unknown[]): Promise<unknown> }> }).conns.get(id)!
  const dev = mac.devices.list()[0].id
  for (const m of ['device.grant', 'devices.grant', 'remote.grantDevice', 'remote:grant-device', 'grantDevice']) {
    await assert.rejects(conn.call(m, [dev, 'terminal', true]), code('mac-scope'))
    // 폰이 부르는 쪽에도 그런 이름이 없다
    await assert.rejects(async () => makeCall({} as RemoteBackend, {} as AttachStore)(m, [dev, 'terminal', true]))
  }
  // 폰은 파일·터미널 요청 자체가 없는 말이다
  for (const m of ['files.list', 'files.read', 'term.list', 'term.open', 'term.write']) await assert.rejects(async () => makeCall({} as RemoteBackend, {} as AttachStore)(m, []))
  assert.equal(mac.devices.can(dev, 'terminal'), false)
  // 요청에 끼워 넣어도 기기 기록은 그대로다
  assert.throws(() => checkMacRpc('term.open', [{ terminal: true }]))
  assert.throws(() => checkMacRpc('constructor', []))
})

test('폰에는 켜지지 않고, 켠 것은 파일에 남아 다시 켜도 이어진다', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'dev-')), 'd.json')
  const s = new DeviceStore(f)
  const phone = s.add('폰', '1.1.1.1').device
  const mac = s.add('맥북', '1.1.1.2', 'mac').device
  assert.equal(s.grant(phone.id, 'terminal', true), false)
  assert.equal(s.can(phone.id, 'terminal'), false)
  assert.equal(s.grant(mac.id, 'terminal', true), true)
  assert.deepEqual([new DeviceStore(f).can(mac.id, 'terminal'), new DeviceStore(f).can(mac.id, 'files')], [true, false])
  s.grant(mac.id, 'terminal', false)
  assert.equal('terminal' in new DeviceStore(f).list()[1], false)
  s.revoke(mac.id)
  assert.equal(s.can(mac.id, 'files'), false)
})

test('터미널은 본인 확인을 지나야 켜지고, 켬·끔이 접속 기록에 남는다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'svc-'))
  const devices = new DeviceStore(join(dir, 'd.json'))
  const log = new AccessLog(join(dir, 'a.jsonl'))
  const mac = devices.add('맥북', '100.1.1.1', 'mac').device
  const phone = devices.add('폰', '100.1.1.2').device
  let answer: () => Promise<boolean> = async () => false
  const asked: string[] = []
  const deps = { devices, log, dataDir: dir, verifyUser: (n: string) => (asked.push(n), answer()) }
  const s = new RemoteService({ chatList: () => [] } as unknown as RemoteBackend, undefined, 0, deps)
  assert.equal(await s.grantDevice(mac.id, 'terminal', true), false)
  answer = () => Promise.reject(new Error('x'))
  assert.equal(await s.grantDevice(mac.id, 'terminal', true), false)
  assert.equal(devices.can(mac.id, 'terminal'), false)
  assert.deepEqual(log.tail(), [])
  // 확인 창이 떠 있는 동안 또 누르면 겹쳐 묻지 않는다
  let ok!: (v: boolean) => void
  answer = () => new Promise((r) => (ok = r))
  const first = s.grantDevice(mac.id, 'terminal', true)
  assert.equal(await s.grantDevice(mac.id, 'terminal', true), false)
  ok(true)
  assert.equal(await first, true)
  assert.equal(asked.length, 3)
  // 파일 보기와 끄기는 묻지 않는다
  assert.equal(await s.grantDevice(mac.id, 'files', true), true)
  assert.equal(await s.grantDevice(mac.id, 'terminal', false), true)
  assert.equal(asked.length, 3)
  assert.deepEqual(log.tail().map((e) => [e.path, e.note, e.device]), [['/grant/terminal', '터미널을 껐어요', mac.id], ['/grant/files', '파일 보기를 켰어요', mac.id], ['/grant/terminal', '터미널을 켰어요', mac.id]])
  assert.equal(await s.grantDevice(phone.id, 'files', true), false)
  // 확인할 방법이 없으면 켜지지 않는다
  const no = new RemoteService({ chatList: () => [] } as unknown as RemoteBackend, undefined, 0, { ...deps, verifyUser: undefined })
  assert.equal(await no.grantDevice(mac.id, 'terminal', true), false)
  // 기기 파일이 앱 밖에서 바뀌었으면 켜지 않는다
  const bad = new RemoteService({ chatList: () => [] } as unknown as RemoteBackend, undefined, 0, { ...deps, approvalBlock: () => '바뀜' })
  await assert.rejects(bad.grantDevice(mac.id, 'files', true))
})

test('본인 확인: Touch ID가 없으면 맥 암호 창을 쓰고, 이유 글은 명령에 끼워 넣지 않는다', async () => {
  const ran: string[][] = []
  const run = async (f: string, a: string[]) => (ran.push([f, ...a]), true)
  assert.equal(await userPresent({ canTouchId: () => true, touchId: async () => {}, run }, 'x'), true)
  assert.equal(await userPresent({ canTouchId: () => true, touchId: () => Promise.reject(new Error('취소')), run }, 'x'), false)
  assert.equal(ran.length, 0, 'Touch ID를 취소하면 다른 길로 넘어가지 않는다')
  assert.equal(await userPresent({ canTouchId: () => false, touchId: async () => {}, run }, '" & evil'), true)
  assert.equal(ran[0].at(-1), '" & evil')
  assert.equal(ran[0].slice(0, -1).join(' ').includes('evil'), false)
  assert.equal(await userPresent({ canTouchId: () => false, touchId: async () => {}, run: async () => false }, 'x'), false)
})

test('권한을 끄면 붙어 있던 터미널이 바로 떨어지고 입력도 막힌다. 다시 켜면 이어진다', async () => {
  const { mac, c, id, evs, view } = await pairUp(['terminal'])
  const t = mac.pty.add(mac.folder).id
  await c.hub.termShow(id, t)
  await until(() => last(evs(t), 'screen'))
  assert.equal(await c.hub.termWrite(id, t, 'ls'), true)
  await until(() => mac.pty.all.get(t)!.got === 'ls')
  mac.grant('terminal', false)
  assert.deepEqual(mac.shares, [], '서버에서는 그 자리에서 떨어진다')
  mac.pty.out(t, 'SECRET')
  await until(() => last(evs(t), 'off')?.why === 'grant')
  assert.equal(await c.hub.termWrite(id, t, 'rm'), false)
  await assert.rejects(c.hub.terms(id), code('mac-grant'))
  await wait(50)
  assert.equal(text(evs(t)).includes('SECRET'), false)
  assert.equal(mac.pty.all.get(t)!.got, 'ls')
  assert.equal(mac.pty.all.size, 1, '터미널은 상대 맥에 살아 있다')
  assert.equal((await view()).state, 'online', '대화는 그대로다')
  mac.grant('terminal')
  await until(() => text(evs(t)).endsWith('[SECRET]'))
})

test('기기를 해제하면 터미널과 내려받기가 바로 끊긴다', async () => {
  const { mac, c, id, evs } = await pairUp(['terminal', 'files'])
  writeFileSync(join(mac.folder, 'big.bin'), Buffer.alloc(3 * 1024 * 1024, 7))
  const t = mac.pty.add(mac.folder).id
  await c.hub.termShow(id, t)
  await until(() => last(evs(t), 'screen'))
  c.onPart = (n) => {
    if (n !== 1) return
    const [d] = mac.devices.list()
    mac.devices.revoke(d.id)
    mac.server.disconnectDevice(d.id)
  }
  await assert.rejects(c.hub.fileSave(id, PROJECT, 'big.bin', 'j1'))
  assert.deepEqual([c.saved.length, c.undone], [0, 1], '받다 만 파일은 지운다')
  await until(() => last(evs(t), 'off'))
  assert.deepEqual(mac.shares, [])
  assert.equal(await c.hub.termWrite(id, t, 'x'), false)
  assert.equal(mac.pty.all.get(t)!.got, '')
})

test('내려받는 중에 파일 권한을 끄면 다음 조각부터 끊긴다', async () => {
  const { mac, c, id } = await pairUp(['files'])
  writeFileSync(join(mac.folder, 'big.bin'), Buffer.alloc(3 * 1024 * 1024))
  c.onPart = (n) => void (n === 2 && mac.grant('files', false))
  await assert.rejects(c.hub.fileSave(id, PROJECT, 'big.bin', 'j1'), code('mac-grant'))
  assert.deepEqual([c.saved.length, c.undone], [0, 1])
})

test('기기 파일이 앱 밖에서 바뀌었으면 켜져 있어도 막는다', async () => {
  let bad: string | null = null
  const { mac, c, id } = await pairUp(['files', 'terminal'], {}, { server: { approvalBlock: () => bad } })
  await c.hub.files(id, PROJECT, '')
  bad = '바뀜'
  await assert.rejects(c.hub.files(id, PROJECT, ''), code('mac-grant'))
  await assert.rejects(c.hub.termOpen(id, PROJECT, 80, 24), code('mac-grant'))
  assert.equal(mac.pty.all.size, 0)
})

test('이 맥의 프로그램이 토큰을 써서 붙으면 파일도 터미널도 받지 못한다', async () => {
  const mac = new FakeMac({ server: { selfPeer: async () => 'self' } })
  await mac.start()
  const { token, device } = mac.devices.add('AI', '127.0.0.1', 'mac')
  mac.devices.grant(device.id, 'terminal', true)
  mac.devices.grant(device.id, 'files', true)

  const ws = new WebSocket(`ws://127.0.0.1:${mac.port}/ws`, { headers: { Authorization: `Bearer ${token}` } })
  const got: Record<string, unknown>[] = []
  ws.on('message', (d) => got.push(JSON.parse(String(d))))
  await new Promise((r) => ws.once('open', r))
  const asks = [['files.list', [PROJECT, '']], ['files.read', [PROJECT, 'a', 0, 10]], ['term.list', []], ['term.open', [PROJECT, 80, 24, 0]], ['term.write', ['x', 'y', 0]], ['device.leave', []]] as const
  asks.forEach(([m, a], i) => ws.send(JSON.stringify({ id: i + 1, m, a })))
  await until(() => got.length === asks.length)
  assert.ok(got.every((g) => g.code === 'same-mac'))
  assert.equal(mac.devices.list().length, 1)
  ws.terminate()
})

test('옛 판에는 권한 칸이 없어 기능을 숨길 수 있다', async () => {
  const { view } = await pairUp([], {}, { info: { app: 'maero', version: '1', name: '맥미니', proto: 1, min: 1, features: ['chat'] } })
  assert.equal((await view()).grants, undefined)
  const old = await pairUp([], {}, { info: null })
  assert.equal((await old.view()).grants, undefined)
})

// ── 연결 지우기 ──

test('연결을 지우면 상대의 기기 등록도 자기 것만 지운다', async () => {
  const { mac, c, id } = await pairUp()
  const other = mac.devices.add('폰', '1.1.1.1').device
  assert.equal(await c.hub.remove(id), 'both')
  assert.deepEqual(mac.devices.list().map((d) => d.id), [other.id])
  assert.equal(c.secrets.size, 0)
})

test('남의 기기 id를 넣어도 자기 것만 지워진다', async () => {
  const { mac, c, id } = await pairUp()
  const other = mac.devices.add('폰', '1.1.1.1').device
  const conn = (c.hub as unknown as { conns: Map<string, { call(m: string, a: unknown[]): Promise<unknown> }> }).conns.get(id)!
  await conn.call('device.leave', [other.id]).catch(() => {})
  await until(() => mac.devices.list().length === 1)
  assert.equal(mac.devices.list()[0].id, other.id)
})

test('상대가 꺼져 있거나 옛 판이면 이 맥에서만 지우고 그렇다고 알린다', async () => {
  const a = await pairUp()
  await a.mac.stop()
  await until(async () => (await a.view()).state !== 'online')
  assert.equal(await a.c.hub.remove(a.id), 'here')
  assert.equal(a.c.secrets.size, 0)
  assert.equal(a.mac.devices.list().length, 1)
  const b = await pairUp([], {}, { server: { leave: undefined } })
  assert.equal(await b.c.hub.remove(b.id), 'here')
})

// ── 파일 ──

function tree() {
  const root = join(mkdtempSync(join(tmpdir(), 'mf-')).replace(/^\/var/, '/private/var'), 'proj')
  mkdirSync(join(root, 'docs'), { recursive: true })
  const outside = join(root, '..', 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'x.txt'), 'OUT')
  writeFileSync(join(root, 'docs', '한글 파일.md'), '# 제목')
  return { root, outside, f: new MacFiles({ projects: () => [{ id: 'p', name: 'proj', path: root }] }) }
}
const blocked = (p: Promise<unknown>, why = '') => assert.rejects(p, (e: { code?: string }) => e.code === 'blocked' || e.code === 'missing', why)

test('파일: 폴더 밖으로 나가는 길을 막는다', async () => {
  const { root, outside, f } = tree()
  symlinkSync(outside, join(root, 'out'))
  symlinkSync(join(outside, 'x.txt'), join(root, 'x.txt'))
  symlinkSync(join(root, 'docs'), join(root, 'in'))
  for (const p of ['..', '../outside', '../outside/x.txt', 'docs/../../outside/x.txt', '/etc/hosts', outside, 'out', 'out/x.txt', 'x.txt', 'docs//한글 파일.md', './docs', 'docs/', 'a\0b']) {
    await blocked(f.list('p', p), p)
    await blocked(f.read('p', p, 0, 100), p)
  }
  const top = await f.list('p', '')
  assert.deepEqual(top.entries.map((e) => [e.name, e.kind]), [['docs', 'dir'], ['in', 'dir']])
  assert.equal(top.hidden, 2)
  // 폴더 안을 가리키는 링크는 된다
  const r = await f.read('p', 'in/한글 파일.md', 0, 100)
  assert.equal(Buffer.from(r.data, 'base64').toString(), '# 제목')
  for (const id of ['nope', '', null, '__proto__']) await blocked(f.list(id, ''))
})

test('파일: 비밀 파일과 숨김 파일은 목록에도 없고 읽히지도 않는다', async () => {
  const { root, f } = tree()
  const secret = ['.env', '.env.local', 'prod.env', 'env.production', 'id_ed25519', 'id_rsa.pub', 'server.key', 'cert.pem', 'AuthKey_1.p8', 'secrets.yaml', 'credentials.json', 'auth.json', 'token.json', 'client_secret_1.json', 'cookies.txt', 'my-password.txt', 'vpn.ovpn', 'main.tfstate', 'kubeconfig', '.git', '.ssh', '.npmrc', 'SERVER.KEY', 'Prod.ENV']
  for (const n of secret) writeFileSync(join(root, 'docs', n), 'S')
  mkdirSync(join(root, 'docs', 'signing'))
  writeFileSync(join(root, 'docs', 'signing', 'README.md'), 'S')
  writeFileSync(join(root, 'docs', 'environment.yml'), 'ok')
  writeFileSync(join(root, 'docs', 'tokens.json'), 'ok')
  const l = await f.list('p', 'docs')
  assert.deepEqual(l.entries.map((e) => e.name).sort(), ['environment.yml', 'tokens.json', '한글 파일.md'].sort())
  for (const n of [...secret, 'signing/README.md', 'signing']) await blocked(f.read('p', `docs/${n}`, 0, 10), n)
  // 비밀 파일을 평범한 이름의 링크나 하드 링크로 가려도 막힌다
  symlinkSync(join(root, 'docs', '.env'), join(root, 'docs', 'note.txt'))
  linkSync(join(root, 'docs', '.env'), join(root, 'docs', 'note2.txt'))
  await blocked(f.read('p', 'docs/note.txt', 0, 10))
  await blocked(f.read('p', 'docs/note2.txt', 0, 10))
  assert.equal((await f.list('p', 'docs')).entries.length, 3)
})

test('파일: 마에로 데이터 폴더, 홈 전체, 링크로 바뀐 프로젝트는 뿌리가 되지 못한다', async () => {
  const { root, outside } = tree()
  const at = (path: string, home?: string) => new MacFiles({ projects: () => [{ id: 'p', name: 'x', path }], home }).list('p', '')
  mkdirSync(DATA_DIR, { recursive: true })
  await blocked(at(DATA_DIR))
  await blocked(at(join(DATA_DIR, 'chats')))
  await blocked(at(root, root), '홈 자체')
  await blocked(at(join(root, '..'), root), '홈의 위')
  await blocked(at('/'))
  symlinkSync(outside, join(root, 'link'))
  await blocked(at(join(root, 'link')))
  rmSync(root, { recursive: true })
  await blocked(at(root))
})

test('파일: 파이프나 폴더를 읽으려다 멈추지 않는다', async () => {
  const { root, f } = tree()
  spawnSync('/usr/bin/mkfifo', [join(root, 'pipe')])
  await blocked(f.read('p', 'pipe', 0, 10))
  await blocked(f.read('p', 'docs', 0, 10))
  for (const [o, n] of [[-1, 1], [0, -1], [1.5, 1], ['0', 1], [0, Infinity]]) await blocked(f.read('p', 'docs/한글 파일.md', o, n))
})

test('파일 보기: 글, 마크다운, 그림, HTML·SVG는 글로, 모르는 것은 내려받기만', async () => {
  const { mac, c, id } = await pairUp(['files'])
  const put = (n: string, b: string | Buffer) => writeFileSync(join(mac.folder, n), b)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  put('a.py', 'print("안녕")\u202e\u0007')
  put('n.md', '# 제목')
  put('p.png', png)
  put('x.html', '<script>alert(1)</script>')
  put('x.svg', '<svg onload="alert(1)"/>')
  put('fake.png', '<svg onload="alert(1)"/>')
  put('b.dat', Buffer.from([1, 0, 2, 0]))
  put('old.txt', Buffer.from([0xb0, 0xa1, 0xb3, 0xaa]))
  put('long.log', '가'.repeat(700_000))
  const open = (n: string, big = false) => c.hub.fileOpen(id, PROJECT, n, big) as Promise<Record<string, unknown>>
  assert.deepEqual([(await open('a.py')).text, (await open('a.py')).markdown], ['print("안녕")', false])
  assert.equal((await open('n.md')).markdown, true)
  assert.equal((await open('p.png')).url, `data:image/png;base64,${png.toString('base64')}`)
  for (const n of ['x.html', 'x.svg', 'fake.png']) assert.equal((await open(n)).as, 'text', n)
  assert.equal((await open('b.dat')).as, 'none')
  assert.equal((await open('old.txt')).text, '가나')
  const long = await open('long.log')
  assert.equal(long.cut, true)
  assert.match(long.text as string, /^가+$/)
  // 큰 그림은 크기를 먼저 알리고, 받겠다고 해야 받는다
  put('huge.png', Buffer.concat([png, Buffer.alloc(6 * 1024 * 1024)]))
  assert.deepEqual([(await open('huge.png')).as, (await open('huge.png')).size], ['big', png.length + 6 * 1024 * 1024])
  assert.equal((await open('huge.png', true)).as, 'image')
  put('vast.png', png)
  truncateSync(join(mac.folder, 'vast.png'), 31 * 1024 * 1024)
  assert.equal((await open('vast.png', true)).as, 'none')
})

test('내려받기: 나눠 받아 그대로 저장하고, 끊기면 이어 받고, 바뀌면 멈추고, 취소된다', async () => {
  const { mac, c, id } = await pairUp(['files'])
  const body = Buffer.alloc(2_500_000, 'abcdefg')
  const f = join(mac.folder, '큰 자료.csv')
  writeFileSync(f, body)
  let cuts = 0
  c.onPart = (n) => {
    if (n === 2 && !cuts++) mac.cut()
  }
  assert.equal(await c.hub.fileSave(id, PROJECT, '큰 자료.csv', 'j1'), 'saved')
  assert.equal(cuts, 1)
  assert.equal(c.saved[0].name, '큰 자료.csv')
  assert.ok(c.saved[0].body.equals(body), '끊겨도 빠지거나 겹치지 않는다')
  const steps = c.events.filter((e) => e.k === 'save')
  assert.deepEqual(steps.at(-1), { k: 'save', job: 'j1', done: body.length, total: body.length })
  c.onPart = (n) => void (n === 1 && writeFileSync(f, Buffer.alloc(2_600_000)))
  await assert.rejects(c.hub.fileSave(id, PROJECT, '큰 자료.csv', 'j2'), code('changed'))
  c.onPart = (n) => (n === 1 ? c.hub.fileCancel('j3') : undefined)
  assert.equal(await c.hub.fileSave(id, PROJECT, '큰 자료.csv', 'j3'), 'canceled')
  assert.deepEqual([c.saved.length, c.undone], [1, 2])
})

test('저장: 다 받을 때까지 고른 이름을 건드리지 않고, 받은 파일 표시를 붙인다', async () => {
  const f = join(mkdtempSync(join(tmpdir(), 'save-')), 'a.txt')
  writeFileSync(f, '옛것')
  const a = await saveTarget(f)
  await a.write(Buffer.from('새'))
  await a.undo()
  assert.equal(readFileSync(f, 'utf8'), '옛것')
  const b = await saveTarget(f)
  await b.write(Buffer.from('새'))
  await b.write(Buffer.from('것'))
  await b.done()
  assert.equal(readFileSync(f, 'utf8'), '새것')
  assert.equal(existsSync(`${f}.maero-part`), false)
  assert.equal(statSync(f).mode & 0o777, 0o644)
  assert.match(String(spawnSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', f]).stdout), /^0081;/)
})

const nested = process.platform !== 'darwin' || spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']).status !== 0
for (const [name, wrap] of [['막는 규칙 없이', []], ['막는 규칙 안에서', PDF_WRAP]] as const)
  test(`PDF: 쪽을 그림으로 바꾼다 (${name})`, { skip: wrap.length > 0 && nested && '샌드박스 안이라 다시 만들 수 없음' }, async () => {
    const pdf = makePdf(['First page', 'Second page'])
    assert.deepEqual(await pdfPage(pdf, 0, [...wrap]), { pages: 2 })
    const r = await pdfPage(pdf, 2, [...wrap])
    assert.equal(r?.pages, 2)
    assert.equal(Buffer.from(r!.png!, 'base64').subarray(1, 4).toString(), 'PNG')
    assert.equal(await pdfPage(Buffer.from('%PDF-1.4 깨진 것'), 1, [...wrap]), null)
  })

// ── 터미널 ──

test('터미널: 프로젝트 폴더에서 열고, 이미 열린 것에 붙어 최근 화면부터 본다', async () => {
  const { mac, c, id, evs } = await pairUp(['terminal'])
  mkdirSync(join(mac.folder, 'src'))
  const old = mac.pty.add(join(mac.folder, 'src')).id
  mac.pty.add('/Users/me/private/place')
  mac.pty.all.get(old)!.tail = '\x1b[32m이미 나온 글\x1b[0m\r\n'
  const list = await c.hub.terms(id)
  assert.deepEqual(list, [{ id: old, agent: 'shell', folder: '논문/src', projectId: PROJECT }, { id: 'term-2', agent: 'shell', folder: 'place' }], '전체 경로는 오지 않는다')
  await c.hub.termShow(id, old)
  assert.equal((await until(() => last(evs(old), 'screen'))).screen.tail, '\x1b[32m이미 나온 글\x1b[0m\r\n')
  mac.pty.out(old, '이어서')
  await until(() => text(evs(old)).endsWith('이어서'))

  const t = await c.hub.termOpen(id, PROJECT, 90, 25)
  assert.deepEqual([mac.pty.all.get(t)!.info.cwd, mac.pty.all.get(t)!.cols, mac.opened.length], [mac.folder, 90, 1])
  await c.hub.termShow(id, t)
  assert.equal((await until(() => last(evs(t), 'screen'))).screen.mine, true, '새로 연 쪽이 크기를 정한다')
  assert.equal(await c.hub.termWrite(id, t, '한글 입력\r'), true)
  await until(() => mac.pty.all.get(t)!.got === '한글 입력\r')
  await c.hub.termEnd(id, t)
  await until(() => last(evs(t), 'exit'))
  assert.equal(mac.pty.all.has(t), false)
  assert.deepEqual(mac.termLog.filter((x) => x !== 'attach'), ['open', 'end'])
  await assert.rejects(c.hub.termOpen(id, 'nope', 80, 24))
  await c.hub.termShow(id, 'term-99')
  await until(() => last(evs('term-99'), 'off')?.why === 'gone')
})

test('터미널: 끊겨도 살아 있고 다시 붙으면 이어 보이며, 끊긴 동안 친 글자는 가지 않는다', async () => {
  const { mac, c, id, evs, view } = await pairUp(['terminal'])
  const t = await c.hub.termOpen(id, PROJECT, 90, 25)
  await c.hub.termShow(id, t)
  await until(() => last(evs(t), 'screen'))
  mac.pty.out(t, '앞')
  await until(() => text(evs(t)).endsWith('앞'))
  await mac.stop()
  await until(() => last(evs(t), 'off')?.why === 'lost')
  assert.equal(await c.hub.termWrite(id, t, 'rm -rf build\r'), false)
  assert.deepEqual(mac.shares, [], '붙은 맥이 없다')
  mac.pty.out(t, '끊긴 사이')
  await mac.start()
  await until(async () => (await view()).state === 'online')
  await until(() => text(evs(t)).endsWith('[앞끊긴 사이]'))
  assert.equal(last(evs(t), 'screen')!.screen.mine, true, '크기도 다시 이 맥이 정한다')
  await wait(100)
  assert.equal(mac.pty.all.get(t)!.got, '')
  assert.equal(await c.hub.termWrite(id, t, 'ls\r'), true)
  await until(() => mac.pty.all.get(t)!.got === 'ls\r')
})

test('터미널: 늦게 도착한 입력은 쓰지 않는다', () => {
  let now = 1000
  const pty = new FakePty()
  const sent: string[] = []
  const t = new MacTerminals({ pty: pty.api, projects: () => [], opened() {}, shared() {}, log() {}, now: () => now })
  pty.terminals = t
  const id = pty.add('/x').id
  const cl = { send: (d: string) => void sent.push(d) }
  const go = (m: string, ...a: unknown[]) => t.handle(cl, { device: 'd', name: '맥북' }, m, a)
  // 보낸 맥의 시계는 5000쯤 앞서 있다
  go('term.attach', id, 80, 24, false, 6000)
  assert.equal(go('term.write', id, 'a', 6010), 'ok')
  now += 100
  assert.equal(go('term.write', id, 'b', 6100), 'ok')
  now += STALE_MS + 1000
  assert.equal(go('term.write', id, 'rm\r', 6200), 'late', '6200에 보낸 것이 4초 늦게 왔다')
  assert.equal(go('term.write', id, 'c', 6000 + now - 1000), 'ok', '제때 온 것은 된다')
  assert.equal(pty.all.get(id)!.got, 'abc')
  for (const at of [undefined, null, 'x', NaN]) assert.throws(() => go('term.write', id, 'x', at))
  assert.throws(() => go('term.write', id, 'x'.repeat(70_000), 6000))
  assert.throws(() => t.handle({ send() {} }, { device: 'e', name: '' }, 'term.write', [id, 'x', 1]), '붙지 않은 연결은 쓰지 못한다')
})

test('터미널: 출력이 폭주하면 쌓지 않고 건너뛴 뒤 최근 화면으로 맞춘다', async () => {
  const { mac, c, id, evs } = await pairUp(['terminal'])
  const t = mac.pty.add(mac.folder).id
  await c.hub.termShow(id, t)
  await until(() => last(evs(t), 'screen'))
  const line = `${'x'.repeat(99)}\n`
  for (let i = 0; i < 300; i++) {
    mac.pty.out(t, line.repeat(1000)) // 모두 30MB
    if (i % 50 === 0) await wait(5)
  }
  // 그리기 전에도 한 번은 최근 화면으로 따라잡는다. 맥이 바쁘면 폭주 도중에 올 수도 있어, 온 것을 보고 나서 더 쏟는다
  const skips = () => evs(t).flatMap((e) => (e.t === 'screen' && e.skipped ? [e.screen.tail] : []))
  await until(() => skips().length, '첫 따라잡기')
  for (let i = 0; i < 9; i++) mac.pty.out(t, line.repeat(1000))
  mac.pty.out(t, '끝\n')
  await wait(100) // 따라잡기 타이머(50ms)가 먼저 지나간다
  // 다른 일은 그대로 된다. 답은 같은 연결로 차례대로 오므로, 받은 때에는 앞서 보낸 출력도 모두 와 있다
  await c.hub.terms(id)
  const got = () => evs(t).reduce((n, e) => n + (e.t === 'data' ? e.data.length : e.t === 'screen' ? e.screen.tail.length : 0), 0)
  assert.ok(got() <= WINDOW, `그렸다고 알리기 전에는 정한 만큼만 온다: ${got()}`)
  assert.equal(skips().length, 1, '그렸다고 알리기 전에는 다시 맞추지 않는다')
  assert.ok(!text(evs(t)).includes('끝'))
  await c.hub.termDrawn(id, t, got())
  await until(() => skips().length > 1, '그린 뒤 따라잡기')
  assert.ok(skips()[1].endsWith('끝\n') && skips()[1].startsWith('xxx'))
  mac.pty.out(t, '그 뒤')
  await until(() => text(evs(t)).endsWith('그 뒤'))
  // 건너뛰는 중에 끝나도 마지막 화면은 보인다
  for (let i = 0; i < 9; i++) mac.pty.out(t, line.repeat(1000))
  mac.pty.out(t, '마지막\n')
  mac.pty.api.kill(t)
  await until(() => last(evs(t), 'exit'))
  assert.ok(last(evs(t), 'screen')!.screen.tail.endsWith('마지막\n'))
})

test('터미널: 약속보다 많이 보내는 상대는 떼어 놓는다', async () => {
  const { mac, c, id, evs } = await pairUp(['terminal'])
  const t = mac.pty.add(mac.folder).id
  await c.hub.termShow(id, t)
  await until(() => last(evs(t), 'screen'))
  const ws = [...(mac.server as unknown as { clients: Set<{ send(d: string): void }> }).clients][0]
  for (let i = 0; i < 6; i++) ws.send(JSON.stringify({ e: 'term:data', a: [t, 'y'.repeat(256 * 1024)] }))
  await until(() => last(evs(t), 'off')?.why === 'flood')
  assert.equal(await c.hub.termWrite(id, t, 'x'), false)
})

test('터미널 크기: 한쪽만 정하고, 누를 때만 넘어가고, 떨어지면 이 맥으로 돌아온다', async () => {
  const { mac, c, id, evs } = await pairUp(['terminal'])
  const t = mac.pty.add(mac.folder).id
  const size = () => [mac.pty.all.get(t)!.cols, mac.pty.all.get(t)!.rows]
  mac.terminals.localResize(t, 120, 40)
  await c.hub.termShow(id, t)
  const s = await until(() => last(evs(t), 'screen'))
  assert.deepEqual([s.screen.cols, s.screen.rows, s.screen.mine], [120, 40, false])
  mac.terminals.localResize(t, 110, 35)
  await until(() => last(evs(t), 'size')?.cols === 110)
  await c.hub.termWrite(id, t, 'ls')
  await until(() => mac.pty.all.get(t)!.got === 'ls')
  assert.deepEqual(size(), [110, 35], '글을 쳐도 크기는 넘어가지 않는다')
  await c.hub.termSize(id, t, 70, 20)
  await until(() => last(evs(t), 'size')?.mine)
  assert.deepEqual(size(), [70, 20])
  assert.deepEqual(mac.shares, [{ id: t, macs: ['맥북'], size: { mac: '맥북', cols: 70, rows: 20 } }])
  mac.terminals.localResize(t, 130, 45)
  assert.deepEqual(size(), [70, 20], '상대가 정하는 동안 이 맥의 칸 크기는 다투지 않는다')
  mac.terminals.takeLocal(t)
  await until(() => last(evs(t), 'size')?.mine === false)
  assert.deepEqual(size(), [130, 45])
  await c.hub.termSize(id, t, 70, 20)
  await until(() => size()[0] === 70)
  await c.hub.termHide(id, t)
  await until(() => size()[0] === 130)
  assert.deepEqual(mac.shares, [])
})

// ── AI 분리 ──

test('에이전트 도구와 폰 화면에는 상대 맥의 파일·터미널로 가는 길이 없다', () => {
  const dir = join(process.cwd(), 'src/main')
  const grep = spawnSync('/usr/bin/grep', ['-rlE', "from '(\\.\\./|\\./)+remote-mac/", dir]).stdout.toString().trim().split('\n').map((f) => f.slice(dir.length + 1))
  assert.deepEqual(grep.sort(), ['index.ts', 'remote/service.ts'], 'service.ts는 링크 만들기만 쓴다')
  assert.match(readFileSync(join(dir, 'remote/service.ts'), 'utf8'), /from '\.\.\/remote-mac\/link'/)
  const index = readFileSync(join(dir, 'index.ts'), 'utf8')
  const uses = index.split('\n').filter((l) => /\bmacs\b/.test(l) && !l.trim().startsWith('//'))
  // 목록 파일, 만들기, 일 맡기기에 넣는 함수 둘(work.*만 보낸다), IPC, 깨어남, 시작, 끝내기
  assert.equal(uses.length, 8, uses.join('\n'))
  assert.equal(uses.filter((l) => /macs: \(\) => macs\.workMacs\(\),|call: \(id, m, a\) => macs\.work\(id, m, a\)/.test(l)).length, 2)
  // 켜는 길도 창 IPC 하나뿐이다
  const grants = spawnSync('/usr/bin/grep', ['-rn', 'grantDevice(', dir]).stdout.toString().trim().split('\n').map((l) => l.slice(dir.length + 1).split(':')[0])
  assert.deepEqual(grants.sort(), ['index.ts', 'remote/service.ts'])
})
