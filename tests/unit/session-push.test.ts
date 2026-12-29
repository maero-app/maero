import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import { WebSocket } from 'ws'
import { RemoteServer } from '../../src/main/remote/server'
import { PhoneViews, SessionPushQueue, atMac, cleanNotes, redact, summarize } from '../../src/main/remote/session-push'
import type { SessNote } from '../../src/main/remote/session-push'
import { DEFAULT_PUSH_PREFS, PushService, fileStore, memoryPrefs, prefsFile, pushRoute, vapidFromPrivate } from '../../src/main/remote/push'
import { SW_JS } from '../../src/main/remote/push-client'
import { forwardArgs, makeCall } from '../../src/main/remote/service'
import { DoneJudge } from '../../src/main/done-notify'
import type { ChatInfo, ChatStatus } from '../../src/shared/types'
import { freePort, openServer } from './helpers/port'

const EP = 'https://web.push.apple.com/QSess_token'

function info(id: string, status: ChatStatus, role: ChatInfo['role'] = 'chat', title = '논문 요약'): ChatInfo {
  return { id, agent: 'claude', profile: 'p', cwd: '', title, role, status, rulesInjected: '', commandLine: '' } as ChatInfo
}

/** 상태 변화는 판단(DoneJudge)을 거쳐 폰 줄로 들어온다 (index.ts와 같은 연결) */
const judged = (q: SessionPushQueue, report: (id: string) => string = () => '') => new DoneJudge({ view: () => null, report, emit: (e) => q.note(e), fresh: (id) => q.fresh(id), staleMs: () => 600_000 })
const PREFS = { sessionStart: false, sessionDone: true, workerDone: false, worker: true }

function harness(over: Partial<typeof PREFS> = {}) {
  const prefs = { ...PREFS, ...over }
  const failures: number[] = []
  let t = 1_000_000
  const out: SessNote[][] = []
  const timers: { fn: () => void; at: number }[] = []
  const q = new SessionPushQueue({
    prefs: () => prefs,
    failure: () => failures.push(t),
    deliver: (n) => out.push(n),
    now: () => t,
    schedule: (fn, ms) => timers.push({ fn, at: t + ms })
  })
  const advance = (ms: number) => {
    t += ms
    for (const x of timers.splice(0).sort((a, b) => a.at - b.at)) if (x.at <= t) x.fn(); else timers.push(x)
  }
  const j = judged(q, (id) => (id === 'w1' ? '## 결과\n\n**3개 파일**을 고쳤고 테스트가 통과했습니다.\n자세한 내용...' : ''))
  return { q, j, out, advance, prefs, timers, failures }
}

test('세션 알림: 기본은 완료만, 결과 첫 줄 요약을 싣는다. 사용자 중지는 알리지 않는다', () => {
  const h = harness()
  h.j.observe(info('w1', 'idle', 'chat'))
  h.j.observe(info('w1', 'running'))
  h.j.observe(info('c2', 'running'))
  h.j.observe(info('c2', 'stopped'))
  h.advance(5000)
  assert.equal(h.out.length, 0) // 시작은 기본 끔, 중지는 알리지 않음
  h.j.observe(info('w1', 'done'))
  h.advance(5000)
  assert.equal(h.out.length, 1)
  assert.deepEqual(h.out[0].map((n) => [n.chatId, n.state, n.summary]), [['w1', 'done', '3개 파일을 고쳤고 테스트가 통과했습니다.']])
})

test('세션 알림: 짧은 시간의 여러 변화는 묶고, 같은 세션은 마지막 상태만. 직전 알림 30초 안이면 미룬다', () => {
  const h = harness({ sessionStart: true })
  h.j.observe(info('a', 'running'))
  h.j.observe(info('b', 'running'))
  h.j.observe(info('a', 'done'))
  h.advance(4000)
  assert.equal(h.out.length, 1)
  assert.deepEqual(h.out[0].map((n) => n.chatId + ':' + n.state), ['a:done', 'b:start'])
  h.j.observe(info('b', 'failed'))
  h.advance(5000)
  assert.equal(h.out.length, 1) // 아직 30초 안
  h.advance(25_000)
  assert.equal(h.out.length, 2)
  assert.equal(h.out[1][0].state, 'error')
  // 같은 세션의 시작 알림은 10분에 한 번
  h.j.observe(info('a', 'running'))
  h.advance(31_000)
  assert.equal(h.out.length, 2)
})

