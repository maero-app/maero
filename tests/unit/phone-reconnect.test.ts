// 폰 웹앱: 앱 복귀 때 다시 붙기(경쟁·죽은 연결·멈춘 시도·띠 숨김)와 진행 표시 하나만 보이기.
// /app.js에서 해당 부분을 잘라 가짜 시계·가짜 WebSocket·가짜 DOM으로 실제 코드를 돌린다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ASSETS } from '../../src/main/remote/mobile-ui'

const APP = String(ASSETS['/app.js'].body)
const CSS = String(ASSETS['/app.css'].body)
const cut = (a: string, b: string): string => {
  const i = APP.indexOf(a)
  const j = APP.indexOf(b, i)
  assert.ok(i >= 0 && j > i, `잘라 낼 곳을 찾지 못함: ${a}`)
  return APP.slice(i, j)
}

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

class Node {
  hidden = false
  className = ''
  value = ''
  children: Node[] = []
  own = ''
  rect = { top: 0, bottom: 0, height: 0 }
  onclick: (() => void) | null = null
  constructor(cls = '', text = '') { this.className = cls; this.own = text }
  get textContent(): string { return this.own + this.children.map((c) => c.textContent).join('') }
  set textContent(v: string) { this.own = v; this.children = [] }
  appendChild(n: Node): Node { this.children.push(n); return n }
  setAttribute(): void {}
  getBoundingClientRect(): Any { return this.rect }
  all(): Node[] { return this.children.flatMap((c) => [c, ...c.all()]) }
  querySelectorAll(sel: string): Node[] {
    const alts = sel.split(',').map((s) => s.trim().split('.').filter(Boolean))
    return this.all().filter((n) => alts.some((need) => need.every((c) => n.className.split(' ').includes(c))))
  }
  querySelector(sel: string): Node | null { return this.querySelectorAll(sel)[0] ?? null }
  classes: Record<string, boolean> = {}
  classList = { toggle: (c: string, v: boolean): void => { this.classes[c] = v }, contains: (c: string): boolean => !!this.classes[c] }
}
const el = (_t: string, c?: string, x?: string): Node => new Node(c, x)

const flush = (): Promise<void> => new Promise((r) => setImmediate(r))

