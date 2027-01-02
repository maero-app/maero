// 폰 웹앱: 세션 완료 알림을 누르면 그 대화가 열리고, 쓰던 글은 대화마다 남는다. 앱 안 토스트는 없다.
// /app.js·/push.js·/voice.js에서 해당 코드를 가짜 DOM으로 돌린다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { ASSETS } from '../../src/main/remote/mobile-ui'

const APP = String(ASSETS['/app.js'].body)
const cut = (a: string, b: string): string => {
  const i = APP.indexOf(a)
  const j = APP.indexOf(b, i)
  assert.ok(i >= 0 && j > i, `잘라 낼 곳을 찾지 못함: ${a}`)
  return APP.slice(i, j)
}
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const flush = (): Promise<void> => new Promise((r) => setImmediate(r))
const nop = (): void => {}

function app(o: { chats?: Any[]; logs?: Any[]; saved?: Record<string, string>; session?: Record<string, string>; ready?: number; locked?: boolean; pending?: Any; rooms?: Record<string, string> } = {}) {
  const nodes: Record<string, Any> = {}
  const $ = (q: string): Any => (nodes[q] ??= { hidden: q.endsWith('sheet'), value: '', textContent: '', edited: false, blur: nop, querySelector() { return this.edited ? {} : null } })
  const on: Record<string, ((e: Any) => void)[]> = {}
  const calls: Any[] = []
  const toasts: string[] = []
  const pushed: Any[] = []
  const tabs: string[] = []
  const store = o.saved ?? {}
  const box = (s: Record<string, string>): Any => ({ getItem: (k: string) => s[k] ?? null, setItem: (k: string, v: string) => { s[k] = v }, removeItem: (k: string) => { delete s[k] } })
  let locked = !!o.locked
  const st: Any = { sel: null, tab: 'chats', logs: o.logs ?? [], chats: o.chats ?? [{ id: 'a', role: 'chat' }, { id: 'b', role: 'worker', parentId: 'o' }], items: [], queue: [], unread: [], ws: { readyState: o.ready ?? 1 } }
  const env: Record<string, unknown> = {
    st, $, el: () => ({ appendChild: nop }), att: null, LK: { locked: () => locked },
    document: { activeElement: null, addEventListener: (t: string, f: (e: Any) => void) => (on[t] ??= []).push(f) }, window: {},
    fetch: async () => { calls.push(['pending']); return { ok: true, json: async () => o.pending ?? null } },
    peerRoom: async (t: string) => { calls.push(['peerRoom', t]); if (!o.rooms?.[t]) throw new Error('없음'); st.chats.push({ id: o.rooms[t], role: 'chat', thread: t }); return o.rooms[t] },
    history: { pushState: (s: Any) => pushed.push(s) }, sessionStorage: box(o.session ?? {}), localStorage: box(store), slash: null, setBig: nop, setTimeout: nop, clearTimeout: nop,
    rpc: (m: string, a: Any[]) => { calls.push([m, ...(a ?? [])]); return Promise.resolve([]) },
    showTab: (t: string) => { st.tab = t; tabs.push(t) }, toast: (t: string) => toasts.push(t), refreshAll: () => calls.push(['refreshAll']), connect: () => calls.push(['connect']),
    noteTap: nop, goBack: () => { st.sel = null }, chatInfo: () => st.chats.find((c: Any) => c.id === st.sel), WIN: 60, updateHead: nop, renderMsgs: nop, renderStrip: nop, renderList: nop, renderChats: nop, growInput: nop, updateSend: nop, applyEvent: nop, closeMore: nop, closeModelSheet: nop, closeQueueSheet: nop
  }
  const body = cut("  // 쓰던 글은 채팅마다 따로", '  function goBack() {') + cut('  function onTap(name, fn) {', "  onTap('open-perm'") + cut('  // ── 세션 상태 알림: 푸시로만', '  ;(function () {\n    var m = /[?&]chat=')
  const api: Any = new Function(...Object.keys(env), body + '\n;return { openChat, openFromNotice, saveDrafts, moveDrafts, keepDraft, setUnread, unread, addDraft }')(...Object.values(env))
  return { unlock: () => { locked = false }, st, $, api, calls, toasts, pushed, tabs, store, tap: (id: Any) => on['maero:open-chat'].forEach((f) => f({ detail: id })) }
}

