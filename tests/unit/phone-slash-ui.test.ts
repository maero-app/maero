// 폰의 "/" 명령 목록·상태 시트·압축 표시를 실제 Chrome으로 확인한다 (가짜 서버, 지어낸 대화). SLASH_SHOTS=폴더를 주면 화면을 남긴다
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { ASSETS_BY_LANG } from '../../src/main/remote/mobile-ui'
import { progressText } from '../../src/renderer/src/lib/progress'
import { uiKo } from '../../src/shared/i18n/ui.ko'
import { isLocalCommand, parseCommands, slashItems, slashQuery, slashScreen, type SlashList } from '../../src/shared/slash-commands'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'

const bin = chromeBin()
const skip = !bin ? 'Chrome 없음' : false
const SHOTS = process.env.SLASH_SHOTS
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
let chrome: Chrome
let srv: http.Server
let wss: WebSocketServer
let base = ''
let lang: 'ko' | 'en' = 'ko'
let chat: Any
let events: Any[] = []
let list: SlashList
let calls: [string, Any[]][] = []
const COMMANDS = parseCommands([
  { name: 'compact', description: 'x' }, { name: 'clear', description: 'x', aliases: ['reset', 'new'] }, { name: 'context', description: 'x' },
  { name: 'commit', description: '바뀐 파일을 살펴보고 커밋 메시지를 써서 커밋합니다' }, { name: 'design:ux-copy', description: 'Write or review UX copy' }, { name: 'recap', description: '지금까지 한 일을 짧게 정리합니다' },
  { name: 'aVeryLongSkillNameThatDoesNotFitInOneLineOnANarrowPhoneScreen', description: '긴 설명 '.repeat(40) }
])!
const emit = (e: string, ...a: unknown[]) => { for (const w of wss.clients) w.send(JSON.stringify({ e, a })) }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const js = async (expression: string): Promise<Any> => {
  const r: Any = await chrome.tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
async function until(expr: string, ms = 5000) {
  for (const t = Date.now(); !(await js(expr)); await sleep(30)) if (Date.now() - t > ms) throw new Error('시간 초과: ' + expr)
}
async function shot(name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await sleep(300)
  const r: Any = await chrome.tab.cdp('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(SHOTS, `phone-${lang}-${name}.png`), Buffer.from(r.data, 'base64'))
}
function reply(m: string, a: Any[]): unknown {
  calls.push([m, a])
  if (m === 'chat.slash') return { cli: list.cli, known: list.known, items: slashItems(list, '', () => '') }
  if (m === 'chat.list') return [chat]
  if (m === 'chats.list') return [{ id: 'l1', agent: chat.agent, title: chat.title, createdAt: 1, updatedAt: 9, count: 2, lastText: '답', lastRole: 'assistant', resumable: true, openChatId: 'c1', status: chat.status }]
  if (m === 'chat.page') return { events, cursor: null }
  if (m === 'projects.list') return { projects: [{ id: 'p1', name: '논문', pinned: false, missing: false, lastUsedAt: 1 }], last: null }
  if (m === 'usage.get') return { claude: { state: 'ok', limitReached: false, windows: [{ label: '5시간', usedPercent: 38 }, { label: '주간', usedPercent: 61 }] }, codex: { state: 'ok', limitReached: false, windows: [{ label: '주간', usedPercent: 12 }] } }
  if (m === 'perm.modes') return { default: 'bypass', chats: {}, asks: {} }
  if (/^(chat\.history|history\.list|chat\.queue|perm\.pending|secret\.pending|session\.unread|snippets\.list|agents\.list)$/.test(m)) return []
  if (m === 'lock.state' || m === 'lock.use') return { on: false, open: false, gap: 300000, can: true }
  return null
}
before(async () => {
  if (!bin) return
  srv = http.createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]
    if (p.startsWith('/api/')) return void res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    const a = ASSETS_BY_LANG[lang][p === '/' ? '/index.html' : p]
    if (!a) return void res.writeHead(404).end()
    res.writeHead(200, { 'content-type': a.type, 'cache-control': 'no-store' }).end(a.body)
  })
  wss = new WebSocketServer({ server: srv, path: '/ws' })
  wss.on('connection', (w) => w.on('message', (d) => {
    const { id, m, a } = JSON.parse(String(d))
    w.send(JSON.stringify({ id, r: reply(m, a ?? []) ?? null }))
  }))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
  chrome = await launchChrome(bin)
  await chrome.tab.cdp('Page.enable')
  await chrome.tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true })
})
after(async () => {
  await chrome?.close()
  wss?.close()
  srv?.closeAllConnections()
  srv?.close()
})
const TALK = [{ type: 'user', text: '참고 문헌을 표로 정리해 줘', at: 1 }, { type: 'text', msgId: 'a', key: 'a', text: '정리했습니다. 모두 12편이고, 연도순으로 묶었습니다.', at: 2 }]
async function load(o: Any = {}, l: 'ko' | 'en' = 'ko', width = 390) {
  lang = l
  list = { cli: true, known: true, commands: COMMANDS }
  events = [...TALK]
  chat = { id: 'c1', title: '참고 문헌', status: 'done', role: 'chat', agent: 'claude', profile: 'default', projectId: 'p1', cliModel: 'claude-opus-5-6', ...o }
  await chrome.tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 812, deviceScaleFactor: 2, mobile: true })
  await js(`sessionStorage.clear();localStorage.removeItem('maero-drafts')`).catch(() => {})
  await chrome.tab.goto(base)
  await until(`document.querySelectorAll('#chatsPane .row').length>=1`)
  await js(`document.querySelector('#chatsPane .row').click()`)
  await until(`!document.querySelector('#v-chat').hidden&&document.querySelectorAll('#msgs>*').length>1`)
  await type('')
  calls = []
}
const type = async (t: string) => { await js(`(function(){var i=document.querySelector('#input');i.value=${JSON.stringify(t)};i.dispatchEvent(new Event('input'))})()`); await sleep(60) }
const value = (): Promise<string> => js(`document.querySelector('#input').value`)
const shown = `!document.querySelector('#slash').hidden`
const items = (): Promise<string[]> => js(`${shown}?[].map.call(document.querySelectorAll('#slash [role=option]'),function(e){return e.dataset.slash}):[]`)
const tap = (n: string) => js(`document.querySelector('#slash [data-slash="${n}"]').click()`)
const sent = () => calls.filter(([m]) => m === 'chat.send' || m === 'chat.enqueue').map(([, a]) => a[1])
const key = (k: string, o: Any = {}) => js(`(function(){var e=new KeyboardEvent('keydown',Object.assign({key:${JSON.stringify(k)},code:${JSON.stringify(k)},bubbles:true,cancelable:true},${JSON.stringify(o)}));document.querySelector('#input').dispatchEvent(e);return e.defaultPrevented})()`)

