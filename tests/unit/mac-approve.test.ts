// "위험한 승인" 스위치: 켜 주지 않은 맥은 위험한 허용을 보낼 수 없고, 그 맥이 연 대화는 "자동"까지만 돈다. 막는 것은 받는 맥이다.
import { HOME } from './helpers/fake-user'
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { ChatLogStore } from '../../src/main/chat-log'
import { SessionStore } from '../../src/main/session-store'
import { AccessLog } from '../../src/main/remote/access-log'
import { DeviceStore } from '../../src/main/remote/devices'
import { riskyForMac } from '../../src/main/remote/mac-approval'
import { cleanGrants, cleanPerm } from '../../src/main/remote-mac/clean'
import { checkMacRpc } from '../../src/main/remote/mac-scope'
import { RemoteService, sanitizeInfo, type RemoteBackend } from '../../src/main/remote/service'
import type { ChatInfo, PermissionRequest } from '../../src/shared/types'
import { chatInfo, cleanUp, client, FakeMac, join2, PROJECT, until } from './helpers/fake-mac'

afterEach(cleanUp)
const T = { timeout: 20_000 }
const code = (c: string) => (e: Error & { code?: string }) => e.code === c
const ask = (id: string, tool: string, summary: string, o: object = {}) => ({ id, chatId: 'c1', chatTitle: '논문', agent: 'claude', tool, summary, detail: '', ...o }) as unknown as PermissionRequest

test('위험 판정: 안전하다고 확인되는 것만 통과하고, 모르면 위험하다', () => {
  const cwd = mkdtempSync(join(HOME, 'proj-'))
  const out = mkdtempSync(join(HOME, 'other-'))
  mkdirSync(join(cwd, 'src'))
  symlinkSync(out, join(cwd, 'link'))
  const risky = (tool: string, s: string, o = {}) => riskyForMac(ask('x', tool, s, o), cwd)
  for (const [t, s] of [['Read', `${cwd}/src/a.ts`], ['Edit', 'src/a.ts'], ['Write', `${cwd}/new/b.md`], ['Bash', 'ls -la src'], ['Bash', 'git status'], ['Bash', 'git diff --stat'], ['Bash', 'cat src/a.ts'], ['Bash', 'pwd']]) assert.equal(risky(t, s), false, `${t} ${s}`)
  for (const [t, s] of [
    ['Read', join(out, 'a')], ['Read', '../a'], ['Read', '~/a'], ['Edit', `${cwd}/link/a`], ['Edit', `${cwd}/.git/hooks/pre-commit`], ['Write', '.env'], ['Read', 'src/id_rsa'],
    ['Bash', 'python3 x.py'], ['Bash', 'npm test'], ['Bash', 'rm -rf build'], ['Bash', 'git push'], ['Bash', 'ls; rm a'], ['Bash', 'ls\nrm a'], ['Bash', 'cat a > b'], ['Bash', 'cat $(x)'], ['Bash', 'cat /etc/hosts'], ['Bash', 'cat .env'], ['Bash', 'cat link/a'], ['Bash', 'git diff --output=x'], ['Bash', 'git diff --ext-diff'], ['Bash', 'git log -o x'], ['Bash', 'lsof'], ['Bash', 'git -c x=y status'], ['Bash', `ls ${'a'.repeat(200)}…`],
    ['Bash', ''], ['mcp__maero__browser_click', 'e1'], ['WebFetch', 'https://a.b'], ['Unknown', 'src/a.ts']
  ]) assert.equal(risky(t, s), true, `${t} ${s}`)
  assert.equal(risky('Read', 'src/a.ts', { approval: { kind: 'pay' } }), true, '사용자 승인 요청은 늘 위험하다')
  assert.equal(riskyForMac(ask('x', 'Read', 'src/a.ts'), undefined), true, '폴더를 모르면 위험하다')
})

type Conn = { call(m: string, a: unknown[]): Promise<unknown> }
async function pair(o: ConstructorParameters<typeof FakeMac>[0] = {}) {
  const mac = await new FakeMac(o).start()
  mac.chats = [chatInfo('c1', { cwd: mac.folder })]
  const c = client({ confirm: async () => true })
  const id = await join2(mac, c)
  const raw = (c.hub as unknown as { conns: Map<string, Conn> }).conns.get(id)!
  const view = async () => (await c.hub.views()).find((v) => v.id === id)!
  const card = (p: string) => until(async () => (await c.hub.data(id))?.perms?.find((x) => x.id === p), '카드')
  return { mac, c, id, raw, view, card }
}