test('세션 알림: 꺼져 있으면(원격 끔) 내보내지 않는다', () => {
  const out: SessNote[][] = []
  const q = new SessionPushQueue({ prefs: () => DEFAULT_PUSH_PREFS, deliver: (n) => out.push(n), enabled: () => false, schedule: (fn) => fn() })
  const j = judged(q)
  j.observe(info('x', 'running'))
  j.observe(info('x', 'done'))
  assert.equal(out.length, 0)
})

test('요약은 첫 줄만 짧게, 토큰·비밀번호처럼 보이는 값은 가린다', () => {
  assert.equal(summarize('```\ncode\n```\n- 끝났습니다'), '끝났습니다')
  assert.equal(summarize('a'.repeat(200)).length <= 80, true)
  assert.ok(!summarize('완료. 키 sk-ant-abcdefghijklmnop1234').includes('abcdefgh'))
  assert.ok(!redact('password: hunter2 입력').includes('hunter2'))
  assert.ok(!redact('카드 1234-5678-9012-3456').includes('9012'))
  assert.equal(summarize(''), '')
  // 폰으로 나가기 전 다시 검사: 이상한 id·상태는 버린다
  assert.deepEqual(cleanNotes([{ chatId: '../x', title: 't', state: 'done', at: 1 }, { chatId: 'ok', title: 't', state: 'boom', at: 1 }, 'x']), [])
  assert.equal(cleanNotes([{ chatId: 'ok-1', title: '가'.repeat(100), state: 'done', at: 1 }])[0].title.length, 40)
})

test('PushService.notifySession: 종류 코드만 암호화 본문, 제목·요약은 인증된 pending으로. 설정에서 끄면 off', async () => {
  const sent: { h: Record<string, string>; b?: Buffer }[] = []
  const svc = new PushService({ store: fileStore(join(mkdtempSync(join(tmpdir(), 'maero-sess-')), 's.json')), prefs: memoryPrefs(), vapid: async () => vapidFromPrivate('c3'.repeat(32)), send: async (_e, h, b) => (sent.push({ h, b }), 201), pending: () => ({ count: 0 }) })
  svc.subscribe(EP)
  assert.equal(DEFAULT_PUSH_PREFS.sessionStart, false)
  assert.equal(DEFAULT_PUSH_PREFS.sessionDone, true)
  assert.equal(await svc.notifySession([{ chatId: 'a', title: 'T', state: 'start', at: 1 }]), 'off') // 시작은 기본 끔
  assert.equal(await svc.notifySession([{ chatId: 'a', title: '논문', state: 'done', summary: '끝', at: 1 }]), 'ok')
  assert.equal(sent.length, 1)
  const p: any = await pushRoute(svc, 'GET', '/api/push/pending', null)
  assert.deepEqual(p.session.notes.map((n: SessNote) => [n.chatId, n.title, n.state, n.summary]), [['a', '논문', 'done', '끝']])
  await pushRoute(svc, 'POST', '/api/push/prefs', { sessionDone: false, sessionStart: true })
  assert.equal(await svc.notifySession([{ chatId: 'a', title: 'T', state: 'done', at: 1 }]), 'off')
  assert.equal(sent.length, 1)
})

