// 폰에서 승인 모드 바꾸기: 인증된 폰 연결만, 알려진 값만, 권한 무시를 켤 때만 한 번 확인한다. 에이전트 도구에는 길이 없다.
import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { mkdtempSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { freePort, openServer } from './helpers/port'
import { APPROVAL_MODES, ASK_TOGGLES, allAsks } from '../../src/shared/approval-mode'
import { localizeHistory } from '../../src/shared/i18n/view'
import { LockGate, bypassRef } from '../../src/main/remote/lock'
import { ASSETS, ASSETS_BY_LANG } from '../../src/main/remote/mobile-ui'
import { MODE_CSS, MODE_JS } from '../../src/main/remote/mode-client'
import { RemoteServer } from '../../src/main/remote/server'
import type { Peer } from '../../src/main/remote/self-peer'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { PERM_HISTORY_MODE_MAX, PermHistory, askEntry, modeEntry } from '../../src/main/perm-history'

const TOKEN = 'ab'.repeat(32)
const src = (f: string) => readFileSync(join(process.env.INIT_CWD ?? process.cwd(), 'src', f), 'utf8')
function rig() {
  const done: unknown[][] = []
  const state = { default: 'auto', asks: allAsks(), chats: { c1: 'auto' } }
  const backend = {
    chatList: () => [{ id: 'c1' }],
    permModes: () => state,
    setPermMode: (...a: unknown[]) => (done.push(['mode', ...a]), state),
    setPermAsk: (...a: unknown[]) => (done.push(['ask', ...a]), state)
  } as unknown as RemoteBackend
  return { done, state, call: makeCall(backend) }
}

test('요청 형식: 알려진 모드·항목과 열린 대화만 받고, 바뀐 상태를 돌려준다', async () => {
  const { done, state, call } = rig()
  for (const m of APPROVAL_MODES) for (const id of [null, 'c1']) assert.equal(await call('perm.setMode', [m, id]), state)
  for (const w of ASK_TOGGLES) await call('perm.setAsk', [w, false])
  const n = APPROVAL_MODES.length * 2 + ASK_TOGGLES.length
  assert.equal(done.length, n)
  const bad: [string, unknown[]][] = [
    ['perm.setMode', []], ['perm.setMode', ['bypass']], ['perm.setMode', ['bypass', undefined]], ['perm.setMode', ['bypass', '없는 대화']], ['perm.setMode', ['bypass', '']], ['perm.setMode', ['bypass', 1]], ['perm.setMode', ['bypass', ['c1']]],
    ['perm.setMode', ['all', null]], ['perm.setMode', ['__proto__', null]], ['perm.setMode', [['bypass'], null]], ['perm.setMode', ['bypass', null, 'x']], ['perm.setMode', ['bypassPermissions', 'c1']],
    ['perm.setAsk', []], ['perm.setAsk', ['pay']], ['perm.setAsk', ['pay', 'false']], ['perm.setAsk', ['pay', 0]], ['perm.setAsk', ['toString', false]], ['perm.setAsk', ['pay', false, 1]]
  ]
  for (const [m, a] of bad) await assert.rejects(async () => call(m, a), /bad argument/, m + JSON.stringify(a))
  assert.equal(done.length, n)
  // 바꾸는 길이 없는 백엔드(시험용 등)는 거부한다
  await assert.rejects(async () => makeCall({ chatList: () => [] } as any)('perm.setMode', ['auto', null]), /bad argument/)
})

async function serve(o: { peer?: Peer; block?: string }, run: (h: { port: number; done: unknown[][]; open: (headers?: Record<string, string>) => Promise<(m: string, a: unknown[]) => Promise<any>> }) => Promise<void>) {
  const { done, call } = rig()
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true, selfPeer: async () => o.peer ?? 'other', approvalBlock: () => o.block ?? null })
  await openServer(srv)
  const socks: WebSocket[] = []
  const open = async (headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}`, Origin: `http://127.0.0.1:${port}` }) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers })
    socks.push(ws)
    const wait = new Map<number, (v: any) => void>()
    let n = 0
    ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.id) wait.get(m.id)?.(m) })
    await new Promise((ok, no) => { ws.once('open', ok); ws.once('error', no) })
    return (m: string, a: unknown[]) => new Promise<any>((ok) => { wait.set(++n, ok); ws.send(JSON.stringify({ id: n, m, a })) })
  }
  try {
    await run({ port, done, open })
  } finally {
    socks.forEach((s) => s.terminate())
    await srv.stop()
  }
}
const TRY: [string, unknown[]][] = [['perm.setMode', ['bypass', null]], ['perm.setMode', ['auto', 'c1']], ['perm.setMode', ['manual', null]], ['perm.setAsk', ['pay', false]]]

