// 폰 웹앱: 알림을 누른 뒤 어디가 열리는가. 실제 /sw.js, /push.js, /app.js를 가짜 캐시와 시계로 이어 돌린다.
// 앱이 앞·뒤·꺼짐일 때 × 한 대화·여러 대화·승인·고정 문구 × 신호가 오거나, 캐시만 늦게 적히거나, 아무것도 오지 않거나.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { parseTapReports } from '../../src/main/remote/link-log'
import { PushService, memoryPrefs, vapidFromPrivate } from '../../src/main/remote/push'
import { LockGate } from '../../src/main/remote/lock'

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const APP = String(ASSETS['/app.js'].body)
const cut = (a: string, b: string): string => {
  const i = APP.indexOf(a)
  const j = APP.indexOf(b, i)
  return i >= 0 && j > i ? APP.slice(i, j) : ''
}
const TH = 'aaaaaaaa-1111-4111-8111-111111111111'
const nop = (): void => {}
const note = (chatId: string, o: Any = {}) => ({ chatId, title: '제목 ' + chatId, state: 'done', at: 1, ...o })
type Kind = 'one' | 'many' | 'perm' | 'late'

function world(o: { kind: Kind; pending?: Any; chats?: Any[]; perms?: Any[]; click?: 'yes' | 'slow' | 'never'; post?: boolean; focusHangs?: boolean; rooms?: Record<string, string>; resumeMs?: number; view?: Any } = { kind: 'one' }) {
  let now = 1_800_000_000_000
  let seq = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  const later = (fn: () => void, ms = 0): number => (timers.set(++seq, { at: now + ms, fn }), seq)
  const clear = (n: number): void => void timers.delete(n)
  const settle = async (): Promise<void> => { for (let i = 0; i < 25; i++) await new Promise((r) => setImmediate(r)) }
  const wait = async (ms: number): Promise<void> => {
    const end = now + ms
    await settle()
    for (;;) {
      const t = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!t) break
      timers.delete(t[0])
      now = Math.max(now, t[1].at)
      t[1].fn()
      await settle()
    }
    now = end
  }
  class D extends Date { static now(): number { return now } }
  const store = new Map<string, string>()
  class Response { constructor(public b: string) {} async json(): Promise<Any> { return JSON.parse(this.b) } }
  const caches = { open: async () => ({ put: async (k: string, r: Response) => void store.set(k, r.b), match: async (k: string) => (store.has(k) ? new Response(store.get(k)!) : undefined), delete: async (k: string) => store.delete(k) }) }
  const pending = o.pending ?? {
    one: { count: 0, session: { at: now, notes: [note('b', { thread: TH })] } },
    late: { count: 0, session: { at: now, notes: [note('b', { thread: TH })] } },
    many: { count: 0, session: { at: now, notes: [note('b'), note('c')] } },
    perm: { count: o.perms?.length ?? 0, from: { chatId: 'b', thread: TH } }
  }[o.kind]
  let macUp = o.kind !== 'late'
  const fetchMac = async () => { if (!macUp) throw new Error('offline'); return { ok: true, json: async () => pending } }

  // ── 서비스 워커 ──
  let tray: Any[] = []
  let page: Any = null
  const urls: string[] = []
  const sw: Record<string, (e: Any) => void> = {}
  const self: Any = {
    addEventListener: (t: string, f: Any) => (sw[t] = f), skipWaiting: nop, caches,
    registration: { showNotification: async (title: string, n: Any) => { tray = tray.filter((x) => x.tag !== n.tag).concat([{ title, ...n, close: () => (tray = tray.filter((x) => x.tag !== n.tag)) }]) } },
    clients: {
      claim: async () => {}, openWindow: async (u: string) => { urls.push(u); page = open(u) },
      matchAll: async () => (page ? [{ focus: () => (o.focusHangs ? new Promise(nop) : Promise.reject(new Error('focus'))), postMessage: (m: Any) => { if (o.post !== false) page.message({ ...m }) } }] : [])
    }
  }
  const box = { Date: D, setTimeout: later, clearTimeout: clear, JSON, String, Array, Promise, encodeURIComponent, Response }
  vm.runInNewContext(String(ASSETS['/sw.js'].body), { self, fetch: fetchMac, ...box })

  // ── 앱 화면 하나 (꺼졌다 켜지면 새로 만든다) ──
  const taps: Any[] = []
  const local: Record<string, string> = {}
  let hidden = false
  function open(url: string): Any {
    hidden = false
    const on: Record<string, ((e?: Any) => void)[]> = {}
    const listen = (t: string, f: Any): void => void (on[t] ??= []).push(f)
    const fire = (t: string, e: Any = {}): void => (on[t] ?? []).forEach((f) => f(e))
    const doc: Any = { get hidden() { return hidden }, addEventListener: listen, dispatchEvent: (e: Any) => fire(e.type, e), documentElement: {}, querySelector: () => null, activeElement: null }
    const win: Any = { addEventListener: listen, matchMedia: () => ({ matches: true }), caches, PushManager: function () {}, Notification: { permission: 'default' } }
    class CustomEvent { constructor(public type: string, public i?: Any) {} get detail(): Any { return this.i?.detail } }
    const location: Any = { search: url.includes('?') ? url.slice(url.indexOf('?')) : '', pathname: '/' }
    const ls = { getItem: (k: string) => local[k] ?? null, setItem: (k: string, v: string) => void (local[k] = v), removeItem: (k: string) => void delete local[k] }
    let message: Any = nop
    const reg = { pushManager: { getSubscription: async () => null }, getNotifications: async ({ tag }: Any) => tray.filter((x) => x.tag === tag) }
    const nav = { standalone: true, serviceWorker: { register: async () => reg, ready: Promise.resolve(reg), addEventListener: (_t: string, f: Any) => (message = (d: Any) => f({ data: d })) } }
    vm.runInNewContext(String(ASSETS['/push.js'].body), { ...box, window: win, document: doc, navigator: nav, Notification: win.Notification, PushManager: win.PushManager, caches, CustomEvent, Event: CustomEvent, setInterval: later, clearInterval: clear, localStorage: ls, location: { ...location } })

    const nodes: Record<string, Any> = {}
    const $ = (q: string): Any => (nodes[q] ??= { hidden: q.endsWith('sheet'), value: '', textContent: '', blur: nop, querySelector: () => null })
    const toasts: Any[] = []
    let locked = false
    const all = (): Any[] => o.chats ?? [{ id: 'a', role: 'chat', title: 'A' }, { id: 'b', role: 'chat', title: 'B', thread: TH }, { id: 'c', role: 'chat', title: 'C' }]
    const st: Any = { sel: null, tab: 'chats', logs: [], chats: [], items: [], queue: [], unread: [], perms: [], ph: [], vanished: [], usage: {}, ws: { readyState: 1 } }
    const rpc = (m: string, a: Any[] = []): Promise<Any> => {
      if (st.ws.readyState !== 1) return Promise.reject(Object.assign(new Error('net'), { code: 'net' }))
      if (m === 'chat.list') return Promise.resolve(all())
      if (m === 'chats.open') return new Promise((r) => later(() => r({ info: { id: o.rooms?.[a[0]] } }), o.resumeMs ?? 10))
      if (m === 'session.unread') return Promise.resolve(((pending as Any).session?.notes ?? []).map((n: Any) => n.chatId))
      if (m === 'perm.pending') return Promise.resolve(o.perms ?? [])
      if (m === 'ui.tap') { taps.push(...parseTapReports(a[0])); return Promise.resolve(null) }
      return Promise.resolve([])
    }
    const env: Record<string, unknown> = {
      st, $, rpc, el: () => ({ appendChild: nop }), att: null, slash: null, LK: { locked: () => locked }, document: doc, window: {}, location, fetch: fetchMac, Date: D, setTimeout: later, clearTimeout: clear,
      history: { pushState: nop, replaceState: nop }, sessionStorage: { getItem: (k: string) => (k === 'maero-view' && o.view ? JSON.stringify(o.view) : null), setItem: nop, removeItem: nop }, localStorage: ls,
      showTab: (t: string) => { st.tab = t }, goBack: () => { st.sel = null; st.view = null }, toast: (t: string, _b: Any, _ms: Any, u: Any) => toasts.push({ t, u }), connect: nop, chatInfo: () => st.chats.find((c: Any) => c.id === st.sel),
      setPerms: (l: Any[]) => { st.perms = l }, renderPerms: nop, renderPermTab: nop, loadHistory: async () => {}, showPermSheet: () => { st.sheet = true }, sendVisible: nop, flushOut: nop, RideRules: { changed: nop }, RidePin: { set: nop }, RideShow: { set: nop },
      past: { list: [] }, WIN: 60, reopened: {}, outbox: () => [], saveOut: nop,
      ...Object.fromEntries(['loadPast', 'loadChats', 'loadProjects', 'loadProfiles', 'loadModes', 'loadModels', 'loadAgents', 'syncTalk'].map((k) => [k, async () => {}])),
      ...Object.fromEntries(['leaveChat', 'renderUsage', 'renderAccounts', 'setBig', 'updateHead', 'renderMsgs', 'renderStrip', 'renderList', 'renderChats', 'growInput', 'updateSend', 'applyEvent', 'takeQueue', 'closeMore', 'closeModelSheet', 'closeQueueSheet'].map((k) => [k, nop]))
    }
    const body = cut('  // 알림을 누른 뒤 무슨 일이', '  // 대기 목록 다시 읽기') + cut('  function pendingNow() {', '  // ── 이벤트 ──') + cut('  // 쓰던 글은 채팅마다 따로', '  function goBack() {') + cut('  // 알림을 탭해 열렸을 때: 승인', '  var AP_HEAD')
    const api: Any = new Function(...Object.keys(env), body + '\n;return { openChat, refreshAll }')(...Object.values(env))
    const p = { st, $, api, toasts, fire, message: (d: Any) => message(d), touch: () => fire('pointerdown'), lock: (v: boolean) => (locked = v) }
    later(() => { fire('load'); void api.refreshAll() }, 200)
    return p
  }

  return {
    wait, taps, urls, store, local,
    get page() { return page }, get tray() { return tray },
    async start(sel = 'a') { page = open('/'); await wait(20_000); if (sel) page.api.openChat(sel); await settle() },
    async leave() { hidden = true; page.fire('visibilitychange'); await wait(5000) },
    kill() { page = null },
    async push() {
      sw.push({ data: o.kind === 'perm' ? null : { json: () => ({ k: 'sess' }) }, waitUntil: nop })
      await wait(6000)
      macUp = true
    },
    /** 누른다: 앱이 먼저 앞으로 오고(있으면), 서비스 워커는 그 뒤에 깬다 */
    async tap() {
      const n = tray[tray.length - 1]
      n.close()
      const click = (): void => sw.notificationclick({ notification: n, waitUntil: nop })
      if (page && hidden) { hidden = false; page.fire('visibilitychange'); page.fire('pageshow') }
      if (!page && o.click === 'never') page = open('/')
      if (o.click !== 'never') later(click, o.click === 'slow' ? 4000 : 50)
      await settle()
    },
    async icon() { hidden = false; page.fire('visibilitychange'); await settle() },
    swipe() { tray = [] }
  }
}
type W = ReturnType<typeof world>
const at = (w: W): string => w.page.st.sel ?? w.page.st.tab
const WANT: Record<Kind, string> = { one: 'b', many: 'chats', perm: 'b', late: 'b' }
const LOG: Record<Kind, [string, string]> = { one: ['chat', 'opened'], many: ['many', 'list'], perm: ['perm', 'opened'], late: ['late', 'opened'] }