test('서비스 워커: sess 코드면 pending의 세션 문구로 띄우고, 누르면 그 대화로 간다', async () => {
  const shown: { title: string; o: any }[] = []
  const opened: string[] = []
  const handlers: Record<string, (e: any) => void> = {}
  const sw: any = {
    addEventListener: (n: string, f: any) => (handlers[n] = f),
    registration: { showNotification: async (title: string, o: any) => void shown.push({ title, o }) },
    clients: { matchAll: async () => [], openWindow: async (u: string) => void opened.push(u), claim: async () => {} },
    skipWaiting: () => {}
  }
  const pending = { count: 1,attention: false, test: false, worker: false, life: null, session: { at: Date.now(), notes: [{ chatId: 'abc-1', title: '논문 요약', state: 'done', summary: '3개 파일 수정', at: 1 }] } }
  vm.runInNewContext(SW_JS, { self: sw, fetch: async () => ({ ok: true, json: async () => pending }), Date, encodeURIComponent, String, Array, setTimeout })
  let wait: Promise<unknown> = Promise.resolve()
  handlers.push({ data: { json: () => ({ k: 'sess' }) }, waitUntil: (p: Promise<unknown>) => (wait = p) })
  await wait
  assert.equal(shown.length, 1)
  assert.equal(shown[0].title, '논문 요약 · 완료')
  assert.equal(shown[0].o.body, '3개 파일 수정')
  assert.equal(shown[0].o.tag, 'maero-sess')
  handlers.notificationclick({ notification: { data: shown[0].o.data, close: () => {} }, waitUntil: (p: Promise<unknown>) => (wait = p) })
  await wait
  assert.deepEqual(opened, ['/?chat=abc-1'])
  // 여러 개를 묶으면 목록으로
  pending.session.notes.push({ chatId: 'b', title: '번역', state: 'error', summary: '', at: 2 })
  handlers.push({ data: { json: () => ({ k: 'sess' }) }, waitUntil: (p: Promise<unknown>) => (wait = p) })
  await wait
  assert.match(shown[1].title, /채팅 2개.*오류 1/)
  handlers.notificationclick({ notification: { data: shown[1].o.data, close: () => {} }, waitUntil: (p: Promise<unknown>) => (wait = p) })
  await wait
  assert.equal(opened[1], '/?from=sess')
})

test('서비스 워커: 기록 id를 함께 넘기고, 맥에 닿지 못한 알림은 앱이 다시 묻게 표시한다', async () => {
  const thread = 'aaaaaaaa-1111-4111-8111-111111111111'
  const shown: any[] = []
  const opened: string[] = []
  const posted: any[] = []
  const kept: any[] = []
  let wins: any[] = []
  let ok = true
  const h: Record<string, (e: any) => void> = {}
  const sw: any = {
    addEventListener: (n: string, f: any) => (h[n] = f),
    registration: { showNotification: async (_t: string, o: any) => void shown.push(o) },
    caches: { open: async () => ({ put: async (k: string, r: any) => void (k === '/__open' && kept.push(JSON.parse(r.b))), delete: async () => true }) },
    clients: { matchAll: async () => wins, openWindow: async (u: string) => void opened.push(u), claim: async () => {} },
    skipWaiting: () => {}
  }
  const pending = { session: { at: 1, notes: cleanNotes([{ chatId: 'abc-1', thread, title: '논문', state: 'done', at: 1 }, { chatId: 'x', thread: '../x', title: '', state: 'done', at: 1 }]).slice(0, 1) } }
  class Response { constructor(public b: string) {} }
  vm.runInNewContext(SW_JS, { self: sw, Response, fetch: async () => ({ ok, json: async () => pending }), Date, encodeURIComponent, String, Array, JSON, setTimeout })
  const run = async (n: string, e: any) => { let w: Promise<unknown> = Promise.resolve(); h[n]({ ...e, waitUntil: (p: Promise<unknown>) => (w = p) }); await w }
  const push = () => run('push', { data: { json: () => ({ k: 'sess' }) } })
  const tap = () => run('notificationclick', { notification: { data: shown.at(-1).data, close: () => {} } })
  await push(); await tap()
  assert.equal(opened[0], `/?chat=abc-1&thread=${thread}`)
  assert.equal(kept[0].thread, thread)
  ok = false
  await push(); await tap()
  assert.equal(opened[1], '/?from=sess&late=1')
  assert.equal(kept[1].late, 1)
  // 떠 있는 앱에는 신호로 (포커스가 거절돼도)
  wins = [{ focus: async () => { throw new Error('no') }, postMessage: (m: any) => posted.push({ ...m }) }]
  await tap()
  assert.deepEqual(posted.map(({ at, shown, ...m }) => (assert.ok(at >= shown && shown > 0), m)), [{ t: 'open-chat', id: null, thread: null, late: 1 }])
  assert.equal(cleanNotes([{ chatId: 'x', thread: '../x', title: '', state: 'done', at: 1 }])[0].thread, undefined)
})

