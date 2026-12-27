// 폰의 "백그라운드 실행 중"을 실제 Chrome으로 확인한다 (가짜 서버, 지어낸 대화): 목록, 대화 화면의 줄, 시작·끝 반영, 다시 연결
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
let chats: Any[] = []
let logs: Any[] = []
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

function reply(m: string): unknown {
  if (m === 'chat.list') return chats
  if (m === 'chats.list') return logs
  if (m === 'projects.list') return { projects: [{ id: 'p1', name: '논문', pinned: false, missing: false, lastUsedAt: 1 }], last: null }
  if (/^(chat\.history|history\.list|chat\.queue|perm\.pending|secret\.pending|session\.unread|snippets\.list|agents\.list)$/.test(m)) return []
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
    const { id: n, m } = JSON.parse(String(d))
    w.send(JSON.stringify({ id: n, r: reply(m) }))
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
const MIN = 60_000
const cmd = (title: string, ago: number) => ({ id: title + ago, kind: 'command', title, startedAt: now - ago })
const log = (n: number, title: string, o: Any = {}) => ({ id: id(n), agent: 'claude', title, createdAt: 1, updatedAt: now - n * 1000, count: 2, lastText: '답', lastRole: 'assistant', resumable: true, ...o })
async function load() {
  chats = [
    { id: 'o1', thread: id(6), title: '보고서', status: 'done', role: 'orchestrator', agent: 'claude' },
    { id: 'w1', thread: 'w1', title: '표 담당', status: 'done', role: 'worker', parentId: 'o1', agent: 'claude', background: [cmd('시험 돌리기', 17 * MIN + 5000)] },
    { id: 'w2', thread: 'w2', title: '그림 담당', status: 'done', role: 'worker', parentId: 'o1', agent: 'codex' },
    { id: 'c1', thread: id(1), title: '빌드 점검', status: 'done', role: 'chat', agent: 'claude', background: [{ id: 'a', kind: 'subagent', title: '자료 조사', startedAt: now - 30_000 }, cmd('', 10 * MIN)] },
    { id: 'c2', thread: id(2), title: '일정', status: 'done', role: 'chat', agent: 'claude' }
  ]
  logs = [log(1, '빌드 점검', { openChatId: 'c1', status: 'done' }), log(2, '일정', { openChatId: 'c2', status: 'done' })]
  await js(`sessionStorage.clear()`).catch(() => {})
  await chrome.tab.goto(base)
  await until(`document.querySelectorAll('#chatsPane .row').length>=4`)
}
const sections = (): Promise<Record<string, string[]>> => js(`(function(){var o={},k='';[].forEach.call(document.querySelectorAll('#chatsPane .hsec,#chatsPane .row .t'),function(e){if(e.classList.contains('hsec'))o[k=e.textContent]=[];else(o[k]=o[k]||[]).push(e.textContent)});return o})()`)
const row = (t: string) => `[].find.call(document.querySelectorAll('#chatsPane .row'),function(e){return e.querySelector('.t').textContent===${JSON.stringify(t)}})`
const text = (sel: string): Promise<string> => js(`document.querySelector(${JSON.stringify(sel)}).textContent`)
const open = async (t: string) => {
  await js(`${row(t)}.click()`)
  await until(`!document.querySelector('#v-chat').hidden&&document.querySelector('#title').textContent===${JSON.stringify(t)}`)
}
const shown = `document.querySelector('#bgbar').offsetHeight>0`

test('목록: 답이 끝났어도 도는 일이 있으면 실행 중 묶음에 "백그라운드 실행 중"으로 보인다', { skip }, async () => {
  await load()
  const s = await sections()
  assert.deepEqual(s['실행 중2'], ['보고서', '표 담당', '빌드 점검'], '쉬는 작업자는 접는다')
  assert.equal(await js(`${row('보고서')}.querySelector('.st').textContent`), '백그라운드 실행 중', '지휘자 줄은 작업자의 것까지')
  assert.equal(await js(`${row('빌드 점검')}.querySelector('.st.background').textContent`), '백그라운드 실행 중')
  assert.ok(!(await js(`!!${row('빌드 점검')}.querySelector('.mark.run')`)), '답하는 중 표시와 다르다')
  assert.equal(await text('#chatsSub'), '백그라운드 2개')
  assert.ok(!(await js(`!!${row('일정')}.querySelector('.st.background')`)))
})

test('대화 화면: 위쪽 상태와 한 줄 요약, 누르면 제목과 경과 시간', { skip }, async () => {
  await load()
  await open('빌드 점검')
  assert.equal(await text('#chatSub .st'), '백그라운드 실행 중')
  assert.match(await js(`document.querySelector('#headBtn').getAttribute('aria-label')`), /백그라운드 실행 중/)
  assert.match(await text('#bgbar .bgsum'), /^서브에이전트 1개 실행 중 · 백그라운드 명령 1개 실행 중 · 10분 \d+초$/)
  assert.ok((await js(`document.querySelector('.bghead').offsetHeight`)) >= 44)
  assert.ok(await js(`(function(){var t=document.querySelector('#talkTip');return !t||!t.offsetHeight})()`), '처음 안내가 이 줄을 가리지 않는다')
  assert.ok(await js(`document.querySelector('#stop').hidden`), '답하는 중이 아니므로 중지 단추는 없다')
  const before = await text('#bgbar .bgsum')
  await until(`document.querySelector('#bgbar .bgsum').textContent!==${JSON.stringify(before)}`, 3000)
  await js(`document.querySelector('.bghead').click()`)
  assert.equal(await js(`document.querySelector('.bghead').getAttribute('aria-expanded')`), 'true')
  assert.deepEqual(await js(`[].map.call(document.querySelectorAll('#bgbar .bgname'),function(e){return e.textContent})`), ['자료 조사', '백그라운드 명령'])
  assert.match(await js(`document.querySelectorAll('#bgbar .bgtime')[1].textContent`), /^10분 \d+초$/)
  assert.ok(await js(`document.documentElement.scrollWidth<=innerWidth`))
})

test('맥에서 시작·끝나면 바로 바뀌고 남지 않는다. 지휘자 대화는 작업자의 변화도 따른다', { skip }, async () => {
  await load()
  await open('보고서')
  assert.match(await text('#bgbar .bgsum'), /^백그라운드 명령 1개 실행 중 · 17분/)
  await js(`document.querySelector('.bghead').click()`)
  assert.equal(await text('#bgbar .bgname'), '표 담당: 시험 돌리기')
  delete chats[1].background
  emit('chat:info', chats[1])
  await until(`!(${shown})&&document.querySelector('#chatSub .st').textContent==='완료'`)
  chats[2].status = 'running'
  emit('chat:info', { ...chats[2], runningSince: Date.now() })
  await until(`${shown}&&/^작업자 1개 실행 중/.test(document.querySelector('#bgbar .bgsum').textContent)`)
  chats.splice(2, 1)
  emit('chat:closed', { ids: ['w2'] })
  await until(`!(${shown})&&document.querySelector('#chatSub .st').textContent==='완료'`)
  chats[0].background = [cmd('빌드', 1000)]
  emit('chat:info', chats[0])
  await until(`${shown}&&document.querySelector('#chatSub .st').textContent==='백그라운드 실행 중'`)
  chats[0].status = 'running'
  emit('chat:info', chats[0])
  await until(`document.querySelector('#chatSub .st').textContent==='실행 중'`)
  assert.ok(await js(shown), '답하는 중에도 무엇이 도는지는 보인다')
})

test('연결이 끊긴 사이 끝났으면 다시 연결한 뒤 지워지고, 새로 열어도 맞다', { skip }, async () => {
  await load()
  await open('빌드 점검')
  assert.ok(await js(shown))
  delete chats[3].background
  for (const w of wss.clients) w.terminate()
  await until(`!(${shown})&&document.querySelector('#chatSub .st').textContent==='완료'`, 15000)
  chats[3].background = [cmd('다시', 1000)]
  await chrome.tab.goto(base)
  await until(`${shown}`)
  await open('빌드 점검')
  assert.equal(await text('#chatSub .st'), '백그라운드 실행 중')
})
