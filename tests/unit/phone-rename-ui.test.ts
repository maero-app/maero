// 폰 화면을 실제 Chrome으로 확인한다: 밀기 두 버튼, 이름 시트, 입력창 버튼 (가짜 서버, 지어낸 채팅)
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'

const bin = chromeBin()
const skip = !bin ? 'Chrome 없음' : false
const LOG = '11111111-1111-4111-8111-111111111111'
const PAST = '22222222-2222-4222-8222-222222222222'
let chrome: Chrome
let srv: http.Server
let wss: WebSocketServer
let base = ''
let voiceOn = false
let calls: [string, unknown[]][] = []
let chats: any[] = []
let logs: any[] = []
const emit = (e: string, ...a: unknown[]) => { for (const w of wss.clients) w.send(JSON.stringify({ e, a })) }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const js = async (expr: string): Promise<any> => {
  const r: any = await chrome.tab.cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true })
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
const named = (m: string) => calls.filter((c) => c[0] === m)

function reply(m: string, a: any[]): unknown {
  if (m === 'chat.list') return chats
  if (m === 'chats.list') return logs
  if (m === 'history.list') return [{ id: PAST, agent: 'claude', title: '지난 작업', updatedAt: Date.now() - 9e7, lastMessage: '끝', lastMessageRole: 'assistant', workerCount: 0, restorable: true, problem: '' }]
  if (m === 'chat.rename') { const c = chats.find((x) => x.id === a[0]); c.title = a[1]; c.named = true; emit('chat:info', c); return { title: a[1] } }
  if (m === 'chats.rename') { const l = logs.find((x) => x.id === a[0]); l.title = a[1]; l.named = true; emit('chats:changed'); return { title: a[1] } }
  if (m === 'history.rename') return { title: a[1] }
  if (m === 'conv.info') return { ready: voiceOn }
  if (m === 'conv.start') return { ok: false }
  if (m === 'chat.history' || m === 'chat.queue' || m === 'perm.pending' || m === 'perm.windows' || m === 'secret.pending' || m === 'session.unread' || m === 'snippets.list' || m === 'agents.list') return []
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
    const { id, m, a } = JSON.parse(String(d))
    calls.push([m, a])
    w.send(JSON.stringify({ id, r: reply(m, a) }))
  }))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
  chrome = await launchChrome(bin)
  await chrome.tab.cdp('Page.enable')
  await chrome.tab.cdp('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 2, mobile: true })
  await chrome.tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true })
})
after(async () => {
  await chrome?.close()
  wss?.close()
  srv?.closeAllConnections()
  srv?.close()
})

async function load(over: Partial<{ status: string }> = {}) {
  chats = [
    { id: 'o1', thread: '33333333-3333-4333-8333-333333333333', title: '보고서', status: 'idle', role: 'orchestrator', agent: 'claude' },
    { id: 'c1', title: '빌드 점검', status: over.status ?? 'idle', role: 'chat', agent: 'claude' }
  ]
  logs = [
    { id: LOG, agent: 'claude', title: '빌드 점검', createdAt: 1, updatedAt: Date.now() - 5000, count: 2, lastText: '답', lastRole: 'assistant', resumable: true, openChatId: 'c1', status: over.status ?? 'idle' }
  ]
  await chrome.tab.goto(base)
  await until(`!!document.querySelector('#chatsPane .sw')`)
  calls = []
}
const sw = (t: string) => `[].find.call(document.querySelectorAll('#chatsPane .sw'),function(e){return e.textContent.indexOf(${JSON.stringify(t)})>=0})`
async function swipe(t: string, dx: number) {
  const p = await js(`(function(){var e=${sw(t)};e.scrollIntoView({block:'center'});var b=e.getBoundingClientRect();return {x:b.right-30,y:b.top+b.height/2}})()`)
  await chrome.tab.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] })
  for (let i = 1; i <= 8; i++) await chrome.tab.cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.max(1, p.x + (dx * i) / 8), y: p.y }] })
  await chrome.tab.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(350)
}
const buttons = (t: string) => js(`[].map.call(${sw(t)}.querySelectorAll('.edit,.del'),function(e){var b=e.getBoundingClientRect();return {c:e.classList.contains('del')?'del':'edit',l:b.left,r:b.right,w:b.width,h:b.height,v:getComputedStyle(e).visibility}}).sort(function(a,b){return a.l-b.l})`)
const click = (sel: string) => js(`document.querySelector(${JSON.stringify(sel)}).click()`)
const shown = (sel: string) => js(`document.querySelector(${JSON.stringify(sel)}).getClientRects().length>0`)
const type = (v: string) => js(`(function(){var i=document.querySelector('#input');i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('input'))})()`)
async function openChat() {
  await js(`${sw('빌드 점검')}.querySelector('.row').click()`)
  await until(`!document.querySelector('#v-chat').hidden`)
  await sleep(800)
}