for (const kind of ['one', 'many', 'perm', 'late'] as const) {
  for (const state of ['앞', '뒤', '꺼짐'] as const) {
    test(`${kind} 알림 × ${state}: 가리킨 곳이 열리고 한 줄 남는다`, async () => {
      const w = world({ kind })
      await w.start()
      if (state !== '앞') await w.leave()
      if (state === '꺼짐') w.kill()
      await w.push()
      await w.tap()
      await w.wait(20_000)
      assert.equal(at(w), WANT[kind])
      assert.deepEqual(w.taps.map((t) => [t.kind, t.via, t.result]), [[LOG[kind][0], state === '꺼짐' ? 'url' : 'signal', LOG[kind][1]]])
    })
  }
  test(`${kind} 알림: 캐시가 4초 늦게 적히고 postMessage는 안 와도 열린다`, async () => {
    const w = world({ kind, click: 'slow', post: false })
    await w.start()
    await w.leave()
    await w.push()
    await w.tap()
    await w.wait(1000)
    assert.equal(at(w), 'a')
    await w.wait(15_000)
    assert.equal(at(w), WANT[kind])
    assert.ok(w.taps.some((t) => t.via === 'cache' && t.result === LOG[kind][1]))
  })
}

test('focus()가 끝나지 않아도 신호는 간다', async () => {
  const w = world({ kind: 'one', focusHangs: true })
  await w.start(); await w.leave(); await w.push(); await w.tap(); await w.wait(100)
  assert.equal(at(w), 'b')
  assert.equal(w.taps[0].via, 'signal')
})

