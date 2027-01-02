import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { RemoteServer } from '../../src/main/remote/server'
import type { RemoteServerOptions } from '../../src/main/remote/server'
import { RemoteService, makeCall } from '../../src/main/remote/service'
import type { RemoteBackend } from '../../src/main/remote/service'
import { PushService, fileStore, vapidFromPrivate } from '../../src/main/remote/push'
import { WidgetTokenStore, leftPercent, oneLine, widgetSummary } from '../../src/main/remote/widget'
import type { ChatInfo, ChatLogSummary, SessionSummary, UsageSnapshot } from '../../src/shared/types'
import { GlobalLimiter } from '../../src/main/remote/auth'
import { DeviceStore, PairingCodes } from '../../src/main/remote/devices'
import { DEFAULT_REMOTE_CONFIG } from '../../src/shared/remote-config'
import { isGuardFile, guardDenyRules } from '../../src/main/guard-files'
import { localizeHttp } from '../../src/main/remote/phone-lang'
import { freePort, openServer } from './helpers/port'

const TOKEN = 'cd'.repeat(32)
const tmp = () => mkdtempSync(join(tmpdir(), 'maero-widget-'))

const chat = (o: Partial<ChatInfo>): ChatInfo => ({ id: 'x', agent: 'claude', profile: 'default', cwd: '/Users/me/secret-dir', title: 't', role: 'chat', status: 'idle', rulesInjected: 'RULES', commandLine: 'claude --secret-flag', sessionId: 'sid', ...o })
const CHATS = [
  chat({ id: 'o', role: 'orchestrator', title: '논문 정리', status: 'running' }),
  chat({ id: 'w1', parentId: 'o', title: '자료 조사', status: 'running' }),
  chat({ id: 'w2', parentId: 'o', title: '그림 만들기', status: 'idle' }),
  chat({ id: 'w3', parentId: 'o', title: '끝난 작업', status: 'done' })
]
const USAGE = {
  claude: { agent: 'claude', state: 'ok', windows: [{ id: '5h', label: '5시간', usedPercent: 30, resetsAt: null }, { id: 'wk', label: '주간', usedPercent: 62.4, resetsAt: null }, { id: 'm', label: '모델', usedPercent: 99, resetsAt: null, aside: true }], fetchedAt: 1, source: 'x' },
  codex: { agent: 'codex', state: 'unavailable', windows: [], fetchedAt: null, source: 'x' },
  gemini: { agent: 'gemini', state: 'ok', windows: [{ id: 'd', label: '일', usedPercent: 10, resetsAt: null }], limitReached: true, fetchedAt: 1, source: 'x' }
} as UsageSnapshot

test('위젯 토큰: 해시만 600 파일에 저장, 검증·폐기, 기기 토큰과 형식이 다르다', () => {
  const file = join(tmp(), 'w.json')
  const s = new WidgetTokenStore(file)
  const { info, token } = s.add('내 폰<script>')
  assert.match(token, /^w1\.[0-9a-f]{16}\.[0-9a-f]{64}$/)
  assert.equal(info.name, '내 폰script')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const raw = readFileSync(file, 'utf8')
  assert.ok(!raw.includes(token.split('.')[2]), '원문 비밀이 파일에 없다')
  assert.equal(s.verify(token), info.id)
  assert.equal(s.verify(token.replace(/.$/, (c) => (c === '0' ? '1' : '0'))), null)
  assert.equal(s.verify('d1.' + token.slice(3)), null)
  // 다시 읽어도 유효
  assert.equal(new WidgetTokenStore(file).verify(token), info.id)
  assert.equal(s.revoke(info.id), true)
  assert.equal(s.verify(token), null)
  assert.equal(new WidgetTokenStore(file).verify(token), null)
})