test('밀기: 채팅과 지휘자는 [수정][삭제](앞의 [즐겨찾기]는 phone-favorites-ui에서 본다). 화면 끝까지 밀어도 지우지 않는다', { skip }, async () => {
  await load()
  await swipe('빌드 점검', -360)
  // 맥이 바쁘면 미는 움직임이 늦게 끝난다. 다 열린 뒤에 잰다
  await until(`(function(){var d=${sw('빌드 점검')}.querySelector('.del');return getComputedStyle(d).visibility==='visible'&&Math.round(d.getBoundingClientRect().right)===375})()`)
  const b = await buttons('빌드 점검')
  assert.deepEqual(b.map((x: any) => x.c), ['edit', 'del'])
  for (const x of b) assert.ok(x.w >= 44 && x.h >= 44 && x.v === 'visible', JSON.stringify(x))
  assert.equal(b[1].r, 375)
  assert.equal(await js(`document.querySelector('#confirmsheet').hidden`), true)
  assert.deepEqual(calls.filter((c) => /delete/.test(c[0])), [])
  await swipe('보고서', -360)
  await until(`getComputedStyle(${sw('보고서')}.querySelector('.edit')).visibility==='visible'`)
  assert.deepEqual((await buttons('보고서')).map((x: any) => [x.c, x.v]), [['edit', 'visible'], ['del', 'visible']])
  // 삭제는 지금처럼 확인 시트를 거친다
  await js(`${sw('빌드 점검')}.querySelector('.del').click()`)
  assert.equal(await shown('#confirmsheet .btn.danger'), true)
  assert.deepEqual(named('chats.delete'), [])
})

test('이름 시트: 지금 이름이 전체 선택되고, HTML은 글자로만 보이고, 빈 이름은 저장되지 않는다', { skip }, async () => {
  await load()
  await js(`${sw('빌드 점검')}.querySelector('.edit').click()`)
  await until(`!!document.querySelector('#confirmsheet .rn-in')`)
  await sleep(300)
  assert.deepEqual(await js(`(function(){var i=document.querySelector('.rn-in');return [i.value,i.selectionStart,i.selectionEnd,document.activeElement===i]})()`), ['빌드 점검', 0, 5, true])
  await js(`(function(){var i=document.querySelector('.rn-in');i.value='   ';i.dispatchEvent(new Event('input'))})()`)
  await chrome.tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await sleep(150)
  assert.equal(calls.filter((c) => /rename/.test(c[0])).length, 0)
  const evil = '<img src=x onerror="window.PWN=1">'
  await js(`(function(){var i=document.querySelector('.rn-in');i.value=${JSON.stringify(evil)};i.dispatchEvent(new Event('input'))})()`)
  await chrome.tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await until(`document.querySelector('#confirmsheet').hidden`)
  await sleep(200)
  assert.equal(calls.filter((c) => /rename/.test(c[0])).length, 1)
  assert.equal(await js(`document.querySelector('#chatsPane').textContent.indexOf(${JSON.stringify(evil)})>=0`), true)
  assert.deepEqual(await js(`[!!window.PWN,document.querySelectorAll('#chatsPane img[src="x"]').length]`), [false, 0])
})