test('늦은 신호: 사용자가 먼저 화면을 만졌으면 옮기지 않고 단추만 띄운다. 쓰던 글은 그대로다', async () => {
  const w = world({ kind: 'one', click: 'slow', post: false })
  await w.start(); await w.leave(); await w.push(); await w.tap()
  await w.wait(1000)
  w.page.touch()
  w.page.$('#input').value = '쓰던 글'
  await w.wait(15_000)
  assert.equal(at(w), 'a')
  assert.equal(w.page.$('#input').value, '쓰던 글')
  assert.ok(w.taps.some((t) => t.result === 'held'))
  w.page.toasts.at(-1).u.fn()
  assert.equal(at(w), 'b')
  w.page.api.openChat('a')
  assert.equal(w.page.$('#input').value, '쓰던 글')
})

test('앱을 쓰던 중에 뜬 알림은 방금 화면을 만졌어도 바로 연다', async () => {
  const w = world({ kind: 'one' })
  await w.start(); await w.leave(); await w.icon()
  w.page.touch()
  await w.push()
  w.page.touch()
  await w.tap(); await w.wait(100)
  assert.equal(at(w), 'b')
})

test('iOS가 누름을 알려 주지 않음: 옮기지 않고 "열기" 단추를 띄우고 gone으로 남긴다', async () => {
  for (const closed of [false, true]) {
    const w = world({ kind: 'one', click: 'never' })
    await w.start(); await w.leave(); if (closed) w.kill()
    await w.push(); await w.tap(); await w.wait(15_000)
    assert.equal(at(w), closed ? 'chats' : 'a')
    assert.deepEqual(w.taps.map((t) => [t.kind, t.via, t.result]), [['chat', 'none', 'gone']])
    assert.equal(w.page.toasts.length, 1)
    w.page.toasts[0].u.fn()
    assert.equal(at(w), 'b')
  }
})

