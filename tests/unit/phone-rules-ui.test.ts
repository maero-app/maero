// 폰의 규칙 화면(맥의 설정 › 규칙과 같은 화면)을 실제 Chrome으로 확인한다 (가짜 서버, 지어낸 규칙): 보기·저장, 쓰던 글, 키보드, 다른 쪽에서 바뀐 때, Face ID 증명
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { createHash } from 'node:crypto'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { everyRef, rulesRef } from '../../src/main/remote/lock'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'

const bin = chromeBin()
const skip = !bin ? 'Chrome 없음' : false
const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
let chrome: Chrome
let srv: http.Server
let wss: WebSocketServer
let base = ''
const PID = id(1)
const PID2 = id(3)
let docs: Record<string, string> = {}
let every = false
let saves: Any[][] = []
let fail = ''
let dp: Any = {}
let calls: Any[][] = []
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

const ver = (t: string) => createHash('sha256').update(t).digest('hex')
const doc = (k: string) => ({ text: docs[k], version: ver(docs[k]), everyMessage: every, project: PID2 })
function reply(m: string, a: Any[]): unknown {
  if (m === 'rules.get') return { ...doc(a[0] ?? 'g'), max: 1000 }
  if (m === 'rules.save') {
    saves.push(a)
    const k = a[0] ?? 'g'
    if (fail) throw new Error(fail)
    if (a[1] !== ver(docs[k])) return { ok: false, ...doc(k) }
    docs[k] = a[2]
    emit('rules:changed')
    return { ok: true, ...doc(k) }
  }
  if (m === 'rules.preview') return `합친 글: ${docs.g}|${docs[a[0]] ?? ''}`
  if (m === 'rules.setEvery') {
    calls.push([m, ...a])
    if (fail) throw new Error(fail)
    every = a[0]
    emit('rules:changed')
    return every
  }
  if (m === 'ui.defaultPrompt') return { ...dp, max: 100 }
  if (m === 'ui.setDefaultPrompt') {
    calls.push([m, ...a])
    if (a[1] && a[1].text !== dp.text && a[0].text !== a[1].text) return { ok: false, ...dp, max: 100 }
    dp = { ...dp, ...a[0] }
    emit('rules:changed')
    return { ok: true, ...dp, max: 100 }
  }
  if (m === 'projects.list') return { projects: [{ id: PID, name: '논문', pinned: false, missing: false, lastUsedAt: 1 }, { id: PID2, name: '가계부', pinned: false, missing: false, lastUsedAt: 1 }, { id: id(2), name: '사라진 폴더', pinned: false, missing: true, lastUsedAt: 1 }], last: null }
  if (/^(chat\.list|chats\.list|chat\.history|history\.list|chat\.queue|perm\.pending|secret\.pending|session\.unread|snippets\.list|agents\.list)$/.test(m)) return []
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
    try {
      w.send(JSON.stringify({ id: n, r: reply(m, a) }))
    } catch (e) {
      w.send(JSON.stringify({ id: n, err: (e as Error).message }))
    }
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

const LONG = Array.from({ length: 40 }, (_, i) => `${i + 1}. 시험용 규칙`).join('\n')
const size = (height: number) => chrome.tab.cdp('Emulation.setDeviceMetricsOverride', { width: 375, height, deviceScaleFactor: 2, mobile: true })
async function load(keep = false) {
  if (!keep) {
    docs = { g: LONG, [PID]: '', [PID2]: '가계부 규칙' }
    dp = { text: '짧게 답한다', agents: { codex: '코덱스 글' }, applyToOrchestrator: false }
    every = false
    saves = []
    calls = []
    fail = ''
    // 앞 시험의 쓰던 글이 지운 뒤에 다시 적히지 않게, 화면을 닫아 모아 쓰던 것을 바로 적게 하고 같은 차례에 지운다 (시간을 재어 기다리면 느린 맥에서 어긋난다)
    await js(`window.RideRules&&(RideRules.closed(),localStorage.clear())`)
  }
  await size(812)
  await chrome.tab.goto(base)
  await until(`document.querySelector('#tab-settings')`)
  await js(`document.querySelector('#tab-settings').click()`)
  await until(`document.querySelector('#set-rules')`)
  if (!keep) assert.equal(await js(`RideRules.unsaved()`), false, '앞 시험의 쓰던 글이 남아 있다')
}
const row = `document.querySelector('#set-rules .v')`
async function open() {
  await js(`document.querySelector('#set-rules').click()`)
  await until(`document.querySelectorAll('#rulesheet textarea:not([readonly])').length===6`)
}
const close = () => js(`document.querySelector('#rulesheet .close').click()`)
/** 이름으로 찾는 글 칸 */
const F = (label: string) => `document.querySelector('#rulesheet textarea[aria-label="${label}"]')`
const G = '글로벌 규칙'
const P = '프로젝트 규칙'
const D = '공통 기본 프롬프트'
const type = (label: string, t: string) => js(`(function(){var a=${F(label)};a.value=${JSON.stringify(t)};a.dispatchEvent(new Event('input',{bubbles:true}))})()`)
const value = (label: string): Promise<string> => js(`${F(label)}.value`)
/** 보이는 단추를 글로 찾는다. 항목(0 절대 규칙, 1 메시지마다, 2 기본 프롬프트) 안에서만 */
const B = (sec: number, t: string) => `[].filter.call(document.querySelectorAll('#rulesheet .abr-sec')[${sec}].querySelectorAll('button'),function(b){return b.offsetHeight>0&&b.textContent===${JSON.stringify(t)}})[0]`
const press = (sec: number, t: string) => js(`${B(sec, t)}.click()`)
const note = (sec: number): Promise<string> => js(`document.querySelectorAll('#rulesheet .abr-sec')[${sec}].querySelector('.abr-un').textContent`)
const clash = `[].some.call(document.querySelectorAll('#rulesheet .abr-clash'),function(c){return c.offsetHeight>0})`
const toast = (): Promise<string> => js(`document.querySelector('#toast').textContent`)
const toasted = (re: RegExp) => until(`${re}.test(document.querySelector('#toast').textContent)`)

test('맥의 설정 › 규칙과 같은 이름과 순서로 한 화면에 있다. 기본 프롬프트 줄은 따로 없다', { skip }, async () => {
  await load()
  assert.equal(await js(`document.querySelector('#set-rules .t').textContent`), '규칙')
  assert.equal(await js(`document.querySelector('#set-dp')`), null)
  await open()
  assert.deepEqual(await js(`[].map.call(document.querySelectorAll('#rulesheet h2,#rulesheet h3'),function(h){return h.textContent})`), ['규칙', '절대 규칙', '메시지마다 규칙', '기본 프롬프트'])
  assert.deepEqual(await js(`[].map.call(document.querySelectorAll('#rulesheet [role=tab]'),function(h){return [].filter.call(h.childNodes,function(n){return !n.hidden}).map(function(n){return n.textContent}).join('+')})`), ['글로벌', '프로젝트', '주입될 내용', '공통', 'Claude', 'Codex+덮어씀', 'Gemini'])
  assert.equal(await value(G), LONG)
  assert.equal(await js(`document.activeElement.tagName`), 'BUTTON', '열자마자 키보드를 띄우지 않는다')
  // 프로젝트는 맥 설정 화면이 보이던 것으로 열리고, 없어진 폴더는 나오지 않는다
  await press(0, '프로젝트')
  assert.deepEqual(await js(`(function(){var s=document.querySelector('#rulesheet select');return [s.value,[].map.call(s.options,function(o){return o.textContent})]})()`), [PID2, ['논문', '가계부']])
  assert.equal(await value(P), '가계부 규칙')
  await press(0, '주입될 내용')
  await until(`/가계부 규칙$/.test([].filter.call(document.querySelectorAll('#rulesheet pre'),function(p){return p.offsetHeight>0})[0].textContent)`)
})

test('저장: 고친 때만 누를 수 있고, 저장해도 화면이 닫히지 않는다. 글로벌과 프로젝트를 한 번에 저장한다', { skip }, async () => {
  await load()
  await open()
  assert.ok(await js(`${B(0, '저장')}.disabled&&!${B(0, '변경 버리기')}`))
  await type(G, '새 글로벌')
  assert.equal(await note(0), '저장하지 않은 글')
  await press(0, '프로젝트')
  await type(P, '새 가계부')
  await js(`(function(){var p=document.querySelector('#rulesheet select');p.value=${JSON.stringify(PID)};p.dispatchEvent(new Event('change'))})()`)
  await until(`${F(P)}.value===''&&!${F(P)}.readOnly`)
  assert.match(await js(`document.querySelector('#rulesheet select').options[1].textContent`), /가계부 · 저장하지 않은 글/)
  await js(`(function(){var p=document.querySelector('#rulesheet select');p.value=${JSON.stringify(PID2)};p.dispatchEvent(new Event('change'))})()`)
  await until(`${F(P)}.value==='새 가계부'`)
  await press(0, '저장')
  await toasted(/규칙을 저장했습니다\. 새로 여는/)
  assert.deepEqual(saves, [[null, ver(LONG), '새 글로벌'], [PID2, ver('가계부 규칙'), '새 가계부']])
  await until(`${B(0, '저장')}.disabled`)
  assert.deepEqual([await note(0), await js(clash), await js(`document.querySelector('#rulesheet').hidden`), await js(`document.querySelector('#confirmsheet').hidden`)], ['', false, false, true])
})

test('닫거나 앱을 다시 열어도 쓰던 글이 남고, 변경 버리기로 되돌린다', { skip }, async () => {
  await load()
  await open()
  await type(G, '쓰던 글')
  await close()
  assert.equal(await js(`${row}.textContent`), '저장하지 않은 글')
  await load(true)
  await open()
  assert.equal(await value(G), '쓰던 글')
  assert.ok(!(await js(clash)))
  await press(0, '변경 버리기')
  assert.equal(await value(G), LONG)
  assert.deepEqual([await js(`localStorage.getItem('maero-rules')`), await js(row), saves.length], [null, null, 0])
})

test('메시지마다 규칙: 누르면 바로 바뀌고, 실패하면 그대로다. 맥에서 바꾸면 따라간다', { skip }, async () => {
  await load()
  await open()
  const on = `document.querySelectorAll('#rulesheet .abr-sec')[1].querySelector('[role=switch]').getAttribute('aria-checked')==='true'`
  const tap = () => js(`document.querySelectorAll('#rulesheet .abr-sec')[1].querySelector('[role=switch]').click()`)
  await tap()
  await until(on)
  assert.deepEqual([calls, every], [[['rules.setEvery', true]], true])
  every = false
  emit('rules:changed')
  await until(`!(${on})`)
  fail = '연결이 끊겼어요'
  await tap()
  await toasted(/연결이 끊겼어요/)
  assert.ok(!(await js(on)))
})

test('기본 프롬프트: 고친 칸과 읽은 글을 함께 보내고, 스위치는 바로 저장한다', { skip }, async () => {
  await load()
  await open()
  await type(D, '길게 답한다')
  assert.equal(await note(2), '저장하지 않은 글')
  await press(2, '저장')
  await toasted(/기본 프롬프트를 저장했습니다/)
  const agents = { claude: '', codex: '코덱스 글', gemini: '' }
  assert.deepEqual(calls, [['ui.setDefaultPrompt', { text: '길게 답한다', agents }, { text: '짧게 답한다', agents }]])
  await until(`${B(2, '저장')}.disabled`)
  await js(`document.querySelectorAll('#rulesheet .abr-sec')[2].querySelector('[role=switch]').click()`)
  await until(`document.querySelectorAll('#rulesheet .abr-sec')[2].querySelector('[role=switch]').getAttribute('aria-checked')==='true'`)
  assert.deepEqual(calls[1], ['ui.setDefaultPrompt', { applyToOrchestrator: true }])
  await type(D, '가'.repeat(101))
  assert.ok(await js(`${B(2, '저장')}.disabled&&!!document.querySelector('#rulesheet .abr-cnt.over')`))
  await press(2, '비우기')
  assert.equal(await value(D), '')
})

test('맥에서 바뀌면 열린 화면이 바로 따라가고, 쓰지 않은 칸이 바뀐 것으로는 안내가 뜨지 않는다', { skip }, async () => {
  await load()
  await open()
  await type(D, '폰 글')
  docs.g = '맥 1'
  docs[PID2] = '맥 가계부'
  dp = { ...dp, agents: { claude: '맥 클로드' } }
  emit('rules:changed')
  await until(`${F(G)}.value==='맥 1'&&${F(P)}.value==='맥 가계부'&&${F('Claude 기본 프롬프트')}.value==='맥 클로드'`)
  assert.deepEqual([await js(clash), await value(D)], [false, '폰 글'])
})

test('같은 글을 양쪽에서 고치던 중일 때만 고르게 한다 (절대 규칙, 기본 프롬프트)', { skip }, async () => {
  await load()
  await open()
  await type(G, '폰 글')
  docs.g = '맥 2'
  emit('rules:changed')
  await until(clash)
  assert.equal(await value(G), '폰 글')
  assert.ok(await js(`${B(0, '저장')}.disabled`))
  assert.equal(await note(0), '다른 곳에서 규칙이 바뀌었습니다')
  assert.equal(await js(`document.querySelector('#rulesheet .abr-clash pre').textContent`), '맥 2')
  await press(0, '내가 쓴 글로 저장')
  await toasted(/규칙을 저장했습니다/)
  assert.deepEqual(saves, [[null, ver('맥 2'), '폰 글']])
  await until(`!(${clash})`)
  // 알림을 놓쳤어도 저장할 때 걸린다
  docs.g = '맥이 몰래'
  await type(G, '폰 글 2')
  await press(0, '저장')
  await until(clash)
  assert.deepEqual([docs.g, await value(G)], ['맥이 몰래', '폰 글 2'])
  await close()
  await open()
  assert.ok(await js(clash), '닫았다 열어도 고르던 상태가 이어진다')
  await press(0, '저장된 글로 바꾸기')
  assert.deepEqual([await value(G), await js(clash)], ['맥이 몰래', false])
  // 기본 프롬프트
  dp = { ...dp, text: '맥 프롬프트' }
  await type(D, '폰 프롬프트')
  await press(2, '저장')
  await until(clash)
  assert.deepEqual([dp.text, await value(D)], ['맥 프롬프트', '폰 프롬프트'])
  await press(2, '내가 쓴 글로 저장')
  await toasted(/기본 프롬프트를 저장했습니다/)
  assert.equal(dp.text, '폰 프롬프트')
})

test('키보드가 올라와도 쓰는 글의 저장 단추가 보이고, 누르는 곳은 모두 44px 이상이다', { skip }, async () => {
  await load()
  await open()
  for (const [sec, label] of [[0, G], [2, D]] as const) {
    await type(label, '한 줄 더')
    await size(812)
    await js(`${F(label)}.focus()`)
    for (const h of [470, 400]) {
      await size(h)
      await until(`document.documentElement.classList.contains('kb')`)
      await sleep(800)
      const r = await js(`(function(){var b=${B(sec, '저장')},s=b.getBoundingClientRect(),t=${F(label)}.getBoundingClientRect(),e=document.elementFromPoint(s.left+s.width/2,s.top+s.height/2);return {bottom:s.bottom,vh:innerHeight,hit:e===b,top:t.top,tb:t.bottom,foot:b.parentNode.getBoundingClientRect().top}})()`)
      assert.ok(r.bottom <= r.vh && r.hit, JSON.stringify([label, h, r]))
      assert.ok(r.top >= 0 && r.tb <= r.foot + 1 && r.tb - r.top >= 90, JSON.stringify([label, h, r]))
    }
    await js(`document.activeElement.blur()`)
    await size(812)
    await sleep(300)
  }
  docs.g = '맥'
  emit('rules:changed')
  await until(clash)
  const small = `[].filter.call(document.querySelectorAll('#rulesheet button,#rulesheet select'),function(b){var r=b.getBoundingClientRect();return r.height>0&&(r.height<44||r.width<44)}).map(function(b){return b.className+b.textContent})`
  assert.deepEqual(await js(small), [])
  await press(0, '프로젝트')
  assert.deepEqual(await js(small), [])
  assert.ok(await js(`document.documentElement.scrollWidth<=innerWidth&&document.querySelector('#rulesheet .sheet').scrollWidth<=innerWidth`))
})

test('저장에 실패하거나 너무 길면 쓰던 글이 그대로 남는다', { skip }, async () => {
  await load()
  await open()
  await type(G, '가'.repeat(1001))
  assert.ok(await js(`${B(0, '저장')}.disabled&&!!document.querySelector('#rulesheet .abr-cnt.over')`))
  await type(G, '폰 글')
  fail = '디스크가 가득 찼어요'
  await press(0, '저장')
  await toasted(/디스크가 가득/)
  assert.equal(await value(G), '폰 글')
  await until(`!${B(0, '저장')}.disabled&&!${F(G)}.readOnly`)
})

test('앱 잠금을 켠 폰: 저장과 스위치마다 한 번 증명하고, 증명이 묶이는 대상이 맥과 같다', { skip }, async () => {
  await load()
  await js(`(window.proofs=[],RideRules.init({lockOn:function(){return true},prove:function(ref,need,send){proofs.push([ref,need]);return window.no?Promise.reject(new Error('취소했어요')):send('P')}}))`)
  await open()
  assert.deepEqual(await js(`proofs`), [], '보기만 할 때는 묻지 않는다')
  const t = '따옴표 " 역슬래시 \\ 줄\n바꿈 가나다 \u2028 끝'
  await type(G, t)
  await js(`window.no=true`)
  await press(0, '저장')
  await toasted(/취소했어요/)
  assert.deepEqual([saves.length, await value(G)], [0, t])
  await js(`window.no=false`)
  await until(`!${B(0, '저장')}.disabled`)
  await press(0, '저장')
  await toasted(/규칙을 저장했습니다/)
  assert.deepEqual(saves, [[null, ver(LONG), t, 'P']])
  await js(`document.querySelectorAll('#rulesheet .abr-sec')[1].querySelector('[role=switch]').click()`)
  const t0 = Date.now()
  while (!calls.length && Date.now() - t0 < 5000) await sleep(20)
  assert.deepEqual(calls, [['rules.setEvery', true, 'P']])
  assert.deepEqual(await js(`proofs`), [[rulesRef([null, ver(LONG), t]), true], [rulesRef([null, ver(LONG), t]), true], [everyRef(true), true]])
})
