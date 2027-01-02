// "맥의 마에로 다시 시작"을 폰 화면과 맥 화면(실제 Chrome, 가짜 서버, 지어낸 대화)으로 확인한다. 안전 규칙과 종료 순서는 restart.test.ts.
// RESTART_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { ASSETS_BY_LANG } from '../../src/main/remote/mobile-ui'
import type { RestartPlan } from '../../src/shared/restart'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'
import { cleanUp } from './helpers/fake-mac'
import { openApp, type MacApp } from './helpers/mac-app'

const bin = chromeBin()
const SHOTS = process.env.RESTART_SHOTS
const opt = { skip: !bin && 'Chrome 없음', timeout: 60_000 }
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let chrome: Chrome
let srv: http.Server
let wss: WebSocketServer
let base = ''
let lang: 'ko' | 'en' = 'ko'
let lockOn = false
let boot = 'boot-1'
/** 맥의 마에로가 꺼져 있다: 새 연결을 받지 않는다 */
let down = false
let fail = ''
/** 새로 연 화면이 맥에 붙어 목록을 물었다 */
let linked = false
/** 눌러도 답하지 않는다 */
let mute = false
let plan: RestartPlan
let calls: Any[] = []
let app: MacApp
const macData: Record<string, Any> = {}

const js = async (expr: string): Promise<Any> => {
  const r: Any = await chrome.tab.cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
async function until(expr: string, ms = 8000) {
  for (const t = Date.now(); !(await js(expr).catch(() => false)); await sleep(30)) if (Date.now() - t > ms) throw new Error(`시간 초과: ${expr}\n${await js('document.body.innerText.slice(0, 800)').catch(String)}`)
}
const shot = async (name: string) => {
  if (!SHOTS) return
  await sleep(350)
  mkdirSync(SHOTS, { recursive: true })
  const r: Any = await chrome.tab.cdp('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(SHOTS, `phone-${lang}-${name}.png`), Buffer.from(r.data, 'base64'))
}
const emit = (e: string, ...a: unknown[]) => { for (const w of wss.clients) w.send(JSON.stringify({ e, a })) }
const turnOff = () => { down = true; for (const w of wss.clients) w.terminate() }

function reply(m: string, a: Any[]): unknown {
  if (m === 'app.boot') return boot
  if (m === 'app.restartPlan') { calls.push([m]); return plan }
  if (m === 'app.restart') {
    calls.push([m, ...a])
    if (fail) throw new Error(fail)
    emit('app:restarting', boot)
    return { boot }
  }
  if (m === 'chat.list') linked = true
  if (m === 'chat.list') return [{ id: 'c1', agent: 'claude', profile: 'default', cwd: '/tmp/ex', status: 'done', permissionMode: 'default', title: lang === 'ko' ? '보고서 초안' : 'Report draft', role: 'chat' }]
  if (m === 'chat.page') return { events: [{ type: 'text', msgId: 'm', key: 'm:0', text: '초안을 만들었습니다.' }], from: 0, total: 1 }
  if (m === 'projects.list') return { projects: [], last: null }
  if (m.startsWith('lock.')) return { on: lockOn, open: lockOn, gap: 300_000, can: true }
  return /(list|history|queue|pending|unread)$/.test(m) ? [] : null
}

before(async () => {
  if (!bin) return
  srv = http.createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]
    const json = (v: unknown) => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v))
    if (p === '/api/lock/begin') {
      let b = ''
      req.on('data', (d) => (b += d)).on('end', () => { calls.push(['face', JSON.parse(b).op, JSON.parse(b).ref]); json({ challenge: 'AAAA', rpId: 'localhost', cred: 'AAAA' }) })
      return
    }
    if (p === '/api/lock/finish') return void req.resume().on('end', () => json({ on: true, proof: 'PROOF' }))
    if (p.startsWith('/api/')) return down ? void res.writeHead(503).end() : json({})
    const f = ASSETS_BY_LANG[lang][p === '/' ? '/index.html' : p]
    if (!f) return void res.writeHead(404).end()
    res.writeHead(200, { 'content-type': f.type, 'cache-control': 'no-store' }).end(f.body)
  })
  wss = new WebSocketServer({ noServer: true })
  srv.on('upgrade', (q, s, h) => (down ? void s.destroy() : wss.handleUpgrade(q, s, h, (w) => wss.emit('connection', w))))
  wss.on('connection', (w) => w.on('message', (d) => {
    const { id, m, a } = JSON.parse(String(d))
    if (mute && m.startsWith('app.')) return
    try {
      w.send(JSON.stringify({ id, r: reply(m, a) }))
    } catch (e) {
      w.send(JSON.stringify({ id, err: (e as Error).message }))
    }
  }))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://localhost:${(srv.address() as { port: number }).port}/`
  chrome = await launchChrome(bin)
  await chrome.tab.cdp('Page.enable')
  await chrome.tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  // 가짜 Face ID. window.noFace면 취소한 것처럼 답한다
  await chrome.tab.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `Object.defineProperty(navigator,'credentials',{value:{get:function(){if(window.noFace)return Promise.reject(Object.assign(new Error('x'),{name:'NotAllowedError'}));var b=new Uint8Array([1]).buffer;return Promise.resolve({rawId:b,response:{clientDataJSON:b,authenticatorData:b,signature:b}})}}});`
  })
  app = await openApp(bin, { shots: SHOTS, data: macData })
}, { timeout: 90_000 })
after(async () => {
  await app?.close()
  await chrome?.close()
  wss?.close()
  srv?.closeAllConnections()
  srv?.close()
  await cleanUp()
})