test('위젯 요약: 상태·건수·남은 %만, 경로·명령줄·규칙·세션 id 없음', () => {
  const sum = widgetSummary({ chats: CHATS, pendingChatIds: ['w2', 'o'], queueLength: () => 0, usage: USAGE, startedAt: 5, now: 99 })
  assert.equal(sum.orchestrator?.status, 'running')
  assert.equal(sum.workers.running, 1)
  assert.equal(sum.workers.waiting, 1)
  assert.deepEqual(sum.workers.items.map((i) => i.title), ['자료 조사', '그림 만들기'])
  assert.equal(sum.approvals.pending, 2)
  assert.equal(sum.usage.claude?.left, 38) // aside 창(99%)은 빼고 가장 많이 쓴 62.4% 기준
  assert.equal(sum.usage.gemini?.left, 0) // 한도 도달
  assert.equal(sum.usage.gemini?.limitReached, true)
  assert.equal(sum.updatedAt, 99)
  assert.equal(sum.ide.up, true)
  const j = JSON.stringify(sum)
  for (const bad of ['secret-dir', 'secret-flag', 'RULES', 'sid']) assert.ok(!j.includes(bad), bad)
  assert.equal(leftPercent(undefined), null)
  assert.equal(leftPercent({ ...USAGE.claude, state: 'error' })?.left, null)
})

function req(port: number, path: string, headers: Record<string, string> = {}, method = 'GET', body?: string): Promise<{ status: number; body: string }> {
  return new Promise((res, rej) => {
    const r = http.request({ host: '127.0.0.1', port, path, method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) } : {}) } }, (rs) => {
      let b = ''
      rs.on('data', (c) => (b += c))
      rs.on('end', () => res({ status: rs.statusCode ?? 0, body: b }))
    })
    r.on('error', rej)
    r.end(body)
  })
}

async function withWidgetServer(fn: (o: { port: number; token: string; store: WidgetTokenStore; calls: string[]; responded: string[]; locks: Set<string>; pairing: PairingCodes; global: GlobalLimiter }) => Promise<void>) {
  const port = freePort()
  const calls: string[] = []
  const responded: string[] = []
  const backend: RemoteBackend = {
    chatList: () => CHATS,
    chatHistory: () => [],
    chatSend: () => void calls.push('send'),
    chatEnqueue: () => void calls.push('enqueue'),
    chatStop: () => void calls.push('stop'),
    chatClose: () => void calls.push('close'),
    chatQueue: () => [],
    permPending: () => [],
    permRespond: (id) => void responded.push(id)
  }
  const store = new WidgetTokenStore(join(tmp(), 'w.json'))
  const push = new PushService({ store: fileStore(join(tmp(), 's.json')), vapid: async () => vapidFromPrivate('a1'.repeat(32)), send: async () => (calls.push('push'), 201), pending: () => ({ count: 0 }) })
  const locks = new Set<string>()
  const summary = (locked: boolean) => widgetSummary({ chats: CHATS, pendingChatIds: ['w2'], queueLength: () => 0, usage: USAGE, startedAt: 1, now: Date.now(), lastText: () => '비밀 답', locked })
  const pairing = new PairingCodes()
  const global = new GlobalLimiter()
  const srv = new RemoteServer({
    port,
    devices: new DeviceStore(join(tmp(), 'd.json')),
    pairing,
    global,
    token: () => TOKEN,
    call: makeCall(backend),
    push,
    permHistory: () => [],
    listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }],
    isPeerAllowed: () => true,
    widget: { tokens: store, summary, issue: (n, d) => ({ ...store.add(n, d), urls: [] }), list: () => store.list(), revoke: (id) => store.revoke(id) },
    lock: { store: { enabled: (d: string) => locks.has(d), get size() { return locks.size }, blocked: () => false, leave: () => {} } as never, gate: {} as never }
  })
  await openServer(srv)
  const { token } = store.add('테스트')
  try {
    await fn({ port, token, store, calls, responded, locks, pairing, global })
  } finally {
    await srv.stop()
  }
}

