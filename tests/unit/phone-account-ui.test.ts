// 폰의 설정 › 계정(Claude·GPT·Gemini)을 실제 Chrome으로 확인한다 (가짜 서버, 지어낸 계정): 전체 전환, Face ID 증명, 계정별 한도, 채팅에는 이름만.
// ACCOUNT_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { ASSETS_BY_LANG } from '../../src/main/remote/mobile-ui'
import { accountRef, moveRef } from '../../src/main/remote/lock'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'

const bin = chromeBin()
const skip = !bin ? 'Chrome 없음' : false
const SHOTS = process.env.ACCOUNT_SHOTS
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
let chrome: Chrome
let srv: http.Server
let wss: WebSocketServer
let base = ''
let lang: 'ko' | 'en' = 'ko'
let names = ['default', 'work', 'team']
let active = 'default'
let gpt = ['default']
let gptActive = 'default'
let gemOne = true
let who: Any = {}
let lockOn = false
let fail = ''
/** 맥으로 온 계정 요청과 Face ID 확인을 온 순서대로 */
let calls: Any[] = []
let chats: Any[] = []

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
const shot = async (name: string) => {
  if (!SHOTS) return
  await sleep(300)
  mkdirSync(SHOTS, { recursive: true })
  const r: Any = await chrome.tab.cdp('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(SHOTS, `phone-${lang}-${name}.png`), Buffer.from(r.data, 'base64'))
}

const H = 3600_000
const win = (id: string, label: string, usedPercent: number, h: number) => ({ id, label, usedPercent, resetsAt: Date.now() + h * H })
const label = () => (lang === 'ko' ? ['5시간 세션', '주간'] : ['5-hour session', 'Weekly'])
const value = (five: number, week: number) => [win('five_hour', label()[0], five, 2), win('seven_day', label()[1], week, 80)]
const VALUES: Record<string, () => Any[]> = { default: () => value(72, 55), work: () => value(31, 12) }
let checking = false
/** 계정마다 초기화 시각이 지난 창 */
let expired: Record<string, Any[]> = {}
/** 한도 확인이 실패한 상태, 온 다시 확인 요청 수, 답을 미루는 자리 */
let broken = false
let refreshes = 0
let answer: (() => void) | null = null
const usage = () => ({
  claude: {
    agent: 'claude', source: 's', account: active, ...(checking ? { checking: true } : {}),
    ...(broken ? { state: 'error', windows: [], fetchedAt: null, note: '확인 실패' } : VALUES[active] && !checking ? { state: 'ok', windows: VALUES[active](), fetchedAt: Date.now() - 60_000 } : { state: 'pending', windows: [], fetchedAt: null }),
    ...(expired[active] ? { expired: expired[active], windows: VALUES[active]().filter((w) => !expired[active].some((e) => e.id === w.id)) } : {}),
    others: names.filter((n) => n !== active && VALUES[n]).map((n) => ({ account: n, windows: VALUES[n]().filter((w) => !expired[n]?.some((e) => e.id === w.id)), ...(expired[n] ? { expired: expired[n] } : {}), limitReached: false, fetchedAt: Date.now() - H }))
  },
  codex: {
    agent: 'codex', source: 's', state: 'ok', fetchedAt: Date.now() - 60_000, ...(gpt.length > 1 ? { account: gptActive } : {}),
    windows: [win('codex:primary', label()[0], gptActive === 'default' ? 40 : 5, 2), win('spark:primary', 'Spark', 99, 2)],
    others: gpt.filter((n) => n !== gptActive).map((n) => ({ account: n, windows: [win('codex:primary', label()[0], n === 'default' ? 40 : 5, 2)], limitReached: false, fetchedAt: Date.now() - H }))
  },
  gemini: { agent: 'gemini', source: 's', state: 'unavailable', windows: [], fetchedAt: null }
})
const profiles = () => ({ claude: { active, items: names.map((id) => ({ id })) }, codex: { active: gptActive, items: gpt.map((id) => ({ id })) }, gemini: { active: 'default', items: [{ id: 'default' }], ...(gemOne ? { one: true } : {}) } })
const lock = () => ({ on: lockOn, open: lockOn, gap: 300_000, can: true })
const info = (id: string, title: string, over: Any = {}) => ({ id, agent: 'claude', profile: 'default', cwd: '/tmp/ex', status: 'done', permissionMode: 'default', title, role: 'chat', ...over })

function reply(m: string, a: Any[]): unknown {
  if (m === 'account.switch') {
    calls.push([m, ...a])
    if (fail) throw new Error(fail)
    if (a[0] === 'claude') active = a[1]
    else gptActive = a[1]
    for (const c of chats) if (c.agent === a[0]) c.nextAccount = c.profile !== a[1] ? a[1] : undefined
    for (const c of chats) emit('chat:info', c)
    return profiles()
  }
  if (m === 'chat.moveNow') {
    calls.push([m, ...a])
    if (fail) throw new Error(fail)
    return { ok: true }
  }
  if (m === 'chat.list') return chats
  if (m === 'profiles.list') return profiles()
  if (m === 'account.names') return who
  if (m === 'usage.get') return usage()
  if (m === 'usage.refresh') {
    refreshes++
    return new Promise((r) => (answer = () => { broken = false; r(usage()) }))
  }
  if (m === 'models.list') return { claude: { models: [{ value: '', label: '' }, { value: 'opus', label: 'Opus' }], efforts: [] }, codex: { models: [{ value: '', label: '' }], efforts: [] } }
  if (m === 'chat.page') return { events: [{ type: 'user', text: '목차를 잡아 줘' }, { type: 'text', msgId: 'm', key: 'm:0', text: '초안을 만들었습니다.' }], from: 0, total: 2 }
  if (m === 'projects.list') return { projects: [], last: null }
  if (m === 'lock.state' || m === 'lock.use') return lock()
  if (/(list|history|queue|pending|unread)$/.test(m)) return []
  return null
}
const emit = (e: string, ...a: unknown[]) => { for (const w of wss.clients) w.send(JSON.stringify({ e, a })) }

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
    if (p.startsWith('/api/')) return json({})
    const f = ASSETS_BY_LANG[lang][p === '/' ? '/index.html' : p]
    if (!f) return void res.writeHead(404).end()
    res.writeHead(200, { 'content-type': f.type, 'cache-control': 'no-store' }).end(f.body)
  })
  wss = new WebSocketServer({ server: srv, path: '/ws' })
  wss.on('connection', (w) => w.on('message', async (d) => {
    const { id, m, a } = JSON.parse(String(d))
    try {
      w.send(JSON.stringify({ id, r: await reply(m, a) }))
    } catch (e) {
      w.send(JSON.stringify({ id, err: (e as Error).message }))
    }
  }))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://localhost:${(srv.address() as { port: number }).port}/`
  chrome = await launchChrome(bin)
  await chrome.tab.cdp('Page.enable')
  await chrome.tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  // 가짜 Face ID: 부를 때마다 센다. window.noFace면 취소한 것처럼 답한다
  await chrome.tab.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `Object.defineProperty(navigator,'credentials',{value:{get:function(){if(window.noFace)return Promise.reject(Object.assign(new Error('x'),{name:'NotAllowedError'}));var b=new Uint8Array([1]).buffer;return Promise.resolve({rawId:b,response:{clientDataJSON:b,authenticatorData:b,signature:b}})}}});`
  })
})
after(async () => {
  await chrome?.close()
  wss?.close()
  srv?.closeAllConnections()
  srv?.close()
})

