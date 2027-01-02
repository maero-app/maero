// 폰 웹앱과 아이폰 앱의 약속: ride:open-peer로 화면 열기, 설정의 "위젯과 연결", 앱이 바꿔 끼운 음성 대화, 앱 안에서 숨기는 알림. 스크립트의 해당 부분을 가짜 DOM으로 돌린다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ASSETS } from '../../src/main/remote/mobile-ui'

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const APP = String(ASSETS['/app.js'].body)
const from = APP.indexOf('  // ── 아이폰 앱이 여는 화면:')
const BODY = APP.slice(from, APP.indexOf('  if (/[?&]from=push', from))
const PEER = '0a1b2c3d-0000-4000-8000-000000000001'
const flush = () => new Promise((r) => setTimeout(r, 5))

function app(o: { chats?: Any[]; past?: Any[]; locked?: boolean; hidden?: boolean } = {}) {
  const did: Any[] = []
  const on: Record<string, (e: Any) => void> = {}
  const nodes: Record<string, Any> = {}
  const $ = (q: string): Any => (nodes[q] ??= { hidden: q === '#app' && !!o.hidden, focus: () => did.push('focus ' + q), click: () => did.push('click ' + q) })
  let locked = !!o.locked
  const st: Any = { sel: null, chats: o.chats ?? [], ws: { readyState: 1 } }
  const env: Record<string, unknown> = {
    st, $, past: { list: o.past ?? [] }, LK: { locked: () => locked }, T: (k: string) => k,
    document: { addEventListener: (t: string, f: (e: Any) => void) => (on[t] = f) },
    rpc: (m: string, a: Any[]) => {
      did.push([m, ...(a ?? [])].join(' '))
      if (m === 'chat.list') return Promise.resolve([{ id: 'opened', thread: PEER, title: '열림' }])
      return m === 'history.open' ? Promise.resolve({ chatId: 'opened' }) : a[0] === PEER ? Promise.resolve({ info: { id: 'opened' } }) : Promise.reject(new Error('없는 기록'))
    },
    openChat: (id: string) => { st.sel = id; did.push('open ' + id) }, goBack: () => { st.sel = null }, showTab: (t: string) => did.push('tab ' + t), openNew: () => did.push('new'), clearOverlays: () => {},
    pushOpenRequest: () => did.push('approvals'), toast: (t: string) => did.push('toast ' + t),
    refreshAll: () => did.push('refresh'), connect: () => did.push('connect')
  }
  const openPeer: Any = new Function(...Object.keys(env), BODY + '\n;return openPeer')(...Object.values(env))
  return { st, did, openPeer, unlock: () => { locked = false }, send: (d: Any) => on['ride:open-peer']({ detail: d }) }
}

test('열린 대화는 바로, 닫힌 기록은 종류에 맞게 열고 입력칸으로 간다', async () => {
  const live = app({ chats: [{ id: 'c1', thread: PEER }] })
  live.openPeer({ open: 'chat', peer: PEER })
  await flush()
  assert.deepEqual(live.did, ['open c1', 'focus #input'])
  const orch = app({ past: [{ id: PEER }] })
  orch.openPeer({ open: 'chat', peer: PEER })
  await flush()
  assert.deepEqual(orch.did, ['history.open ' + PEER, 'chat.list', 'open opened', 'focus #input'])
  const log = app()
  log.openPeer({ open: 'chat', peer: PEER })
  await flush()
  assert.equal(log.did[0], 'chats.open ' + PEER)
  const gone = app()
  gone.openPeer({ open: 'chat', peer: 'x' })
  await flush()
  assert.deepEqual(gone.did, ['chats.open x', 'toast 열지 못했어요: 없는 기록'])
})