test('위젯 토큰으로는 요약만 읽고, 승인·전송·발급·구독 등 모든 쓰기는 403', async () => {
  await withWidgetServer(async ({ port, token, store, calls, responded }) => {
    const wb = { Authorization: `Bearer ${token}`, Origin: 'http://127.0.0.1:' + port }
    const ok = await req(port, '/api/widget/summary', { Authorization: `Bearer ${token}` })
    assert.equal(ok.status, 200)
    const j = JSON.parse(ok.body)
    assert.equal(j.v, 1)
    assert.equal(j.approvals.pending, 1)
    assert.ok(!ok.body.includes('secret-dir'))
    const before = store.size
    const writes: [string, string, string?][] = [
      ['POST', '/api/widget/summary'],
      ['POST', '/api/widget/tokens', '{"name":"x"}'],
      ['POST', '/api/widget/tokens/revoke', JSON.stringify({ id: store.list()[0].id })],
      ['GET', '/api/widget/tokens'],
      ['POST', '/api/push/subscribe', '{"endpoint":"https://web.push.apple.com/x"}'],
      ['POST', '/api/push/test'],
      ['POST', '/api/push/prefs', '{"crash":false}'],
      ['GET', '/api/push/pending'],
      ['POST', '/api/push/app', '{"push":null}'],
      ['GET', '/api/perms/history'],
      ['GET', '/api/status'],
      ['POST', '/api/voice'],
      ['POST', '/api/attach?chat=o', 'xx'],
      ['POST', '/api/logout'],
      ['GET', '/']
    ]
    for (const [m, p, b] of writes) {
      const r = await req(port, p, wb, m, b)
      assert.equal(r.status, 403, `${m} ${p} → ${r.status}`)
    }
    // 로그인·짝 맺기에 위젯 토큰을 넣어도 쿠키를 받지 못한다 (w1 Bearer가 붙은 요청은 위젯 경로로만 간다)
    assert.equal((await req(port, '/auth', wb, 'POST', JSON.stringify({ device: token }))).status, 403)
    assert.equal((await req(port, '/auth', { Origin: wb.Origin }, 'POST', JSON.stringify({ device: token }))).status, 401)
    assert.equal((await req(port, '/auth', { Origin: wb.Origin }, 'POST', JSON.stringify({ token }))).status, 401)
    // 쿠키 자리에 넣어도 인증되지 않는다
    assert.equal((await req(port, '/api/widget/summary', { Cookie: `ride_dev=${token}` })).status, 401)
    assert.equal(store.size, before)
    assert.deepEqual(calls, [])
    assert.deepEqual(responded, [])
  })
})

test('위젯 토큰으로 WebSocket(승인·전송 RPC)에 붙을 수 없다', async () => {
  await withWidgetServer(async ({ port, token, calls, responded }) => {
    const code = await new Promise<number>((res) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Authorization: `Bearer ${token}` } })
      ws.on('open', () => {
        ws.send(JSON.stringify({ id: 1, m: 'perm.respond', a: ['p1', 'once'] }))
        res(101)
      })
      ws.on('unexpected-response', (_q, r) => res(r.statusCode ?? 0))
      ws.on('error', () => res(-1))
    })
    assert.equal(code, 403)
    assert.deepEqual(calls, [])
    assert.deepEqual(responded, [])
  })
})