interface Opt { openMs?: (n: number) => number | null; reply?: (n: number) => number | null; statusMs?: () => number | null; status?: () => number; auth?: () => Promise<unknown>; talking?: () => boolean }
function phone(o: Opt = {}) {
  let now = 1_000_000
  let seq = 0
  const timers = new Map<number, { at: number; fn: () => void; every?: number }>()
  const later = (fn: () => void, ms = 0): number => { timers.set(++seq, { at: now + ms, fn }); return seq }
  const every = (fn: () => void, ms: number): number => { timers.set(++seq, { at: now + ms, fn, every: ms }); return seq }
  const clear = (id: number): void => { timers.delete(id) }
  const socks: WS[] = []
  class WS {
    readyState = 0
    n: number
    at = now
    killedOpen = false
    dead = false
    onopen: Any = null
    onclose: Any = null
    onmessage: Any = null
    constructor() {
      socks.push(this)
      this.n = socks.length
      const ms = o.openMs ? o.openMs(this.n) : 200
      if (ms !== null) later(() => { if (this.readyState === 0) { this.readyState = 1; this.onopen?.() } }, ms)
    }
    send(raw: string): void {
      const id = JSON.parse(raw).id
      const ms = o.reply ? o.reply(this.n) : 50
      if (ms !== null) later(() => { if (this.readyState === 1 && !this.dead) this.onmessage?.({ data: JSON.stringify({ id, r: [] }) }) }, ms)
    }
    close(): void {
      if (this.readyState === 1) this.killedOpen = true
      this.readyState = 3
      const f = this.onclose
      if (f) later(() => f())
    }
    drop(): void { this.readyState = 3; this.onclose?.() }
  }
  const nodes: Record<string, Node> = { '#net': new Node(), '#app': new Node(), '#input': new Node(), '#send': new Node() }
  nodes['#net'].hidden = true
  const on: Record<string, ((e?: unknown) => void)[]> = {}
  const listen = (t: string, f: () => void): void => { (on[t] ??= []).push(f) }
  const doc = { hidden: false, querySelector: () => null, addEventListener: listen }
  const win: Any = { addEventListener: listen, RideLock: { refresh: () => Promise.resolve() } }
  if (o.talking) win.RideConversation = { active: o.talking }
  const session = new Map<string, string>()
  const count = { reloads: 0, events: 0, saved: 0 }
  const st: Any = { conn: 'connecting', retry: 0, pend: {}, ws: null, seq: 0, vanished: [], tab: 'list' }
  const logins: string[] = []
  const toasts: string[] = []
  const bands: string[] = []
  const updates: string[] = []
  const body = cut('  // ── 연결 상태 ──', '  // 목록 갱신. 사라진')
  const args: Record<string, unknown> = {
    st, WebSocket: WS, document: doc, window: win, location: { protocol: 'https:', host: 'x', reload() { count.reloads++ } }, RideConversation: win.RideConversation,
    $: (s: string) => nodes[s], el, ic: () => new Node('icw'), toast: (t: string) => toasts.push(t),
    updateSend: () => updates.push(st.conn), refreshAll() {}, sendMetrics() {}, onEvent() { count.events++ }, setPerms() {}, loadHistory() {}, altUrls: () => [], goAlt() {}, saveDrafts() { count.saved++ }, drawProg() {},
    savedDev: () => (o.auth ? 'dev' : ''), authDev: () => o.auth!(), showLogin: (m: string) => { logins.push(m); nodes['#app'].hidden = true }, att: null,
    sessionStorage: { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v) },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: () => new Promise((res) => { const ms = o.statusMs ? o.statusMs() : 50; if (ms !== null) later(() => res({ ok: true, status: o.status ? o.status() : 200, json: () => Promise.resolve({}) }), ms) }),
    setTimeout: later, setInterval: every, clearTimeout: clear, clearInterval: clear,
    Date: { now: () => now }
  }
  const api: Any = new Function(...Object.keys(args), body + '\n;return { connect: connect, rpc: rpc, setConn: setConn }')(...Object.values(args))
  const go = async (ms: number): Promise<void> => {
    const end = now + ms
    await flush()
    for (;;) {
      let next: [number, { at: number; fn: () => void; every?: number }] | null = null
      for (const t of timers) if (t[1].at <= end && (!next || t[1].at < next[1].at)) next = t
      if (!next) break
      now = Math.max(now, next[1].at)
      if (next[1].every) next[1].at = now + next[1].every
      else timers.delete(next[0])
      next[1].fn()
      await flush()
      const net = nodes['#net']
      const b = net.hidden ? '' : net.textContent
      if (bands[bands.length - 1] !== b) bands.push(b)
    }
    now = end
  }
  const fire = (t: string): void => (on[t] ?? []).forEach((f) => f({ type: t }))
  return {
    st, api, socks, count, session, logins, toasts, updates, bands, net: nodes['#net'], input: nodes['#input'], go,
    now: () => now,
    leave: () => { doc.hidden = true; fire('visibilitychange') },
    back: () => { doc.hidden = false; fire('visibilitychange'); fire('pageshow') },
    /** 앱이 얼어 있던 시간: 타이머는 돌지 않고 시계만 간다 */
    freeze: (ms: number) => { now += ms },
    start: async () => { api.connect(); await go(1000); assert.equal(st.conn, 'on'); bands.length = 0 }
  }
}

for (const [name, statusMs, openMs] of [['status가 새 연결보다 늦을 때', 300, 200], ['status가 새 연결보다 빠를 때', 300, 1500], ['status가 아주 늦을 때', 5000, 200]] as const) {
  test(`복귀 경쟁: ${name} 옛 연결의 재시도가 새 연결을 끊지 않는다`, async () => {
    const p = phone({ statusMs: () => statusMs, openMs: () => openMs })
    p.api.connect(); await p.go(2000)
    p.leave(); p.freeze(60_000)
    p.socks[0].drop() // iOS가 끊어 둔 연결의 onclose가 복귀 직후 온다
    p.back()
    await p.go(15_000)
    assert.equal(p.socks.length, 2, '새 연결은 한 번만')
    assert.equal(p.socks[1].killedOpen, false)
    assert.equal(p.st.conn, 'on')
  })
}