// ── 푸시로만: 지금 보고 있는 대화만 뺀다 ──
const settled = () => new Promise<void>((r) => setImmediate(r))
/** answers: 맥이 물었을 때 폰이 답하는가. 멈춘 연결이면 답이 없다 */
function viewing(o: { answers?: boolean; mac?: (id: string) => boolean } = {}) {
  let t = 1_000_000
  const out: string[][] = []
  const unread: string[][] = []
  const skips: string[] = []
  const timers: { fn: () => void; at: number }[] = []
  const on = new Map<object, string | null>()
  const views: PhoneViews = new PhoneViews({
    now: () => t, confirmMs: 5, onView: (id) => q.markRead(id),
    ask: (n, ids) => { if (o.answers !== false) for (const [c, id] of on) if (id && ids.includes(id)) views.handle(c, [true, id, n]) }
  })
  const see = (c: object, id: string | null, visible = true) => (visible ? on.set(c, id) : on.delete(c), views.handle(c, [visible, id]))
  const q: SessionPushQueue = new SessionPushQueue({
    prefs: () => PREFS,
    deliver: (n) => out.push(n.map((x) => x.chatId)),
    watching: o.mac,
    phone: views,
    log: (r) => skips.push(r.why),
    onUnread: (ids) => unread.push(ids),
    now: () => t,
    schedule: (fn, ms) => timers.push({ fn, at: t + ms })
  })
  const advance = async (ms: number) => {
    t += ms
    for (const x of timers.splice(0)) if (x.at <= t) x.fn(); else timers.push(x)
    await settled()
  }
  const j = judged(q)
  const finish = (id: string) => (j.observe(info(id, 'running')), j.observe(info(id, 'done')))
  return { q, j, views, see, on, out, unread, skips, advance, finish }
}

test('보고 있다던 폰이 물음에 답하지 않으면 보낸다 (연결이 멈춘 채 앱을 나간 경우)', async () => {
  const h = viewing({ answers: false })
  h.see({}, 'a')
  h.finish('a')
  await h.advance(5000)
  await new Promise((r) => setTimeout(r, 30))
  assert.deepEqual(h.out, [['a']])
  assert.deepEqual(h.q.unreadIds(), ['a'])
})

test('맥 창이 앞에 있어도 자리를 비웠으면 보고 있는 것으로 치지 않는다. 안 보낸 이유를 남긴다', async () => {
  assert.equal(atMac(true, 'active'), true)
  for (const idle of ['idle', 'locked', 'unknown']) assert.equal(atMac(true, idle), false, idle)
  assert.equal(atMac(false, 'active'), false)
  let idle = 'active'
  const h = viewing({ mac: () => atMac(true, idle) })
  h.finish('a')
  await h.advance(5000)
  assert.deepEqual([h.out, h.skips], [[], ['mac-watching']])
  idle = 'idle'
  h.finish('a')
  await h.advance(5000)
  assert.deepEqual(h.out, [['a']])
  const p = viewing()
  p.see({}, 'a')
  p.finish('a')
  await p.advance(5000)
  assert.deepEqual([p.out, p.skips], [[], ['phone-watching']])
})

test('앱이 떠 있어도 다른 대화가 끝나면 보내고, 지금 열어 보고 있는 대화는 보내지 않는다', async () => {
  const h = viewing(), phone = {}
  h.see(phone, 'a')
  h.finish('a')
  h.finish('b')
  await h.advance(5000)
  assert.deepEqual(h.out, [['b']])
  assert.deepEqual(h.q.unreadIds(), ['b'])
  // 목록 화면(대화 없음)이면 모두 보낸다
  h.see(phone, null)
  h.finish('a')
  await h.advance(40_000)
  assert.deepEqual(h.out, [['b'], ['a']])
})

test('앱이 뒤로 가거나, 연결이 끊기거나, 45초 동안 소식이 없으면 보고 있던 대화도 보낸다', async () => {
  for (const leave of ['hidden', 'drop', 'old']) {
    const h = viewing(), phone = {}
    h.see(phone, 'a')
    if (leave === 'hidden') h.see(phone, null, false)
    if (leave === 'drop') (h.on.delete(phone), h.views.drop(phone))
    if (leave === 'old') (h.on.delete(phone), await h.advance(46_000))
    h.finish('a')
    await h.advance(5000)
    assert.deepEqual(h.out, [['a']], leave)
  }
})

