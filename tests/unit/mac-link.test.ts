// 다른 맥 연결: 링크, 짝 맺기, 끊기, 다시 붙기, 한 번만 보내기, 승인, 첨부, 판 차이
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test as run } from 'node:test'
import { WebSocket } from 'ws'
import { makeLink, parseLink, isSafeUrl } from '../../src/main/remote-mac/link'
import { realRules, usable } from '../../src/main/remote-mac/transport'
import { registerMacIpc } from '../../src/main/remote-mac/ipc'
import { PairingCodes, PAIR_TTL_MS } from '../../src/main/remote/devices'
import type { MacHub } from '../../src/main/remote-mac/hub'
import type { MacEvent } from '../../src/shared/mac-remote'
import type { ChatEvent, PermissionRequest } from '../../src/shared/types'
import { PROJECT, chatInfo, cleanUp, client, FakeMac, join2, loopRules, until, wait, type Client } from './helpers/fake-mac'

const test = (name: string, fn: () => unknown) => run(name, { timeout: 15_000 }, async () => void (await fn()))
afterEach(cleanUp)

const view = async (c: Client, id: string) => (await c.hub.views()).find((v) => v.id === id)!
const state = (c: Client, id: string, s: string, issue?: string) => until(async () => ((v) => v?.state === s && (issue === undefined || v.issue === issue))(await view(c, id)), `${s} ${issue ?? ''}`)
async function pairUp(o: ConstructorParameters<typeof FakeMac>[0] = {}, co: Parameters<typeof client>[0] = {}, before?: (m: FakeMac) => void) {
  const mac = new FakeMac(o)
  before?.(mac)
  await mac.start()
  const c = client(co)
  const id = await join2(mac, c)
  return { mac, c, id, end: async () => (c.hub.dispose(), await mac.end()) }
}
const perm = (id: string, o: Partial<PermissionRequest> = {}): PermissionRequest => ({ id, chatId: 'a', chatTitle: 'a', tool: 'Read', summary: 'a.ts', ...o }) as PermissionRequest

test('링크: 이름·주소·코드가 그대로 오가고, 이상한 것은 받지 않는다', () => {
  const l = { name: '맥미니', urls: ['http://100.64.0.1:4777', 'https://mini.tail1234.ts.net'], code: new PairingCodes().create('mac').code }
  const got = parseLink(makeLink(l))
  assert.deepEqual([got?.name, got?.urls], [l.name, l.urls])
  for (const bad of ['', 'maero-mac://pair#', 'maero-mac://pair#@@@', 'https://example.com', 'javascript:alert(1)', 'x'.repeat(9000), null, 3]) assert.equal(parseLink(bad), null, String(bad).slice(0, 40))
  // 주소에 경로·계정·다른 방식이 섞이면 버린다
  for (const u of ['http://a@100.64.0.1', 'http://100.64.0.1/x', 'file:///etc/passwd', 'ftp://100.64.0.1']) assert.equal(parseLink(makeLink({ ...l, urls: [u] })), null, u)
  assert.equal(parseLink(makeLink({ ...l, ca: 'not a certificate' })), null)
})

test('토큰은 테일스케일이나 HTTPS로만 보내고, 테일스케일이 꺼져 있으면 붙지 않는다', () => {
  for (const u of ['http://100.64.0.1:4777', 'http://mini.tail1234.ts.net', 'https://mac.example.com']) assert.ok(isSafeUrl(u), u)
  for (const u of ['http://192.168.1.2:4777', 'http://example.com', 'http://100.128.0.1', 'http://ts.net.evil.com']) assert.equal(isSafeUrl(u), false, u)
  assert.deepEqual(usable(['http://100.64.0.1'], { ...realRules, tailscaleUp: () => false }), { issue: 'tailscale-off' })
  assert.deepEqual(usable(['http://192.168.1.2'], { ...realRules, tailscaleUp: () => true }), { issue: 'refused' })
})