test('옛 연결의 인증 재발급이 늦게 끝나거나 실패해도 새 연결과 화면을 건드리지 않는다', async () => {
  let fail: (e: Error) => void = () => {}
  let code = 200
  const p = phone({ status: () => code, auth: () => new Promise((_, rej) => { fail = rej }) })
  await p.start()
  code = 401
  p.socks[0].drop()
  await p.go(100) // 401을 받고 인증 재발급을 기다리는 중
  p.leave(); p.back()
  await p.go(1000)
  assert.equal(p.st.conn, 'on')
  fail(new Error('해지됨'))
  await p.go(20_000)
  assert.deepEqual(p.logins, [])
  assert.equal(p.socks.length, 2)
})

test('현재 연결의 인증 실패는 로그인 화면으로 가고 더 시도하지 않는다', async () => {
  const p = phone({ status: () => 401 })
  await p.start()
  p.socks[0].drop()
  await p.go(60_000)
  assert.equal(p.logins.length, 1)
  // 바로 다시 붙어 보는 한 번뿐이고, 그것도 버린다
  assert.equal(p.socks.length, 2)
  assert.equal(p.socks[1].readyState, 3)
})

test('죽은 연결: 돌아온 직후에는 1초 안에 새로 붙고 띠는 뜨지 않는다. 평소 확인은 20초를 지킨다', async () => {
  const p = phone()
  await p.start()
  p.leave(); p.freeze(60_000); p.socks[0].dead = true; p.back()
  await p.go(800)
  assert.equal(p.socks.length, 2)
  assert.equal(p.st.conn, 'on')
  assert.deepEqual(p.bands.filter(Boolean), [])

  const q = phone()
  await q.start()
  q.socks[0].dead = true
  await q.go(29_000 + 19_000) // 30초 주기 확인 시작 뒤 19초
  assert.equal(q.socks.length, 1)
  await q.go(5000)
  assert.equal(q.socks.length, 2)
})

test('느린 회선: 짧은 확인으로 끊는 것은 한 번뿐이고, 제때 답한 뒤에야 다시 쓴다', async () => {
  let slow = true
  const p = phone({ reply: () => (slow ? 6000 : 50) })
  await p.start()
  for (let i = 0; i < 4; i++) { p.leave(); p.back(); await p.go(10_000) }
  assert.equal(p.socks.length, 2)
  slow = false
  p.leave(); p.back(); await p.go(1000)
  p.leave(); p.socks[1].dead = true; p.back(); await p.go(4000)
  assert.equal(p.socks.length, 3)
})

test('나가기 전 확인이 남아 있어도 복귀 때 멀쩡한 연결을 먼저 버리지 않는다: 나란히 연 쪽이 안 열리면 옛 연결을 그대로 쓴다', async () => {
  const p = phone({ reply: () => 1500, openMs: (n) => (n === 1 ? 200 : null) })
  await p.start()
  await p.go(29_500) // 주기 확인이 막 시작됨
  p.leave(); p.freeze(600_000); p.back()
  await p.go(20_000)
  assert.equal(p.socks[0].readyState, 1)
  assert.equal(p.st.ws, p.socks[0])
  assert.equal(p.st.conn, 'on')
  assert.ok(p.socks.slice(1).every((s) => s.readyState === 3), '나란히 연 것은 닫는다')
})

