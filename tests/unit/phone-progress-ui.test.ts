// 폰의 진행 줄을 실제 Chrome(390px)으로 확인한다 (가짜 서버, 지어낸 대화): 카드 눌림, 자리, 한 번에 하나, 시간, 조용할 때, 끊김, 동작 줄이기
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { progressText } from '../../src/renderer/src/lib/progress'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'

const bin = chromeBin()
const skip = !bin ? 'Chrome 없음' : false
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
let chrome: Chrome
let srv: http.Server
let wss: WebSocketServer
let base = ''
let chats: Any[] = []
let events: Any[] = []
let onSend: ((m: string, a: Any[]) => unknown) | null = null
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
  if ((m === 'chat.send' || m === 'chat.enqueue') && onSend) return onSend(m, a)
  if (m === 'chat.list') return chats
  if (m === 'chats.list') return chats.map((c, i) => ({ id: c.thread, agent: 'claude', title: c.title, createdAt: 1, updatedAt: 9 - i, count: 2, lastText: '답', lastRole: 'assistant', resumable: true, openChatId: c.id, status: c.status }))
  if (m === 'chat.page') return { events, cursor: null }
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
  wss.on('connection', (w) => w.on('message', async (d) => {
    const { id: n, m, a } = JSON.parse(String(d))
    try { w.send(JSON.stringify({ id: n, r: await reply(m, a ?? []) })) } catch (e) { w.send(JSON.stringify({ id: n, err: (e as Error).message })) }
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

const tool = (n: number, status = 'done', name = 'Bash') => ({ type: 'tool', toolId: 't' + n, name, input: JSON.stringify({ command: 'npm run build -- ' + n }), status })
const say = (n: number, text = `${n}번째 ` + '긴 답변 문단입니다. '.repeat(20)) => ({ type: 'text', msgId: 'm' + n, key: 'm' + n, text, at: 1 })
/** 화면보다 훨씬 긴 대화: 도구 카드·알림·오류·파일·그림이 섞여 있다 */
const long = (): Any[] => [
  { type: 'user', text: '정리해 줘', at: 1 }, ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [say(n), tool(n, n % 3 ? 'done' : 'failed')]),
  { type: 'file', id: 'f', name: '보고서.pdf', size: 1000 }, { type: 'image', id: 'i', name: '없는 그림.png' }, { type: 'notice', text: '알림 한 줄' }, { type: 'error', message: '오류 한 줄' }, say(9)
]
const T0 = () => Date.now() - 125_000
async function load(evs: Any[], o: Any = {}) {
  events = evs
  onSend = null
  chats = [{ id: 'c1', thread: 'c1', title: '빌드 점검', status: 'running', role: 'chat', agent: 'claude', runningSince: T0(), ...o }, { id: 'c2', thread: 'c2', title: '일정', status: 'done', role: 'chat', agent: 'claude' }]
  await js(`sessionStorage.clear()`).catch(() => {})
  await chrome.tab.goto(base)
  await until(`document.querySelectorAll('#chatsPane .row').length>=2`)
  await open('빌드 점검')
  // 느린 기계에서는 '불러오는 중' 화면이 먼저 보인다: 대화가 그려진 뒤에 잰다
  await until(evs.length ? `document.querySelectorAll('#msgs>*').length>1&&!document.querySelector('#msgs>.hint')` : `document.querySelectorAll('#msgs>*').length>1`)
  await sleep(80)
}
const row = (t: string) => `[].find.call(document.querySelectorAll('#chatsPane .row'),function(e){return e.querySelector('.t').textContent===${JSON.stringify(t)}})`
const open = async (t: string) => {
  await js(`${row(t)}.click()`)
  await until(`!document.querySelector('#v-chat').hidden&&document.querySelector('#title').textContent===${JSON.stringify(t)}`)
}

test('대화가 길어도 #msgs의 어떤 자식도 눌리지 않는다 (도구 카드가 2px 줄이 되던 문제)', { skip }, async () => {
  await load([...long(), tool(10, 'running')])
  const low: string[] = await js(`[].filter.call(document.querySelectorAll('#msgs>*'),function(e){return e.scrollHeight>e.offsetHeight+1||e.offsetHeight<16}).map(function(e){return e.className+' '+e.offsetHeight+'/'+e.scrollHeight})`)
  assert.deepEqual(low, [])
  const cards: number[] = await js(`[].map.call(document.querySelectorAll('.toolgrp'),function(e){return e.offsetHeight})`)
  assert.equal(cards.length, 9)
  assert.ok(cards.every((h) => h >= 44), cards.join(' '))
})

test('도구 묶음 요약은 상자 안에서 줄이 바뀌고 화살표가 보인다 (큰 글자 포함)', { skip }, async () => {
  const names = ['browser_click', 'browser_wait', 'browser_tabs', 'browser_screenshot']
  await load([{ type: 'user', text: '눌러 줘', at: 1 }, ...names.map((n, i) => tool(i, i ? 'done' : 'failed', 'mcp__maero__' + n)), say(1), ...names.map((n, i) => tool(10 + i, i === 3 ? 'running' : 'done', 'mcp__maero__' + n)), say(2), tool(20, 'done', 'mcp__x__' + 'very_long_tool_name_'.repeat(5))])
  for (const width of [390, 320]) {
    await chrome.tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 2, mobile: true })
    for (const size of ['', '18px', '26px']) {
      await js(`document.documentElement.style.setProperty('--fs-foot','${size}')`)
      const bad: string[] = await js(`[].flatMap.call(document.querySelectorAll('.toolgrp>button'),function(b){var o=b.getBoundingClientRect(),s=b.querySelector('.sum'),r=document.createRange();r.selectNodeContents(s);var t=r.getBoundingClientRect(),c=b.querySelector('.chev').getBoundingClientRect(),e=[];if(t.right>c.left)e.push('글 '+t.right+'>'+c.left);if(c.width<8||c.right>o.right-8)e.push('화살표 '+c.right+'/'+o.right);if(t.bottom>o.bottom)e.push('아래');return e})`)
      assert.deepEqual(bad, [], `${width}px 글자 ${size || '기본'}`)
    }
  }
  await js(`document.documentElement.style.removeProperty('--fs-foot')`)
  await chrome.tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
})