test('앱 안 완료 토스트가 없다', () => {
  assert.ok(!/sessionToast|session:notify/.test(APP))
  assert.match(APP, /rpc\('ui\.visible', \[v, v \? st\.sel : null\]\)/)
})

test('떠 있는 앱에서 알림을 누르면 그 대화가 바로 열리고, 쓰던 글은 원래 대화에 남는다', () => {
  const p = app()
  p.api.openChat('a')
  p.$('#input').value = '쓰던 글'
  p.tap('b')
  assert.equal(p.st.sel, 'b')
  assert.equal(p.$('#input').value, '', '다른 대화 입력창으로 새지 않는다')
  assert.ok(!p.calls.some((c) => c[0] === 'refreshAll'), '목록을 다시 받지 않고 바로')
  assert.equal(p.pushed.length, 1, '뒤로 가기는 목록으로')
  p.tap('a')
  assert.equal(p.$('#input').value, '쓰던 글')
  p.tap('a') // 이미 연 대화
  assert.equal(p.$('#input').value, '쓰던 글')
})

test('연결이 끊긴 채 누르면 다시 붙은 뒤 열도록 적어 두고, 켜지는 중이면 기다린다', () => {
  const p = app({ ready: 3 })
  p.tap('b')
  assert.equal(p.st.chatReq, 'b')
  assert.deepEqual(p.calls, [['connect']])
  const q = app({ ready: 3 })
  q.$('#app').hidden = true
  q.tap('b')
  assert.equal(q.st.chatReq, 'b')
  assert.deepEqual(q.calls, [])
})

test('화면이 새로 열려도 쓰던 글이 돌아온다', () => {
  const p = app()
  p.api.openChat('a')
  p.$('#input').value = '쓰던 글'
  p.api.saveDrafts()
  const q = app({ saved: p.store })
  q.api.openChat('a')
  assert.equal(q.$('#input').value, '쓰던 글')
  q.$('#input').value = ''
  q.api.saveDrafts()
  assert.deepEqual(q.store, {})
})

test('쓰던 글: 맥을 다시 켜 채팅 id가 바뀌어도 기록으로 찾고, 오래된 것부터 50개만 남긴다', () => {
  const p = app({ logs: [{ id: 'L1', openChatId: 'a' }] })
  p.api.keepDraft('a', '쓰던 글')
  assert.deepEqual(Object.keys(JSON.parse(p.store['maero-drafts'])), ['l:L1'])
  const q = app({ saved: p.store, chats: [{ id: 'z', role: 'chat' }], logs: [{ id: 'L1', openChatId: 'z' }] })
  q.api.openChat('z')
  assert.equal(q.$('#input').value, '쓰던 글')
  // 기록이 아직 없을 때 쓴 글은 기록이 생기면 옮긴다
  const n = app()
  n.api.openChat('a')
  n.$('#input').value = '새 채팅 글'
  n.api.saveDrafts()
  assert.deepEqual(Object.keys(JSON.parse(n.store['maero-drafts'])), ['c:a'])
  n.st.logs = [{ id: 'L9', openChatId: 'a' }]
  n.api.moveDrafts()
  assert.deepEqual(Object.keys(JSON.parse(n.store['maero-drafts'])), ['l:L9'])
  assert.equal(n.$('#input').value, '새 채팅 글')
  for (let i = 0; i < 60; i++) n.api.keepDraft('k' + i, 'x')
  assert.equal(Object.keys(JSON.parse(n.store['maero-drafts'])).length, 50)
  // 예전 자리에 있던 글은 한 번 옮기고 지운다. 깨진 값은 무시한다
  const old = { 'maero-drafts': JSON.stringify({ a: '예전 글' }) }
  const m = app({ session: old })
  m.api.openChat('a')
  assert.equal(m.$('#input').value, '예전 글')
  assert.equal('maero-drafts' in old, false)
  assert.doesNotThrow(() => app({ saved: { 'maero-drafts': '{' } }))
})