test('서버가 막는다: 꺼져 있으면 위험한 허용은 거부, 거부는 됨. 보낸 쪽이 준 값은 보지 않는다. 켜면 되고 끄면 바로 막힌다', T, async () => {
  const { mac, c, id, raw } = await pair()
  mac.ask(ask('safe', 'Read', 'a.md'))
  for (const p of ['r1', 'r2', 'r3']) mac.ask(ask(p, 'Bash', 'python3 x.py'))
  for (const a of [['r1', 'once'], ['r1', 'once', { risk: false }], ['r1', 'once', 'safe'], ['없는카드', 'once'], [['r1'], 'once'], [{ id: 'r1' }, 'once'], ['r1', 'always'], ['r1', 'session'], ['r1', undefined]]) await assert.rejects(raw.call('perm.respond', a), JSON.stringify(a))
  await assert.rejects(raw.call('perm.respond', ['r1', 'once']), code('mac-approve'))
  assert.deepEqual(mac.answered, [])
  await raw.call('perm.respond', ['safe', 'once'])
  await raw.call('perm.respond', ['r1', 'deny'])
  assert.deepEqual(mac.answered, [['safe', 'once'], ['r1', 'deny']])
  mac.grant('approve')
  await raw.call('perm.respond', ['r2', 'once'])
  mac.grant('approve', false)
  await assert.rejects(raw.call('perm.respond', ['r3', 'once']), code('mac-approve'))
  await until(async () => (await c.hub.views()).find((v) => v.id === id)?.grants?.approve === false)
  assert.equal(await c.hub.respond(id, 'r3', 'deny'), 'done')
})

test('판정 함수가 없으면 모두 위험으로 보고, 기기 파일이 앱 밖에서 바뀌었으면 켜져 있어도 막는다', T, async () => {
  const a = await pair({ server: { macRisk: undefined } })
  a.mac.ask(ask('safe', 'Read', 'a.md'))
  await assert.rejects(a.raw.call('perm.respond', ['safe', 'once']), code('mac-approve'))
  let block: string | null = null
  const b = await pair({ server: { approvalBlock: () => block } })
  b.mac.grant('approve')
  b.mac.ask(ask('r', 'Bash', 'python3 x.py'))
  block = '바뀜'
  await assert.rejects(b.raw.call('perm.respond', ['r', 'once']))
  assert.deepEqual([a.mac.answered, b.mac.answered], [[], []])
})

test('등급을 올리는 다른 길은 맥에 없다', () => {
  const can = () => true
  for (const [m, a] of [['perm.setMode', ['bypass', null]], ['perm.setMode', ['bypass', 'c1']], ['perm.setAsk', ['push', false]], ['rules.save', [null, '', '']], ['chat.create', ['claude']], ['chats.batchCreate', [{}]], ['chat.switchAgent', ['c1', 'codex']], ['defaultPrompt.set', [{}]], ['perm.respond', ['p', 'always']], ['perm.respond', ['p', 'project']]] as [string, unknown[]][]) assert.throws(() => checkMacRpc(m, a, can), m)
})

test('새 대화와 다시 연 대화에는 연 맥이 적히고, 등급 칸은 받지 않는다. 기기 id는 나가지 않는다', T, async () => {
  const { mac, raw } = await pair()
  const dev = mac.devices.list()[0].id
  const q = { projectId: PROJECT, kind: 'chat', agent: 'claude', profile: 'default' }
  await raw.call('chat.new', [q])
  mac.closed.set('old', chatInfo('old'))
  await raw.call('chats.open', ['old'])
  assert.deepEqual(mac.openedBy, [dev, dev])
  await assert.rejects(raw.call('chat.new', [{ ...q, permissionMode: 'bypassPermissions' }]))
  assert.doesNotMatch(JSON.stringify(sanitizeInfo(chatInfo('c', { via: dev }))), new RegExp(dev))
})

