// 폰 목록의 즐겨찾기를 실제 Chrome으로 확인한다 (가짜 서버, 지어낸 대화): 맨 위 묶음, 중복 없음, 밀기 버튼, 더보기 메뉴, 맥에서 바꾼 것 반영
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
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
let logs: Any[] = []
let past: Any[] = []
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

function reply(m: string, a: Any[]): unknown {
  if (m === 'chat.list') return chats
  if (m === 'chats.list') return logs
  if (m === 'history.list') return past
  if (m === 'projects.list') return { projects: [{ id: 'p1', name: '논문', pinned: false, missing: false, lastUsedAt: 1 }], last: null }
  if (m === 'chats.favorite') { logs.find((x) => x.id === a[0]).favorite = a[1]; emit('chats:changed'); return { favorite: a[1] } }
  if (m === 'history.favorite') {
    const p = past.find((x) => x.id === a[0]), c = chats.find((x) => x.thread === a[0])
    if (p) p.favorite = a[1]
    if (c) { c.favorite = a[1]; emit('chat:info', c) }
    emit('history:changed')
    return { favorite: a[1] }
  }
  if (/^(chat\.history|chat\.queue|perm\.pending|secret\.pending|session\.unread|snippets\.list|agents\.list)$/.test(m)) return []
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
    w.send(JSON.stringify(fail && /favorite/.test(m) ? { id: n, err: fail } : { id: n, r: reply(m, a) }))
  }))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
  chrome = await launchChrome(bin)
  await chrome.tab.cdp('Page.enable')
  await chrome.tab.cdp('Emulation.setDeviceMetricsOverride', { width: 375, height: 900, deviceScaleFactor: 2, mobile: true })
  await chrome.tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true })
})
after(async () => {
  await chrome?.close()
  wss?.close()
  srv?.closeAllConnections()
  srv?.close()
})

const now = Date.now()
const log = (n: number, title: string, ago: number, o: Any = {}) => ({ id: id(n), agent: 'claude', title, createdAt: 1, updatedAt: now - ago, count: 2, lastText: '답', lastRole: 'assistant', resumable: true, ...o })
async function load() {
  fail = ''
  chats = [
    { id: 'o1', thread: id(6), title: '보고서', status: 'idle', role: 'orchestrator', agent: 'claude', favorite: true, activeAt: now - 3000 },
    { id: 'w1', thread: 'w1', title: '표 담당', status: 'idle', role: 'worker', parentId: 'o1', agent: 'codex' },
    { id: 'o2', title: '첫 응답 전', status: 'idle', role: 'orchestrator', agent: 'claude' },
    { id: 'c1', thread: id(1), title: '빌드 점검', status: 'running', role: 'chat', agent: 'claude' }
  ]
  logs = [log(1, '빌드 점검', 1000, { openChatId: 'c1', status: 'running' }), log(2, '참고 문헌', 2000, { favorite: true, projectId: 'p1' }), log(3, '여행 일정', 4000), log(4, '빈 채팅', 5000, { count: 0, lastText: '' })]
  past = [
    { id: id(7), agent: 'claude', title: '지난 정리', updatedAt: now - 9000, lastMessage: '끝', lastMessageRole: 'assistant', workerCount: 0, restorable: true, favorite: true },
    { id: id(8), agent: 'claude', title: '옛 작업', updatedAt: now - 8000, lastMessage: '끝', lastMessageRole: 'assistant', workerCount: 0, restorable: true }
  ]
  await chrome.tab.goto(base)
  await until(`document.querySelectorAll('#chatsPane .favmk').length>=3`)
  calls = []
}
/** 구역 제목 → 그 아래 줄 제목들 */
const sections = (): Promise<Record<string, string[]>> => js(`(function(){var o={},k='';[].forEach.call(document.querySelectorAll('#chatsPane .hsec,#chatsPane .row .t'),function(e){if(e.classList.contains('hsec'))o[k=e.firstChild.textContent]=[];else(o[k]=o[k]||[]).push(e.textContent)});return o})()`)
const sw = (t: string) => `[].find.call(document.querySelectorAll('#chatsPane .sw'),function(e){return e.querySelector('.t').textContent===${JSON.stringify(t)}})`
async function swipe(t: string) {
  const p = await js(`(function(){var e=${sw(t)};e.scrollIntoView({block:'center'});var b=e.getBoundingClientRect();return {x:b.right-30,y:b.top+b.height/2}})()`)
  await chrome.tab.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] })
  for (let i = 1; i <= 8; i++) await chrome.tab.cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.max(1, p.x - 40 * i), y: p.y }] })
  await chrome.tab.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(350)
}