test('짝을 맺으면 기기 목록에 맥으로 보이고, 링크는 한 번만 쓸 수 있다', async () => {
  const mac = await new FakeMac().start()
  const c = client()
  const link = mac.link()
  assert.deepEqual(await c.hub.preview(link), { ok: true, name: '맥미니', host: `127.0.0.1:${mac.port}` })
  assert.equal(mac.devices.list().length, 0) // 미리보기는 접속하지 않는다
  const r = await c.hub.connect(link)
  assert.ok(r.ok)
  assert.deepEqual(mac.devices.list().map((d) => [d.name, d.kind]), [['맥북', 'mac']])
  const v = await until(async () => ((x) => x.state === 'online' && x)(await view(c, r.id)))
  assert.equal(v.version, '1.2.3')
  assert.deepEqual(await client().hub.connect(link), { ok: false, why: 'expired' })
  assert.equal(mac.devices.list().length, 1)
  c.hub.dispose()
  await mac.end()
})

test('링크는 5분이 지나면 못 쓰고, 다른 종류의 취소에 지워지지 않는다', async () => {
  let now = Date.now()
  const codes = new PairingCodes(() => now)
  const { code } = codes.create('mac')
  assert.equal(codes.active()?.kind, 'mac')
  now += PAIR_TTL_MS + 1
  assert.equal(codes.active(), null)
  const mac = new FakeMac()
  mac.pairing = codes
  await mac.start()
  assert.deepEqual(await client().hub.connect(mac.link(code)), { ok: false, why: 'expired' })
  await mac.end()
})

test('붙을 수 없는 까닭을 나눠 알린다', async () => {
  const mac = await new FakeMac().start()
  assert.deepEqual(await client({ ready: false }).hub.connect(mac.link()), { ok: false, why: 'no-vault' })
  assert.ok(mac.pairing.active(), '키체인을 못 쓰면 코드를 쓰지 않는다')
  assert.deepEqual(await client({ rules: loopRules(() => false) }).hub.connect(mac.link()), { ok: false, why: 'tailscale-off' })
  assert.deepEqual(await client({ rules: { ...loopRules(), safe: () => false } }).hub.connect(mac.link()), { ok: false, why: 'unsafe-address' })
  const link = mac.link()
  await mac.stop()
  assert.deepEqual(await client().hub.connect(link), { ok: false, why: 'app-off' })
  await mac.end()
})

test('기기 해제: 상대가 끊으면 다시 두드리지 않고 받아 둔 내용을 비운다', async () => {
  const { mac, c, id, end } = await pairUp({}, {}, (m) => m.chats.push(chatInfo('a')))
  await until(async () => (await c.hub.data(id))?.chats.length === 1)
  const [d] = mac.devices.list()
  mac.devices.revoke(d.id)
  mac.server.disconnectDevice(d.id)
  await state(c, id, 'offline', 'revoked')
  assert.equal((await view(c, id)).retryAt, undefined)
  assert.deepEqual((await c.hub.data(id))?.chats, [])
  // 이 맥에서 지우면 토큰도 사라진다
  await c.hub.remove(id)
  assert.equal(c.secrets.size, 0)
  assert.deepEqual(c.list.macs, [])
  await end()
})

test('끊김: 상대가 꺼지면 알리고 저절로 다시 붙어 놓친 내용을 받는다', async () => {
  const { mac, c, id, end } = await pairUp({}, {}, (m) => m.chats.push(chatInfo('a')))
  mac.event('a', { type: 'notice', text: '하나' } as ChatEvent)
  await mac.stop()
  await state(c, id, 'offline', 'app-off')
  assert.ok((await view(c, id)).retryAt)
  await assert.rejects(c.hub.page(id, 'a'))
  assert.deepEqual(await c.hub.send(id, 'a', '끊긴 동안', [], false), { ok: false, why: 'offline' })
  mac.events.get('a')!.push({ type: 'notice', text: '끊긴 사이' } as ChatEvent)
  mac.chats.push(chatInfo('b'))
  await mac.start()
  await state(c, id, 'online')
  const p = await c.hub.page(id, 'a')
  assert.deepEqual(p?.events.map((e) => (e as { text: string }).text), ['하나', '끊긴 사이'])
  await until(async () => (await c.hub.data(id))?.chats.length === 2)
  assert.equal(mac.sent.length, 0)
  await end()
})