test('보는 대화는 연결마다 기억한다: 다른 폰이 끊겨도 보고 있는 폰은 그대로', () => {
  const v = new PhoneViews(), a = {}, b = {}
  v.handle(a, [true, 'x'])
  v.handle(b, [true, 'y'])
  v.drop(b)
  assert.equal(v.watching('x'), true)
  assert.equal(v.watching('y'), false)
  v.handle(a, [true, 'z']) // 대화를 옮김
  assert.equal(v.watching('x'), false)
  for (const bad of [[], ['yes'], [true, 1], [true, '../x'], [true, 'a', 'x'], [true, 'a', 1, 1]]) assert.throws(() => v.handle(a, bad), /bad argument/)
})

test('알림을 모으는 사이에 그 대화를 열면 보내지 않고, 안 읽음도 지운다. 새 턴·닫힘도 안 읽음을 지운다', async () => {
  const h = viewing()
  h.finish('a')
  h.finish('b')
  assert.deepEqual(h.q.unreadIds(), ['a', 'b'])
  h.see({}, 'a')
  assert.deepEqual(h.unread.at(-1), ['b'])
  await h.advance(5000)
  assert.deepEqual(h.out, [['b']])
  h.j.observe(info('b', 'running'))
  assert.deepEqual(h.q.unreadIds(), [])
  h.j.observe(info('b', 'done'))
  h.q.forget('b')
  assert.deepEqual(h.q.unreadIds(), [])
})

test('작업자: 끝날 때마다는 기본 꺼짐이고 안 읽음만 남는다. 켜면 완료만 보내고 실패는 바로 알리지 않는다', () => {
  const h = harness()
  const run = (id: string, end: ChatStatus) => (h.j.observe(info(id, 'running', 'worker')), h.j.observe(info(id, end, 'worker')))
  run('w1', 'done')
  h.advance(40_000)
  assert.deepEqual(h.out, [])
  assert.deepEqual(h.q.unreadIds(), ['w1'])
  h.prefs.workerDone = true
  run('w1', 'done')
  run('w2', 'failed')
  h.advance(40_000)
  assert.deepEqual(h.out.flat().map((n) => [n.chatId, n.state, n.worker]), [['w1', 'done', true]])
  // 채팅 완료를 꺼도 작업자 설정과 섞이지 않는다
  h.prefs.sessionDone = false
  h.j.observe(info('c', 'running'))
  h.j.observe(info('c', 'done'))
  run('w1', 'done')
  h.advance(40_000)
  assert.deepEqual(h.out.at(-1)!.map((n) => n.chatId), ['w1'])
})

test('대기열의 다음 말로 바로 이어지면 앞 답의 완료는 보내지 않는다', () => {
  const h = harness()
  h.j.observe(info('a', 'running'))
  h.j.observe(info('a', 'done'))
  h.j.observe(info('a', 'running'))
  h.advance(5000)
  assert.deepEqual(h.out, [])
})

test('옛 설정 옮기기: 끈 사람은 완료도 꺼진 채, 켰거나 기본이던 사람은 완료만 켜고 작업자는 끈다', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'maero-prefs-')), 'push-prefs.json')
  for (const [old, done] of [[{ sessionDone: false, sessionStart: true }, false], [{ sessionDone: true }, true], [{}, true]] as const) {
    writeFileSync(file, JSON.stringify(old))
    const p = prefsFile(file).read()
    assert.deepEqual([p.sessionDone, p.workerDone], [done, false])
  }
})