const some = (l: 'ko' | 'en'): RestartPlan => ({
  boot: 'boot-1',
  items: l === 'ko'
    ? [{ kind: 'chat', title: '보고서 초안' }, { kind: 'worker', title: '자료 찾기' }, { kind: 'worker', title: '' }, { kind: 'terminal', title: 'npm · web' }]
    : [{ kind: 'chat', title: 'Report draft' }, { kind: 'worker', title: 'Find sources' }, { kind: 'worker', title: '' }, { kind: 'terminal', title: 'npm · web' }],
  waiting: 2,
  update: 'ready'
})
async function load(o: { lang?: 'ko' | 'en'; lock?: boolean; plan?: RestartPlan } = {}) {
  lang = o.lang ?? 'ko'
  lockOn = !!o.lock
  plan = o.plan ?? some(lang)
  boot = 'boot-1'
  down = mute = false
  fail = ''
  calls = []
  await chrome.tab.goto(base)
  await js(`localStorage.removeItem('maero-restart')`)
  linked = false
  await chrome.tab.goto(base)
  await settings()
  if (lockOn) await until(`window.RideLock.on()`)
}
const settings = async () => {
  for (const t = Date.now(); !linked; await sleep(20)) assert.ok(Date.now() - t < 8000, '폰이 붙지 않는다')
  await js(`document.querySelector('#tab-settings').click()`)
  await until(`document.querySelector('#set-restart')`)
}
const press = () => js(`document.querySelector('#set-restart').click()`)
const ask = async () => { await press(); await until(`!document.querySelector('#confirmsheet').hidden`) }
const yes = () => js(`document.querySelector('#confirmsheet .danger').click()`)
const net = (t: string) => `!document.querySelector('#net').hidden && document.querySelector('#net').innerText.includes(${JSON.stringify(t)})`
const toast = (t: string) => `document.querySelector('#toast').innerText.includes(${JSON.stringify(t)})`
const restarts = () => calls.filter((c) => c[0] === 'app.restart')

