// 폰 화면을 실제 Chrome(390 폭)으로 확인한다: 맥 앱이 다시 켜져 chatId가 바뀌어도 보던 대화·쓰던 글이 이어지고, 긴 대화는 위로 올려 더 받는다.
// 서버는 가짜지만 대화는 실제 ChatManager·TranscriptStore가 준다 (내용은 지어낸 것). RESTORE_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { WebSocketServer } from 'ws'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { makeCall, sanitizeEvent, sanitizeInfo, type RemoteBackend } from '../../src/main/remote/service'
import { ChatManager } from '../../src/main/chat'
import { SessionStore } from '../../src/main/session-store'
import { TranscriptStore, workerTranscript } from '../../src/main/transcript-store'
import type { SessionWorkerRecord } from '../../src/shared/types'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'

const bin = chromeBin()
const skip = !bin ? 'Chrome 없음' : false
const SHOTS = process.env.RESTORE_SHOTS
const REC = '33333333-3333-4333-8333-333333333333'
const WORKER = '44444444-4444-4444-8444-444444444444'
const dir = mkdtempSync(join(tmpdir(), 'phone-restore-'))
const store = new SessionStore(join(dir, 'sessions'))
const bodies = new TranscriptStore(join(dir, 'transcripts'))
let cm: ChatManager
let chrome: Chrome
let srv: http.Server
let wss: WebSocketServer
let base = ''
let calls: [string, unknown[]][] = []
/** chat.page의 답을 늦추거나 실패시킨다 */
let delay = 0
let fail = false
let up = true

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const js = async (expr: string): Promise<any> => {
  const r: any = await chrome.tab.cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
async function until(expr: string, ms = 8000) {
  const t = Date.now()
  while (!(await js(expr))) {
    if (Date.now() - t > ms) throw new Error('시간 초과: ' + expr + '\n' + (await js(`document.querySelector('#msgs').innerText.slice(-600)`)))
    await sleep(30)
  }
}
const shot = async (name: string) => {
  if (!SHOTS) return
  await sleep(250)
  mkdirSync(SHOTS, { recursive: true })
  const r: any = await chrome.tab.cdp('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'))
}
const broadcast = (e: string, ...a: unknown[]) => { for (const w of wss?.clients ?? []) w.send(JSON.stringify({ e, a })) }
const boot = () => {
  cm = new ChatManager({ event: (id, ev) => broadcast('chat:event', id, sanitizeEvent(ev, id)), info: (i) => broadcast('chat:info', sanitizeInfo(i)), queue: () => {} })
  cm.store = store
  cm.transcripts = bodies
  cm.restoreEnv = () => ({ profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true })
}
const openRecord = () => { const r = cm.restoreOrchestration(REC); assert.ok(r.ok, r.ok ? '' : r.reason) }
/** 맥 앱이 꺼졌다 켜진 것처럼: 연결을 끊고, 저장된 것만으로 다시 연다 */
async function restart(restore = true) {
  up = false
  for (const w of wss.clients) w.terminate()
  cm.flushAll()
  cm.disposeAll()
  await sleep(100)
  boot()
  if (restore) openRecord()
  up = true
}
const main = () => cm.list().find((c) => c.role === 'orchestrator')!