test('서버: ui.visible은 연결별로 받고 연결이 끊기면 지운다. 안 읽음은 id만 나가고 session:notify는 폰에 보내지 않는다', async () => {
  const views = new PhoneViews()
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => 'a'.repeat(64), call: makeCall({ unreadSessions: () => ['c1'] } as any), views, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true })
  await openServer(srv)
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Authorization: 'Bearer ' + 'a'.repeat(64) } })
    await new Promise((r, j) => (ws.once('open', r), ws.once('error', j)))
    const call = (id: number, m: string, a: unknown[]) => new Promise<any>((r) => (ws.once('message', (d) => r(JSON.parse(d.toString()))), ws.send(JSON.stringify({ id, m, a }))))
    assert.deepEqual((await call(1, 'ui.visible', [true, 'c1'])).r, { ok: true })
    assert.equal(views.watching('c1'), true)
    assert.ok((await call(2, 'ui.visible', ['x'])).err)
    assert.deepEqual((await call(3, 'session.unread', [])).r, ['c1'])
    ws.terminate()
    for (let i = 0; i < 100 && views.watching('c1'); i++) await new Promise((r) => setTimeout(r, 10))
    assert.equal(views.watching('c1'), false)
  } finally {
    await srv.stop()
  }
  assert.equal(forwardArgs('session:notify', [[]]), null)
  assert.deepEqual(forwardArgs('session:unread', [['c1']]), [['c1']])
})

test('서비스 워커: 앱이 떠 있어도 푸시마다 알림을 띄우고(숨기지 않음), 누르면 떠 있는 앱에 대화 id를 보내고 캐시에도 남긴다', async () => {
  const shown: any[] = [], sent: any[] = [], stored: any[] = [], opened: string[] = []
  const handlers: Record<string, (e: any) => void> = {}
  const page = { visibilityState: 'visible', focused: true, focus: async () => {}, postMessage: (m: any) => sent.push({ ...m }) }
  const sw: any = {
    addEventListener: (n: string, f: any) => (handlers[n] = f),
    registration: { showNotification: async (title: string, o: any) => void shown.push({ title, o }) },
    clients: { matchAll: async () => [page], openWindow: async (u: string) => void opened.push(u) },
    caches: { open: async () => ({ put: async (k: string, r: { body: string }) => void stored.push([k, JSON.parse(r.body)]) }) },
    skipWaiting: () => {}
  }
  class Response { constructor(public body: string) {} }
  vm.runInNewContext(SW_JS, { self: sw, Response, fetch: async () => ({ ok: true, json: async () => ({ count: 0, session: { at: Date.now(), notes: [{ chatId: 'c-9', title: 'T', state: 'done', at: 1 }] } }) }), Date, JSON, setTimeout })
  let wait: Promise<unknown> = Promise.resolve()
  handlers.push({ data: { json: () => ({ k: 'sess' }) }, waitUntil: (p: Promise<unknown>) => (wait = p) })
  await wait
  assert.equal(shown.length, 1)
  handlers.notificationclick({ notification: { data: shown[0].o.data, close: () => {} }, waitUntil: (p: Promise<unknown>) => (wait = p) })
  await wait
  assert.deepEqual(sent.map(({ at, shown, ...m }) => (assert.ok(at >= shown && shown > 0), m)), [{ t: 'open-chat', id: 'c-9', thread: null, late: 0 }])
  assert.deepEqual(opened, [])
  assert.equal(stored.find(([k]) => k === '/__open')[1].id, 'c-9')
})

test('서비스 워커: 맥에 닿지 못해 요청이 매달려도 4초쯤 뒤에는 알림을 띄운다', async () => {
  const shown: string[] = []
  const handlers: Record<string, (e: any) => void> = {}
  const sw: any = { addEventListener: (n: string, f: any) => (handlers[n] = f), registration: { showNotification: async (t: string) => void shown.push(t) }, clients: { matchAll: async () => [] }, skipWaiting: () => {} }
  const waits: number[] = []
  vm.runInNewContext(SW_JS, { self: sw, fetch: () => new Promise(() => {}), Date, JSON, setTimeout: (f: () => void, ms: number) => (waits.push(ms), setImmediate(f)) })
  let wait: Promise<unknown> = Promise.resolve()
  handlers.push({ data: { json: () => ({ k: 'sess' }) }, waitUntil: (p: Promise<unknown>) => (wait = p) })
  await Promise.race([wait, new Promise((_, r) => setTimeout(() => r(new Error('알림이 뜨지 않음')), 1000))])
  assert.equal(shown.length, 1)
  assert.deepEqual(waits, [4000])
})