test('틀리거나 폐기된 위젯 토큰은 401, 기기 인증으로 발급·폐기한다', async () => {
  await withWidgetServer(async ({ port, token, store }) => {
    assert.equal((await req(port, '/api/widget/summary', { Authorization: `Bearer w1.${'0'.repeat(16)}.${'0'.repeat(64)}` })).status, 401)
    const dev = { Authorization: `Bearer ${TOKEN}`, Origin: 'http://127.0.0.1:' + port }
    // 기기 인증: 요약 보기·목록·발급 (POST는 Origin 필수)
    assert.equal((await req(port, '/api/widget/summary', { Authorization: `Bearer ${TOKEN}` })).status, 200)
    assert.equal((await req(port, '/api/widget/tokens', { Authorization: `Bearer ${TOKEN}` }, 'POST', '{"name":"a"}')).status, 403)
    const iss = await req(port, '/api/widget/tokens', dev, 'POST', '{"name":"새 위젯"}')
    assert.equal(iss.status, 200)
    const t2 = JSON.parse(iss.body).token
    assert.equal((await req(port, '/api/widget/summary', { Authorization: `Bearer ${t2}` })).status, 200)
    const id = store.list().find((x) => store.verify(token) === x.id)!.id
    const rv = await req(port, '/api/widget/tokens/revoke', dev, 'POST', JSON.stringify({ id }))
    assert.equal(JSON.parse(rv.body).ok, true)
    assert.equal((await req(port, '/api/widget/summary', { Authorization: `Bearer ${token}` })).status, 401)
    assert.equal((await req(port, '/api/widget/summary', { Authorization: `Bearer ${t2}` })).status, 200)
  })
})

const DEAD = { Authorization: `Bearer w1.${'0'.repeat(16)}.${'0'.repeat(64)}` }
const wsStatus = (port: number, auth: string): Promise<number> =>
  new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Authorization: auth } })
    ws.on('open', () => (ws.close(), res(101)))
    ws.on('unexpected-response', (_q, r) => (r.resume(), res(r.statusCode ?? 0)))
    ws.on('error', () => {})
  })

test('무효가 된 위젯이 계속 물어도 위젯 경로만 막히고, 같은 IP의 짝 맺기·로그인·WebSocket은 된다', async () => {
  await withWidgetServer(async ({ port, token, pairing, global }) => {
    const seen: number[] = []
    for (let i = 0; i < 40; i++) seen.push((await req(port, '/api/widget/summary', DEAD)).status)
    assert.deepEqual(seen.slice(0, 6), [401, 401, 401, 401, 401, 429], '위젯 경로 자체의 제한은 남는다')
    assert.equal((await req(port, '/api/widget/summary', { Authorization: `Bearer ${token}` })).status, 429)
    assert.equal(global.blocked(), 0, '전체 잠금에도 세지 않는다')
    assert.equal((await req(port, '/api/status', { Authorization: `Bearer ${TOKEN}` })).status, 200)
    assert.equal(await wsStatus(port, `Bearer ${TOKEN}`), 101)
    assert.equal((await req(port, '/auth', {}, 'POST', JSON.stringify({ token: 'x' }))).status, 401)
    assert.equal((await req(port, '/pair', {}, 'POST', JSON.stringify({ code: pairing.create().code, name: '폰' }))).status, 200)
    // 다시 짝을 맺었으면 새 위젯 토큰은 남은 제한을 기다리지 않는다
    assert.equal((await req(port, '/api/widget/summary', { Authorization: `Bearer ${token}` })).status, 200)
  })
})

test('짝 코드 추측은 위젯 요청을 섞어도 다섯 번에 막히고, 막힌 IP는 위젯 경로에서도 아무것도 못 얻는다', async () => {
  for (const mix of [null, 'dead', 'live'] as const) {
    await withWidgetServer(async ({ port, token, pairing }) => {
      const { code } = pairing.create()
      const live = { Authorization: `Bearer ${token}` }
      const seen: number[] = []
      for (let i = 0; i < 6; i++) {
        if (mix) await req(port, '/api/widget/summary', mix === 'dead' ? DEAD : live)
        seen.push((await req(port, '/pair', {}, 'POST', JSON.stringify({ code: 'AAAAAAAAAAAA' }))).status)
      }
      assert.deepEqual(seen, [401, 401, 401, 401, 401, 429], String(mix))
      assert.equal((await req(port, '/pair', {}, 'POST', JSON.stringify({ code }))).status, 429)
      assert.equal(await wsStatus(port, `Bearer ${TOKEN}`), 429)
      const [a, b] = [await req(port, '/api/widget/summary', live), await req(port, '/api/widget/summary', DEAD)]
      assert.deepEqual([a.status, b.status], [429, 429], '맞는 토큰과 틀린 토큰의 답이 같다')
      assert.equal(a.body, b.body)
    })
  }
})