test('인증된 폰 연결만: 토큰이 없거나 출처가 다르면 붙지도 못한다', async () => {
  await serve({}, async ({ port, done, open }) => {
    const origin = `http://127.0.0.1:${port}`
    await assert.rejects(open({ Origin: origin }))
    await assert.rejects(open({ Authorization: `Bearer ${'cd'.repeat(32)}`, Origin: origin }))
    await assert.rejects(open({ Authorization: `Bearer ${TOKEN}`, Origin: 'https://evil.example.com' }))
    const call = await open()
    for (const [m, a] of TRY) assert.ok((await call(m, a)).r, m)
    assert.deepEqual(done, [['mode', 'bypass', null], ['mode', 'auto', 'c1'], ['mode', 'manual', null], ['ask', 'pay', false]])
  })
})

test('에이전트의 셸·브라우저가 토큰을 손에 넣어 이 맥에서 붙어도 바꿀 수 없다. 출발지를 모르거나 폰 등록이 바뀌었을 때도 같다', async () => {
  for (const o of [{ peer: 'self' }, { peer: 'unknown' }, { block: '폰 등록이 바뀌었습니다' }] as { peer?: Peer; block?: string }[])
    await serve(o, async ({ done, open }) => {
      const call = await open()
      for (const [m, a] of TRY) {
        const r = await call(m, a)
        assert.ok(r.err && r.code === 'same-mac', JSON.stringify([o, m, r]))
      }
      assert.ok((await call('perm.modes', [])).r, '보기는 된다')
      assert.deepEqual(done, [])
    })
})

test('앱 잠금을 켠 폰: 잠겨 있으면 막고, 권한 무시를 켤 때만 그 대화에 묶인 증명이 필요하다', () => {
  const gate = new LockGate({ chatList: () => [], permPending: () => [] })
  for (const m of ['perm.setMode', 'perm.setAsk', 'perm.modes']) assert.throws(() => gate.check(m), /잠겨/)
  const asked: unknown[][] = []
  const guard = (a: unknown[], ok: boolean) => gate.guard('perm.setMode', a, false, (ref, proof) => (asked.push([ref, proof]), ok))
  assert.throws(() => guard(['bypass', 'c1'], false), /Face ID/)
  assert.deepEqual(guard(['bypass', 'c1', 'P'], true), ['bypass', 'c1'])
  assert.deepEqual(guard(['bypass', null, 'P'], true), ['bypass', null])
  assert.deepEqual(asked, [['mode:bypass:c1', undefined], ['mode:bypass:c1', 'P'], ['mode:bypass:default', 'P']])
  assert.deepEqual([guard(['auto', 'c1'], false), guard(['manual', null], false)], [['auto', 'c1'], ['manual', null]])
  assert.equal(asked.length, 3, '자동·수동은 증명을 묻지 않는다')
})