test('멈춘 연결 시도: 한 번에 둘까지만 열고, 되풀이할수록 간격을 늘린다', async () => {
  const p = phone({ openMs: () => null, statusMs: () => null })
  p.api.connect()
  let most = 0
  for (let i = 0; i < 260; i++) { await p.go(500); most = Math.max(most, p.socks.filter((s) => s.readyState === 0).length) }
  assert.equal(most, 2)
  const n = (a: number, b: number): number => p.socks.filter((s) => s.at - p.socks[0].at >= a && s.at - p.socks[0].at < b).length
  assert.ok(n(0, 30_000) <= 5, String(n(0, 30_000)))
  assert.ok(n(70_000, 130_000) <= 5, String(n(70_000, 130_000)))
})

test('느리지만 붙는 회선(12초)은 나란히 연 두 번째에서 15초 안에 붙고 그대로 있다. 확인 요청이 멈춰도 같다', async () => {
  const p = phone({ openMs: () => 12_000, statusMs: () => null })
  p.api.connect()
  await p.go(15_000)
  assert.equal(p.st.conn, 'on')
  const n = p.socks.length
  await p.go(45_000)
  assert.equal(p.socks.length, n)
  assert.equal(p.st.conn, 'on')
})

test('끊김을 통보받으면 확인 요청의 답을 기다리지 않고 바로 다시 붙는다', async () => {
  const p = phone({ statusMs: () => 5000 })
  await p.start()
  p.socks[0].drop()
  await p.go(400)
  assert.equal(p.st.conn, 'on')
})

test('나란히 연 동안에도 이벤트는 쓰는 연결에서만 받아 한 번만 그린다', async () => {
  const p = phone({ reply: () => 6000 })
  await p.start()
  const say = (i: number): void => p.socks[i].onmessage?.({ data: JSON.stringify({ e: 'chat:event', a: [] }) })
  p.leave(); p.back(); await p.go(400)
  assert.equal(p.socks.length, 2)
  say(0); say(1) // 아직 옛 연결을 쓴다
  assert.equal(p.count.events, 1)
  await p.go(400) // 새 연결이 열려 옮겼다
  assert.equal(p.st.ws, p.socks[1])
  say(0); say(1)
  assert.equal(p.count.events, 2)
})

test('음성 대화 중에는 답이 늦어도 짧은 확인으로 연결을 옮기지 않는다', async () => {
  const p = phone({ reply: () => 6000, talking: () => true })
  await p.start()
  p.leave(); p.back(); await p.go(10_000)
  assert.equal(p.socks.length, 1)
  assert.equal(p.st.conn, 'on')
})

test('HTTP는 되는데 새 연결이 거듭 멈추면 쓰던 글을 저장하고 한 번만 새로고침한다', async () => {
  let stuck = false
  const p = phone({ openMs: () => (stuck ? null : 200) })
  await p.start()
  stuck = true
  p.socks[0].drop()
  await p.go(15_000)
  assert.equal(p.count.reloads, 1)
  assert.ok(p.count.saved > 0)
  await p.go(300_000)
  assert.equal(p.count.reloads, 1, '되풀이하지 않는다')
  // HTTP도 안 되면(맥이 꺼짐) 새로고침하지 않는다
  let off = false
  const q = phone({ openMs: () => (off ? null : 200), statusMs: () => (off ? null : 50) })
  await q.start()
  off = true
  q.socks[0].drop()
  await q.go(120_000)
  assert.equal(q.count.reloads, 0)
})

test('나가기 전에 멈춘 연결 시도는 돌아오면 바로 새로 한다', async () => {
  const p = phone({ openMs: (n) => (n === 1 ? null : 200) })
  p.api.connect()
  p.leave(); p.freeze(5000); p.back()
  await p.go(500)
  assert.equal(p.socks.length, 2)
  assert.equal(p.st.conn, 'on')
})

test('짧은 끊김은 띠도 "다시 연결됐어요"도 없고, 보내기 상태는 즉시 바뀐다', async () => {
  const p = phone({ openMs: () => 300 })
  await p.start()
  p.updates.length = 0
  p.socks[0].drop()
  assert.equal(p.updates[0], 'off')
  await p.go(10_000)
  assert.equal(p.updates[p.updates.length - 1], 'on')
  assert.deepEqual(p.bands.filter(Boolean), [])
})

