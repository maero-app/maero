// 폰의 오케스트레이션 삭제를 실제 Chrome으로 확인한다 (가짜 서버, 지어낸 대화): 밀기, 더보기 메뉴, 확인 시트, 실행 취소, 실행 중 안내, 창 닫힘.
// ORCH_DELETE_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'

const bin = chromeBin()
const skip = !bin ? 'Chrome 없음' : false
const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
let chrome: Chrome
let srv: http.Server
let wss: WebSocketServer
let base = ''
let calls: [string, Any[]][] = []
let chats: Any[] = []
let past: Any[] = []
let trashed: Any[] = []
let fail = ''
const emit = (e: string, ...a: unknown[]) => { for (const w of wss.clients) w.send(JSON.stringify({ e, a })) }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const js = async (expr: string): Promise<Any> => {
  const r: Any = await chrome.tab.cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
async function until(expr: string, ms = 5000) {
  const t = Date.now()
  while (!(await js(expr))) {
    if (Date.now() - t > ms) throw new Error('시간 초과: ' + expr)
    await sleep(30)
  }
}

const SHOTS = process.env.ORCH_DELETE_SHOTS
async function shot(name: string) {
  if (!SHOTS) return
  await sleep(250)
  mkdirSync(SHOTS, { recursive: true })
  const r: Any = await chrome.tab.cdp('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'))
}

function reply(m: string, a: Any[]): unknown {
  if (m === 'chat.list') return chats
  if (m === 'history.list') return past
  if (m === 'chat.page') return { events: [{ type: 'user', text: '보고서 정리해 줘', prepended: false }, { type: 'text', msgId: 'a', key: 'a', text: '정리를 끝냈습니다.' }], cursor: null, seq: 0 }
  if (m === 'chat.stop') { const c = chats.find((x) => x.id === a[0]); c.status = 'stopped'; emit('chat:info', c); return null }
  if (m === 'history.delete') {
    const root = chats.find((x) => x.thread === a[0]), p = past.find((x) => x.id === a[0])
    const ids = root ? [root.id, ...chats.filter((x) => x.parentId === root.id).map((x) => x.id)] : []
    // 맥처럼 창 닫힘 알림이 응답보다 먼저 간다
    for (const x of ids) emit('chat:closed', { ids: [x], parentId: '', by: 'manual' })
    chats = chats.filter((x) => !ids.includes(x.id))
    past = past.filter((x) => x.id !== a[0])
    const saved = p ?? (root.favorite === undefined ? null : row(a[0], root.title))
    if (saved) trashed.push(saved)
    emit('history:changed')
    return { ok: true, restorable: !!saved }
  }
  if (m === 'history.restore') { past.push(trashed.pop()); emit('history:changed'); return { ok: true } }
  if (/^(chats\.list|chat\.history|chat\.queue|perm\.pending|secret\.pending|session\.unread|snippets\.list|agents\.list)$/.test(m)) return []
  if (m === 'lock.state' || m === 'lock.use') return { on: false, open: false, gap: 300000, can: true }
  return null
}

before(async () => {
  if (!bin) return
  srv = http.createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]
    if (p.startsWith('/api/')) return void res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    const a = ASSETS[p === '/' ? '/index.html' : p]
    if (!a) return void res.writeHead(404).end()
    res.writeHead(200, { 'content-type': a.type, 'cache-control': 'no-store' }).end(a.body)
  })
  wss = new WebSocketServer({ server: srv, path: '/ws' })
  wss.on('connection', (w) => w.on('message', (d) => {
    const { id: n, m, a } = JSON.parse(String(d))
    calls.push([m, a])
    w.send(JSON.stringify(fail && m === 'history.delete' ? { id: n, err: fail } : { id: n, r: reply(m, a) }))
  }))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
  chrome = await launchChrome(bin)
  await chrome.tab.cdp('Page.enable')
  await chrome.tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await chrome.tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true })
})
after(async () => {
  await chrome?.close()
  wss?.close()
  srv?.closeAllConnections()
  srv?.close()
})