before(async () => {
  if (!bin) return
  // "느리게"라는 말에는 반쯤 쓰다 멈춰 있는 가짜 CLI
  const claude = join(dir, 'claude')
  writeFileSync(claude, `#!/usr/bin/env node
process.on('SIGINT', () => process.exit(0))
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  if (JSON.parse(l).type !== 'user') return
  const out = (o) => console.log(JSON.stringify(o))
  out({ type: 'system', subtype: 'init', session_id: 'cli-main' })
  out({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } })
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '표를 정리하는 중입니다. 먼저 1분기 자료를 확인했고' } } })
})
`)
  chmodSync(claude, 0o755)
  process.env.MAERO_CLAUDE_BIN = claude
  const w: SessionWorkerRecord = { ids: [WORKER], title: '자료 모으기', agent: 'claude', profile: 'default', cwd: dir, sessionId: 'cli-w', status: 'done', lastMessage: '모았습니다', notifiedAt: 1 }
  store.write({ version: 1, kind: 'orchestration', id: REC, title: '분기 보고서', titleAuto: false, createdAt: 1, updatedAt: 1, status: 'done', pinned: false, cwd: dir, lastMessage: '', lastMessageRole: 'assistant', workerCount: 1, main: { agent: 'claude', profile: 'default', sessionId: 'cli-main', injectRules: false }, workers: [w] })
  const t0 = Date.parse('2026-12-24T09:00:00+09:00')
  const log = bodies.open(REC, 'main', { fresh: true })
  for (let i = 1; i <= 200; i++) {
    const at = t0 + i * 60_000
    if (i % 20 === 0) log.event({ type: 'user', text: '[마에로 자동 전달] 끝난 작업 1건\n\n[작업자 완료] 자료 모으기', prepended: false, at, source: 'auto-delivery' })
    else log.event({ type: 'user', text: i === 199 ? '느낌 말고 숫자로 보여 줘' : `${i}번째 질문: 항목 ${i}은 어떻게 됐어?`, prepended: false, at, ...(i % 15 === 0 ? { source: 'voice-handoff' as const } : {}) })
    log.event({ type: 'text', msgId: 'k' + i, key: 'k' + i, text: `${i}번째 답입니다. 항목 ${i}은 확인을 마쳤고, 다음 단계로 넘어가도 됩니다.`, at: at + 20_000 })
  }
  log.close()
  const wl = bodies.open(REC, workerTranscript(WORKER), { fresh: true })
  wl.event({ type: 'user', text: '1분기 자료를 모아 줘', prepended: false, at: t0 })
  wl.event({ type: 'text', msgId: 'w', key: 'w', text: '자료 12건을 모았습니다.', at: t0 + 5000 })
  wl.close()
  boot()
  openRecord()
  const b = {
    chatList: () => cm.list(), chatHistory: (id: string) => cm.history(id),
    chatPage: async (id: string, n?: number) => { await sleep(delay); if (fail) throw new Error('시험용 실패'); return cm.historyPage(id, n) },
    chatSend: (id: string, t: string) => cm.send(id, t), chatQueue: () => [], permPending: () => [], agents: () => [],
    pastSessions: () => [], pastSessionOpen: (id: string) => cm.restoreOrchestration(id, { holdWake: true })
  } as unknown as RemoteBackend
  const call = makeCall(b)
  srv = http.createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]
    if (p.startsWith('/api/')) return void res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    const a = ASSETS[p === '/' ? '/index.html' : p]
    if (!a) return void res.writeHead(404).end()
    res.writeHead(200, { 'content-type': a.type, 'cache-control': 'no-store' }).end(a.body)
  })
  wss = new WebSocketServer({ server: srv, path: '/ws', verifyClient: () => up })
  wss.on('connection', (s) => s.on('message', async (d) => {
    const { id, m, a } = JSON.parse(String(d))
    calls.push([m, a])
    if (m === 'lock.state' || m === 'lock.use') return s.send(JSON.stringify({ id, r: { on: false, open: false, gap: 300000, can: true } }))
    try {
      const r = await call(m, a)
      s.send(JSON.stringify({ id, r: r ?? (/list|pending|windows|unread/.test(m) ? [] : null) }))
    } catch (e) {
      s.send(JSON.stringify({ id, err: (e as Error).message }))
    }
  }))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
  chrome = await launchChrome(bin)
  await chrome.tab.cdp('Page.enable')
  await chrome.tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await chrome.tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true })
})
after(async () => {
  cm?.disposeAll()
  await chrome?.close()
  wss?.close()
  srv?.closeAllConnections()
  srv?.close()
})

const body = `document.querySelector('#msgs').innerText`
const has = (t: string) => `${body}.indexOf(${JSON.stringify(t)})>=0`
const bubbles = `document.querySelectorAll('#msgs .msg.user,#msgs .msg.assistant').length`
async function open(title: string) {
  await chrome.tab.goto(base)
  await until(`[].some.call(document.querySelectorAll('#chatsPane .row'),function(e){return e.textContent.indexOf(${JSON.stringify(title)})>=0})`)
  await js(`[].find.call(document.querySelectorAll('#chatsPane .row'),function(e){return e.textContent.indexOf(${JSON.stringify(title)})>=0}).click()`)
}