test('2초 넘게 끊기면 띠와 "지금 연결"이 뜨고, 붙으면 "다시 연결됐어요"가 잠깐 뜬다', async () => {
  let ok = true
  const p = phone({ openMs: () => (ok ? 200 : null) })
  await p.start()
  ok = false
  p.socks[0].drop()
  await p.go(1900)
  assert.equal(p.net.hidden, true)
  await p.go(300)
  assert.equal(p.net.hidden, false)
  assert.match(p.net.textContent, /연결이 끊겼어요.*지금 연결/)
  ok = true
  p.net.children.find((c) => c.textContent === '지금 연결')!.onclick!()
  await p.go(500)
  assert.equal(p.net.textContent, '다시 연결됐어요')
  await p.go(2000)
  assert.equal(p.net.hidden, true)
})

test('숨어 있던 시간은 2초에 넣지 않는다', async () => {
  const p = phone({ openMs: () => 800 })
  p.api.connect(); await p.go(1000); p.bands.length = 0
  p.leave(); p.socks[0].drop(); await p.go(500); p.freeze(60_000); p.back()
  await p.go(5000)
  assert.equal(p.st.conn, 'on')
  assert.deepEqual(p.bands.filter(Boolean), [])
})

test('새 연결로 갈아탈 때 답을 기다리던 요청은 실패로 돌아온다 (보내던 글을 되돌릴 수 있게)', async () => {
  const p = phone({ reply: () => null })
  await p.start()
  const r = p.api.rpc('chat.send', ['a', '글']).then(() => 'ok', (e: Error) => e.message)
  p.api.connect()
  assert.equal(await r, '연결이 끊겼어요')
})

/** 보내기 부분만 떼어 돌린다. ls는 새로고침 뒤에도 남는 저장소 */
function sender(ls = new Map<string, string>()) {
  const input = new Node()
  const form: Any = {}
  const calls: { m: string; a: Any[]; res: (v?: unknown) => void; rej: (e: Error) => void }[] = []
  const nop = (): void => {}
  const drafts: string[] = []
  let kept = ''
  const st: Any = { sel: 'a', draftOf: 'a', conn: 'on', mode: '' }
  const win: Any = {}
  new Function('window', String(ASSETS['/slash.js'].body))(win)
  const api: Any = new Function('RideSlash', 'slash', '$', 'st', 'att', 'toast', 'chatInfo', 'growInput', 'updateSend', 'rpc', 'genOn', 'updateHead', 'keepDraft', 'setBig', 'addDraft', 'sent', 'syncProg', 'lateImage', 'renderMsgs', 'localStorage', 'crypto',
    cut("  $('#composer').onsubmit = function", '  function endSession()') + '\n;return { flushOut: flushOut, outbox: outbox }')(
    win.RideSlash, null, (s: string) => (s === '#input' ? input : form), st, null, nop, () => ({ status: 'idle' }), nop, nop,
    (m: string, a: Any[]) => new Promise((res, rej) => { calls.push({ m, a, res, rej }) }), () => false, nop, (_id: string, t: string) => { kept = t }, nop, (_id: string, t: string) => drafts.push(t), nop, nop, nop, nop,
    { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k) }, globalThis.crypto)
  return { input, st, calls, ls, api, drafts, kept: () => kept, send: (t: string) => { input.value = t; form.onsubmit({ preventDefault: nop }) } }
}
const lost = (): Error => Object.assign(new Error('연결이 끊겼어요'), { code: 'net' })

test('맥이 거절한 글은 그 사이 새로 쓴 글과 함께 입력창에 남는다', async () => {
  for (const [typed, want] of [['', '보낸 글'], ['새로 쓰던 글', '보낸 글\n새로 쓰던 글']]) {
    const s = sender()
    s.send('보낸 글')
    assert.equal(s.input.value, '')
    assert.equal(s.kept(), '', '보내면 저장해 둔 글도 지운다')
    s.input.value = typed
    s.calls[0].rej(new Error('거절'))
    await flush()
    assert.equal(s.input.value, want)
    assert.equal(s.kept(), want, '실패하면 다시 저장한다')
    assert.equal(s.ls.size, 0)
  }
})