test('쪽을 받은 순간의 번호로 뒤 이벤트가 빠지거나 겹치지 않는다', async () => {
  const { mac, c, id, end } = await pairUp({}, {}, (m) => m.chats.push(chatInfo('a')))
  for (let i = 0; i < 30; i++) mac.event('a', { type: 'notice', text: `${i}` } as ChatEvent)
  const page = c.hub.page(id, 'a')
  for (let i = 30; i < 60; i++) {
    mac.event('a', { type: 'notice', text: `${i}` } as ChatEvent)
    if (i % 5 === 0) await wait(1)
  }
  const p = (await page)!
  const live = () => c.events.filter((e): e is Extract<MacEvent, { k: 'chat' }> => e.k === 'chat')
  await until(() => live().length === 60)
  const all = [...p.events, ...live().filter((e) => e.n > p.seq).map((e) => e.ev)].map((e) => (e as { text: string }).text)
  assert.deepEqual(all, Array.from({ length: 60 }, (_, i) => `${i}`))
  await end()
})

test('두 번 보내기 방지: 답을 받기 전에 끊기면 같은 열쇠로 물어 한 번만 실행된다', async () => {
  const { mac, c, id, end } = await pairUp({}, {}, (m) => m.chats.push(chatInfo('a')))
  for (const [m, queue] of [['chat.send', false], ['chat.enqueue', true]] as const) {
    mac.sent = []
    mac.cutAfter = m
    assert.deepEqual(await c.hub.send(id, 'a', '한 번만', [], queue), { ok: true })
    assert.deepEqual(mac.sent.map((s) => s.text), ['한 번만'], m)
  }
  assert.ok(mac.called.filter((m) => m === 'chat.send').length >= 2, '실제로 다시 물었다')
  await end()
})

test('두 번 보내기 방지: 그사이 상대 앱이 다시 켜졌으면 보내지 않고 모른다고 알린다', async () => {
  const { mac, c, id, end } = await pairUp({}, {}, (m) => m.chats.push(chatInfo('a')))
  mac.cutAfter = 'chat.send'
  const r = c.hub.send(id, 'a', '모름', [], false)
  await until(() => mac.sent.length === 1)
  await mac.stop()
  // 다시 켜진 상대는 열쇠를 기억하지 못한다
  const again = new FakeMac({ port: mac.port })
  again.devices = mac.devices
  again.chats = mac.chats
  await wait(30)
  await again.start()
  assert.deepEqual(await r, { ok: false, why: 'unsure' })
  assert.equal(again.sent.length, 0)
  await again.end()
  await end()
})

test('첨부: 올려서 함께 보내고, 큰 것은 막고, 그림과 파일을 받아 온다', async () => {
  const { mac, c, id, end } = await pairUp({}, {}, (m) => m.chats.push(chatInfo('a')))
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)])
  assert.deepEqual(await c.hub.send(id, 'a', '그림', [{ name: '그림 1.png', mime: 'image/png', data: png.toString('base64') }], false), { ok: true })
  assert.equal(mac.sent[0].files.length, 1)
  assert.deepEqual(readFileSync(mac.sent[0].files[0].path), png)
  const ev = (await c.hub.page(id, 'a'))!.events[0] as Extract<ChatEvent, { type: 'user' }>
  assert.match(ev.attachments![0].path, /^\/api\/attach\//, '상대 맥의 경로가 아니라 주소만 온다')
  assert.equal(await c.hub.image(id, ev.attachments![0].path), `data:image/png;base64,${png.toString('base64')}`)
  assert.equal(await c.hub.saveFile(id, ev.attachments![0].path, 'a.png'), 'saved')
  assert.deepEqual(c.saved[0].body, png)
  for (const p of ['/api/status', '/api/attach/../../status', 'http://evil.example/a.png', '//evil/x/y']) assert.equal(await c.hub.image(id, p), null, p)
  const r = await c.hub.send(id, 'a', 'x', [{ name: 'big', mime: 'a/b', data: 'A'.repeat(60_000_000) }], false)
  assert.equal(r.ok, false)
  assert.equal(mac.sent.length, 1)
  await end()
})