async function load(o: { lang?: 'ko' | 'en'; names?: string[]; gpt?: string[]; lock?: boolean } = {}) {
  lang = o.lang ?? 'ko'
  names = o.names ?? ['default', 'work', 'team']
  lockOn = !!o.lock
  active = gptActive = 'default'
  gpt = o.gpt ?? ['default']
  gemOne = true
  who = {
    claude: Object.fromEntries(names.map((n, i) => [n, i === 2 ? { state: 'login-required' } : { state: 'ok', login: `ex***@${n}.example`, plan: 'max' }])),
    codex: Object.fromEntries(gpt.map((n) => [n, { state: 'ok', login: `gp***@${n}.example`, plan: 'plus' }])),
    gemini: { default: { state: 'unknown' } }
  }
  fail = ''
  checking = broken = false
  expired = {}
  refreshes = 0
  answer = null
  calls = []
  const t = lang === 'ko' ? ['보고서 초안', '자료 찾기', '코덱스 대화'] : ['Report draft', 'Find sources', 'Codex chat']
  chats = [info('c1', t[0]), info('c2', t[1]), info('x1', t[2], { agent: 'codex' })]
  await chrome.tab.goto(`${base}?chat=c1`)
  await until(`document.querySelector('#chatSub .agt')`)
  if (lockOn) await until(`window.RideLock.on()`)
}
/** 설정 탭에서 계정 화면을 열고 그 AI로 들어간다 (null이면 첫 화면) */
const open = async (ai: 'claude' | 'codex' | 'gemini' | null = 'claude') => {
  await js(`document.querySelector('#back').click()`) // 대화에서 목록으로 나간다
  await until(`document.querySelector('#v-chat').hidden`)
  await js(`document.querySelector('#tab-settings').click()`)
  await until(`document.querySelector('#set-account')`)
  await js(`document.querySelector('#set-account').click()`)
  await until(`document.querySelectorAll('#setsheet .acct-row').length`)
  await until(`!/${lang === 'ko' ? '이름 확인 중' : 'Checking sign-in'}/.test(document.querySelector('#setsheet').innerText)`)
  if (ai) await enter(ai)
}
const enter = (ai: string) => js(`document.querySelector('#setsheet [data-acct="ai:${ai}"]').click()`)
const pick = (n: number) => js(`document.querySelectorAll('#setsheet .acct-row')[${n}].click()`)
const sheet = () => js(`document.querySelector('#setsheet').innerText`)
const row = (n: number) => js(`document.querySelectorAll('#setsheet .acct-row')[${n}].innerText.replace(/\\s+/g,' ')`)
const isOn = (n: number) => `document.querySelectorAll('#setsheet .acct-row')[${n}].getAttribute('aria-pressed')==='true'`
/** 화면 밖으로 넘치거나 잘린 글이 없다 */
const fits = (sel: string) => js(`document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('${sel}')].every((e)=>e.scrollWidth<=e.clientWidth+1||getComputedStyle(e).display==='inline')`)
const bar = () => js(`document.querySelector('#acctbar').hidden?null:document.querySelector('#acctbar .t').innerText.replace(/\\s+/g,' ')`)