test('이름 시트: 한글 조합 중 Enter는 마지막 글자까지 한 번만 저장하고, Esc는 저장하지 않는다', { skip }, async () => {
  await load()
  await openChat()
  await click('#moreBtn')
  await js(`[].find.call(document.querySelectorAll('#moremenu .mi'),function(e){return e.textContent.indexOf('이름 바꾸기')>=0}).click()`)
  await until(`!!document.querySelector('#confirmsheet .rn-in')`)
  await sleep(300)
  // 조합 중 Enter(229)와 뒤이은 Enter, 늦게 오는 조합 끝: 맥·안드로이드 브라우저의 순서
  await js(`(function(){var i=document.querySelector('.rn-in');
    var k=function(o){var e=new KeyboardEvent('keydown',Object.assign({key:'Enter',code:'Enter',bubbles:true,cancelable:true},o));i.dispatchEvent(e)};
    i.value='새 이르';i.dispatchEvent(new CompositionEvent('compositionstart'));i.dispatchEvent(new CompositionEvent('compositionupdate',{data:'름'}));
    k({isComposing:true,keyCode:229});i.value='새 이름';i.dispatchEvent(new CompositionEvent('compositionend',{data:'름'}));i.dispatchEvent(new Event('input'));k({keyCode:13})})()`)
  await until(`document.querySelector('#confirmsheet').hidden`)
  await sleep(300)
  assert.deepEqual(calls.filter((c) => /rename/.test(c[0])).map((c) => c[1][1]), ['새 이름'])
  assert.equal(await js(`document.querySelector('#title').textContent`), '새 이름')
  await click('#moreBtn')
  await js(`[].find.call(document.querySelectorAll('#moremenu .mi'),function(e){return e.textContent.indexOf('이름 바꾸기')>=0}).click()`)
  await until(`!!document.querySelector('#confirmsheet .rn-in')`)
  await js(`document.querySelector('.rn-in').value='버릴 이름'`)
  await chrome.tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await until(`document.querySelector('#confirmsheet').hidden`)
  assert.equal(calls.filter((c) => /rename/.test(c[0])).length, 1)
  // PC에서 바꾼 이름도 바로 보인다
  emit('chat:info', { ...chats[1], title: 'PC에서 바꾼 이름', named: true })
  await until(`document.querySelector('#title').textContent==='PC에서 바꾼 이름'`)
})

test('실행 중(SE 폭): 중단이 항상 보이고 마이크와 떨어져 있으며 안내 글이 잘리지 않는다', { skip }, async () => {
  await load({ status: 'running' })
  await openChat()
  const g = () => js(`(function(){var r=function(s){return document.querySelector(s).getBoundingClientRect()};var i=document.querySelector('#input'),c=document.createElement('canvas').getContext('2d');c.font=getComputedStyle(i).font;var p=getComputedStyle(i);return {stop:r('#stop').width,left:r('#stop').left,gap:r('#mic').left-r('#stop').right,room:i.clientWidth-parseFloat(p.paddingLeft)-parseFloat(p.paddingRight),need:c.measureText(i.placeholder).width}})()`)
  const a = await g()
  assert.ok(a.stop >= 44 && a.gap >= 88, JSON.stringify(a))
  assert.ok(a.room >= a.need, JSON.stringify(a))
  await type('작업 중에 보낼 글')
  const b = await g()
  assert.ok(b.stop >= 44 && b.left === a.left, '글을 써도 중단 자리가 그대로다')
  await type('')
  emit('chat:info', { ...chats[1], status: 'idle' })
  await until(`document.querySelector('#stop').hidden`)
  assert.equal(await js(`document.querySelector('#composer').classList.contains('two')`), false)
})

test('입력창: 비었을 때 마이크, 글을 쓰면 보내기로 바뀐다. 맥에서 꺼 둔 음성 대화는 버튼 없이 메뉴에만 이유와 함께 있다', { skip }, async () => {
  await load()
  await openChat()
  assert.equal(await js(`document.querySelector('#mic').getAttribute('aria-label')`), '받아쓰기')
  assert.deepEqual([await shown('#mic'), await shown('#send')], [true, false])
  await type('안녕')
  assert.deepEqual([await shown('#mic'), await shown('#send')], [false, true])
  await sleep(350)
  await click('#send')
  await click('#send')
  assert.equal(named('chat.send').length, 1, '연달아 눌러도 한 번')
  assert.equal(await shown('#talk'), false)
  await click('#moreBtn')
  assert.ok((await js(`document.querySelector('#moremenu').textContent`)).includes('음성 대화'))
})

test('입력창: 맥에서 음성 대화를 켜 두면 빈 입력창 끝에 버튼이 나오고, 글을 쓰면 보내기로 바뀐다', { skip }, async () => {
  voiceOn = true
  try {
    await load()
    await openChat()
    assert.deepEqual([await shown('#mic'), await shown('#talk'), await shown('#send')], [true, true, false])
    assert.equal(await js(`document.querySelector('#talk').getAttribute('aria-label')`), '음성 대화')
    await type('안녕')
    assert.deepEqual([await shown('#talk'), await shown('#send')], [false, true])
  } finally {
    voiceOn = false
  }
})