// ── 진행 줄 ──
/** 지금 보이는 진행 줄: [자리, 글] */
const lines = (): Promise<[string, string][]> => js(`(function(){var b=document.querySelector('#msgs').getBoundingClientRect(),o=[];[].forEach.call(document.querySelectorAll('.prog'),function(e){var r=e.getBoundingClientRect(),m=!!e.closest('#msgs');if(r.height&&(!m||(r.bottom>b.top+8&&r.top<b.bottom-8)))o.push([m?'대화':'위',[].filter.call(e.querySelectorAll('b,.pd,.pt,.pn'),function(x){return x.offsetHeight}).map(function(x){return x.textContent}).join(' | ')])});return o})()`)
const act = async (a: Any) => {
  if (a) chats[0].activity = a; else delete chats[0].activity
  emit('chat:activity', 'c1', a)
  await sleep(120)
}
const status = async (s: string, a?: Any) => {
  chats[0] = { ...chats[0], status: s, activity: a }
  if (!a) delete chats[0].activity
  if (s !== 'running') delete chats[0].runningSince
  emit('chat:info', chats[0])
  await sleep(120)
}
const push = async (...evs: Any[]) => { for (const e of evs) { events.push(e); emit('chat:event', 'c1', e) } await sleep(120) }
const one = async (re: RegExp, where = '대화') => {
  const l = await lines()
  assert.equal(l.length, 1, JSON.stringify(l))
  assert.equal(l[0][0], where)
  assert.match(l[0][1], re)
}
const dist = (): Promise<number> => js(`(function(){var b=document.querySelector('#msgs');return b.scrollHeight-b.scrollTop-b.clientHeight})()`)

