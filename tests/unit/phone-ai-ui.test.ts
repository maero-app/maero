// 폰의 AI·모델 시트를 실제 Chrome으로 확인한다 (가짜 서버, 지어낸 대화): AI 먼저 모델 다음, 남은 한도, 고를 수 없는 까닭, 전송 안내, Face ID 증명, 한도 자리의 단추.
// AI_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { ASSETS_BY_LANG } from '../../src/main/remote/mobile-ui'
import { providerRef } from '../../src/main/remote/lock'
import { buildAgentModels } from '../../src/shared/models'
import { wire } from '../../src/shared/i18n/wire'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'

const bin = chromeBin()
const skip = !bin ? 'Chrome 없음' : false
const SHOTS = process.env.AI_SHOTS
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
let chrome: Chrome
let srv: http.Server
let wss: WebSocketServer
let base = ''
let lang: 'ko' | 'en' = 'ko'
let lockOn = false
let fail = ''
let calls: Any[] = []
let chat: Any
let events: Any[] = []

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
const emit = (e: string, ...a: unknown[]) => { for (const w of wss.clients) w.send(JSON.stringify({ e, a })) }
const models = buildAgentModels('agy')
const usage = () => ({
  claude: { agent: 'claude', source: 's', state: 'ok', limitReached: true, windows: [{ id: 'five_hour', label: '5h', usedPercent: 100, resetsAt: null }], fetchedAt: Date.now() },
  codex: { agent: 'codex', source: 's', state: 'ok', windows: [{ id: 'five_hour', label: '5h', usedPercent: 38, resetsAt: null }], fetchedAt: Date.now() },
  gemini: { agent: 'gemini', source: 's', state: 'login-required', windows: [], fetchedAt: null }
})