test('w1 머리글을 붙인 짝 맺기·로그인은 코드를 보지 않고 거절하고, 기기 토큰 추측은 위젯 요청과 섞어도 막힌다', async () => {
  await withWidgetServer(async ({ port, token, pairing }) => {
    const { code } = pairing.create()
    const live = { Authorization: `Bearer ${token}` }
    assert.equal((await req(port, '/pair', DEAD, 'POST', JSON.stringify({ code }))).status, 401)
    assert.equal((await req(port, '/pair', live, 'POST', JSON.stringify({ code }))).status, 403)
    assert.equal((await req(port, '/auth', live, 'POST', JSON.stringify({ token: TOKEN }))).status, 403)
    assert.ok(pairing.active(), '맞는 코드였어도 쓰이지 않는다')
    const guess = { Authorization: `Bearer d1.${'0'.repeat(16)}.${'0'.repeat(64)}` }
    const seen: number[] = []
    for (let i = 0; i < 6; i++) {
      await req(port, '/api/widget/summary', live)
      seen.push((await req(port, '/api/status', guess)).status)
    }
    assert.deepEqual(seen, [401, 401, 401, 401, 401, 429])
  })
})

// ── 아이폰 앱 위젯: 대화 상대 목록과 앱 잠금 ──

const LOGS = [
  { id: 'log-fav', agent: 'gemini', profile: 'default', title: '여름 여행', favorite: true, createdAt: 1, updatedAt: 10, count: 2, lastText: '**항공권**은 [여기](https://example.com)에 있어요', lastRole: 'assistant', resumable: true },
  { id: 'log-user', agent: 'codex', profile: 'default', title: '내가 마지막', createdAt: 1, updatedAt: 90, count: 1, lastText: '내가 쓴 글', lastRole: 'user', resumable: true }
] as unknown as ChatLogSummary[]
const SESSIONS = [
  { id: 'thread-o', title: '옛 제목', createdAt: 1, updatedAt: 50, status: 'ended', pinned: true, cwd: '/Users/me/secret-dir', agent: 'claude', profile: 'default', workerCount: 3, openWorkerCount: 0, lastMessage: '옛 답', lastMessageRole: 'assistant', restorable: true },
  { id: 'gone', title: '못 여는 것', createdAt: 1, updatedAt: 60, status: 'ended', pinned: false, cwd: '/', agent: 'claude', profile: 'default', workerCount: 0, openWorkerCount: 0, lastMessage: '', lastMessageRole: 'user', restorable: false }
] as unknown as SessionSummary[]
const withPeers = (locked: boolean) =>
  widgetSummary({ chats: CHATS.map((c) => (c.id === 'o' ? { ...c, thread: 'thread-o' } : c)), pendingChatIds: ['w2', undefined], queueLength: () => 0, usage: USAGE, startedAt: 1, now: 9, logs: LOGS, sessions: SESSIONS, lastText: (id) => (id === 'o' ? '표를 다 만들었어요.\n\n```js\nsecret()\n```' : ''), locked })