const row = (i: string, title: string) => ({ id: i, agent: 'claude', title, updatedAt: Date.now() - 9000, lastMessage: '정리를 끝냈습니다', lastMessageRole: 'assistant', workerCount: 2, restorable: true })
async function load(status = 'idle') {
  fail = ''
  trashed = []
  chats = [
    { id: 'o1', thread: id(6), title: '보고서', status: 'idle', role: 'orchestrator', agent: 'claude', favorite: false },
    { id: 'w1', thread: 'w1', title: '표 담당', status, role: 'worker', parentId: 'o1', agent: 'codex' },
    { id: 'o2', thread: id(5), title: '첫 응답 전', status: 'idle', role: 'orchestrator', agent: 'claude' }
  ]
  past = [row(id(7), '지난 정리'), row(id(8), '옛 작업')]
  await chrome.tab.goto(base)
  await until(`!!document.querySelector('#chatsPane .past .fold')`)
  await js(`(function(){var f=document.querySelector('#chatsPane .past .fold');if(f.getAttribute('aria-expanded')!=='true')f.click()})()`)
  await until(`!!(${sw('지난 정리')})`)
  calls = []
}
const sw = (t: string) => `[].find.call(document.querySelectorAll('#chatsPane .sw'),function(e){return e.querySelector('.t').textContent===${JSON.stringify(t)}})`
async function swipe(t: string) {
  const p = await js(`(function(){var e=${sw(t)};e.scrollIntoView({block:'center'});var b=e.getBoundingClientRect();return {x:b.right-30,y:b.top+b.height/2}})()`)
  await chrome.tab.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] })
  for (let i = 1; i <= 8; i++) await chrome.tab.cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.max(1, p.x - 40 * i), y: p.y }] })
  await chrome.tab.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(350)
}

const sent = () => calls.filter((c) => /^(history\.(delete|restore)|chat\.(stop|close))$/.test(c[0]))
const sheet = () => js(`document.querySelector('#confirmsheet').textContent`)
const toastText = (re: string) => until(`/${re}/.test(document.querySelector('#toast').textContent)`)
const has = (t: string) => js(`!!(${sw(t)})`)
const press = (sel: string) => js(`document.querySelector(${JSON.stringify(sel)}).click()`)

test('밀기: 열린 오케스트레이터와 지난 작업에 삭제가 있고 작업자에는 없다. 버튼은 44px 이상이고 겹치지 않는다', { skip }, async () => {
  await load()
  for (const [t, n] of [['보고서', 3], ['지난 정리', 3], ['첫 응답 전', 2], ['표 담당', 1]] as const) {
    await swipe(t)
    const b = await js(`[].map.call(${sw(t)}.querySelectorAll('.favb,.edit,.del'),function(e){var b=e.getBoundingClientRect();return {c:e.className,l:b.left,r:b.right,w:b.width,h:b.height,v:getComputedStyle(e).visibility}}).sort(function(a,b){return a.l-b.l})`)
    assert.equal(b.length, n, t)
    for (const x of b) assert.ok(x.w >= 44 && x.h >= 44 && x.v === 'visible', JSON.stringify(x))
    for (let i = 1; i < b.length; i++) assert.ok(b[i - 1].r <= b[i].l)
    assert.equal(/del/.test(b[b.length - 1].c), t !== '표 담당', t)
    if (t !== '표 담당') await shot(t === '보고서' ? '1-swipe-open' : t === '지난 정리' ? '2-swipe-past' : '3-swipe-new')
  }
  assert.deepEqual(sent(), [], '밀기만으로는 지우지 않는다')
})