test('새 채팅은 고르는 창만 열고, 상대가 없으면 지휘자를 연다', async () => {
  const n = app()
  n.openPeer({ open: 'new', peer: '' })
  assert.deepEqual(n.did, ['tab chats', 'new'])
  const d = app({ chats: [{ id: 'c1', role: 'chat' }, { id: 'o', role: 'orchestrator' }] })
  d.openPeer({ open: 'chat', peer: '' })
  await flush()
  assert.equal(d.did[0], 'open o')
  const p = app()
  p.openPeer({ open: 'approvals', peer: '' })
  assert.deepEqual(p.did, ['approvals'])
})

test('앱 잠금이면 풀릴 때까지 열지 않고 기다린다', async () => {
  const a = app({ locked: true, chats: [{ id: 'c1', thread: PEER }] })
  a.openPeer({ open: 'chat', peer: PEER })
  assert.deepEqual(a.did, [])
  assert.deepEqual(a.st.openReq, { open: 'chat', peer: PEER })
  a.unlock()
  a.openPeer(a.st.openReq)
  await flush()
  assert.deepEqual(a.did, ['open c1', 'focus #input'])
  // 잠긴 동안에는 새로 받기가 여기까지 오지 않아 부탁이 남아 있다가, 풀리면 onChange가 다시 받아 연다
  const all = APP.slice(APP.indexOf('function refreshAll()'), APP.indexOf('// ── 이벤트 ──'))
  assert.ok(all.indexOf('if (LK.locked()) return Promise.all') < all.indexOf('st.openReq'))
  assert.match(APP, /if \(!locked\) \{ showTab\(st\.tab\); refreshAll\(\); return \}/)
})

test('떠 있는 화면은 ride:open-peer를 받으면 목록을 새로 받은 뒤 연다. 아직 로그인 전이면 적어만 둔다', () => {
  const a = app()
  a.send({ open: 'chat', peer: PEER })
  assert.deepEqual(a.did, ['refresh'])
  assert.deepEqual(a.st.openReq, { open: 'chat', peer: PEER })
  const h = app({ hidden: true })
  h.send({ open: 'new' })
  assert.deepEqual(h.did, [])
  assert.deepEqual(h.st.openReq, { open: 'new', peer: '' })
  // 모르는 동작은 버린다. 음성 대화와 받아쓰기는 앱이 직접 한다
  for (const open of ['delete', 'talk', '', undefined]) {
    const x = app()
    x.send({ open, peer: PEER })
    assert.deepEqual([x.did, x.st.openReq], [[], undefined])
  }
  assert.match(APP, /if \(st\.openReq\) \{ var oq = st\.openReq; st\.openReq = null; openPeer\(oq\) \}/)
})

test('앱이 보내는 이름(ride:)과 서비스 워커가 쓰는 이름(maero:)을 모두 듣는다', () => {
  for (const n of ['open-perm', 'open-chat']) assert.ok(APP.includes(`onTap('${n}', function`), n)
})

const part = (a: string, b: string): string => {
  const i = APP.indexOf(a), j = APP.indexOf(b, i)
  assert.ok(i >= 0 && j > i, a)
  return APP.slice(i, j)
}
class El {
  kids: El[] = []; className = ''; textContent = ''; id = ''; type = ''; hidden = false; firstChild: Any = null; onclick: Any = null
  classList = { add() {} }
  focus() {}
  constructor(public tag = 'div') {}
  appendChild(k: El) { this.kids.push(k); this.firstChild = this.kids[0]; return k }
  setAttribute() {}
  all(): El[] { return [this, ...this.kids.flatMap((k) => k.all())] }
}
const el = (tag: string, cls?: string, text?: string): El => { const n = new El(tag); n.className = cls ?? ''; n.textContent = text ?? ''; return n }