test('새 대화, 멈춤, 닫기, 지난 대화 다시 열기', async () => {
  const { mac, c, id, end } = await pairUp({}, {}, (m) => m.chats.push(chatInfo('a', { status: 'running' })))
  const o = await c.hub.newOptions(id)
  assert.deepEqual([o.projects[0].name, o.agents.map((a) => a.ready)], ['논문', [true, false]])
  const chat = await c.hub.create(id, { projectId: PROJECT, kind: 'chat', agent: 'claude', profile: 'default' })
  assert.deepEqual(mac.created, [{ projectId: PROJECT, kind: 'chat', agent: 'claude', profile: 'default', useDefaultPrompt: true }])
  await until(async () => (await c.hub.data(id))?.chats.some((x) => x.id === chat))
  await c.hub.stop(id, 'a')
  assert.ok(mac.called.includes('stop a'))
  assert.deepEqual((await c.hub.slash(id, 'a'))?.commands.some((x) => x.name === 'review'), true)
  await c.hub.close(id, 'a')
  await until(async () => !(await c.hub.data(id))?.chats.some((x) => x.id === 'a'))
  const past = await c.hub.past(id)
  assert.deepEqual(past.map((p) => p.id), ['t-a'])
  assert.equal(await c.hub.open(id, 'chat', 't-a'), 'a-again')
  await end()
})

test('승인: 허용과 거부가 상대 맥에 가고, 위험한 일은 이 맥에서 한 번 더 확인한다', async () => {
  let yes = false
  const { mac, c, id, end } = await pairUp({}, { confirm: async () => yes }, (m) => m.chats.push(chatInfo('a')))
  mac.grant('approve')
  await until(async () => (await c.hub.views())[0].grants?.approve)
  mac.ask(perm('p1'))
  mac.ask(perm('p2'))
  mac.ask(perm('p3', { tool: 'request_user_approval', approval: { title: '3만 원 결제', items: [] } } as never))
  const perms = await until(async () => ((p) => p?.length === 3 && p)((await c.hub.data(id))?.perms))
  assert.deepEqual(perms.map((p) => p.risky), [false, false, true])
  assert.equal(await c.hub.respond(id, 'p1', 'once'), 'done')
  assert.equal(await c.hub.respond(id, 'p2', 'deny'), 'done')
  assert.equal(c.asked.length, 0)
  assert.equal(await c.hub.respond(id, 'p3', 'once'), 'canceled')
  assert.deepEqual(c.asked, ['맥미니: 3만 원 결제'])
  assert.deepEqual(mac.answered, [['p1', 'once'], ['p2', 'deny']])
  yes = true
  assert.equal(await c.hub.respond(id, 'p3', 'once'), 'done')
  assert.deepEqual(mac.answered.at(-1), ['p3', 'once'])
  await until(async () => !(await c.hub.data(id))?.perms.length)
  await end()
})

test('승인: 다 보여 주지 못하는 긴 명령과 방향을 뒤집는 글자는 위험하게 다루고 드러낸다', async () => {
  const { mac, c, id, end } = await pairUp()
  mac.ask(perm('long', { tool: 'Bash', summary: 'echo ' + 'x'.repeat(200_000) }))
  mac.ask(perm('bidi', { tool: 'Bash', summary: 'echo \u202egnp.exe', chatTitle: 'a\u202eb' }))
  const [a, b] = await until(async () => ((p) => p?.length === 2 && p)((await c.hub.data(id))?.perms))
  assert.equal(a.risky, true)
  assert.ok(b.summary.includes('\\u202e'))
  assert.equal(b.chatTitle, 'ab')
  await end()
})