test('"/"를 치면 목록이 뜨고 걸러지며, 옆으로 넘치지 않고 누르는 높이가 44px 이상이다', { skip }, async () => {
  for (const [l, w] of [['ko', 390], ['ko', 320], ['en', 320]] as const) {
    await load({}, l, w)
    await type('/')
    await until(shown)
    assert.deepEqual((await items()).slice(0, 6), ['compact', 'clear', 'usage', 'status', 'context', 'model'])
    const bad = await js(`(function(){var s=document.querySelector('#slash'),o=[],b=s.getBoundingClientRect();if(b.left<0||b.right>innerWidth||b.top<0)o.push('밖');if(document.documentElement.scrollWidth>innerWidth)o.push('화면');if(s.querySelector('.sl-list').scrollWidth>s.clientWidth)o.push('넘침');[].forEach.call(s.querySelectorAll('.sl-i'),function(e){if(e.offsetHeight<44)o.push(e.dataset.slash+e.offsetHeight)});return o})()`)
    assert.deepEqual(bad, [], `${l} ${w}`)
    await shot(`list-${w}`)
  }
  await load()
  await type('/co')
  await until(shown)
  assert.deepEqual(await items(), slashItems(list, 'co', (k) => uiKo[k]).map((c) => c.name))
  await shot('filter')
  for (const t of ['/Users/me', '/compact 표만', '/co\n둘째 줄', '안녕 /co', '/zzz', '']) { await type(t); assert.deepEqual(await items(), [], t) }
})

test('거르기·화면 명령 판단은 맥과 같다', { skip }, async () => {
  await load()
  const l = slashItems(list, '', (k) => uiKo[k])
  for (const q of ['', 'c', 'co', 'new', 'ux', '압축', 'RE', '모델', 'zz']) assert.deepEqual(await js(`RideSlash.filter(${JSON.stringify(l)},${JSON.stringify(q)}).map(function(c){return c.name})`), slashItems(list, q, (k) => uiKo[k]).map((c) => c.name), q)
  for (const t of ['/', '/co', '/압', '/Users/me', '/model', '/model opus', '/model\nx', '/usage', '/cost', '/usage 왜', '/status ', '/compact 표', '/new', '/commit', '안녕', '/constructor']) {
    assert.deepEqual(await js(`[RideSlash.query(${JSON.stringify(t)}),RideSlash.screen(${JSON.stringify(t)})||null,RideSlash.isLocal(${JSON.stringify(t)})]`), [slashQuery(t), slashScreen(t), isLocalCommand(t)], t)
  }
})