test('보낸 직후·생각·도구·도구 사이·답변·승인 대기에 진행 줄이 하나만 보이고, 끝·중지·실패에 사라진다', { skip }, async () => {
  await load(long(), { status: 'idle', runningSince: undefined })
  assert.deepEqual(await lines(), [])
  // 보낸 직후: 맥의 답이 늦어도 바로 보인다
  let done = () => {}
  onSend = () => new Promise<void>((r) => { done = r })
  await js(`(function(){var i=document.querySelector('#input');i.value='이어서 해 줘';i.dispatchEvent(new Event('input'));document.querySelector('#composer').onsubmit({preventDefault:function(){}})})()`)
  await sleep(60)
  await one(/^보내는 중$/)
  const startedAt = T0()
  await push({ type: 'user', text: '이어서 해 줘', at: 2 })
  chats[0].runningSince = startedAt
  await status('running', { kind: 'working', startedAt })
  done()
  await sleep(80)
  await one(/^작업 중 \| 2분 \d+초$/)
  assert.ok(await js(`(function(){var p=document.querySelector('#msgs .prog').getBoundingClientRect(),u=[].slice.call(document.querySelectorAll('#msgs .mwrap.user')).pop().getBoundingClientRect(),c=document.querySelector('#composer').getBoundingClientRect();return p.top>=u.bottom&&p.bottom<=c.top})()`), '보낸 글 바로 아래, 입력란 위')
  assert.equal(await js(`document.querySelector('#talkTip').offsetHeight`), 0, '처음 안내가 진행 줄을 가리지 않는다')
  await act({ kind: 'thinking', startedAt })
  await one(/^생각하는 중 \| 2분/)
  await push(tool(20, 'running'))
  await act({ kind: 'tool', startedAt, since: Date.now() - 65_000, tool: 'Bash', detail: 'npm run build' })
  await one(/^도구 실행 중 \| Bash npm run build \| 2분 \d+초 \| 이 도구는 1분 \d+초째$/)
  assert.equal(await js(`document.querySelectorAll('#msgs .spin').length`), 1, '도는 표시는 진행 줄 하나')
  await push(tool(20, 'done'))
  await act({ kind: 'working', startedAt })
  await one(/^작업 중/)
  await push({ type: 'text-delta', msgId: 'z', key: 'z', text: '답을 쓰는 중입니다' })
  await act({ kind: 'writing', startedAt })
  await one(/^답변 쓰는 중/)
  assert.ok((await dist()) < 2, '맨 아래를 지킨다')
  await act({ kind: 'approval', startedAt })
  await one(/^승인을 기다리는 중/)
  for (const [k, t] of [['worker', '작업자를 기다리는 중'], ['subagent', '서브에이전트를 기다리는 중'], ['switching', '계정이나 AI를 바꾸는 중']]) { await act({ kind: k, startedAt }); await one(new RegExp('^' + t)) }
  for (const s of ['done', 'stopped', 'failed']) {
    await status(s)
    assert.deepEqual(await lines(), [], s)
    chats[0].runningSince = startedAt
    await status('running', { kind: 'thinking', startedAt })
    await one(/^생각하는 중/)
  }
})

test('보내지 못하면 "보내는 중"이 사라진다', { skip }, async () => {
  await load(long(), { status: 'idle' })
  onSend = () => { throw new Error('안 됨') }
  await js(`(function(){var i=document.querySelector('#input');i.value='글';i.dispatchEvent(new Event('input'));document.querySelector('#composer').onsubmit({preventDefault:function(){}})})()`)
  await until(`document.querySelector('#input').value==='글'`)
  await sleep(60)
  assert.deepEqual(await lines(), [])
})

test('말과 순서는 맥의 진행 줄과 같다', { skip }, async () => {
  const startedAt = Date.now() - 3_725_000
  await load(long())
  for (const a of [{ kind: 'working' }, { kind: 'thinking', quietSince: Date.now() - 185_000 }, { kind: 'tool', tool: 'Read', detail: 'a.ts', since: Date.now() - 3000 }, { kind: 'tool', tool: 'Read', since: Date.now() - 300_500 }, { kind: 'worker', since: 5 }] as Any[]) {
    await act({ ...a, startedAt })
    const p = progressText({ ...a, startedAt }, Date.now())
    const got = (await lines())[0][1].replace(/\d+초/g, 'N')
    assert.equal(got, [p.label, p.detail, p.time, p.note].filter(Boolean).join(' | ').replace(/\d+초/g, 'N'))
  }
})

test('다른 대화에 갔다 오거나 다시 열어도 시간이 이어지고, 초가 바뀔 때 대화를 다시 그리지 않는다', { skip }, async () => {
  const startedAt = T0()
  await load(long(), { activity: { kind: 'thinking', startedAt } })
  await one(/2분/)
  await js(`(function(){window.__n=0;new MutationObserver(function(l){l.forEach(function(m){if(m.target.id==='msgs')window.__n++})}).observe(document.querySelector('#msgs'),{childList:true,subtree:true})})()`)
  const before = (await lines())[0][1]
  await sleep(1300)
  assert.notEqual((await lines())[0][1], before)
  assert.equal(await js(`window.__n`), 0)
  assert.equal(await js(`document.querySelector('#progsay').textContent`), '생각하는 중', '화면 읽기 프로그램에는 초가 가지 않는다')
  assert.equal(await js(`!!document.querySelector('.prog [role=status],.prog[role=status],.prog[aria-live]')`), false)
  await js(`document.querySelector('#back').click()`)
  await sleep(200)
  await open('일정')
  await sleep(150)
  assert.deepEqual(await lines(), [], '쉬는 대화에는 없다')
  await js(`document.querySelector('#back').click()`)
  await sleep(200)
  await open('빌드 점검')
  await sleep(200)
  await one(/^생각하는 중 \| 2분/)
  await chrome.tab.goto(base) // 앱을 닫았다 다시 연다
  await until(`document.querySelector('#msgs .prog')`)
  await one(/^생각하는 중 \| 2분/)
})