test('잠긴 채 알림을 누르면 열지 않고 적어 두었다가 풀린 뒤에 연다', () => {
  const p = app({ locked: true })
  p.tap('b')
  assert.equal(p.st.sel, null)
  assert.equal(p.st.chatReq, 'b')
  assert.deepEqual(p.calls, [])
})

const TH = 'aaaaaaaa-1111-4111-8111-111111111111'
const settleAll = async (): Promise<void> => { for (let i = 0; i < 10; i++) await flush() }

test('맥이 다시 켜져 id가 바뀐 대화는 기록 id로 찾아 바로 연다', () => {
  const p = app({ chats: [{ id: 'new', role: 'chat', thread: TH }] })
  p.tap({ id: 'old', thread: TH })
  assert.equal(p.st.sel, 'new')
  assert.deepEqual(p.toasts, [])
})

test('닫힌 대화는 기록으로 다시 연다. 두 번 불려도 한 번만', async () => {
  const p = app({ chats: [], rooms: { [TH]: 'again' } })
  p.api.openFromNotice({ id: 'old', thread: TH })
  p.api.openFromNotice({ id: 'old', thread: TH })
  await settleAll()
  assert.equal(p.st.sel, 'again')
  assert.equal(p.calls.filter((c) => c[0] === 'peerRoom').length, 1)
  assert.deepEqual(p.toasts, [])
})

test('id만 아는 닫힌 대화(아이폰 앱)는 맥에 기록 id를 물어 연다. 모르면 목록에서 알린다', async () => {
  const note = { chatId: 'old', thread: TH, state: 'done' }
  const p = app({ chats: [], rooms: { [TH]: 'again' }, pending: { session: { notes: [note, { ...note, chatId: 'other' }] } } })
  p.api.openFromNotice('old')
  await settleAll()
  assert.equal(p.st.sel, 'again')
  const q = app({ chats: [], pending: { session: { notes: [] } } })
  q.api.openFromNotice('old')
  await settleAll()
  assert.equal(q.st.sel, null)
  assert.equal(q.toasts.length, 1)
})

test('맥에 닿지 못해 고정 문구로 뜬 알림: 앱이 열린 뒤 물어서 그 대화를 연다. 여러 대화면 목록', async () => {
  const pending = { session: { notes: [{ chatId: 'b', state: 'done' }] } }
  const p = app({ pending })
  p.api.openFromNotice({ id: '', thread: '', late: true })
  await settleAll()
  assert.equal(p.st.sel, 'b')
  const q = app({ pending: { session: { notes: [{ chatId: 'a' }, { chatId: 'b' }] } } })
  q.api.openFromNotice({ id: '', thread: '', late: true })
  await settleAll()
  assert.equal(q.st.sel, null)
  assert.deepEqual([q.tabs, q.toasts], [['chats'], []])
  // 묻는 사이 사용자가 다른 대화를 열었으면 끌고 가지 않는다
  const r = app({ pending })
  r.api.openFromNotice({ id: '', thread: '', late: true })
  r.api.openChat('a')
  await settleAll()
  assert.equal(r.st.sel, 'a')
})

test('덮고 있던 시트는 치우되 글을 고치던 시트는 그대로 둔다', () => {
  const p = app()
  p.$('#setsheet').hidden = false
  p.$('#rulesheet').hidden = false
  p.$('#rulesheet').edited = true
  p.tap('b')
  assert.equal(p.$('#setsheet').hidden, true)
  assert.equal(p.$('#rulesheet').hidden, false)
})

test('안 읽음: 지금 연 대화는 빼고 표시한다. 닫힌 세션을 누르면 목록으로', () => {
  const p = app()
  p.api.setUnread(['a', 'b'])
  p.st.sel = 'a'
  assert.equal(p.api.unread('a'), false)
  assert.equal(p.api.unread('b'), true)
  p.st.chats = []
  p.st.ws.readyState = 1
  p.tap('zz')
  assert.equal(p.st.chatReq, 'zz') // 모르는 대화는 목록을 다시 받아 확인
})