test('최근 대화부터 보이고, 위로 올리면 읽던 자리를 지키며 이전 대화를 더 받는다', { skip }, async () => {
  await open('분기 보고서')
  await until(has('200번째 답입니다'))
  assert.ok((await js(bubbles)) <= 70)
  assert.equal(await js(has('100번째 답입니다')), false)
  assert.equal(await js(has('[마에로 자동 전달]')), false, '자동 전달은 전처럼 숨긴다')
  assert.ok(await js(`document.querySelectorAll('#msgs .vtag').length>0`), '음성 전달 표시')
  await sleep(400)
  // 조금 올렸을 때는 자리가 그대로고, 맨 위 가까이 가면 앞쪽이 붙는다
  const spot = `(function(){var b=document.querySelector('#msgs'),t=b.getBoundingClientRect().top,m=[].find.call(b.querySelectorAll('.mwrap'),function(e){return e.getBoundingClientRect().bottom>t+60});return [m.innerText.slice(0,20),Math.round(m.getBoundingClientRect().top-t)]})()`
  let first = 0
  for (let i = 0; i < 12 && !(await js(has('100번째 답입니다'))); i++) {
    const n = calls.filter((c) => c[0] === 'chat.page').length
    const [seen, now] = await js(`(async function(){var b=document.querySelector('#msgs');b.scrollTop=300;var s=${spot};await new Promise(function(r){setTimeout(r,500)});return [s,${spot}]})()`)
    assert.equal(now[0], seen[0], '같은 말풍선이 보인다')
    assert.ok(Math.abs(now[1] - seen[1]) <= 3, `자리가 ${seen[1]} → ${now[1]}`)
    first ||= n
  }
  assert.ok(await js(has('100번째 답입니다')))
  await shot('phone-3-위로-올림')
})

test('재시작: 보던 대화가 새 id로 이어지고, 끊긴 답·쓰던 글이 남고, 화면이 비지 않는다', { skip }, async () => {
  await open('분기 보고서')
  await until(has('200번째 답입니다'))
  const old = main().id
  cm.send(old, '느리게 정리해 줘')
  await until(has('1분기 자료를 확인했고'))
  await js(`(function(){var i=document.querySelector('#input');i.value='이어서 쓸 글';i.dispatchEvent(new Event('input'))})()`)
  await sleep(1200)
  await shot('phone-1-재시작-전')
  delay = 900
  await restart()
  // 다시 붙어 불러오는 동안에도 보던 내용이 그대로 있다
  await until(has('대화를 불러오는 중'), 15000)
  assert.ok(await js(has('200번째 답입니다')))
  await shot('phone-2-불러오는-중')
  await until(has('답변이 여기서 끊겼습니다'))
  delay = 0
  assert.notEqual(main().id, old)
  assert.ok(await js(has('느리게 정리해 줘')) && (await js(has('1분기 자료를 확인했고'))))
  assert.equal(await js(`document.querySelector('#input').value`), '이어서 쓸 글')
  assert.equal(await js(`document.querySelectorAll('#msgs .typing').length`), 0)
  await shot('phone-2-재시작-후')
  // 이어진 대화로 새 말이 간다
  await js(`document.querySelector('#send').click()`)
  await until(has('이어서 쓸 글'))
  assert.equal(calls.filter((c) => c[0] === 'chat.send').pop()?.[1][0], main().id)
})

test('화면이 새로 받아져도 보던 대화로 돌아오고, 닫혀 있으면 다시 연다. 작업자 대화도 보인다', { skip }, async () => {
  await open('분기 보고서')
  await until(has('200번째 답입니다'))
  await restart(false)
  calls = []
  await chrome.tab.goto(base)
  await until(`${has('200번째 답입니다')}&&!document.querySelector('#v-chat').hidden`, 15000)
  assert.deepEqual(calls.filter((c) => c[0] === 'history.open').map((c) => c[1][0]), [REC])
  await js(`document.querySelector('#back').click()`)
  await until(`document.querySelector('#v-chat').hidden`)
  await open('자료 모으기')
  await until(has('자료 12건을 모았습니다.'))
  await shot('phone-5-작업자')
})

test('불러오기에 실패하면 이유와 다시 시도 버튼이 나온다', { skip }, async () => {
  await js(`document.querySelector('#back').click()`)
  fail = true
  await open('분기 보고서')
  await until(has('불러오지 못했어요'))
  await shot('phone-4-실패')
  fail = false
  await js(`document.querySelector('#msgs .hint .btn').click()`)
  await until(has('200번째 답입니다'))
  assert.equal(await js(has('불러오지 못했어요')), false)
})