function reply(m: string, a: Any[]): unknown {
  if (m === 'chat.switchAgent' || m === 'chat.setModel') {
    calls.push([m, ...a])
    if (fail) throw new Error(fail)
    if (m === 'chat.setModel') return { info: chat, pending: false }
    if (chat.status === 'running') chat = { ...chat, nextAgent: a[1] === chat.agent ? undefined : a[1] }
    else {
      const note = `AI 변경됨: Claude → GPT`
      chat = { ...chat, agent: a[1], model: a[2] || undefined, nextAgent: undefined, fresh: true }
      emit('chat:event', 'c1', { type: 'notice', text: lang === 'ko' ? note : wire('en', note) })
    }
    emit('chat:info', chat)
    return { pending: !!chat.nextAgent }
  }
  if (m === 'chat.list') return [chat]
  if (m === 'agents.list') return ['claude', 'codex', 'gemini'].map((agent) => ({ agent, label: agent, installed: true, login: agent === 'gemini' ? 'login-required' : 'ok', image: 'direct', gen: false }))
  if (m === 'usage.get') return usage()
  if (m === 'models.list') return models
  if (m === 'profiles.list') return { claude: { active: 'default', items: [{ id: 'default' }] }, codex: { active: 'default', items: [{ id: 'default' }] } }
  if (m === 'chat.page') return { events, from: 0, total: events.length }
  if (m === 'projects.list') return { projects: [], last: null }
  if (m === 'lock.state' || m === 'lock.use') return { on: lockOn, open: lockOn, gap: 300_000, can: true }
  if (/(list|history|queue|pending|unread)$/.test(m)) return []
  return null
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

async function load(o: { lang?: 'ko' | 'en'; lock?: boolean; role?: string; status?: string; error?: string } = {}) {
  lang = o.lang ?? 'ko'
  lockOn = !!o.lock
  fail = ''
  calls = []
  const ko = lang === 'ko'
  events = [
    { type: 'user', text: ko ? '보고서 목차를 잡아 줘' : 'Outline the report' },
    { type: 'text', msgId: 'm', key: 'm:0', text: ko ? '목차 초안을 만들었습니다.' : 'I drafted an outline.' },
    { type: 'user', text: ko ? '1장을 써 줘' : 'Write chapter 1' },
    ...(o.status === 'running' ? [] : [{ type: 'error', message: o.error ?? "You've hit your usage limit" }])
  ]
  chat = { id: 'c1', agent: 'claude', profile: 'default', model: 'claude-opus-5-6', cwd: '/tmp/ex', status: o.status ?? 'failed', permissionMode: 'default', title: ko ? '보고서 초안' : 'Report draft', role: o.role ?? 'chat' }
  await chrome.tab.goto(`${base}?chat=c1`)
  await until(`document.querySelector('#chatSub .mdl')`)
  if (lockOn) await until(`window.RideLock.on()`)
}
const click = (sel: string) => js(`document.querySelector(${JSON.stringify(sel)}).click()`)
const sheet = () => js(`document.querySelector('#msheet').innerText.replace(/\\s+/g,' ')`)
const row = (k: string) => js(`document.querySelector('#msheet [data-ai=${k}]').innerText.replace(/\\s+/g,' ').trim()`)
/** 고른 AI의 모델 목록에서 이름으로 고른다 */
const model = (name: string) => js(`[].find.call(document.querySelectorAll('#msheet .mopt:not([data-ai])'),function(b){return b.innerText.trim()===${JSON.stringify(name)}}).click()`)
const fits = () => js(`document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('#msheet .n,#msheet .u,#msheet .note')].every((e)=>e.scrollWidth<=e.clientWidth+1||getComputedStyle(e).display==='inline')`)

for (const l of ['ko', 'en'] as const)
  test(`한도 자리의 단추 → AI → 모델 순서로 고르면 같은 대화가 그 AI로 이어진다 (${l})`, { skip }, async () => {
    const ko = l === 'ko'
    await load({ lang: l, role: 'orchestrator' })
    await until(`document.querySelector('.elsewhere')`)
    assert.equal(await js(`document.querySelector('.elsewhere').innerText`), ko ? '다른 AI로 이어가기' : 'Continue with another AI')
    await shot('1-limit')
    await click('.elsewhere')
    await until(`document.querySelector('#msheet [data-ai=gemini]:disabled')`)
    assert.deepEqual(calls, [], '화면만 열리고 저절로 바뀌지 않는다')
    assert.deepEqual([await row('claude'), await row('codex'), await row('gemini')], ko ? ['Claude 사용 중 한도 도달', 'GPT 62% 남음', 'Gemini 로그인 필요'] : ['Claude In use Limit reached', 'GPT 62% left', 'Gemini Sign-in needed'])
    assert.match(await sheet(), ko ? /지금까지의 대화 내용이 고른 AI의 회사로 전송됩니다\. 작업자도 다음 지시부터 따라옵니다/ : /sent to the company behind the AI you choose\. Workers follow/)
    assert.ok(await fits())
    await shot('2-sheet')
    await click('#msheet [data-ai=codex]')
    assert.deepEqual(calls, [], 'AI만 눌러서는 바뀌지 않는다')
    assert.match(await sheet(), ko ? /전송됩니다[\s\S]*GPT 모델을 고르면 이 대화를 GPT로 이어 갑니다\. GPT 모델 기본 모델 gpt-6\.3-astra/ : /Pick a GPT model to continue this chat with GPT/)
    assert.doesNotMatch(await sheet(), /Opus/)
    await shot('3-gpt-models')
    await model('gpt-6.2-sol')
    await until(`document.querySelector('#chatSub .agt').innerText==='GPT'`)
    assert.deepEqual(calls, [['chat.switchAgent', 'c1', 'codex', 'gpt-6.2-sol', '']])
    await until(`document.querySelector('#msheet').hidden&&/Claude → GPT/.test(document.querySelector('#msgs').innerText)`)
    assert.equal(await js(`document.querySelectorAll('.elsewhere').length`), 0)
    assert.deepEqual(await js(`[].map.call(document.querySelectorAll('#msgs .who'),function(w){return w.innerText.trim()})`), ['Claude'], '지난 답은 그때의 AI 이름 그대로다')
    assert.match(await js(`document.querySelector('#chatSub .st').innerText`), l === 'ko' ? /준비됨/ : /Ready/, '앞 AI의 실패를 새 AI의 것처럼 보이지 않는다')
    await shot('4-switched')
    // 새 AI도 실패해 되돌아온 것이면 실패 그대로다
    chat = { ...chat, agent: 'claude', fresh: undefined }
    emit('chat:info', chat)
    await until(`document.querySelector('#chatSub .st').classList.contains('failed')`)
  })

test('실제 Claude 한도 문구에는 단추가 붙고, 한도와 관계없는 오류에는 붙지 않는다', { skip }, async () => {
  await load({ error: "You've hit your 5-hour limit · resets 3:20am (Asia/Seoul)" })
  await until(`document.querySelector('.elsewhere')`)
  for (const error of ['We hit your target', 'limit the output to 10 lines']) {
    await load({ error })
    await until(`document.querySelector('#msgs').innerText.includes(${JSON.stringify(error)})`)
    assert.equal(await js(`document.querySelectorAll('.elsewhere').length`), 0, error)
  }
})

test('답하는 중에 고르면 머리 밑에 언제 바뀌는지 보이고, 지금 AI의 모델을 다시 고르면 거둔다', { skip }, async () => {
  await load({ status: 'running' })
  await click('#headBtn')
  await until(`document.querySelector('#msheet [data-ai=codex]')`)
  await click('#msheet [data-ai=codex]')
  await model('기본 모델')
  await until(`!document.querySelector('#acctbar').hidden`)
  assert.equal(await js(`document.querySelector('#acctbar .t').innerText.replace(/\\s+/g,' ')`), 'Claude → GPT 하던 턴이 끝난 뒤 바뀝니다')
  await shot('5-waiting')
  await click('#acctbar')
  await until(`document.querySelector('#msheet [data-ai=codex][aria-checked=true]')`)
  await click('#msheet [data-ai=claude]')
  await model('Opus 5.6')
  await until(`document.querySelector('#acctbar').hidden`)
  assert.deepEqual(calls.map((c) => c.slice(0, 4)), [['chat.switchAgent', 'c1', 'codex', ''], ['chat.switchAgent', 'c1', 'claude', 'claude-opus-5-6']])
})

test('앱 잠금을 켠 폰: 이 대화와 고른 AI로 증명한 뒤 보내고, 취소하면 보내지 않는다. 거절 이유는 그대로 보인다', { skip }, async () => {
  await load({ lock: true })
  await click('#headBtn')
  await until(`document.querySelector('#msheet [data-ai=codex]')`)
  await click('#msheet [data-ai=codex]')
  await js(`window.noFace=true`)
  await model('기본 모델')
  await until(`!document.querySelector('#toast').hidden&&document.querySelector('#toast').textContent`)
  assert.deepEqual(calls, [['face', 'approve', providerRef('c1', 'codex')]])
  await js(`window.noFace=false`)
  calls = []
  fail = 'GPT 로그인이 필요합니다'
  await model('기본 모델')
  await until(`/GPT 로그인이 필요합니다/.test(document.querySelector('#toast').textContent)`)
  assert.deepEqual(calls, [['face', 'approve', providerRef('c1', 'codex')], ['chat.switchAgent', 'c1', 'codex', '', '', 'PROOF']])
  assert.equal(await js(`document.querySelector('#chatSub .agt').innerText`), 'Claude')
})