test('지난 작업: 확인 시트 → 삭제 → 실행 취소. 취소를 누르면 지우지 않는다', { skip }, async () => {
  await load()
  await js(`${sw('지난 정리')}.querySelector('.del').click()`)
  assert.match(await sheet(), /오케스트레이션을 삭제할까요\?지난 정리.*되돌릴 수 있어요/)
  assert.doesNotMatch(await sheet(), /닫혀요/)
  await shot('4-confirm-past')
  await press('#confirmsheet .cancel')
  assert.deepEqual(sent(), [])
  await js(`${sw('지난 정리')}.querySelector('.del').click()`)
  await press('#confirmsheet .danger')
  await toastText('삭제했어요')
  assert.deepEqual([await has('지난 정리'), await has('옛 작업')], [false, true])
  await shot('5-toast-undo')
  await press('#toast .undo')
  await toastText('되살렸어요')
  await until(`!!(${sw('지난 정리')})`)
  assert.deepEqual(sent(), [['history.delete', [id(7)]], ['history.restore', [id(7)]]])
})

test('열린 오케스트레이터: 더보기 메뉴 삭제. 작업자까지 닫힌다고 알리고 목록으로 돌아온다', { skip }, async () => {
  await load()
  await js(`${sw('보고서')}.querySelector('.row').click()`)
  await until(`!document.querySelector('#v-chat').hidden`)
  await press('#moreBtn')
  assert.deepEqual(await js(`[].slice.call(document.querySelectorAll('#moremenu .end')).map(function(e){return e.querySelector('.t').textContent})`), ['채팅 닫기', '오케스트레이션 삭제'])
  assert.ok(await js(`document.querySelector('#moremenu .del').offsetHeight`) >= 44)
  await shot('6-more-menu')
  await press('#moremenu .del')
  assert.match(await sheet(), /작업자 1개가 함께 닫혀요/)
  await shot('7-confirm-open')
  await press('#confirmsheet .danger')
  await toastText('오케스트레이션을 삭제했어요')
  await until(`document.querySelector('#v-chat').hidden`)
  assert.deepEqual([await has('보고서'), await has('표 담당')], [false, false])
  await press('#toast .undo')
  await until(`!!(${sw('보고서')})`)
  // 작업자 대화에는 삭제가 없다
  await load()
  await js(`${sw('표 담당')}.querySelector('.row').click()`)
  await until(`!document.querySelector('#v-chat').hidden`)
  await press('#moreBtn')
  assert.equal(await js(`document.querySelectorAll('#moremenu .del').length`), 0)
})

test('작업자가 실행 중이면 중지를 먼저 안내하고 지우지 않는다. 중지한 뒤에는 지운다', { skip }, async () => {
  await load('running')
  await js(`${sw('보고서')}.querySelector('.del').click()`)
  assert.match(await sheet(), /실행 중인 오케스트레이션이에요/)
  await shot('8-running')
  await press('#confirmsheet .primary')
  await toastText('이제 삭제할 수 있어요')
  assert.deepEqual(sent(), [['chat.stop', ['w1']]])
  await until(`!!(${sw('보고서')})`)
  await js(`${sw('보고서')}.querySelector('.del').click()`)
  assert.match(await sheet(), /삭제할까요/)
})

test('저장된 기록이 없는 오케스트레이터는 되돌릴 수 없다고 알리고, 실패하면 이유를 보이고 그대로 둔다', { skip }, async () => {
  await load()
  fail = '실행 중인 오케스트레이션은 먼저 중지해 주세요.'
  await js(`${sw('첫 응답 전')}.querySelector('.del').click()`)
  assert.match(await sheet(), /되돌릴 수 없어요/)
  await press('#confirmsheet .danger')
  await toastText('먼저 중지')
  assert.equal(await has('첫 응답 전'), true)
  fail = ''
  await js(`${sw('첫 응답 전')}.querySelector('.del').click()`)
  await press('#confirmsheet .danger')
  await toastText('삭제했어요')
  assert.equal(await js(`document.querySelectorAll('#toast .undo').length`), 0)
  assert.equal(await has('첫 응답 전'), false)
})
