// 폰 화면을 실제 Chrome으로 확인한다: 더보기 메뉴와 이름 시트의 "프로젝트로 옮기기" (가짜 서버, 지어낸 채팅). MOVE_SHOTS에 폴더를 주면 화면을 PNG로 남긴다
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import http from 'node:http'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'

const bin = chromeBin()
const skip = !bin ? 'Chrome 없음' : false
const LOG = '11111111-1111-4111-8111-111111111111'
const PAST = '22222222-2222-4222-8222-222222222222'
const PAPER = '44444444-4444-4444-8444-444444444444'
const TRIP = '55555555-5555-4555-8555-555555555555'
let projects = [
  { id: PAPER, name: '논문 조사', pinned: true, missing: false, lastUsedAt: 2 },
  { id: TRIP, name: '여름 여행 준비', pinned: false, missing: true, lastUsedAt: 1 }
]
let fail = ''
let chrome: Chrome
let srv: http.Server
let wss: WebSocketServer
let base = ''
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
  if (m === 'projects.list') return { projects, last: null }
  if (/^(chats?|history)\.move$/.test(m)) return a[1] === null ? {} : a[1] === 'general' ? { placed: true } : { projectId: a[1], placed: true }
  if (m === 'chat.list') return chats
  if (m === 'chats.list') return logs
  if (m === 'history.list') return [{ id: PAST, agent: 'claude', title: '지난 작업', updatedAt: Date.now() - 9e7, lastMessage: '끝', lastMessageRole: 'assistant', workerCount: 0, restorable: true, problem: '' }]
  if (m === 'chat.rename') { const c = chats.find((x) => x.id === a[0]); c.title = a[1]; c.named = true; emit('chat:info', c); return { title: a[1] } }
  if (m === 'chats.rename') { const l = logs.find((x) => x.id === a[0]); l.title = a[1]; l.named = true; emit('chats:changed'); return { title: a[1] } }
  if (m === 'history.rename') return { title: a[1] }
  if (m === 'chat.page') return { events: [{ type: 'user', text: '빌드가 되는지 봐 줘', prepended: false }, { type: 'text', msgId: 'a', key: 'a', text: '문제없이 끝났습니다.' }], cursor: null, seq: 0 }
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
    w.send(JSON.stringify(fail && /move$/.test(m) ? { id, err: fail } : { id, r: reply(m, a) }))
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
  await js(`history.replaceState(null,'');sessionStorage.clear();localStorage.setItem('ride.talkTip','1')`)
  await chrome.tab.goto(base)
  await until(`!!document.querySelector('#chatsPane .sw')`)
  calls = []
}
const sw = (t: string) => `[].find.call(document.querySelectorAll('#chatsPane .sw'),function(e){return e.textContent.indexOf(${JSON.stringify(t)})>=0})`
const click = (sel: string) => js(`document.querySelector(${JSON.stringify(sel)}).click()`)
const shown = (sel: string) => js(`document.querySelector(${JSON.stringify(sel)}).getClientRects().length>0`)
async function openChat() {
  await js(`${sw('빌드 점검')}.querySelector('.row').click()`)
  await until(`!document.querySelector('#v-chat').hidden`)
  await sleep(800)
}