test('위로 올려 읽는 중이면 입력란 위의 줄만 보이고, 새 글이 와도 읽던 자리가 그대로다', { skip }, async () => {
  const startedAt = T0()
  await load(long(), { activity: { kind: 'thinking', startedAt } })
  // 조금만 올려도(진행 줄이 막 벗어난 만큼) 다시 끌려 내려가지 않는다
  await js(`document.querySelector('#msgs').scrollTop-=60`)
  await sleep(200)
  assert.ok((await dist()) > 50)
  await one(/^생각하는 중/, '위')
  await js(`document.querySelector('#msgs').scrollTop-=700`)
  await sleep(150)
  await one(/^생각하는 중/, '위')
  assert.ok(await js(`document.querySelector('#progbar').getBoundingClientRect().bottom<=document.querySelector('#composer').getBoundingClientRect().top+1`))
  const mark = `(function(){var b=document.querySelector('#msgs').getBoundingClientRect(),e=[].find.call(document.querySelectorAll('#msgs .mwrap'),function(x){return x.getBoundingClientRect().bottom>b.top+5});return Math.round(e.getBoundingClientRect().top)})()`
  const y = await js(mark)
  await push(say(30), tool(31, 'running'), { type: 'text-delta', msgId: 'q', key: 'q', text: '새 글 '.repeat(200) })
  await act({ kind: 'tool', startedAt, since: Date.now() - 20_000, tool: 'Bash', detail: 'x' })
  await sleep(1100)
  assert.ok(Math.abs((await js(mark)) - y) <= 1)
  await one(/^도구 실행 중/, '위')
  await js(`(function(){var b=document.querySelector('#msgs');b.scrollTop=b.scrollHeight})()`)
  await sleep(200)
  await one(/^도구 실행 중/)
  assert.ok((await dist()) < 2)
})

test('연결이 끊기면 멈춘 연결 표시로 바뀌고, 다시 붙으면 돌아온다', { skip }, async () => {
  await load(long(), { activity: { kind: 'thinking', startedAt: T0() } })
  await js(`window.__WS=window.WebSocket;window.WebSocket=function(){return {readyState:0,close:function(){},send:function(){}}};1`)
  for (const w of wss.clients) w.terminate()
  await until(`/연결이 끊겼어요/.test(document.querySelector('#msgs .prog b').textContent)`, 6000)
  // 끊김 띠가 끼어들어 대화 칸이 줄면 한두 프레임 뒤에 맨 아래로 다시 맞춘다: 그 뒤에 센다
  let l = await lines()
  for (let i = 0; i < 40 && !l.length; i++) { await sleep(50); l = await lines() }
  assert.equal(l.length, 1)
  assert.equal(l[0][1], '연결이 끊겼어요')
  assert.equal(await js(`document.querySelectorAll('.prog .spin').length`), 0)
  await js(`window.WebSocket=window.__WS;[].find.call(document.querySelectorAll('#net button'),function(b){return b.textContent==='지금 연결'}).click()`)
  await until(`/생각하는 중/.test(document.querySelector('#msgs .prog b').textContent)`, 20000)
  await one(/^생각하는 중 \| 2분/)
})

test('동작 줄이기: 움직임 없이 글과 시간만', { skip }, async () => {
  await chrome.tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  try {
    await load(long(), { activity: { kind: 'thinking', startedAt: T0() } })
    assert.equal(await js(`document.getAnimations().length`), 0)
    const a = (await lines())[0][1]
    await sleep(1200)
    assert.notEqual((await lines())[0][1], a)
  } finally {
    await chrome.tab.cdp('Emulation.setEmulatedMedia', { features: [] })
  }
})