test('위젯 상대: 열린 대화와 기록을 하나로 합치고, 즐겨찾기가 먼저, 작업자와 못 여는 기록은 뺀다', () => {
  const { peers, running, usage } = withPeers(false)
  assert.deepEqual(peers.map((p) => p.id), ['thread-o', 'log-fav', 'log-user'])
  const [o, fav, user] = peers
  assert.deepEqual([o.kind, o.title, o.last, o.running, o.approvals, o.favorite], ['orchestrator', '논문 정리', '표를 다 만들었어요.', 2, 1, true])
  assert.deepEqual([fav.kind, fav.agent, fav.last, fav.status], ['chat', 'gemini', '항공권은 여기에 있어요', 'idle'])
  assert.equal(user.last, undefined, '내가 쓴 글은 답이 아니다')
  assert.equal(running, 2)
  assert.deepEqual(Object.keys(usage).sort(), ['claude', 'codex', 'gemini'])
})

test('앱 잠금이면 제목과 답이 하나도 나가지 않고 상태와 건수는 남는다', () => {
  const s = withPeers(true)
  assert.equal(s.locked, true)
  const j = JSON.stringify(s)
  for (const t of ['논문 정리', '옛 제목', '여름 여행', '내가 마지막', '자료 조사', '그림 만들기', '표를', '옛 답', '항공권', 'secret']) assert.ok(!j.includes(t), t)
  assert.deepEqual(s.peers.map((p) => [p.id, p.running, p.approvals]), [['thread-o', 2, 1], ['log-fav', 0, 0], ['log-user', 0, 0]])
  assert.equal(s.approvals.pending, withPeers(false).approvals.pending)
})

test('답 한 줄: 코드·마크다운·줄바꿈·방향 바꾸는 글자를 빼고 120자로 자른다', () => {
  assert.equal(oneLine('# 제목\n\n- **하나**\n- `둘`\u202e'), '제목 하나 둘')
  assert.equal(oneLine('```\n끝나지 않은 코드'), '')
  assert.ok(oneLine('가'.repeat(500)).length <= 121)
})

test('앱 잠금은 폰마다 따로: 잠근 폰의 위젯만 가리고, 어느 폰인지 모르는 토큰은 한 대라도 잠그면 가린다', async () => {
  await withWidgetServer(async ({ port, token, store, locks }) => {
    const a = store.add('폰 A', 'dev-a')
    const b = store.add('폰 B', 'dev-b')
    const get = async (t: string) => JSON.parse((await req(port, '/api/widget/summary', { Authorization: `Bearer ${t}` })).body)
    assert.deepEqual([(await get(a.token)).locked, (await get(b.token)).locked, (await get(token)).locked], [false, false, false])
    locks.add('dev-a')
    assert.deepEqual([(await get(a.token)).locked, (await get(b.token)).locked, (await get(token)).locked], [true, false, true])
    assert.ok(!JSON.stringify(await get(a.token)).includes('비밀 답'))
    assert.ok(JSON.stringify(await get(b.token)).includes('비밀 답'))
    // 기기 번호는 목록에도 발급 결과에도 나오지 않는다
    assert.ok(!JSON.stringify([store.list(), a.info]).includes('dev-a'))
    // 기기를 해지하면 그 폰의 위젯만 끊긴다
    store.revokeDevice('dev-a')
    assert.equal(store.verify(a.token), null)
    assert.equal(store.verify(b.token), b.info.id)
    assert.ok(store.verify(token))
  })
})

// ── 공개판의 연결: 서비스·보호 목록·언어·애플 푸시 ──

