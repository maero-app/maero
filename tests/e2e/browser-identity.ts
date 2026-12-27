import { app, BrowserWindow, session, type WebContents } from 'electron'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { join } from 'node:path'
import { builtinProvider } from '../../src/main/agent-tab'
import { BuiltinBrowser } from '../../src/main/browser'
import { hardenSession } from '../../src/main/browser-session'
import { TMP, kit, ok, runAll, sleep, test } from './browser-kit'

// 모든 호스트를 이 맥의 가짜 https 서버로 돌린다. 구글에는 접속하지 않는다
const PORT = Number(process.env.E2E_TLS_PORT)
app.setName('maero')
app.setActivationPolicy?.('accessory')
app.commandLine.appendSwitch('host-resolver-rules', `MAP * 127.0.0.1:${PORT}`)
app.commandLine.appendSwitch('ignore-certificate-errors')

const G = 'https://accounts.google.com', Y = 'https://accounts.youtube.com', S = 'https://site.example'
const kind = (ua: string) => (/maero/i.test(ua) ? 'APP' : /\sElectron\/\d/.test(ua) ? 'electron' : 'plain')
interface Hit { m: string; at: string; ua: string; body: string; ref: string; cookie: string }
const hits: Hit[] = []
const [key, cert] = ['k.pem', 'c.pem'].map((f) => join(TMP, f))
execFileSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' })
const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (q, r) => {
  let body = ''
  q.on('data', (d) => (body += d))
  q.on('end', () => {
    const url = new URL(q.url!, 'https://' + q.headers.host!.split(':')[0])
    if (url.pathname === '/favicon.ico') return void r.writeHead(404).end()
    hits.push({ m: q.method!, at: url.hostname + url.pathname, ua: kind(q.headers['user-agent'] ?? ''), body, ref: q.headers.referer ?? '', cookie: q.headers.cookie ?? '' })
    const to = url.searchParams.get('to')
    if (to) return void r.writeHead(Number(url.searchParams.get('code') ?? 302), { location: to }).end()
    if (url.pathname === '/file') return void r.writeHead(204).end()
    if (/^\/sub/.test(url.pathname)) return void setTimeout(() => r.end('0'), 60)
    r.setHeader('content-type', 'text/html')
    if (url.pathname === '/login') r.setHeader('set-cookie', ['lax=1; SameSite=Lax; Path=/', 'strict=1; SameSite=Strict; Path=/'])
    r.end(`<title>t</title><script>window.first=navigator.userAgent;fetch('/sub-fetch')</script><script src=/sub-js></script><img src=/sub-img><p>PAGE ${url.hostname}${url.pathname}</p>`)
  })
})
server.listen(PORT, '127.0.0.1')

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1000, height: 800, webPreferences: { contextIsolation: true, sandbox: true } })
  hardenSession(session.defaultSession, (wc) => wc === win.webContents, ['maero', 'Maero'])
  const b = new BuiltinBrowser(win)
  const raw = b as any
  const wc = b.webContents
  const js = (code: string, w: WebContents = wc) => w.executeJavaScript(`{${code}};0`, true)
  const go = (url: string) => js(`location.href=${JSON.stringify(url)}`)
  const post = (url: string) => js(`const f=document.createElement('form');f.method='post';f.action=${JSON.stringify(url)};f.innerHTML='<input name=a value=1>';document.body.append(f);f.submit()`)
  const via = (host: string, to: string, code = 302) => `${host}/hop?code=${code}&to=${encodeURIComponent(to)}`
  /** 동작 뒤: 문서 요청은 정확히 want 순서로 한 번씩, 페이지·하위 요청의 이름은 모두 name */
  const check = async (what: string, act: () => unknown, want: string[], name: string, get: () => WebContents = () => wc) => {
    hits.length = 0
    await Promise.resolve(act()).catch(() => {})
    await sleep(450)
    const docs = hits.filter((h) => !h.at.includes('/sub')).map((h) => `${h.m} ${h.at} ${h.ua}${h.body ? ' ' + h.body : ''}`)
    ok(JSON.stringify(docs) === JSON.stringify(want), `${what}: ${JSON.stringify(docs)}`)
    const last = want.at(-1)!.split(' ')[1].split('/')[0]
    const subs = hits.filter((h) => h.at.startsWith(last + '/sub'))
    ok(!want.length || (subs.length === 3 && subs.every((h) => h.ua === name)), `${what} 하위 요청: ${JSON.stringify(subs)}`)
    const [first, now] = (await get().executeJavaScript('[window.first,navigator.userAgent]')).map(kind)
    ok(first === name && now === name, `${what} navigator: 처음 ${first}, 지금 ${now}`)
  }

  test('1 주소창·링크·POST: 구글 로그인에만 Electron 이름, 한 번만 열린다', async () => {
    await check('보통 사이트', () => wc.loadURL(S + '/a'), ['GET site.example/a plain'], 'plain')
    await check('링크로 구글', () => go(G + '/in'), ['GET accounts.google.com/in electron'], 'electron')
    await check('구글 안 POST', () => post(G + '/pw'), ['POST accounts.google.com/pw electron a=1'], 'electron')
    await check('유튜브 계정', () => go(Y + '/x'), ['GET accounts.youtube.com/x electron'], 'electron')
    await check('구글에서 사이트로 POST', () => post(S + '/cb'), ['POST site.example/cb plain a=1'], 'plain')
    await check('사이트에서 구글로 POST', () => post(G + '/in'), ['POST accounts.google.com/in electron a=1'], 'electron')
    await check('비슷한 호스트', () => wc.loadURL('https://accounts.google.com.evil.example/x'), ['GET accounts.google.com.evil.example/x plain'], 'plain')
    await check('다른 구글 사이트', () => wc.loadURL('https://mail.google.com/x'), ['GET mail.google.com/x plain'], 'plain')
    await check('주소창으로 구글', () => b.navigate(G + '/in'), ['GET accounts.google.com/in electron'], 'electron')
  })

  test('2 redirect: 서버마다 한 번씩만 요청하고 이름이 맞는다', async () => {
    await wc.loadURL(S + '/a')
    await sleep(300)
    await check('사이트 → 구글', () => go(via(S, G + '/in')), ['GET site.example/hop plain', 'GET accounts.google.com/in electron'], 'electron')
    await check('구글 → 사이트 (로그인 뒤)', () => go(via(G, S + '/back')), ['GET accounts.google.com/hop electron', 'GET site.example/back plain'], 'plain')
    await check('주소창 → 메일 → 구글', () => b.navigate(via('https://mail.google.com', G + '/in')), ['GET mail.google.com/hop plain', 'GET accounts.google.com/in electron'], 'electron')
    await check('구글 POST → 유튜브 → 사이트', () => post(via(G, via(Y, S + '/back'))), ['POST accounts.google.com/hop electron a=1', 'GET accounts.youtube.com/hop electron', 'GET site.example/back plain'], 'plain')
    await check('사이트 POST → 구글', () => post(via(S, G + '/in')), ['POST site.example/hop plain a=1', 'GET accounts.google.com/in electron'], 'electron')
    await check('구글 안 redirect', () => go(via(G, G + '/two')), ['GET accounts.google.com/hop electron', 'GET accounts.google.com/two electron'], 'electron')
  })

  test('3 POST를 잇는 307은 본문을 지킨다', async () => {
    await wc.loadURL(S + '/a')
    await sleep(300)
    hits.length = 0
    await post(via(S, G + '/in', 307))
    await sleep(450)
    const docs = hits.filter((h) => !h.at.includes('/sub')).map((h) => `${h.m} ${h.at} ${h.ua} ${h.body}`)
    ok(JSON.stringify(docs) === JSON.stringify(['POST site.example/hop plain a=1', 'POST accounts.google.com/in plain a=1']), JSON.stringify(docs))
    ok(kind(await wc.executeJavaScript('window.first')) === 'plain', '첫 이름이 머리글과 다름')
  })

  test('4 뒤로 가기, 페이지가 바뀌지 않는 이동', async () => {
    await wc.loadURL(S + '/a')
    await wc.loadURL(G + '/in')
    await sleep(300)
    b.back()
    await sleep(450)
    ok(wc.getURL() === S + '/a' && kind(await wc.executeJavaScript('navigator.userAgent')) === 'plain', '뒤로: ' + wc.getURL())
    b.forward()
    await sleep(450)
    ok(wc.getURL() === G + '/in' && kind(await wc.executeJavaScript('navigator.userAgent')) === 'electron', '앞으로: ' + wc.getURL())
    await go(S + '/file')
    await sleep(450)
    ok(wc.getURL() === G + '/in' && kind(await wc.executeJavaScript('navigator.userAgent')) === 'electron', '204 뒤 이름이 바뀐 채 남음')
  })

  test('5 로그인 팝업: 이름이 맞고 opener가 이어진다', async () => {
    await wc.loadURL(S + '/a')
    await sleep(300)
    const pop = (): WebContents => raw.userTabs().at(-1).wc
    const opener = () => pop().executeJavaScript('!!window.opener')
    await check('팝업이 바로 구글', () => js(`window.p=open('${G}/in','p','width=400,height=500')`), ['GET accounts.google.com/in electron'], 'electron', pop)
    ok(await opener(), 'opener가 끊김')
    await check('팝업이 사이트로 돌아옴', () => js(`location.href=${JSON.stringify(via(G, S + '/done'))}`, pop()), ['GET accounts.google.com/hop electron', 'GET site.example/done plain'], 'plain', pop)
    ok(await opener(), '돌아온 뒤 opener가 끊김')
    await js(`opener.postMessage('hi','*')`, pop())
    ok(kind(await wc.executeJavaScript('navigator.userAgent')) === 'plain', '연 페이지의 이름이 바뀜')
    b.closeTab(raw.userTabs().at(-1).id)
    await check('팝업이 사이트를 거쳐 구글', () => js(`open(${JSON.stringify(via(S, G + '/in'))})`), ['GET site.example/hop plain', 'GET accounts.google.com/in electron'], 'electron', pop)
    ok(await opener(), 'redirect 뒤 opener가 끊김')
    b.closeTab(raw.userTabs().at(-1).id)
    await check('빈 팝업을 스크립트로 구글에', () => js(`const w=open('about:blank');setTimeout(()=>{w.location='${G}/in'},50)`), ['GET accounts.google.com/in electron'], 'electron', pop)
    ok(await opener(), '빈 팝업의 opener가 끊김')
    await check('그 팝업 안 POST', () => js(`const f=document.createElement('form');f.method='post';f.action='/pw';f.innerHTML='<input name=a value=1>';document.body.append(f);f.submit()`, pop()), ['POST accounts.google.com/pw electron a=1'], 'electron', pop)
    b.closeTab(raw.userTabs().at(-1).id)
    await check('사이트 팝업에서 구글로 옮겨 감', () => js(`const w=open('${S}/handler');setTimeout(()=>{w.location='${G}/in'},250)`), ['GET site.example/handler plain', 'GET accounts.google.com/in electron'], 'electron', pop)
    ok(await opener(), '옮겨 간 뒤 opener가 끊김')
    b.closeTab(raw.userTabs().at(-1).id)
    await check('POST로 여는 팝업', () => js(`const f=document.createElement('form');f.method='post';f.target='_blank';f.rel='opener';f.action='${S}/cb';f.innerHTML='<input name=a value=1>';document.body.append(f);f.submit()`), ['POST site.example/cb plain a=1'], 'plain', pop)
    b.closeTab(raw.userTabs().at(-1).id)
    await check('보통 팝업', () => js(`open('${S}/pop')`), ['GET site.example/pop plain'], 'plain', pop)
    b.closeTab(raw.userTabs().at(-1).id)
  })

  test('5 팝업의 쿠키·Referer·뒤로 가기는 평소와 같다', async () => {
    const pop = (): WebContents => raw.userTabs().at(-1).wc
    await wc.loadURL(S + '/login')
    await sleep(300)
    const first = async (code: string) => {
      hits.length = 0
      await js(code)
      await sleep(450)
      const h = hits.find((x) => x.at === 'site.example/pop')!
      const back = pop().navigationHistory.canGoBack()
      b.closeTab(raw.userTabs().at(-1).id)
      return `${h.cookie} | ${h.ref} | ${back}`
    }
    const same = await first(`open('${S}/pop')`)
    ok(same === `lax=1; strict=1 | ${S}/login | false`, '같은 출처: ' + same)
    await wc.loadURL('https://other.example/a')
    await sleep(300)
    const cross = await first(`open('${S}/pop')`)
    ok(cross === 'lax=1 | https://other.example/ | false', '다른 출처: ' + cross)
    const none = await first(`open('${S}/pop','_blank','noopener,noreferrer')`)
    ok(none === 'lax=1 |  | false', 'noreferrer: ' + none)
  })

  test('6 에이전트 탭: CDP가 붙어 있어도 같고, 도착한 화면을 돌려준다', async () => {
    const { call } = kit(() => builtinProvider(() => b, 2500))
    const get = (): WebContents => raw.currentOf('e2e-a').wc
    let text = ''
    const nav = (url: string) => async () => void (text = (await call('a', 'navigate', { url })).text)
    await check('에이전트 → 구글', nav(via(S, G + '/in')), ['GET site.example/hop plain', 'GET accounts.google.com/in electron'], 'electron', get)
    ok(text.includes('PAGE accounts.google.com/in'), '도착 전 화면을 돌려줌: ' + text.slice(0, 300))
    await check('에이전트 → 사이트', nav(via(G, S + '/back')), ['GET accounts.google.com/hop electron', 'GET site.example/back plain'], 'plain', get)
    ok(text.includes('PAGE site.example/back'), '도착 전 화면을 돌려줌: ' + text.slice(0, 300))
    ok(get().debugger.isAttached(), 'CDP가 떨어짐')
    b.release('e2e-a')
  })

  const bad = await runAll()
  app.exit(bad ? 1 : 0)
})