test('알림을 치우고 아이콘으로 열어도 끌고 가지 않는다. 알림이 남아 있으면 단추도 없고 한 번만 적는다', async () => {
  const w = world({ kind: 'one' })
  await w.start(); await w.leave(); await w.push(); await w.icon(); await w.wait(15_000)
  assert.equal(w.page.toasts.length, 0)
  await w.leave(); await w.icon(); await w.wait(15_000)
  assert.deepEqual(w.taps.map((t) => t.result), ['there'])
  await w.leave(); w.swipe(); await w.icon(); await w.wait(15_000)
  assert.equal(at(w), 'a')
  assert.equal(w.page.toasts.length, 1)
  await w.leave(); await w.icon(); await w.wait(15_000)
  assert.equal(w.page.toasts.length, 1, '같은 알림으로 되풀이하지 않는다')
})

test('승인 알림: 대기 중이면 그 대화 위에 카드가 뜨고, 어느 대화인지 모르면 승인 탭으로 간다', async () => {
  const w = world({ kind: 'perm', perms: [{ id: 'p1', chatId: 'b' }] })
  await w.start(); await w.leave(); await w.push(); await w.tap(); await w.wait(5000)
  assert.equal(at(w), 'b')
  assert.equal(w.page.st.permHidden, false)
  assert.equal(w.page.st.perms.length, 1)
  const q = world({ kind: 'perm', pending: { count: 2, from: null }, perms: [{ id: 'p1', chatId: 'b' }, { id: 'p2', chatId: 'c' }] })
  await q.start(); await q.leave(); await q.push(); await q.tap(); await q.wait(5000)
  assert.equal(at(q), 'perms')
})

test('작업자 실패 알림은 승인 탭이 아니라 목록으로 간다', async () => {
  const w = world({ kind: 'perm', pending: { count: 0, worker: true } })
  await w.start(); await w.leave(); await w.push(); await w.tap(); await w.wait(5000)
  assert.equal(at(w), 'chats')
})

