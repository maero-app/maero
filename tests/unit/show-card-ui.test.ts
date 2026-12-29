// 폰의 "사용자 화면에만 보이는 카드"를 실제 Chrome으로 확인한다 (가짜 서버 + 진짜 ShowHub, 지어낸 값). SHOW_SHOTS=폴더를 주면 화면을 남긴다
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { ASSETS_BY_LANG } from '../../src/main/remote/mobile-ui'
import { ShowHub, type ShowRequest } from '../../src/main/show-card'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'

const bin = chromeBin()
const skip = !bin ? 'Chrome 없음' : false
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
let chrome: Chrome
let srv: http.Server
let wss: WebSocketServer
let base = ''
let lang: 'ko' | 'en' = 'ko'
const emit = (e: string, ...a: unknown[]) => { for (const w of wss.clients) w.send(JSON.stringify({ e, a })) }
const hub = new ShowHub({ emit: (ch, a) => emit(ch, ...a), screens: () => true })
const js = async (expression: string): Promise<Any> => {
  const r: Any = await chrome.tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
async function until(expr: string, ms = 5000) {
  for (const t = Date.now(); !(await js(expr)); await new Promise((r) => setTimeout(r, 30))) if (Date.now() - t > ms) throw new Error('시간 초과: ' + expr)
}
const HTML = '<img src=x onerror="window.__hit=1"><b>굵게</b> [링크](https://a.example)\n비밀번호를 입력하세요'

async function reply(m: string, a: Any[]): Promise<unknown> {
  if (m === 'show.pending') return hub.pending()
  if (m === 'show.open') return hub.open('phone', a[0])
  if (m === 'show.reveal') return hub.reveal('phone', a[0], a[1])
  if (m === 'show.close') return hub.close('phone', a[0], a[1])
  if (m === 'projects.list') return { projects: [], last: null }
  if (/^(chat\.list|chats\.list|chat\.history|history\.list|chat\.queue|perm\.pending|secret\.pending|pin\.pending|session\.unread|snippets\.list|agents\.list)$/.test(m)) return []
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
  wss.on('connection', (w) => w.on('message', async (d) => {
    const { id, m, a } = JSON.parse(String(d))
    try {
      w.send(JSON.stringify({ id, r: (await reply(m, a)) ?? null }))
    } catch (e) {
      w.send(JSON.stringify({ id, err: (e as Error).message, code: (e as Any).code }))
    }
  }))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
  chrome = await launchChrome(bin)
  await chrome.tab.cdp('Page.enable')
  await chrome.tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true })
})
after(async () => {
  hub.stop()
  await chrome?.close()
  wss?.close()
  srv?.closeAllConnections()
  srv?.close()
})