for (const l of ['ko', 'en'] as const)
  test(`설정에서 고르면 앱 전체 계정이 바뀌고, 계정마다 이름·사용 중·남은 한도·확인 시각과 안내가 보인다 (${l})`, { skip }, async () => {
    await load({ lang: l })
    await open()
    const note = l === 'ko' ? /지난 기록이 그 계정으로 전송되며, 회사·팀 계정이면 관리자가/ : /past history of each continued chat is sent/
    assert.match(await sheet(), note, '고르기 전에도 안내가 보인다')
    assert.match(await sheet(), l === 'ko' ? /계정 추가와 로그인은 맥에서만/ : /sign in only on the Mac/)
    assert.match(await row(0), l === 'ko' ? /^기본 계정 사용 중 ex\*\*\*@default\.example 요금제 max 5시간 세션 28% 남음 주간 45% 남음 .*\d\d:\d\d 확인$/ : /^Default account In use ex\*\*\*@default\.example Plan max 5-hour session 28% left Weekly 45% left Checked .*\d\d:\d\d$/)
    assert.match(await row(1), l === 'ko' ? /^work ex\*\*\*@work\.example 요금제 max 5시간 세션 69% 남음 주간 88% 남음 .*확인$/ : /^work ex\*\*\*@work\.example Plan max 5-hour session 69% left/)
    assert.match(await row(2), l === 'ko' ? /^team 로그인 필요 아직 확인 안 함$/ : /^team Sign-in needed Not checked yet$/)
    await shot('1-settings-account')
    await pick(1)
    await until(isOn(1))
    assert.deepEqual(calls, [['account.switch', 'claude', 'work']], '대화 번호 없이 AI와 이름만 보낸다')
    assert.deepEqual(chats.map((c) => c.nextAccount), ['work', 'work', undefined], '다른 Claude 대화도 함께, Codex는 그대로')
    assert.equal(await js(`document.querySelector('#confirmsheet').hidden`), true, '확인 창은 없다')
    assert.equal(refreshes, 0, '다른 계정을 확인하려고 부르지 않는다')
    assert.ok(await fits('#setsheet .acct-row *'))
    await shot('2-settings-picked')
    await js(`document.querySelector('#setsheet .close').click()`)
    await shot('3-settings-tab')
  })