test('보내는 중에 끊기면 다시 붙은 뒤 같은 열쇠로 한 번 더 보낸다. 앱이 새로 떠도 같다', async () => {
  for (const reload of [false, true]) {
    const s = sender()
    s.send('끊긴 글')
    assert.equal(s.calls[0].a[5], 0, '처음 보내는 것')
    s.calls[0].rej(lost())
    await flush()
    assert.equal(s.input.value, '', '입력창에 되돌리지 않는다: 이미 갔을 수 있다')
    const t = reload ? sender(s.ls) : s
    t.api.flushOut()
    const again = t.calls.at(-1)!
    assert.equal(again.a[1], '끊긴 글')
    assert.equal(again.a[4], s.calls[0].a[4], '같은 열쇠')
    assert.ok(again.a[5] > 0, '다시 보내는 것임을 알린다')
    t.api.flushOut() // 답을 기다리는 동안은 또 보내지 않는다
    assert.equal(t.calls.length, reload ? 1 : 2)
    again.res()
    await flush()
    assert.equal(t.ls.size, 0)
    assert.equal(t.api.outbox().length, 0)
  }
})

// ── 입력창 위 줄 (진행 줄은 phone-progress-ui.test.ts가 실제 화면으로 본다) ──
function strip(o: { running?: boolean; cards?: [string, number, number][]; queue?: number; kb?: boolean }) {
  const box = new Node(); box.rect = { top: 100, bottom: 600, height: 500 }
  for (const [cls, top, height] of o.cards ?? []) { const n = new Node(cls); n.rect = { top, bottom: top + height, height }; box.appendChild(n) }
  const s = new Node()
  const bar = new Node()
  const root = new Node(); root.classes.kb = !!o.kb
  const st = { items: [], queue: Array(o.queue ?? 0).fill({}) }
  const body = cut('  function renderStrip() {', '  // ── 진행 줄:') + cut('  function syncStrip() {', "  $('#msgs').addEventListener('scroll', syncStrip")
  const api: Any = new Function('$', 'el', 'ic', 'st', 'document', 'rec', 'openQueueSheet', 'progOf', body + '\n;return { renderStrip: renderStrip, syncStrip: syncStrip }')(
    (q: string) => (q === '#strip' ? s : q === '#progbar' ? bar : box), el, () => new Node(), st, { documentElement: root }, null, () => {}, () => (o.running ? {} : null))
  api.renderStrip()
  return { box, api, s, bar: (): boolean => !bar.hidden, folded: (): boolean => s.classes.none }
}

test('입력창 위 진행 줄은 대화 안의 줄이 보이지 않을 때만 보인다', () => {
  assert.equal(strip({ running: true, cards: [['prog', 300, 28]] }).bar(), false)
  assert.equal(strip({ running: false }).bar(), false)
  const p = strip({ running: true, cards: [['prog', 700, 28]] }) // 아래로 벗어남
  assert.equal(p.bar(), true)
  p.box.children[0].rect = { top: 300, bottom: 328, height: 28 }
  p.api.syncStrip()
  assert.equal(p.bar(), false)
})

test('대기 칩은 진행 줄과 상관없이 보인다', () => {
  const p = strip({ running: true, cards: [['prog', 300, 28]], queue: 2 })
  assert.equal(p.folded(), false)
  assert.equal(p.s.querySelector('.qbtn')!.hidden, false)
  // 시트를 여는 다른 버튼(점선 말풍선의 상태 글)이 보일 때만 숨긴다. 연결을 기다리는 말풍선은 시트를 열지 않는다
  assert.equal(strip({ cards: [['q-open', 300, 44]], queue: 1 }).s.querySelector('.qbtn')!.hidden, true)
  assert.equal(strip({ cards: [['mwrap user queued', 300, 80]], queue: 1 }).s.querySelector('.qbtn')!.hidden, false)
  assert.equal(strip({ queue: 1, kb: true }).s.querySelector('.qbtn')!.hidden, false, '키보드가 올라와 있어도 한 번에 연다')
})