const PHONE = {
  ko: { row: '맥의 마에로 다시 시작', title: '하던 일 4개가 끊겨요', list: ['보고서 초안', '작업자 · 자료 찾기', '작업자', '터미널 · npm · web'], waiting: '기다리던 메시지 2개는 남아요', update: '이번에 설치되지 않아요', wait: '다시 시작하는 중이에요', back: '맥의 마에로가 다시 켜졌어요', late: '맥에서 마에로를 직접 켜 주세요' },
  en: { row: 'Restart maero on the Mac', title: 'will be interrupted: 4', list: ['Report draft', 'Worker · Find sources', 'Worker', 'Terminal · npm · web'], waiting: 'Waiting messages that will be kept: 2', update: 'won’t be installed this time', wait: 'Restarting maero on the Mac', back: 'Maero on the Mac is back', late: 'Open maero on the Mac' }
} as const

for (const l of ['ko', 'en'] as const)
  test(`폰: 끊기는 것을 보여 주고 한 번 물은 뒤, 꺼졌다 켜지면 저절로 붙어 알린다 (${l})`, opt, async () => {
    const t = PHONE[l]
    await load({ lang: l })
    assert.ok((await js(`document.querySelector('#set-restart').innerText`)).includes(t.row))
    await js(`document.querySelector('#set-restart').scrollIntoView({ block: 'center' })`)
    await shot('1-settings')
    await ask()
    const body = await js(`document.querySelector('#confirmsheet').innerText`)
    for (const s of [t.title, t.waiting, t.update]) assert.ok(body.includes(s), s)
    assert.deepEqual(await js(`[...document.querySelectorAll('#confirmsheet li')].map((e) => e.innerText)`), t.list)
    assert.ok(await js(`document.documentElement.scrollWidth <= innerWidth`))
    await shot('2-confirm')
    await js(`document.querySelector('#confirmsheet .cancel').click()`)
    await sleep(100)
    assert.equal(restarts().length, 0, '취소하면 보내지 않는다')

    await ask()
    await yes()
    await press()
    await until(net(t.wait))
    await press()
    assert.deepEqual(restarts(), [['app.restart']], '잇달아 눌러도 한 번')
    await shot('3-restarting')
    turnOff()
    await sleep(1500)
    assert.ok(await js(net(t.wait)), '끊겨도 "연결 끊김"이 아니라 다시 시작하는 중이라고 보인다')
    boot = 'boot-2'
    down = false
    await until(net(t.back), 15_000)
    await shot('4-back')
    assert.equal(await js(`localStorage.getItem('maero-restart')`), null)
    await until(`document.querySelector('#net').hidden`, 8000)
  })

for (const l of ['ko', 'en'] as const)
  test(`폰: 오래 돌아오지 않으면 맥에서 직접 켜 달라고 하고, 새로고침해도 이어서 기다린다 (${l})`, opt, async () => {
    const t = PHONE[l]
    await load({ lang: l })
    await ask()
    await yes()
    await until(net(t.wait))
    await js(`(() => { const r = JSON.parse(localStorage.getItem('maero-restart')); r.at -= 95000; localStorage.setItem('maero-restart', JSON.stringify(r)) })()`)
    turnOff()
    await chrome.tab.goto(base)
    await until(net(t.late), 15_000)
    await shot('5-late')
    assert.ok(await js(`!!document.querySelector('#net button')`), '바로 연결 단추')
    boot = 'boot-2'
    down = false
    await js(`document.querySelector('#net button').click()`)
    await until(net(t.back), 15_000)
  })

test('폰: 맥이 거절하면 까닭을 보이고 기다리지 않는다', opt, async () => {
  await load()
  fail = '방금 다시 시작했어요. 1분 뒤에 다시 눌러 주세요'
  await ask()
  await yes()
  await until(toast(fail))
  await shot('6-refused')
  assert.equal(await js(`document.querySelector('#net').hidden`), true)
  assert.equal(await js(`localStorage.getItem('maero-restart')`), null)
})

test('폰: 연결이 끊겼거나 맥이 답하지 않으면 여기서는 할 수 없다고 알린다', opt, async () => {
  await load()
  mute = true
  await press()
  await until(toast('맥에서 직접 끄고 다시 켜 주세요'), 15_000)
  await shot('7-no-answer')
  turnOff()
  await until(`!document.querySelector('#net').hidden`, 10_000)
  await press()
  await until(toast('맥에서 마에로를 직접 켜 주세요'))
  await shot('8-offline')
  assert.equal(restarts().length, 0)
})