for (const l of ['ko', 'en'] as const)
  test(`첫 화면은 세 AI와 지금 쓰는 계정·가린 이름·남은 한도 한 줄이고, 누르면 그 AI로 들어갔다 돌아온다 (${l})`, { skip }, async () => {
    await load({ lang: l, gpt: ['default', 'team2'] })
    await open(null)
    const rows = await js(`[...document.querySelectorAll('#setsheet .acct-row')].map((e)=>e.innerText.replace(/\\s+/g,' '))`)
    assert.deepEqual(rows, l === 'ko'
      ? ['Claude 기본 계정 ex***@default.example 28% 남음', 'GPT 기본 계정 gp***@default.example 60% 남음', 'Gemini 기본 계정 로그인 이름 확인 불가 한도 확인 불가']
      : ['Claude Default account ex***@default.example 28% left', 'GPT Default account gp***@default.example 60% left', 'Gemini Default account Sign-in name unavailable Limit unavailable'])
    assert.ok(await fits('#setsheet .acct-row *'))
    await shot('0-accounts')
    await enter('gemini')
    assert.match(await sheet(), l === 'ko' ? /로그인을 하나만 지원해 계정을 전환할 수 없습니다/ : /supports only one sign-in/)
    assert.equal(await js(`document.querySelectorAll('#setsheet .acct-row[aria-pressed]').length`), 0)
    await shot('12-gemini-one')
    await js(`document.querySelector('#setsheet [data-acct=back]').click()`)
    assert.equal(await js(`document.activeElement.getAttribute('data-acct')`), 'ai:gemini')
    assert.deepEqual(calls, [])
  })