test('보내는 맥: 상대가 위험하다고 한 카드는 켜 줄 때까지 허용을 보내지 않는다.', T, async () => {
  const { mac, c, id, card, view } = await pair()
  mac.ask(ask('r', 'Bash', 'python3 x.py'))
  const p = await card('r')
  assert.deepEqual([p.held, p.risky], [true, true], '이 맥이 안전하다고 봐도 상대의 판단을 따른다')
  await assert.rejects(c.hub.respond(id, 'r', 'once'), code('mac-approve'))
  assert.deepEqual([c.asked, mac.answered], [[], []], '어차피 거부될 것을 묻지 않는다')
  mac.grant('approve')
  await until(async () => (await view()).grants?.approve)
  assert.equal(await c.hub.respond(id, 'r', 'once'), 'done')
  assert.deepEqual(mac.answered, [['r', 'once']])
  // 가리지 않는 옛 판의 카드에는 막힘 표시가 없어 전처럼 누를 수 있다
  assert.deepEqual(['held' in cleanPerm(ask('x', 'Bash', 'rm -rf a'))!, 'approve' in cleanGrants({ files: true })!], [false, false])
})

test('켤 때만 본인 확인을 하고, 켬·끔·해제가 도는 대화의 등급에 바로 닿는다. 이미 연결된 기기는 꺼진 채다', async () => {
  const dir = mkdtempSync(join(HOME, 'svc-'))
  const devices = new DeviceStore(join(dir, 'd.json'))
  const mac = devices.add('맥북', '100.1.1.1', 'mac').device
  const phone = devices.add('폰', '100.1.1.2').device
  for (const w of ['files', 'terminal', 'work'] as const) devices.grant(mac.id, w, true)
  assert.equal(devices.can(mac.id, 'approve'), false)
  let ok = false
  const asked: unknown[] = []
  let changed = 0
  const log = new AccessLog(join(dir, 'a.jsonl'))
  let block: string | null = null
  const s = new RemoteService({ chatList: () => [] } as unknown as RemoteBackend, undefined, 0, { devices, log, dataDir: dir, verifyUser: async (n: string, w: unknown) => (asked.push([n, w]), ok), grantsChanged: () => void changed++, approvalBlock: () => block })
  assert.equal(await s.grantDevice(mac.id, 'approve', true), false)
  assert.deepEqual([asked, changed, s.mayApprove(mac.id)], [[['맥북', 'approve']], 0, false])
  ok = true
  assert.equal(await s.grantDevice(mac.id, 'approve', true), true)
  assert.deepEqual([changed, s.mayApprove(mac.id), s.mayApprove('없음'), new DeviceStore(join(dir, 'd.json')).can(mac.id, 'approve')], [1, true, false, true])
  block = '바뀜'
  assert.equal(s.mayApprove(mac.id), false)
  block = null
  assert.equal(await s.grantDevice(mac.id, 'approve', false), true)
  assert.deepEqual([asked.length, changed, s.mayApprove(mac.id)], [2, 2, false], '끄기는 묻지 않는다')
  assert.equal(await s.grantDevice(phone.id, 'approve', true), false, '폰에는 이 권한이 없다')
  assert.deepEqual(log.tail().map((e) => [e.path, e.note]), [['/grant/approve', '위험한 승인 받기를 껐어요'], ['/grant/approve', '위험한 승인 받기를 켰어요']])
  await s.grantDevice(mac.id, 'approve', true)
  s.revokeDevice(mac.id)
  assert.deepEqual([changed, s.mayApprove(mac.id)], [4, false])
})

const DEV = '0123456789abcdef'
function manager(dir = mkdtempSync(join(HOME, 'cm-'))) {
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm.modeOf = () => 'bypass' // 기본 등급이 "권한 무시"인 맥
  cm.chatLog = new ChatLogStore(join(dir, 'chats'))
  cm.store = new SessionStore(join(dir, 'sessions'))
  const mode = (id: string): string => (cm.get(id) as unknown as { opts: { approvalMode(): string } }).opts.approvalMode()
  const open = (role: ChatInfo['role'] = 'chat', via?: string, parent?: string) => cm.open({ agent: 'claude', profile: 'default', cwd: HOME, injectRules: false, role }, parent, via ? { via } : undefined).id
  return { cm, dir, mode, open }
}