test('폰: 앱 잠금을 켠 폰은 Face ID로 확인해야 보내고, 취소하면 보내지 않는다', opt, async () => {
  await load({ lock: true })
  await js(`window.noFace = true`)
  await ask()
  await yes()
  await until(`document.querySelector('#toast').innerText.length > 0`)
  assert.equal(restarts().length, 0)
  await js(`window.noFace = false`)
  calls = []
  await ask()
  await yes()
  await until(net(PHONE.ko.wait))
  assert.deepEqual(calls.filter((c) => c[0] !== 'app.restartPlan'), [['face', 'approve', 'restart:boot-1'], ['app.restart', 'PROOF']])
})

test('폰: 끊기는 것이 없으면 이름 목록 없이 묻는다', opt, async () => {
  await load({ plan: { boot: 'boot-1', items: [], waiting: 0, update: null } })
  await ask()
  assert.match(await js(`document.querySelector('#confirmsheet').innerText`), /마에로를 다시 시작할까요/)
  assert.equal(await js(`document.querySelectorAll('#confirmsheet li').length`), 0)
})

// ── 맥 ──
const dlg = `document.querySelector('[role=dialog]')`
const runs = () => app.js(`window.__local.filter((c) => c[0] === 'restart' && c[1] === 'run').length`)
const MAC = {
  ko: { cmd: '마에로 다시 시작', go: '다시 시작', cancel: '취소', failed: '다시 시작하지 못했어요' },
  en: { cmd: 'Restart maero', go: 'Restart', cancel: 'Cancel', failed: 'Couldn’t restart' }
} as const
/** 팔레트에서 찾아 둔다 */
async function fromPalette(l: 'ko' | 'en') {
  await app.js(`[...document.querySelectorAll('button')].find((b) => /대화 찾기|Find commands/.test(b.innerText)).click()`)
  await app.until(`!!document.querySelector('[role=dialog] input, [cmdk-input], [role=combobox]')`)
  await app.type(MAC[l].cmd)
  await app.until(`[...document.querySelectorAll('[role=option]')].some((e) => e.innerText.includes(${JSON.stringify(MAC[l].cmd)}))`)
}
const button = (text: string) => `[...${dlg}.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(text)})`

for (const l of ['ko', 'en'] as const)
  test(`맥: 명령 팔레트에서 골라 같은 것을 보고 한 번 확인한다 (${l})`, opt, async () => {
    const t = MAC[l]
    Object.assign(macData, { 'restart.plan': some(l), 'restart.run': { ok: false, reason: '방금 다시 시작했어요. 1분 뒤에 다시 눌러 주세요' } })
    await app.reload(l)
    await fromPalette(l)
    await app.shot(`mac-${l}-1-palette`)
    await app.key('Enter')
    await app.until(`!!${button(t.go)}`)
    assert.deepEqual(await app.js(`[...${dlg}.querySelectorAll('li')].map((e) => e.innerText)`), PHONE[l].list)
    const body = await app.js(`${dlg}.innerText`)
    for (const s of [PHONE[l].title, PHONE[l].waiting, PHONE[l].update]) assert.ok(body.includes(s), s)
    assert.equal(await app.js(`document.activeElement.innerText.trim()`), t.cancel, '엔터를 잘못 눌러도 꺼지지 않게 취소에 초점')
    await app.shot(`mac-${l}-2-confirm`)
    await app.js(`${button(t.cancel)}.click()`)
    await app.until(`!${dlg}`)
    assert.equal(await runs(), 0)
    await fromPalette(l)
    await app.key('Enter')
    await app.until(`!!${button(t.go)}`)
    await app.js(`(() => { const b = ${button(t.go)}; b.click(); b.click() })()`)
    await app.until(`!${dlg} && document.body.innerText.includes(${JSON.stringify(t.failed)})`)
    assert.equal(await runs(), 1)
  })