// ── /push.js: 신호를 놓쳤을 때 캐시에서 읽어 연다 ──
async function pushPage(stored: Any, hidden = false) {
  const opened: Any[] = []
  const on: Record<string, ((e?: Any) => void)[]> = {}
  const listen = (t: string, f: (e?: Any) => void): void => { (on[t] ??= []).push(f) }
  const sw: Record<string, (e: Any) => void> = {}
  let cache = stored ? JSON.stringify(stored) : null
  const caches = { open: async () => ({ match: async () => (cache ? { json: async () => JSON.parse(cache!) } : undefined), delete: async () => { const had = !!cache; cache = null; return had } }) }
  const doc = { hidden, addEventListener: listen, dispatchEvent: (e: Any) => opened.push([e.type, e.detail]), documentElement: {}, querySelector: () => null }
  const win: Any = { addEventListener: listen, matchMedia: () => ({ matches: true }), caches, PushManager: function () {}, Notification: { permission: 'default' }, isSecureContext: true }
  const nav = { standalone: true, serviceWorker: { register: async () => ({}), ready: Promise.resolve({ pushManager: { getSubscription: async () => null } }), addEventListener: (t: string, f: (e: Any) => void) => { sw[t] = f } } }
  class CustomEvent { constructor(public type: string, public o: Any) {} get detail(): Any { return this.o?.detail } }
  vm.runInNewContext(String(ASSETS['/push.js'].body), { window: win, document: doc, navigator: nav, Notification: win.Notification, PushManager: win.PushManager, caches, CustomEvent, Event: CustomEvent, setTimeout, clearTimeout, setInterval, clearInterval, Date, JSON, localStorage: { getItem: () => null, setItem: nop }, location: { search: '' } })
  const settle = async (): Promise<void> => { for (let i = 0; i < 10; i++) await flush() }
  return { opened, fire: async (t: string) => { (on[t] ?? []).forEach((f) => f()); await settle() }, message: async (d: Any) => { sw.message({ data: d }); await settle() } }
}

test('신호를 놓쳐도 앱이 보이게 되면 적어 둔 대화를 한 번만 연다. 오래된 것은 열지 않는다', async () => {
  const p = await pushPage({ id: 'c1', at: Date.now() })
  await Promise.all([p.fire('visibilitychange'), p.fire('pageshow'), p.fire('focus')])
  assert.deepEqual(p.opened, [['maero:open-chat', 'c1']])
  const old = await pushPage({ id: 'c1', at: Date.now() - 120_000 })
  await old.fire('focus')
  assert.deepEqual(old.opened, [])
  const m = await pushPage({ id: 'c1', at: Date.now() })
  await m.message({ t: 'open-chat', id: 'c1' })
  await m.fire('focus')
  assert.equal(m.opened.length, 1)
})

test('기록 id와 "다시 물어볼 것" 표시도 캐시와 신호로 전해진다. 이상한 값은 버린다', async () => {
  const p = await pushPage({ id: 'c1', thread: TH, at: Date.now() })
  await p.fire('focus')
  await p.message({ t: 'open-chat', id: null, late: 1 })
  await p.message({ t: 'open-chat', id: '<x>', thread: TH })
  assert.deepEqual(JSON.parse(JSON.stringify(p.opened.map((o: Any) => o[1]))), [{ id: 'c1', thread: TH, late: false }, { id: '', thread: '', late: true }, null])
})

test('녹음을 변환하는 사이 대화를 옮기면 글자는 원래 대화로 간다 (다른 대화로 자동 전송하지 않음)', () => {
  const v = String(ASSETS['/voice.js'].body)
  assert.match(v, /if \(moved\(\)\) \{ o\.stray\(owner, r\.body\.text\.trim\(\)\); return/)
  assert.ok(v.indexOf('if (moved()) { o.stray') < v.indexOf('return submit()'))
  assert.match(APP, /chat: function \(\) \{ return st\.draftOf \|\| null \}, stray: addDraft/)
})

test('설정에서 알림이 꺼진 것과 그때 무엇을 못 받는지 알 수 있다', () => {
  const s = String(ASSETS['/push.js'].body)
  assert.match(s, /'알림이 꺼져 있어요'/)
  assert.match(s, /목록의 "안 읽음" 표시로만/)
})