test('서비스: 기기로 발급한 토큰은 기기 해지·상한 초과·토큰 재발급 때 폐기되고, 파일은 600이며 에이전트가 읽지 못한다', async () => {
  const dir = tmp()
  const devices = new DeviceStore(join(dir, 'remote-devices.json'))
  const mem: { v: string | null } = { v: null }
  const backend = { chatList: () => CHATS, permPending: () => [] } as unknown as RemoteBackend
  const service = (b: RemoteBackend) => new RemoteService(b, { read: async () => mem.v, write: async (t) => void (mem.v = t) }, freePort(), { dataDir: dir, devices })
  // 실제 네트워크 주소를 열지 않고, 서비스가 서버에 넘기는 연결만 부른다
  const wired = (s: RemoteService) => (s as any).makeServer(DEFAULT_REMOTE_CONFIG).o as RemoteServerOptions
  assert.equal(wired(service(backend)).widget, undefined, '요약을 만들 수 없으면 경로도 없다')

  const svc = service({ ...backend, widgetSummary: (locked) => widgetSummary({ chats: CHATS, pendingChatIds: [], queueLength: () => 0, usage: USAGE, startedAt: 1, now: 2, locked }) })
  const o = wired(svc)
  const w = o.widget!
  assert.equal(w.summary(true).locked, true)
  const [a, b] = [devices.add('폰 A', '100.64.0.1').device, devices.add('폰 B', '100.64.0.1').device]
  const [wa, wb, shared] = [w.issue('iPhone', a.id).token, w.issue('iPhone', b.id).token, w.issue('iPhone').token]
  const live = () => [wa, wb, shared].map((t) => !!w.tokens.verify(t))
  const file = join(dir, 'remote-widget-tokens.json')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.ok(!existsSync(file + '.tmp'))
  assert.deepEqual(live(), [true, true, true])
  assert.equal(svc.revokeDevice(a.id), true)
  assert.deepEqual(live(), [false, true, true])
  // 기기 수 상한(20대)을 넘어 밀려난 폰의 위젯도 다음 짝 맺기에서 끊긴다
  devices.revoke(b.id)
  o.onPaired!(devices.add('폰 C', '100.64.0.1').device)
  assert.deepEqual(live(), [false, false, true])
  await svc.regenerate()
  assert.deepEqual(live(), [false, false, false])
  assert.equal(new WidgetTokenStore(file).size, 0, '다시 켜도 폐기된 채다')

  for (const f of ['remote-widget-tokens.json', 'remote-widget-tokens.json.tmp']) assert.ok(isGuardFile(join(TMP_HOME, f)), f)
  for (const t of ['Read', 'Edit']) assert.ok(guardDenyRules().includes(`${t}(/${join(TMP_HOME, 'remote-widget-tokens.json')})`), t)
})

test('폰 언어가 영어면 요약에서 코드가 붙인 이름만 옮기고 사용자가 정한 제목은 그대로다', () => {
  const sum = widgetSummary({ chats: [chat({ id: 'o', role: 'orchestrator', title: '오케스트레이터' }), chat({ id: 'w', parentId: 'o', title: '', status: 'running' }), chat({ id: 'c', title: '논문 정리' })], pendingChatIds: [], queueLength: () => 0, usage: null, startedAt: 1, now: 2 })
  const en = localizeHttp('en', '/api/widget/summary', sum) as typeof sum
  assert.equal(en.orchestrator?.title, 'Orchestrator')
  assert.equal(en.workers.items[0].title, 'Worker')
  assert.deepEqual(en.peers.map((p) => p.title).sort(), ['Orchestrator', '논문 정리'].sort())
  assert.equal(localizeHttp('ko', '/api/widget/summary', sum), sum)
})

test('푸시를 붙이지 않은 서버: 아이폰 앱의 등록 요청은 404로 거절하고 아무것도 저장하거나 보내지 않는다', async () => {
  await withWidgetServer(async ({ port, calls }) => {
    const body = JSON.stringify({ bundle: 'com.example.app', env: 'production', iphone: true, push: 'ab'.repeat(32), widget: 'cd'.repeat(32) })
    const r = await req(port, '/api/push/app', { Authorization: `Bearer ${TOKEN}`, Origin: 'http://127.0.0.1:' + port }, 'POST', body)
    assert.equal(r.status, 404)
    assert.ok(!('on' in JSON.parse(r.body)))
    assert.deepEqual(calls, [])
    // 거절한 뒤에도 접속과 위젯은 그대로다
    assert.equal((await req(port, '/api/widget/summary', { Authorization: `Bearer ${TOKEN}` })).status, 200)
  })
})