test('설정: "위젯과 연결"은 앱 안에서만 보이고 앱의 설정을 연다', () => {
  const rows = (MaeroApp?: Any): El[] => {
    const box = new El()
    const env: Record<string, unknown> = {
      $: () => box, st: { tab: 'settings', sel: null, lang: '' }, el, ic: () => new El('svg'), T: (k: string) => k, window: { MaeroApp }, MaeroApp,
      MODE: { of: () => 'auto', name: () => '' }, RideRules: { unsaved: () => false }, RideResource: { card: () => new El() }, LK: { status: () => '' }, openAbsRules() {}, openSettings() {}, PUSH_WORD: {}, pushState: 'off', hasPush: () => false
    }
    new Function(...Object.keys(env), part('  function setRow(', '  // ── 화면 언어:') + '\n;renderSettings()')(...Object.values(env))
    return box.all().filter((x) => x.tag === 'button')
  }
  let opened = 0
  const app = rows({ settings: () => opened++ }).find((b) => b.id === 'set-app')
  assert.ok(app)
  app.onclick()
  assert.equal(opened, 1)
  const web = rows()
  assert.ok(web.length > 3 && !web.some((b) => b.id === 'set-app'))
})

test('음성 대화: 앱이 init·why·start만 남겨도 새로 받기가 멈추지 않고, 맥에서 켜 둔 때만 버튼이 나온다', async () => {
  const run = async (RideConversation: Any, info: () => Promise<Any>) => {
    let painted = 0
    const env: Record<string, unknown> = { window: { RideConversation }, RideConversation, rpc: (m: string) => (assert.equal(m, 'conv.info'), info()), updateSend: () => painted++, T: (k: string) => k }
    const x = new Function(...Object.keys(env), part('  // 아이폰 앱은 음성 대화를', '  function tipSeen()') + '\n;return { syncTalk, talkWhy }')(...Object.values(env))
    await x.syncTalk()
    return [x.talkWhy(), painted]
  }
  const native = { init() {}, why: () => '', start() {} }
  assert.deepEqual(await run(native, async () => ({ ready: true })), ['', 1])
  assert.deepEqual(await run(native, async () => ({ ready: false })), ['맥의 마에로 설정에서 음성 대화를 켜면 쓸 수 있어요.', 0])
  assert.deepEqual(await run(native, async () => Promise.reject(new Error('unknown method'))), ['맥의 마에로 설정에서 음성 대화를 켜면 쓸 수 있어요.', 0])
  let synced = 0
  assert.deepEqual(await run({ ...native, why: () => '이유', sync: async () => void synced++ }, async () => assert.fail('웹은 스스로 묻는다')), ['이유', 0])
  assert.equal(synced, 1)
  assert.deepEqual(await run(undefined, async () => null), ['이 화면에서는 음성 대화를 쓸 수 없어요.', 0])
  assert.doesNotMatch(APP.replace(part('  // 아이폰 앱은 음성 대화를', '  function tipSeen()'), ''), /RideConversation\.sync\(/)
})

test('푸시: 앱 안에서는 웹 푸시를 등록하지 않고 앱에 묻는다. push가 없는 옛 앱에는 RidePush가 없다. 승인 시트는 그대로다', async () => {
  const PUSH = String(ASSETS['/push.js'].body)
  const load = (app: Any) => {
    const asked: string[] = []
    const worker = { register: () => (asked.push('register'), new Promise(() => {})), addEventListener() {} }
    const window: Any = { addEventListener() {}, PushManager: {}, Notification: {}, matchMedia: () => ({ matches: false }), ...(app ? { MaeroApp: app } : {}) }
    const document = { addEventListener() {}, createElement: (t: string) => new El(t), createElementNS: (_: string, t: string) => new El(t) }
    // 스크립트 안의 RidePush는 window.RidePush다
    new Function('window', 'navigator', 'document', 'matchMedia', 'Notification', 'localStorage', 'fetch', 'setTimeout', 'MaeroApp', PUSH)(window, { standalone: true, serviceWorker: worker }, document, window.matchMedia, { permission: 'default' }, { getItem: () => null }, () => new Promise(() => {}), () => 0, app)
    window.RidePush?.card()
    return { asked, push: window.RidePush, perm: !!window.RidePerm }
  }
  const old = load({ settings() {} })
  assert.deepEqual([old.asked, !!old.push, old.perm], [[], false, true])
  const web = load(null)
  assert.deepEqual([web.asked, !!web.push, web.perm], [['register'], true, true])
  // 카드를 그리기만 해서는 허용을 묻지 않는다 (ask는 단추를 누를 때만 true)
  const asks: unknown[] = []
  const app = load({ push: async (ask: unknown) => (asks.push(ask), 'on') })
  assert.deepEqual([app.asked, asks, app.perm], [[], [false], true])
  assert.equal(await app.push.state(), 'on')
  assert.equal(await load({ push: () => Promise.reject(new Error('x')) }).push.state(), 'mac', '앱이 답하지 못하면 오류 대신 알림 화면을 보이지 않는다')
})

test('알림 줄·창·배너·빨간 점: 앱 안에서는 맥에 애플 푸시 키가 있을 때만 나오고, 브라우저와 홈 화면 웹앱에서는 그대로다', async () => {
  const run = async (state: string | null, inApp = state === null) => {
    const box = new El(), sheet = new El(), dot = { hidden: true }
    const on: Record<string, () => void> = {}
    const tab = { querySelector: () => dot, setAttribute() {}, removeAttribute() {} }
    const RidePush = state === null ? undefined : { state: async () => state, onChange() {}, card: () => el('section', 'pushcard') }
    const env: Record<string, unknown> = {
      $: (q: string) => (q === '#tab-settings' ? tab : q === '#setsheet' ? sheet : box), st: { tab: 'settings', sel: null, lang: '' }, el, ic: () => new El('svg'), RidePush,
      window: { RidePush, ...(inApp ? { MaeroApp: {} } : {}) }, document: { addEventListener: (t: string, f: () => void) => (on[t] = f) }, localStorage: { getItem: () => null }, renderList() {}, closeRules() {}, closeNew() {},
      MODE: { of: () => 'auto', name: () => '' }, RideRules: { unsaved: () => false }, RideResource: { card: () => new El() }, LK: { status: () => '' }, openAbsRules() {}, RideVoice: {}, langCard() {}, statusCard() {}
    }
    const js = part("  var BANNER_KEY = 'maero.pushBannerDismissed'", '  // ── 화면 언어:') + part('  function openSettings(what', '  if (window.RideArtifacts)')
    const x = new Function(...Object.keys(env), js + '\n;return { renderSettings, openSettings, pushBanner }')(...Object.values(env))
    await flush()
    x.renderSettings()
    x.openSettings('push')
    return { row: box.all().some((n) => n.id === 'set-push'), sheet: sheet.kids.length > 0, banner: !!x.pushBanner(), dot: !dot.hidden, opens: !!on['maero:push-open'] }
  }
  assert.deepEqual(await run(null), { row: false, sheet: false, banner: false, dot: false, opens: false })
  const hidden = { row: false, sheet: false, banner: false, dot: false, opens: true }
  assert.deepEqual(await run('mac', true), hidden)
  assert.deepEqual(await run('on', true), { ...hidden, row: true, sheet: true })
  for (const s of ['off', 'denied']) assert.deepEqual(await run(s, true), { row: true, sheet: true, banner: true, dot: true, opens: true }, s)
  assert.deepEqual(await run('off'), { row: true, sheet: true, banner: true, dot: true, opens: true })
  assert.deepEqual(await run('home'), { row: true, sheet: true, banner: true, dot: true, opens: true })
  assert.deepEqual(await run('on'), { row: true, sheet: true, banner: false, dot: false, opens: true })
})

test('앱 안의 다른 글도 알림이나 Safari를 말하지 않는다: 언어 설명, 마이크 거절, 시험 알림', () => {
  assert.match(APP, /window\.MaeroApp \? '이 폰의 화면에 쓰는 언어예요/)
  assert.match(String(ASSETS['/voice.js'].body), /window\.MaeroApp \? '마이크 권한이 거부됐어요\. 아이폰 설정에서 이 앱의/)
  assert.match(APP, /j\.test && window\.RidePush \?/)
})