test('누르면 바로 하거나 입력칸에 넣는다. 화면 명령은 맥에 보내지 않는다', { skip }, async () => {
  await load()
  await type('/'); await until(shown)
  await tap('compact')
  await until(`document.querySelector('#input').value===''`)
  await sleep(80)
  assert.deepEqual(sent(), ['/compact'])
  await type('/com'); await until(shown)
  await tap('commit')
  assert.equal(await value(), '/commit ')
  assert.equal(await js(shown), false)
  await type('/'); await until(shown); await tap('model')
  await until(`!document.querySelector('#msheet').hidden`)
  await js(`document.querySelector('#msheet .close').click()`)
  await type('/'); await until(shown); await tap('status')
  await until(`!!document.querySelector('#setsheet .sl-st')`)
  const st: string = await js(`document.querySelector('#setsheet .sl-st').innerText`)
  for (const w of ['Claude', '논문', '권한 무시', '기본']) assert.ok(st.includes(w), w + ' / ' + st)
  assert.equal(await js(`(function(){var s=document.querySelector('#setsheet .sheet');return s.scrollWidth<=s.clientWidth})()`), true)
  await shot('status')
  await js(`document.querySelector('#setsheet .close').click()`)
  // 목록 없이 끝까지 적고 보내도 같다
  await type('/usage'); await js(`document.querySelector('#composer').onsubmit({preventDefault:function(){}})`)
  await until(`!!document.querySelector('#setsheet #usageSheet .ucard')`)
  assert.match(await js(`document.querySelector('#usageSheet').innerText`), /5시간[\s\S]*62%/)
  assert.equal(await js(`document.querySelector('#v-chat').hidden`), false, '대화를 떠나지 않는다')
  await shot('usage')
  assert.deepEqual(sent(), ['/compact'])
})

test('외부 키보드: 방향키·Enter·Tab·Esc. 한글 조합 중 Enter로는 고르지도 보내지도 않는다', { skip }, async () => {
  await load()
  await type('/'); await until(shown)
  await key('ArrowDown')
  assert.equal(await js(`document.querySelector('#slash [aria-selected=true]').dataset.slash`), 'clear')
  await key('ArrowUp'); await key('ArrowUp')
  assert.equal(await js(`document.querySelector('#slash [aria-selected=true]').dataset.slash`), (await items()).at(-1))
  await type('/압축'); await until(shown)
  await js(`document.querySelector('#input').dispatchEvent(new CompositionEvent('compositionstart'))`)
  assert.equal(await key('Enter', { isComposing: true }), true)
  await sleep(200)
  assert.deepEqual([sent(), await value()], [[], '/압축'])
  await js(`document.querySelector('#input').dispatchEvent(new CompositionEvent('compositionend',{data:'축'}))`)
  await key('Enter')
  await sleep(80)
  assert.deepEqual([sent(), await value()], [['/compact'], ''])
  await type('/com'); await until(shown); await key('Tab')
  assert.equal(await value(), '/compact ')
  await type('/'); await until(shown); await key('Escape')
  assert.equal(await js(shown), false)
  assert.equal(await value(), '/')
  await type('/c'); assert.equal(await js(shown), false, 'Esc로 닫으면 그 글을 다 지울 때까지 닫혀 있다')
  await type(''); await type('/'); await until(shown)
})

test('다른 AI에는 마에로 화면을 여는 명령만 보인다', { skip }, async () => {
  await load({ agent: 'codex' })
  list = { cli: false, known: false, commands: [] }
  await type('/'); await until(shown)
  assert.deepEqual(await items(), ['usage', 'status', 'model'])
  assert.equal(await js(`document.querySelector('#slash .sl-f').hidden`), true)
})

test('압축 중에는 진행 줄에, 끝나면 얇은 구분선으로 보인다 (맥과 같은 말)', { skip }, async () => {
  for (const [l, w] of [['ko', 390], ['ko', 320], ['en', 320]] as const) {
    await load({ status: 'running', runningSince: Date.now() - 42_000 }, l, w)
    const a = { kind: 'compacting' as const, startedAt: Date.now() - 42_000, since: Date.now() - 15_000 }
    chat.activity = a
    emit('chat:activity', 'c1', a)
    await sleep(150)
    const got: string[] = await js(`[].filter.call(document.querySelectorAll('#msgs .prog b,#msgs .prog .pn'),function(e){return e.offsetHeight}).map(function(e){return e.textContent})`)
    if (l === 'ko') { const p = progressText(a, Date.now()); assert.deepEqual(got.map((x) => x.replace(/\d+/g, 'N')), [p.label, p.note].map((x) => x.replace(/\d+/g, 'N'))) }
    assert.equal(await js(`(function(){var p=document.querySelector('#msgs .prog');return p.scrollWidth<=p.clientWidth&&document.documentElement.scrollWidth<=innerWidth})()`), true, `${l} ${w}`)
    await shot(`compacting-${w}`)
    delete chat.activity
    chat = { ...chat, status: 'done', runningSince: undefined }
    emit('chat:info', chat)
    const text = l === 'ko' ? '앞 내용을 요약했습니다 · 24,693 → 7,518 토큰' : 'Summarized the earlier part'
    for (const e of [{ type: 'notice', mark: 'compact', text }, { type: 'notice', mark: 'clear', text: l === 'ko' ? '여기서부터 새로 시작합니다. AI는 앞 내용을 기억하지 않습니다.' : 'New start here.' }]) { events.push(e); emit('chat:event', 'c1', e) }
    await until(`document.querySelectorAll('#msgs .divider').length===2`)
    const box = await js(`(function(){var e=document.querySelector('#msgs .divider'),r=e.getBoundingClientRect(),b=getComputedStyle(e,'::before');return [r.left>=0&&r.right<=innerWidth,parseFloat(b.width)>=8,e.dataset.mark]})()`)
    assert.deepEqual(box, [true, true, 'compact'])
    await shot(`divider-${w}`)
  }
})