test('다른 맥이 연 대화와 그 작업자는 기본이 "권한 무시"여도 자동으로 돈다. 켜면 풀리고, 사용자가 직접 고르면 사용자의 대화가 된다', () => {
  const { cm, mode, open } = manager()
  const mine = open()
  const chat = open('chat', DEV)
  const boss = open('orchestrator', DEV)
  const worker = open('worker', undefined, boss)
  assert.deepEqual([mine, chat, boss, worker].map(mode), ['bypass', 'auto', 'auto', 'auto'])
  assert.deepEqual([mine, chat, worker].map((i) => (cm.lowerFor(i, 'bypass') === 'auto')), [false, true, true])
  cm.mayApprove = (d) => d === DEV
  assert.deepEqual([chat, boss, worker].map(mode), ['bypass', 'bypass', 'bypass'])
  cm.mayApprove = () => false
  cm.claim(boss)
  assert.deepEqual([chat, boss, worker].map(mode), ['auto', 'bypass', 'bypass'])
  const later = open('worker', undefined, boss)
  assert.equal(mode(later), 'bypass')
  for (const i of [mine, chat, boss]) cm.close(i)
})

test('재시작해도, 닫힌 대화를 다른 맥이 다시 열어도 묶인다. 열려 있던 대화는 바뀌지 않는다', () => {
  const { cm, dir } = manager()
  const now = Date.now()
  const rec = { version: 1, id: '11111111-1111-4111-8111-111111111111', agent: 'claude', profile: 'default', cwd: HOME, title: '초록', createdAt: now, updatedAt: now, messages: [{ role: 'user', text: '안녕', ts: now }] }
  cm.chatLog!.write(rec as never)
  const own = cm.openChatLog(rec.id)
  assert.ok(own.ok)
  assert.equal((cm.lowerFor(own.info.id, 'bypass') === 'auto'), false)
  const same = cm.openChatLog(rec.id, DEV)
  assert.ok(same.ok && same.alreadyOpen)
  assert.equal((cm.lowerFor(own.info.id, 'bypass') === 'auto'), false, '사용자가 열어 둔 대화는 그대로다')
  cm.close(own.info.id)
  const again = cm.openChatLog(rec.id, DEV)
  assert.ok(again.ok)
  assert.equal((cm.lowerFor(again.info.id, 'bypass') === 'auto'), true)
  // 말을 보내기 전에 앱이 꺼졌다
  const next = manager(dir)
  const back = next.cm.openChatLog(rec.id)
  assert.ok(back.ok)
  assert.equal(next.mode(back.info.id), 'auto')
  next.cm.claim(back.info.id)
  assert.equal(next.mode(back.info.id), 'bypass')
  assert.equal(next.cm.chatLog!.read(rec.id)!.via, undefined)
  // 지휘자 기록
  const o = { version: 1, kind: 'orchestration', id: '22222222-2222-4222-8222-222222222222', title: '총괄', titleAuto: false, createdAt: now, updatedAt: now, status: 'done', pinned: false, cwd: HOME, lastMessage: '끝', lastMessageRole: 'assistant', workerCount: 0, main: { agent: 'claude', profile: 'default', sessionId: '33333333-3333-4333-8333-333333333333', injectRules: false }, workers: [] }
  next.cm.store!.write(o as never)
  const r = next.cm.restoreOrchestration(o.id, { via: DEV })
  assert.ok(r.ok, JSON.stringify(r))
  assert.equal(next.mode(r.main.id), 'auto')
  const third = manager(dir)
  const r3 = third.cm.restoreOrchestration(o.id)
  assert.ok(r3.ok)
  assert.equal(third.mode(r3.main.id), 'auto')
  assert.equal(third.cm.store!.read(o.id)!.via, DEV)
})

test('앱에 이어져 있다: 새 대화·다시 열기에 기기를 넘기고, 맡은 일이 아니면 사용자가 고를 때 풀린다', () => {
  const src = readFileSync(join(process.env.INIT_CWD ?? process.cwd(), 'src/main/index.ts'), 'utf8')
  for (const re of [/chats\.mayApprove = \(device\) => remote\.mayApprove\(device\)/, /grantsChanged: \(\) => void modesChanged\(\)/, /chats\.openChatLog\(id, mac\)/, /undefined, mac \? \{ via: mac \} : undefined\)/, /holdWake: true, via \}/, /if \(mode === 'bypass' && chatId !== null\) chats\.claim\(rootOf\(chatId\)\)/]) assert.match(src, re)
})