test('닫힌 작업자의 완료 알림은 지휘자 대화로 간다. 지휘자도 닫혔으면 기록으로 다시 연다', async () => {
  const pending = { count: 0, session: { at: 0, notes: [note('w9', { thread: TH, worker: true })] } }
  const w = world({ kind: 'one', pending })
  await w.start(); await w.leave(); await w.push(); await w.tap(); await w.wait(5000)
  assert.equal(at(w), 'b')
  const chats: Any[] = [{ id: 'a', role: 'chat' }]
  const q = world({ kind: 'one', pending, chats, rooms: { [TH]: 'again' } })
  await q.start(); await q.leave(); await q.push(); await q.tap(); await q.wait(5000)
  assert.equal(at(q), 'again')
})

test('잠긴 채 누르면 풀린 뒤에 열고, 찾는 사이 연결이 끊기면 다시 붙은 뒤 이어서 연다', async () => {
  const w = world({ kind: 'one' })
  await w.start(); await w.leave(); await w.push()
  w.page.lock(true)
  await w.tap(); await w.wait(3000)
  assert.equal(at(w), 'a')
  w.page.touch() // 잠금을 푸는 누름
  w.page.lock(false)
  void w.page.api.refreshAll(); await w.wait(1000)
  assert.equal(at(w), 'b')
  const q = world({ kind: 'one', chats: [{ id: 'a', role: 'chat' }], rooms: { [TH]: 'again' } })
  await q.start(); await q.leave(); await q.push()
  const ws = q.page.st.ws
  await q.tap(); await q.wait(55)
  ws.readyState = 3 // 여는 요청은 갔지만 목록을 다시 받기 전에 끊김
  await q.wait(1000)
  assert.equal(q.page.toasts.length, 0)
  ws.readyState = 1
  void q.page.api.refreshAll(); await q.wait(1000)
  assert.equal(at(q), 'again')
})

test('맥이 다시 켜져 보던 대화를 되살리는 사이 누른 알림을, 되살린 대화가 덮지 않는다', async () => {
  const old = 'bbbbbbbb-1111-4111-8111-111111111111'
  const w = world({ kind: 'one', rooms: { [old]: 'a2' }, resumeMs: 3000 })
  await w.start('')
  w.page.st.sel = 'gone'; w.page.st.view = { id: 'gone', thread: old, role: 'chat', ids: [] }
  await w.push()
  void w.page.api.refreshAll()
  await w.tap(); await w.wait(1000)
  assert.equal(at(w), 'b')
  await w.wait(10_000)
  assert.equal(at(w), 'b')
})

test('맥: 승인을 부른 대화는 처리된 뒤에도 10분 동안 알려 주고, 잠긴 폰에는 id만, 푸시 본문에는 싣지 않는다', async () => {
  let t = 1_000_000
  let live: Any = { count: 1, from: { chatId: 'b', thread: TH } }
  const sent: Any[] = []
  const subs = [{ id: 's', endpoint: 'https://web.push.apple.com/x' }]
  const svc = new PushService({ store: { list: () => subs } as Any, prefs: memoryPrefs(), vapid: async () => vapidFromPrivate('c3'.repeat(32)), send: async (_e: Any, _h: Any, b: Any) => (sent.push(b), 201), pending: () => live, now: () => t } as Any)
  await svc.notifyApproval({ urgent: true, sameChatPending: false, minIntervalSec: 0, from: { chatId: 'b', thread: TH } })
  assert.deepEqual(sent, [undefined])
  live = { count: 0 }
  assert.deepEqual(svc.pending().from, { chatId: 'b', thread: TH })
  assert.deepEqual(LockGate.prototype.push.call({}, svc.pending()).from, { chatId: 'b' })
  t += 11 * 60_000
  assert.equal(svc.pending().from, undefined)
})

test('누름 기록: 정해 둔 낱말과 숫자만 받는다', () => {
  assert.deepEqual(parseTapReports([{ kind: 'chat', via: 'none', result: 'gone', ms: 12.4, ago: 3, title: '비밀', id: 'b' }, { kind: '제목', via: 'url', result: 'opened' }, null]), [{ kind: 'chat', via: 'none', result: 'gone', ms: 12, ago: 3 }])
  assert.throws(() => parseTapReports('x'))
})