for (const l of ['ko', 'en'] as const)
  test(`GPT 계정도 한 번 고르면 GPT 대화만 바뀌고, 채팅 머리 밑의 이름은 그 AI의 계정 화면을 연다 (${l})`, { skip }, async () => {
    await load({ lang: l, gpt: ['default', 'team2'] })
    await open('codex')
    assert.match(await row(0), l === 'ko' ? /^기본 계정 사용 중 gp\*\*\*@default\.example 요금제 plus 5시간 세션 60% 남음 .*확인$/ : /^Default account In use gp\*\*\*@default\.example Plan plus 5-hour session 60% left/)
    assert.match(await sheet(), l === 'ko' ? /모든 GPT 대화가 다음 메시지부터[^]*GPT는 계정끼리 대화를 옮기는 기능이 없어/ : /Every GPT chat continues[^]*GPT can't move a chat/)
    await shot('13-gpt')
    await pick(1)
    await until(isOn(1))
    assert.deepEqual(calls, [['account.switch', 'codex', 'team2']])
    assert.deepEqual(chats.map((c) => c.nextAccount), [undefined, undefined, 'team2'])
    assert.match(await row(1), l === 'ko' ? /95% 남음/ : /95% left/)
    await shot('14-gpt-picked')
    await chrome.tab.goto(`${base}?chat=x1`)
    await until(`/→/.test(document.querySelector('#acctbar').innerText)`)
    await js(`document.querySelector('#acctbar').click()`)
    await until(`document.querySelectorAll('#setsheet .acct-row').length===2`)
    assert.match(await sheet(), /GPT/)
  })

for (const l of ['ko', 'en'] as const)
  test(`초기화된 창은 "초기화됨"으로 알리고, 계정 사이에는 얇은 줄이 하나씩 있다 (${l})`, { skip }, async () => {
    await load({ lang: l })
    const [five, week] = value(72, 55).map((w) => ({ ...w, resetsAt: 1 }))
    expired = { default: [five], work: [five, week] }
    await chrome.tab.goto(`${base}?chat=c1`)
    await until(`document.querySelector('#chatSub .agt')`)
    await open()
    assert.match(await row(0), l === 'ko' ? /요금제 max 주간 45% 남음 5시간 세션 초기화됨 .*확인$/ : /Plan max Weekly 45% left 5-hour session reset Checked/)
    assert.match(await row(1), l === 'ko' ? /요금제 max 초기화됨 .*\d\d:\d\d 확인$/ : /Plan max Limits reset Checked .*\d\d:\d\d$/)
    assert.doesNotMatch(await sheet(), /100%/)
    const lines = `(()=>{const g=document.querySelector('#setsheet .acct-list'),r=[...g.children];return [getComputedStyle(g).borderTopWidth,g.scrollHeight-g.clientHeight,...r.map((e)=>getComputedStyle(e).borderTopWidth+getComputedStyle(e).borderBottomWidth),Math.min(...r.map((e)=>e.offsetHeight))>=44]})()`
    assert.deepEqual(await js(lines), ['1px', 0, '0px0px', '1px0px', '1px0px', true])
    assert.ok(await fits('#setsheet .acct-row *'))
    await shot('15-reset')
    await chrome.tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await js(`document.querySelector('#setsheet .acct-row').focus()`)
    assert.equal(await js(`getComputedStyle(document.activeElement).outlineStyle+getComputedStyle(document.activeElement).outlineOffset`), 'solid-3px', '초점 표시가 묶음 안에 그려진다')
    await shot('16-focus')
    active = 'work'
    emit('profiles:changed')
    await js(`document.querySelector('#setsheet .close').click()`)
    await chrome.tab.goto(`${base}?chat=c1`)
    await until(`document.querySelector('#chatSub .agt')`)
    await open(null)
    assert.match(await row(0), l === 'ko' ? /work ex\*\*\*@work\.example 초기화됨$/ : /Limits reset$/)
    await shot('17-list-reset')
  })

test('이름을 알려 주지 않는 맥이어도 등록 이름과 "확인 불가"로 고를 수 있다', { skip }, async () => {
  await load()
  who = {}
  await open()
  assert.match(await row(1), /^work 로그인 이름 확인 불가 5시간 세션/)
  await pick(1)
  await until(isOn(1))
})

test('다시 누르기: 옛 계정에 남은 대화가 있으면 알리고, 쓰는 계정을 다시 눌러 보낸다', { skip }, async () => {
  await load()
  active = 'work'
  chats[1].profile = 'work'
  emit('chat:info', chats[1])
  emit('profiles:changed')
  await open()
  await until(isOn(1))
  assert.match(await sheet(), /열린 대화 1개가 기본 계정에 남아 있습니다\. 옮기려면 지금 쓰는 계정을 다시 누르세요/)
  await shot('4-settings-left')
  await pick(1)
  await until(`!/남아 있습니다/.test(document.querySelector('#setsheet').innerText)`)
  assert.deepEqual(calls, [['account.switch', 'claude', 'work']])
  assert.equal(chats[0].nextAccount, 'work')
})

test('맥에서 바꾸면 폰 설정과 채팅의 이름도 바로 바뀐다', { skip }, async () => {
  await load()
  await until(`!document.querySelector('#acctbar').hidden`)
  chats[0].profile = 'team'
  emit('chat:info', chats[0])
  await until(`/team/.test(document.querySelector('#acctbar').innerText)`)
  await open()
  active = 'team'
  emit('profiles:changed')
  await until(isOn(2))
})

for (const l of ['ko', 'en'] as const)
  test(`채팅에는 전환 메뉴가 없고, 계정 이름과 A → B만 보이며 누르면 설정의 계정 화면이 열린다 (${l})`, { skip }, async () => {
    await load({ lang: l })
    await until(`!document.querySelector('#acctbar').hidden`)
    assert.equal(await bar(), l === 'ko' ? '기본 계정' : 'Default account')
    assert.doesNotMatch(await js(`document.querySelector('#chatSub').innerText`), /계정|account/i, '좁은 제목 아래 줄에는 넣지 않는다')
    await shot('5-chat')
    await js(`document.querySelector('#headBtn').click()`)
    await until(`document.querySelectorAll('#msheet .mopt').length`)
    assert.doesNotMatch(await js(`document.querySelector('#msheet').innerText`), /계정|account|work|team/i, '모델 시트에 계정이 없다')
    await shot('6-model-sheet')
    await js(`document.querySelector('#msheet .close').click()`)
    chats[0].nextAccount = 'work'
    emit('chat:info', chats[0])
    await until(`/→/.test(document.querySelector('#acctbar').innerText)`)
    assert.match(await bar(), l === 'ko' ? /^기본 계정 → work 다음 메시지를 보낼 때 바뀝니다$/ : /^Default account → work Changes when you send the next message$/)
    await shot('7-chat-switching')
    await js(`document.querySelector('#acctbar').click()`)
    await until(`document.querySelectorAll('#setsheet .acct-row').length===3`)
    assert.deepEqual(calls, [], '누르기만 해서는 바뀌지 않는다')
    await js(`document.querySelector('#setsheet .close').click()`)
    assert.equal(await js(`document.querySelector('#v-chat').hidden`), false, '닫으면 보던 대화로 돌아온다')
  })

test('이름이 길어도 채팅과 설정에서 잘리지 않는다', { skip }, async () => {
  const long = 'a-very-long-account-name-for-testing-40ch'.slice(0, 40)
  await load({ names: ['default', long, 'team'] })
  await until(`!document.querySelector('#acctbar').hidden`)
  chats[0].profile = long
  chats[0].nextAccount = 'team'
  emit('chat:info', chats[0])
  await until(`/→/.test(document.querySelector('#acctbar').innerText)`)
  assert.ok((await bar()).startsWith(`${long} → team`))
  assert.ok(await fits('#acctbar,#acctbar *'))
  await shot('8-chat-long')
  await js(`document.querySelector('#acctbar').click()`)
  await until(`document.querySelectorAll('#setsheet .acct-row').length`)
  assert.ok(await fits('#setsheet .acct-row,#setsheet .acct-row *'))
})

test('계정이 하나면 채팅에 이름이 없고, 설정에는 이름과 한도만 있으며 누를 것이 없다', { skip }, async () => {
  await load({ names: ['default'] })
  await sleep(200)
  assert.equal(await bar(), null)
  await open()
  assert.equal(await js(`document.querySelectorAll('#setsheet .acct-row[aria-pressed]').length`), 0)
  assert.match(await row(0), /기본 계정 사용 중 .*5시간 세션 28% 남음/)
  assert.doesNotMatch(await sheet(), /지난 기록이|남아 있습니다/)
  assert.match(await sheet(), /계정 추가와 로그인은 맥에서만/)
  await shot('9-settings-one')
})

test('계정이 하나인 GPT 대화에는 계정 이름이 없다', { skip }, async () => {
  await load()
  await chrome.tab.goto(`${base}?chat=x1`)
  await until(`document.querySelector('#chatSub .agt')`)
  await sleep(200)
  assert.equal(await bar(), null)
})

test('앱 잠금을 켠 폰: 고를 때마다 그 계정 이름으로 한 번 증명하고, 취소하면 보내지 않는다', { skip }, async () => {
  await load({ lock: true })
  await open()
  assert.deepEqual(calls, [], '보기만 할 때는 묻지 않는다')
  await js(`window.noFace=true`)
  await pick(1)
  await until(`!document.querySelector('#toast').hidden&&document.querySelector('#toast').textContent`)
  assert.deepEqual(calls, [['face', 'approve', accountRef('claude', 'work')]])
  assert.ok(await js(isOn(0)))
  await js(`window.noFace=false`)
  calls = []
  await pick(1)
  await until(isOn(1))
  await pick(2)
  await until(isOn(2))
  await pick(2) // 다시 누를 때도 새로 증명한다
  await until(`document.querySelectorAll('#setsheet .acct-row').length`)
  for (let i = 0; calls.length < 6 && i < 100; i++) await sleep(30)
  assert.deepEqual(calls, ['work', 'team', 'team'].flatMap((n) => [['face', 'approve', accountRef('claude', n)], ['account.switch', 'claude', n, 'PROOF']]))
})

test('맥이 거절하면 이유가 보이고 고른 표시는 그대로다', { skip }, async () => {
  await load()
  await open()
  fail = '없는 계정이에요'
  await pick(2)
  await until(`/없는 계정이에요/.test(document.querySelector('#toast').textContent)`)
  assert.ok(await js(isOn(0)))
})

test('한도 화면의 다시 시도는 맥에 실제 확인을 시키고, 연달아 눌러도 한 번만 보낸다', { skip }, async () => {
  await load()
  await js(`document.querySelector('#back').click()`)
  broken = true
  emit('usage:update', usage())
  await until(`document.querySelector('.uline')`)
  await js(`document.querySelector('.uline').click()`)
  const btn = `document.querySelector('#usagePane .retry')`
  await until(btn)
  await js(`(function(){for(var i=0;i<3;i++)${btn}.click()})()`)
  await until(`${btn}.disabled`)
  emit('usage:update', usage()) // 도중에 화면이 다시 그려져도 막혀 있다
  await sleep(100)
  await js(`${btn}.click()`)
  await sleep(100)
  assert.equal(refreshes, 1)
  answer!()
  await until(`!${btn}&&/28%/.test(document.querySelector('#usagePane').innerText)`)
})

for (const l of ['ko', 'en'] as const)
  test(`한도 화면은 고른 계정의 값과 이름, 다른 계정의 마지막 값을 보인다 (${l})`, { skip }, async () => {
    await load({ lang: l })
    await js(`document.querySelector('#back').click()`) // 보던 대화가 다시 열리지 않게 목록으로 나간다
    await until(`document.querySelector('#v-chat').hidden`)
    await until(`document.querySelector('.uline')`)
    active = 'work'
    checking = true
    emit('usage:update', usage())
    await js(`document.querySelector('.uline').click()`)
    const card = `document.querySelector('#usagePane .ucard')`
    await until(`${card}&&${card}.getClientRects().length`)
    await until(`/work/.test(${card}.innerText)`)
    assert.doesNotMatch(await js(`${card}.innerText.split(document.querySelector('.uothers')?document.querySelector('.uothers').innerText:'\\0')[0]`), /28%|45%/, '확인하는 동안 앞 계정의 값이 고른 계정 자리에 없다')
    await shot('10-usage-checking')
    checking = false
    emit('usage:update', usage())
    await until(`/69%/.test(${card}.innerText)`)
    assert.match(await js(`document.querySelector('.uothers').innerText`), /28%/)
    assert.ok(await js(`document.documentElement.scrollWidth<=innerWidth`))
    await shot('11-usage')
  })

for (const l of ['ko', 'en'] as const)
  test(`명령 때문에 계정 바꾸기가 미뤄지면 안내와 단추가 보이고, 멈출 명령을 확인한 뒤에만 보낸다 (${l})`, { skip }, async () => {
    await load({ lang: l })
    const t = l === 'ko' ? { wait: '뒤에서 도는 명령이 끝나면 고른 계정(work)으로 바꿉니다.', hold: '지금 계정은 한도가 차서 메시지는 그때 보냅니다.', now: '명령을 멈추고 지금 바꾸기', cmd: '백그라운드 명령' } : { wait: 'Switches to work when the background commands finish.', hold: 'This account is at its limit, so messages wait until then.', now: 'Stop commands and switch now', cmd: 'Background command' }
    const bg = [{ id: 'b1', kind: 'command', title: '모형 그리기', startedAt: Date.now() }, { id: 'b2', kind: 'command', title: '', startedAt: Date.now() }]
    const put = (o: Any) => { chats[0] = { ...chats[0], ...o }; emit('chat:info', chats[0]) }
    const box = `document.querySelector('#movebar')`
    assert.equal(await js(`${box}.hidden`), true)
    put({ nextAccount: 'work', background: bg })
    await until(`!${box}.hidden`)
    assert.equal(await js(`${box}.querySelector('.t').innerText`), t.wait)
    put({ accountHold: true })
    await until(`${box}.querySelector('.t').innerText===${JSON.stringify(`${t.wait} ${t.hold}`)}`)
    assert.ok(await fits('#movebar *'))
    assert.ok((await js(`${box}.querySelector('button').offsetHeight`)) >= 44)
    await shot('18-move')
    await js(`${box}.querySelector('button').click()`)
    assert.deepEqual(await js(`[...document.querySelectorAll('#confirmsheet li')].map((e)=>e.innerText)`), ['모형 그리기', t.cmd])
    await shot('19-move-confirm')
    await js(`document.querySelector('#confirmsheet .cancel').click()`)
    assert.deepEqual(calls, [])
    await js(`${box}.querySelector('button').click()`)
    await js(`document.querySelector('#confirmsheet .danger').click()`)
    await sleep(150)
    assert.deepEqual(calls, [['chat.moveNow', 'c1', ['b1', 'b2']]])
    put({ status: 'running' })
    await until(`${box}.hidden`)
    put({ status: 'done', nextAccount: undefined, profile: 'work' })
    await sleep(80)
    assert.equal(await js(`${box}.hidden`), true)
  })

test('앱 잠금을 켠 폰은 명령을 멈추고 바꿀 때 Face ID로 확인한다', { skip }, async () => {
  await load({ lock: true })
  Object.assign(chats[0], { nextAccount: 'work', background: [{ id: 'b1', kind: 'command', title: '빌드', startedAt: 1 }] })
  emit('chat:info', chats[0])
  await until(`!document.querySelector('#movebar').hidden`)
  await js(`document.querySelector('#movebar button').click()`)
  await js(`document.querySelector('#confirmsheet .danger').click()`)
  for (let i = 0; i < 50 && calls.length < 2; i++) await sleep(30)
  assert.deepEqual(calls, [['face', 'approve', moveRef('c1')], ['chat.moveNow', 'c1', ['b1'], 'PROOF']])
})