const shot = async (name: string) => {
  if (!process.env.MOVE_SHOTS) return
  await sleep(400)
  const r: any = await chrome.tab.cdp('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(process.env.MOVE_SHOTS, `phone-${name}.png`), Buffer.from(r.data, 'base64'))
}
const inSheet = (t: string) => `[].find.call(document.querySelectorAll('#newsheet .prow, #newsheet .btn'),function(e){return e.textContent.indexOf(${JSON.stringify(t)})>=0})`
const more = async () => {
  await click('#moreBtn')
  return js(`(function(){var e=document.querySelector('#moremenu .mvmi');return e&&e.textContent})()`)
}
const unfold = () => js(`(function(){var e;while((e=document.querySelector('#chatsPane [aria-expanded=false]')))e.click()})()`)
const moves = () => calls.filter((c) => /move$/.test(c[0]))

test('더보기: 지금 소속을 보이고, 고르면 옮기고, 되돌리기로 푼다', { skip }, async () => {
  await load()
  await shot('1-목록-옮기기-전')
  await openChat()
  assert.match(await more(), /프로젝트로 옮기기.*일반/)
  await shot('2-더보기-메뉴')
  await click('#moremenu .mvmi')
  await until(`!!${inSheet('논문 조사')}`)
  const text = await js(`document.querySelector('#newsheet').textContent`)
  assert.match(text, /작업 폴더와 파일, 권한은 그대로/)
  assert.doesNotMatch(text, /되돌리기|새 프로젝트/)
  assert.equal(await js(`${inSheet('일반')}.getAttribute('aria-pressed')`), 'true')
  assert.equal(await js(`${inSheet('여름 여행')}.disabled`), false, '폴더가 없어진 프로젝트로도 자리만 옮길 수 있다')
  await shot('3-옮기기-시트')
  // 지금 있는 곳을 누르면 아무 일도 없다
  await js(`${inSheet('일반')}.click()`)
  assert.equal(await js(`document.querySelector('#newsheet').hidden`), true)
  assert.deepEqual(moves(), [])
  await more()
  await click('#moremenu .mvmi')
  await js(`${inSheet('논문 조사')}.click()`)
  await until(`document.querySelector('#newsheet').hidden`)
  assert.deepEqual(moves(), [['chats.move', [LOG, PAPER]]])
  assert.match(await js(`document.querySelector('#toast').textContent`), /논문 조사.*옮겼어요/)
  assert.match(await js(`${sw('빌드 점검')}.textContent`), /논문 조사/)
  assert.match(await more(), /논문 조사/)
  await click('#moremenu .mvmi')
  await until(`!!${inSheet('되돌리기')}`)
  await shot('4-옮긴-뒤-되돌리기')
  await js(`${inSheet('되돌리기')}.click()`)
  await until(`document.querySelector('#newsheet').hidden`)
  assert.deepEqual(moves()[1], ['chats.move', [LOG, null]])
  assert.match(await more(), /일반/)
})

test('목록의 줄: 수정 시트에서 옮긴다. 오케스트레이터와 지난 작업도 되고 작업자에는 없다', { skip }, async () => {
  await load()
  chats.push({ id: 'w1', parentId: 'o1', title: '자료 담당', status: 'idle', role: 'worker', agent: 'claude' })
  emit('chat:info', chats[2])
  for (const [name, m, id] of [['보고서', 'chat.move', 'o1'], ['지난 작업', 'history.move', PAST]]) {
    // 지난 작업 구역은 접혀 있을 수 있다
    if (!(await js(`!!${sw(name)}`))) await unfold()
    await until(`!!${sw(name)}`)
    await js(`${sw(name)}.querySelector('.edit').click()`)
    await until(`!!document.querySelector('#confirmsheet .rn-mv')`)
    if (m === 'chat.move') await shot('5-수정-시트')
    await click('#confirmsheet .rn-mv')
    await until(`!!${inSheet('논문 조사')} && document.querySelector('#confirmsheet').hidden`)
    await js(`${inSheet('논문 조사')}.click()`)
    await until(`document.querySelector('#newsheet').hidden`)
    assert.deepEqual(moves().at(-1), [m, [id, PAPER]])
    assert.match(await js(`${sw(name)}.textContent`), /논문 조사/)
  }
  await shot('6-목록-옮긴-뒤')
  if (!(await js(`!!${sw('자료 담당')}`))) await unfold()
  await until(`!!${sw('자료 담당')}`)
  await js(`[].filter.call(document.querySelectorAll('#chatsPane .sw'),function(e){return e.textContent.indexOf('자료 담당')>=0}).pop().querySelector('.edit').click()`)
  await until(`!!document.querySelector('#confirmsheet .rn-in')`)
  assert.equal(await js(`document.querySelector('.rn-in').value`), '자료 담당')
  assert.equal(await js(`!!document.querySelector('#confirmsheet .rn-mv')`), false)
})

test('실패하면 시트를 둔 채 이유를 알리고, 프로젝트가 없으면 항목이 없다', { skip }, async () => {
  await load()
  await openChat()
  await more()
  await click('#moremenu .mvmi')
  fail = '프로젝트를 찾을 수 없습니다'
  try {
    await js(`${inSheet('논문 조사')}.click()`)
    await until(`document.querySelector('#toast').textContent.indexOf('옮기지 못했어요')>=0`)
    assert.equal(await js(`document.querySelector('#newsheet').hidden`), false)
  } finally {
    fail = ''
  }
  const all = projects
  projects = []
  try {
    await load()
    await openChat()
    assert.equal(await more(), null)
  } finally {
    projects = all
  }
})