test('비밀값·숫자 비밀번호는 개수만 오고, 맥 기기는 허용한 일만 할 수 있다', async () => {
  const { mac, c, id, end } = await pairUp({}, {}, (m) => m.secrets.push({ id: 's', name: 'BANK_PASSWORD', prompt: '은행' }))
  assert.equal((await view(c, id)).waiting.secret, 1)
  assert.ok(!JSON.stringify([c.events, await c.hub.data(id)]).includes('BANK_PASSWORD'))
  // 같은 토큰으로 서버에 직접 물어도 막힌다 (화면에서 숨긴 것이 아니라 서버가 거부한다)
  const { token } = [...c.secrets.values()][0]
  const ws = new WebSocket(`ws://127.0.0.1:${mac.port}/ws`, { headers: { Authorization: `Bearer ${token}` } })
  const got: { id?: number; err?: string; code?: string; e?: string; a?: unknown[] }[] = []
  ws.on('message', (d) => got.push(JSON.parse(String(d))))
  await new Promise((r) => ws.on('open', r))
  const no: [string, unknown[]][] = [
    ['perm.respond', ['x', 'session']], ['perm.respond', ['x', 'always']], ['secret.submit', ['s', 'v']], ['pin.open', ['x']], ['show.open', ['x']],
    ['perm.setMode', ['a', 'bypass']], ['settings.set', [{}]], ['devices.list', []], ['screen.start', []], ['conv.start', []], ['chat.setSessionRules', ['a', 'x']], ['account.switch', ['claude', 'x']], ['terminal.open', []], ['app.restart', []], ['app.restartPlan', []]
  ]
  no.forEach(([m, a], i) => ws.send(JSON.stringify({ id: i + 1, m, a })))
  await until(() => got.filter((g) => g.id).length === no.length)
  assert.deepEqual([...new Set(got.filter((g) => g.id).map((g) => g.code))], ['mac-scope'])
  mac.server.broadcast('secret:request', [{ name: 'BANK_PASSWORD' }])
  mac.server.broadcast('private:changed', [{ private: 1 }])
  await until(() => got.some((g) => g.e === 'secret:request'))
  assert.deepEqual(got.find((g) => g.e === 'secret:request')?.a, [])
  assert.ok(!got.some((g) => g.e === 'private:changed'))
  ws.terminate()
  for (const [method, path] of [['GET', '/api/perms/history'], ['GET', '/api/devices'], ['POST', '/api/push/subscribe']]) {
    const r = await fetch(mac.url + path, { method, headers: { Authorization: `Bearer ${token}` } })
    assert.ok(r.status === 403 || r.status === 404, `${method} ${path} ${r.status}`)
  }
  await end()
})

test('판 차이: 옛 판에는 기본 기능으로 붙고, 이 맥이 너무 옛 판이면 까닭을 알리고, 없는 기능은 목록에서 빠진다', async () => {
  const old = await pairUp({ info: null })
  const v = await view(old.c, old.id)
  assert.equal(v.version, undefined)
  assert.ok(v.features.includes('chat'))
  await old.end()
  const few = await pairUp({ info: { app: 'maero', version: '9', name: '맥미니', proto: 9, min: 1, features: ['chat', 'files', '<b>'] } })
  assert.deepEqual((await view(few.c, few.id)).features, ['chat', 'files'])
  await few.end()
  const mac = await new FakeMac({ info: { app: 'maero', version: '99', name: '맥미니', proto: 99, min: 50, features: [] } }).start()
  const c = client()
  const r = await c.hub.connect(mac.link())
  assert.ok(r.ok)
  await state(c, r.id, 'offline', 'update-here')
  c.hub.dispose()
  await mac.end()
})

test('폰용 짝 링크(옛 판)로도 붙는다', async () => {
  const mac = await new FakeMac({ info: null }).start()
  const c = client()
  const { code } = mac.pairing.create()
  const r = await c.hub.connect(`${mac.url}/#p=${code}`)
  assert.ok(r.ok, JSON.stringify(r))
  await state(c, r.id, 'online')
  c.hub.dispose()
  await mac.end()
})

test('상대가 보낸 이름·글·경로는 걸러지고, 이 맥 경로나 명령은 오지 않는다', async () => {
  const { mac, c, id, end } = await pairUp({ name: '맥\u202e<img src=x onerror=1>\n미니' }, {}, (m) => m.chats.push(chatInfo('a', { title: '제목\u0000\u202e\n둘째 줄' })))
  const v = await view(c, id)
  assert.ok(!/[\u202e\n\u0000]/.test(v.name))
  const [chat] = await until(async () => ((l) => l?.length && l)((await c.hub.data(id))?.chats))
  assert.equal(chat.title, '제목 둘째 줄')
  assert.deepEqual([chat.cwd, chat.commandLine, chat.rulesInjected], ['', '', ''])
  mac.server.broadcast('chat:event', ['a', { type: 'image', id: 'i', name: 'x', url: 'file:///etc/passwd', path: '/etc/passwd' }])
  mac.server.broadcast('chat:event', ['a', { type: 'eval', code: 'alert(1)' }])
  mac.server.broadcast('chat:info', [{ id: '../x', agent: 'claude' }])
  mac.server.broadcast('chat:info', [{ id: 'z', agent: 'evil' }])
  mac.server.broadcast('chat:event', ['a', { type: 'notice', text: '끝' }])
  const evs = await until(() => ((l) => l.some((e) => e.k === 'chat' && e.ev.type === 'notice') && l)(c.events.filter((e) => e.k === 'chat')))
  assert.deepEqual(evs.map((e) => (e as { ev: ChatEvent }).ev.type), ['image', 'notice'])
  assert.equal((evs[0] as { ev: { path: string } }).ev.path, '')
  assert.deepEqual((await c.hub.data(id))?.chats.map((x) => x.id), ['a'])
  await end()
})