test('즐겨찾기가 맨 위에 최근 활동 순으로 모이고, 다른 구역에는 다시 나오지 않는다', { skip }, async () => {
  await load()
  const s = await sections()
  assert.equal(Object.keys(s)[0], '즐겨찾기')
  assert.deepEqual(s['즐겨찾기'], ['참고 문헌', '보고서', '지난 정리'])
  assert.deepEqual(s['실행 중'], ['빌드 점검'])
  const all = Object.values(s).flat()
  assert.equal(new Set(all).size, all.length, JSON.stringify(s))
  // 지난 작업의 개수에서도 빠진다
  assert.match(await js(`document.querySelector('#chatsPane .past .fold').textContent`), /1/)
  assert.match(await js(`${sw('참고 문헌')}.textContent`), /논문/, '어느 프로젝트인지 보인다')
})

test('밀기: 즐겨찾기 버튼이 44px 이상이고 서로 겹치지 않는다. 작업자·빈 대화에는 없다', { skip }, async () => {
  await load()
  await swipe('여행 일정')
  const b = await js(`[].map.call(${sw('여행 일정')}.querySelectorAll('.favb,.edit,.del'),function(e){var b=e.getBoundingClientRect(),s=e.lastChild.getBoundingClientRect();return {l:b.left,r:b.right,w:b.width,h:b.height,v:getComputedStyle(e).visibility,fit:s.left>=b.left&&s.right<=b.right}}).sort(function(a,b){return a.l-b.l})`)
  assert.equal(b.length, 3)
  for (const x of b) assert.ok(x.w >= 44 && x.h >= 44 && x.v === 'visible' && x.fit, JSON.stringify(x))
  assert.ok(b[0].r <= b[1].l && b[1].r <= b[2].l && b[2].r === 375)
  for (const t of ['새 채팅', '첫 응답 전']) assert.equal(await js(`${sw(t)}.querySelectorAll('.favb').length`), 0, t)
  await js(`[].forEach.call(document.querySelectorAll('#chatsPane .fold'),function(e){if(/쉬는/.test(e.textContent))e.click()})`)
  assert.equal(await js(`[].filter.call(document.querySelectorAll('#chatsPane .row.child'),function(e){return e.parentNode.querySelector('.favb')}).length`), 0)
})

test('켜고 끄기: 채팅·지난 작업·열린 지휘자가 바로 옮겨지고, 확인 창은 없다', { skip }, async () => {
  await load()
  await swipe('여행 일정')
  await js(`${sw('여행 일정')}.querySelector('.favb').click()`)
  await until(`/추가했어요/.test(document.querySelector('#toast').textContent)`)
  assert.equal(await js(`document.querySelector('#confirmsheet').hidden`), true)
  assert.deepEqual((await sections())['즐겨찾기'], ['참고 문헌', '보고서', '여행 일정', '지난 정리'])
  await js(`${sw('지난 정리')}.querySelector('.favb').click()`)
  await js(`${sw('보고서')}.querySelector('.favb').click()`)
  await until(`document.querySelectorAll('#chatsPane .favmk').length===2`)
  assert.deepEqual(calls.filter((c) => /favorite/.test(c[0])), [['chats.favorite', [id(3), true]], ['history.favorite', [id(7), false]], ['history.favorite', [id(6), false]]])
  assert.deepEqual((await sections())['즐겨찾기'], ['참고 문헌', '여행 일정'])
  // 하나도 없으면 구역이 없다
  for (const l of logs) l.favorite = false
  emit('chats:changed')
  await until(`!document.querySelector('#chatsPane .favmk')`)
  assert.equal((await sections())['즐겨찾기'], undefined)
})

test('맥에서 바꾼 것이 바로 보이고, 실패하면 이유를 알리고 그대로 둔다', { skip }, async () => {
  await load()
  logs[2].favorite = true
  emit('chats:changed')
  chats[0] = { ...chats[0], favorite: false }
  emit('chat:info', chats[0])
  await until(`${sw('여행 일정')}.querySelector('.favmk')&&!${sw('보고서')}.querySelector('.favmk')`)
  assert.deepEqual((await sections())['즐겨찾기'], ['참고 문헌', '여행 일정', '지난 정리'])
  fail = '저장 실패'
  await js(`${sw('참고 문헌')}.querySelector('.favb').click()`)
  await until(`/저장 실패/.test(document.querySelector('#toast').textContent)`)
  assert.equal((await sections())['즐겨찾기'].length, 3)
})

test('대화 안 더보기 메뉴에서도 바꾼다', { skip }, async () => {
  await load()
  await js(`${sw('보고서')}.querySelector('.row').click()`)
  await until(`!document.querySelector('#v-chat').hidden`)
  await js(`document.querySelector('#moreBtn').click()`)
  assert.equal(await js(`document.querySelector('#moremenu .favmi .t').textContent`), '즐겨찾기 해제')
  assert.ok(await js(`document.querySelector('#moremenu .favmi').offsetHeight`) >= 44)
  await js(`document.querySelector('#moremenu .favmi').click()`)
  await until(`/해제했어요/.test(document.querySelector('#toast').textContent)`)
  await js(`document.querySelector('#moreBtn').click()`)
  assert.equal(await js(`document.querySelector('#moremenu .favmi .t').textContent`), '즐겨찾기에 추가')
})