async function load(l: 'ko' | 'en' = 'ko', width = 375, height = 812) {
  lang = l
  await chrome.tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true })
  await chrome.tab.goto(base)
  await until(`window.RideShow && document.querySelector('#tab-settings')`)
}
const S = `document.querySelector('#showsheet')`
const up = `${S} && !${S}.hidden && !!${S}.querySelector('.sh-acts')`
const down = `!${S} || ${S}.hidden`
const btn = (t: string) => `[].filter.call(${S}.querySelectorAll('button'),function(b){return b.textContent===${JSON.stringify(t)}})[0]`
const text = (): Promise<string> => js(`${S}.innerText`)
/** 글이 잘리거나 버튼이 화면 밖으로 나가지 않는가 */
const fits = async () => {
  const bad = await js(`(function(){var s=${S}.querySelector('.sheet'),o=[];if(s.scrollWidth>s.clientWidth+1)o.push('sheet');[].forEach.call(s.querySelectorAll('button,.sh-code,.sh-by,h2'),function(e){if(e.scrollWidth>e.clientWidth+1&&getComputedStyle(e).display!=='inline')o.push(e.textContent);var r=e.getBoundingClientRect();if(r.right>innerWidth||r.left<0)o.push('밖: '+e.textContent)});return o})()`)
  assert.deepEqual(bad, [])
}
/** 시트가 다 올라온 뒤에 잰다(움직임 0.22초) */
const settled = () => until(`document.getAnimations().every(function(a){return a.playState!=='running'||!a.effect.target.closest('#showsheet')||a.effect.getTiming().iterations===Infinity})`)
async function shot(name: string) {
  await settled()
  await js(`document.querySelector('#toast').textContent=''`)
  await fits()
  const dir = process.env.SHOW_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await new Promise((r) => setTimeout(r, 350))
  const r: Any = await chrome.tab.cdp('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(dir, name + '.png'), Buffer.from(r.data, 'base64'))
}
const card = (r: Omit<ShowRequest, 'load'>, load: ShowRequest['load']) => (hub.request({ ...r, load }) as { id: string }).id
const pair = (via: 'lan' | 'tailscale' = 'lan') => card({ kind: 'pair', via }, async () => ({ expiresAt: Date.now() + 299_000, pair: { base: 'https://mac.local:4777', code: 'FAKE-CODE-0000', link: 'https://mac.local:4777/#p=FAKECODE0000', qrSvg: '<svg/>' } }))

test('짝 코드: 누르기 전에는 코드가 없고, 누르면 이 화면에 보이며, 화면을 떠나면 가려지고, 연결되면 닫힌다', { skip }, async () => {
  await load()
  pair()
  await until(up)
  assert.ok(!/FAKE/.test(await js(`document.documentElement.outerHTML`)))
  await shot('폰-1-짝코드-누르기전')
  await js(`${btn('코드 보기')}.click()`)
  await until(`/FAKE-CODE-0000/.test(${S}.innerText)`)
  assert.match(await text(), /mac\.local:4777[\s\S]*비운 채 연결/)
  await shot('폰-2-짝코드-보기')
  await js(`window.__c='';navigator.clipboard.writeText=function(t){window.__c=t;return Promise.resolve()};${btn('연결 주소 복사')}.click()`)
  await until(`window.__c`)
  assert.equal(await js(`window.__c`), 'https://mac.local:4777/#p=FAKECODE0000')
  await js(`window.dispatchEvent(new Event('pagehide'))`)
  assert.ok(!/FAKE/.test(await js(`document.documentElement.outerHTML`)), '떠나면 가린다')
  await js(`${btn('코드 보기')}.click()`)
  await until(`/FAKE-CODE/.test(${S}.innerText)`)
  hub.paired()
  await until(down)
  assert.ok(!/FAKE/.test(await js(`document.documentElement.outerHTML`)))
  assert.match(await js(`document.querySelector('#toast').textContent`), /연결됐습니다/)
})

test('명령 출력: HTML은 글자 그대로, 출력 영역은 이름표로 나뉘고 입력칸이 없다. 오류 출력은 접혀 있다', { skip }, async () => {
  const id = card({ kind: 'output', title: '배포용 토큰 <i>확인</i>', source: 'vault read -field=value secret/demo/deploy', exit: 1 }, async () => ({ expiresAt: 0, text: { body: HTML, cut: false }, err: { body: 'warning: 가짜 오류 글', cut: false } }))
  await until(up)
  await js(`${btn('보기')}.click()`)
  await until(`${S}.querySelector('pre')`)
  assert.equal(await js(`${S}.querySelector('pre').textContent`), HTML)
  assert.equal(await js(`${S}.querySelectorAll('img,b,i,a,input,textarea').length`), 0)
  assert.equal(await js(`window.__hit||0`), 0)
  assert.match(await text(), /출력 내용 \(마에로의 안내가 아닙니다\)/)
  assert.doesNotMatch(await text(), /가짜 오류/)
  await js(`${btn('오류 출력')}.click()`)
  await until(`/가짜 오류/.test(${S}.innerText)`)
  await shot('폰-3-명령출력')
  await js(`${btn('닫기')}.click()`)
  await until(down)
  await new Promise((r) => setTimeout(r, 50))
  assert.ok(!hub.pending().some((c) => c.id === id), '닫으면 맥에서도 지운다')
})

test('여러 장이면 차례로. 다른 화면에서 본 카드는 여기서 치운다. 긴 값도 단추가 화면 안에 있다', { skip }, async () => {
  const a = card({ kind: 'secret', source: 'FAKE_SERVICE_PASSWORD' }, async () => ({ expiresAt: 0, text: { body: 'fake-value-0000', cut: false } }))
  const b = card({ kind: 'output', title: '긴 출력' }, async () => ({ expiresAt: 0, text: { body: 'fake-line-0000\n'.repeat(3000), cut: true } }))
  await until(up)
  assert.match(await text(), /FAKE_SERVICE_PASSWORD/)
  await shot('폰-4-키체인값-누르기전')
  const mac = hub.open('mac', a)
  await hub.reveal('mac', a, mac.token)
  await until(`${up} && /긴 출력/.test(${S}.innerText)`)
  await js(`${btn('보기')}.click()`)
  await until(`${S}.querySelector('pre')`)
  assert.match(await text(), /64KB를 넘어/)
  await settled()
  const r = await js(`(function(){var r=${btn('닫기')}.getBoundingClientRect();return [r.top,r.bottom,innerHeight]})()`)
  assert.ok(r[0] > 0 && r[1] <= r[2], String(r))
  await shot('폰-5-긴출력')
  await js(`RideShow.lock()`)
  assert.ok(await js(down), '앱이 잠기면 지운다')
  assert.ok(!/fake-line/.test(await js(`document.documentElement.outerHTML`)))
  hub.close('mac', a, mac.token)
  const o = hub.open('mac', b)
  hub.close('mac', b, o.token)
})

test('작은 화면과 영어에서도 잘리지 않는다', { skip }, async () => {
  await load('en', 320, 568)
  pair('tailscale')
  await until(up)
  await js(`${btn('Show code')}.click()`)
  await until(`/FAKE-CODE/.test(${S}.innerText)`)
  await shot('폰-6-영어-작은화면')
  assert.doesNotMatch(await text(), /[가-힣]/)
  hub.stop()
  await until(down)
})