test('토큰·주소·코드는 화면 이벤트, 목록 파일, 기록에 없다', async () => {
  const { mac, c, id, end } = await pairUp({}, {}, (m) => m.chats.push(chatInfo('a')))
  const { token } = c.secrets.get(id)!
  mac.cut()
  await wait(20)
  await state(c, id, 'online')
  const seen = JSON.stringify([c.events, c.list, c.logs, await c.hub.views(), await c.hub.data(id)])
  for (const x of [token, token.split('.')[2], '127.0.0.1']) assert.ok(!seen.includes(x))
  assert.deepEqual(Object.keys(c.list.macs[0]).sort(), ['id', 'name'])
  // 상대 맥의 기기 파일에도 해시뿐이다
  for (const f of readdirSync(mac.dir).filter((f) => f.endsWith('.json'))) assert.ok(!readFileSync(join(mac.dir, f), 'utf8').includes(token.split('.')[2]), f)
  await end()
})

test('화면 통로는 이 창에서 온 바른 모양만 받고, 끊긴 까닭을 우리 말로 준다', async () => {
  const on = new Map<string, (e: never, ...a: unknown[]) => unknown>()
  let mine = true
  const ran: unknown[][] = []
  const hub = new Proxy({}, { get: (_t, k) => (...a: unknown[]) => void ran.push([k, ...a]) }) as MacHub
  registerMacIpc((ch, fn) => on.set(ch, fn), () => mine, hub)
  const call = async (ch: string, ...a: unknown[]) => on.get(ch)!({} as never, ...a)
  const id = 'a'.repeat(16)
  await call('mac:respond', id, 'p', 'once')
  assert.deepEqual(ran.pop(), ['respond', id, 'p', 'once'])
  for (const [ch, ...a] of [['mac:respond', id, 'p', 'session'], ['mac:page', '../x', 'a'], ['mac:page', id, 'a', -1], ['mac:open', id, 'terminal', 'x'], ['mac:create', id, { projectId: '/etc', kind: 'chat', agent: 'claude', profile: 'default' }], ['mac:send', id, 'a', 3, [], false], ['mac:connect', { link: 1 }], ['mac:files', id, '../x', ''], ['mac:file-open', id, 'p', 3, false], ['mac:pdf-page', id, 'p', 'a', 0], ['mac:file-save', id, 'p', 'a', '../j'], ['mac:term-open', id, 'p', 1, 9999], ['mac:term-write', id, 't', { a: 1 }], ['mac:term-write', id, '../t', 'x'], ['mac:term-size', id, 't', 80.5, 24], ['mac:term-drawn', id, 't', -5]] as [string, ...unknown[]][]) {
    await assert.rejects(call(ch, ...a), /bad argument/, ch)
  }
  mine = false
  for (const ch of on.keys()) await assert.rejects(call(ch, id, 'a', 'once'), /forbidden/, ch)
  assert.equal(ran.length, 0)
})

test('에이전트 도구와 폰 서버는 상대 맥 통로를 쓰지 않는다', () => {
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
  const users = walk('src/main').filter((f) => f.endsWith('.ts') && !f.includes('/remote-mac/') && /from '[^']*remote-mac\/(hub|vault|connection|ipc|pair)'/.test(readFileSync(f, 'utf8')))
  assert.deepEqual(users, ['src/main/index.ts'])
})