test('기록: 폰에서 바꾼 것은 승인 내역에 남고, 여러 번 바꿔도 다른 기록을 밀어내지 않는다', () => {
  const file = join(mkdtempSync(join(TMP_HOME, 'mh-')), 'h.json')
  const h = new PermHistory(file)
  h.record({ id: 'keep', at: 1, requestedAt: 1, kind: 'approval', target: '결제 승인 요청: 마우스', result: 'deny', channel: 'desktop', chatTitle: '쇼핑' })
  for (let i = 0; i < PERM_HISTORY_MODE_MAX + 20; i++) h.record(modeEntry('auto', 'bypass', null))
  h.record(modeEntry('bypass', 'manual', '보고서'))
  h.record(askEntry('pay', false))
  const l = new PermHistory(file).list()
  assert.equal(l.length, PERM_HISTORY_MODE_MAX + 1)
  assert.ok(l.some((e) => e.id === 'keep'))
  assert.deepEqual(l.slice(0, 3).map((e) => [e.kind, e.channel, e.target, e.chatTitle]), [['mode', 'phone', '승인받고 할 일 끔: 결제·송금', ''], ['mode', 'phone', '대화 모드: 권한 무시 → 수동', '보고서'], ['mode', 'phone', '기본 모드: 자동 → 권한 무시', '']])
  for (const e of [...ASK_TOGGLES.flatMap((w) => [askEntry(w, true), askEntry(w, false)]), ...APPROVAL_MODES.flatMap((a) => APPROVAL_MODES.map((b) => modeEntry(a, b, null)))]) assert.doesNotMatch(localizeHistory('en', e).target, /[가-힣]/)
})

test('배선: 맥 창과 폰이 같은 함수로 바꾸고 양쪽에 알린다. 폰에서 바꾼 것만 내역에 남긴다', () => {
  const m = src('main/index.ts')
  assert.match(m, /setPermMode: \(mode, chatId\) => setMode\(mode, chatId, 'phone'\)/)
  assert.match(m, /setPermAsk: \(what, on\) => setAsk\(what, on, 'phone'\)/)
  const body = (n: string) => m.split(`const ${n} = (`)[1].split('\n}\n')[0]
  for (const n of ['setMode', 'setAsk']) {
    assert.match(body(n), /from === 'phone' && was !== \w+\) permHistory\.record/)
    assert.match(body(n), /return modesChanged\(\)/)
  }
  assert.match(m.split('const modesChanged')[1].slice(0, 200), /send\('perm:modes', st\)/)
})

// ── 폰 화면 (작은 DOM 대역) ──
class El {
  children: El[] = []; attrs: Record<string, string> = {}; className = ''; hidden = false; disabled = false; checked = false; type = ''
  onclick: (() => void) | null = null
  onchange: (() => void) | null = null
  private t = ''
  get textContent(): string { return this.t + this.children.map((c) => c.textContent).join('') }
  set textContent(v: string) { this.t = v; this.children = [] }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  getAttribute(k: string) { return this.attrs[k] ?? null }
  appendChild(e: El) { this.children.push(e); return e }
  all(): El[] { return [this, ...this.children.flatMap((c) => c.all())] }
  by(k: string, v: string): El { return this.all().find((e) => e.attrs[k] === v)! }
}
const tick = () => new Promise((r) => setTimeout(r, 0))
function phone(o: { lock?: boolean; fail?: boolean } = {}) {
  const state: any = { default: 'auto', asks: allAsks(), chats: { c1: 'auto' } }
  const rpcs: unknown[][] = [], confirms: any[] = [], proofs: string[] = [], toasts: string[] = []
  const window: any = {}
  vm.runInNewContext(MODE_JS, { window, document: { createElement: () => new El(), createElementNS: () => new El() } })
  const M = window.RideMode
  M.init({
    rpc: async (m: string, a: unknown[]) => {
      rpcs.push([m, ...JSON.parse(JSON.stringify(a))])
      if (o.fail) throw new Error('끊김')
      if (m === 'perm.setAsk') state.asks[a[0] as string] = a[1]
      else if (a[1] === null) state.default = a[0]
      else state.chats[a[1] as string] = a[0]
      return structuredClone(state)
    },
    toast: (t: string) => toasts.push(t), confirm: (c: any) => confirms.push(c), changed: (s: any) => M.set(s),
    prove: (ref: string, need: boolean, send: (p?: string) => Promise<unknown>) => (o.lock && need ? (proofs.push(ref), send('P')) : send())
  })
  M.set(structuredClone(state))
  return { M, rpcs, confirms, proofs, toasts }
}

test('폰 화면: 자동·수동은 바로, 권한 무시는 한 번만 확인한다. 잠금을 켠 폰은 그 확인에서 증명을 붙인다', async () => {
  for (const lock of [false, true]) {
    const p = phone({ lock })
    let closed = 0
    const card = p.M.chatCard('c1', false, () => closed++) as El
    card.by('data-mode', 'manual').onclick!()
    await tick()
    assert.deepEqual([p.rpcs, p.confirms.length, p.proofs.length], [[['perm.setMode', 'manual', 'c1']], 0, 0])
    card.by('data-mode', 'manual').onclick!()
    assert.equal(p.rpcs.length, 1, '같은 모드를 다시 고르면 보내지 않는다')
    card.by('data-mode', 'bypass').onclick!()
    await tick()
    assert.deepEqual([p.rpcs.length, p.confirms.length, closed], [1, 1, 3])
    assert.match(p.confirms[0].body.join('\n'), /묻지 않고 모두 실행합니다[\s\S]*지침 한 줄로 그대로 전달/)
    p.confirms[0].onOk()
    await tick()
    assert.deepEqual(p.rpcs[1], lock ? ['perm.setMode', 'bypass', 'c1', 'P'] : ['perm.setMode', 'bypass', 'c1'])
    // 폰이 묶는 대상과 맥이 확인하는 대상이 같다
    assert.deepEqual([p.confirms.length, p.proofs], [1, lock ? [bypassRef('c1')] : []])
    assert.equal(card.by('data-mode', 'bypass').attrs['aria-checked'], 'true')
    const b = new El()
    p.M.button(b, 'c1')
    assert.deepEqual([b.hidden, b.className, b.textContent], [false, 'on', '권한 무시'])
  }
  const p = phone({ lock: true })
  ;(p.M.settingsCard() as El).by('data-mode', 'bypass').onclick!()
  p.confirms[0].onOk()
  await tick()
  assert.deepEqual([p.rpcs, p.proofs], [[['perm.setMode', 'bypass', null, 'P']], [bypassRef(null)]])
})

test('폰 화면: 승인받고 할 일은 바로 켜고 끄며, 실패하면 스위치가 돌아온다. 맥에서 바꾸면 열린 시트도 바뀐다', async () => {
  const p = phone()
  const card = p.M.settingsCard() as El
  assert.equal(card.all().filter((e) => e.attrs['data-ask']).length, ASK_TOGGLES.length)
  const pay = card.by('data-ask', 'pay')
  pay.checked = false
  pay.onchange!()
  await tick()
  assert.deepEqual([p.rpcs, p.confirms.length, pay.checked], [[['perm.setAsk', 'pay', false]], 0, false])
  p.M.set({ default: 'manual', asks: allAsks(), chats: {} })
  assert.deepEqual([pay.checked, card.by('data-mode', 'manual').attrs['aria-checked']], [true, 'true'])
  const q = phone({ fail: true })
  const push = (q.M.settingsCard() as El).by('data-ask', 'push')
  push.checked = false
  push.onchange!()
  await tick()
  assert.deepEqual([push.checked, q.toasts.length], [true, 1])
})

test('모양: 알림 시트처럼 한 겹 상자에 44pt 이상 줄이고, 두 언어로 나간다', () => {
  assert.match(MODE_CSS, /\.apm-opt\{[^}]*min-height:48px/)
  assert.match(MODE_CSS, /#amBtn\{[^}]*min-width:var\(--tap\);min-height:var\(--tap\)/)
  assert.ok(String(ASSETS['/app.css'].body).includes(MODE_CSS))
  assert.match(String(ASSETS['/index.html'].body), /<script src="\/mode\.js"><\/script>[\s\S]*<script src="\/app\.js">/)
  assert.doesNotMatch(String(ASSETS_BY_LANG.en['/mode.js'].body).replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ''), /[가-힣]/)
  for (const l of ['ko', 'en'] as const) assert.doesNotMatch(String(ASSETS_BY_LANG[l]['/app.js'].body), /맥의 마에로 창에서 바꿔요|in the maero window on your Mac/)
})
