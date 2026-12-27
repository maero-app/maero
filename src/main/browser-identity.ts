import { app, type Session, type WebContents } from 'electron'
import { cleanUserAgent, isGoogleLogin, loginUserAgent } from './browser-url'

/**
 * 사이트에 보내는 브라우저 이름(User-Agent). 보통 사이트에는 호환성을 위해 앱 이름과 Electron 표시를 빼고,
 * 구글 로그인 주소에는 Electron 표시를 그대로 둔다: 구글은 다른 브라우저라고 주장하는 이름의 로그인을 거부한다.
 *
 * 이름은 탭의 맨 위 페이지를 따른다. 요청 머리글과 페이지 안 navigator.userAgent가 늘 같도록, 이름은 이동을 시작할 때만 바꾼다.
 * 불러오는 도중에 setUserAgent를 부르면 Chromium이 옛 페이지를 다시 열거나(redirect를 버린다) 죽는다 (Electron 45에서 확인).
 * 그래서 redirect로 이름이 바뀌어야 하면, 다음 주소로 요청이 나가기 전에 멈추고 그 주소를 새 이동으로 연다.
 */
interface Names { site: string; login: string }
interface Tab {
  /** 지금 받은 redirect가 본문을 가진 채 이어지는가 (POST의 307·308) */
  body: boolean
  /** 아직 loadURL을 거치지 않은 팝업: 페이지가 탭에 정한 이름이 아니라 앱 기본 이름(보통 사이트용)을 쓴다 */
  bare: boolean
  /** 팝업의 첫 주소를 열려고 빈 페이지를 거치는 중 (아직 아무 페이지도 없음) */
  empty?: boolean
  /** 다음 문서 요청에 원래대로 실을 Referer */
  referrer?: string
  /** 지금 이동을 페이지가 시작했는가 (링크·양식·스크립트). 주소창·도구가 시작했으면 아니다 */
  byPage: boolean
  /** 멈춘 이동을 새 이동으로 여는 중 */
  moving?: Promise<void>
}
/** 다시 여는 한 줄이 도는 격리 월드 (페이지 스크립트와 분리) */
const WORLD = 4518
const names = new WeakMap<Session, Names>()
const tabs = new WeakMap<WebContents, Tab>()
let raw = ''

/** 세션의 두 이름을 정한다. 세션마다 처음 한 번만 부른다 */
export function setupIdentity(ses: Session, appNames: string[]): void {
  raw ||= ses.getUserAgent() // 아래에서 앱 기본 이름을 바꾸므로 처음 것을 기억한다
  const n = { site: cleanUserAgent(raw, appNames), login: loginUserAgent(raw, appNames) }
  names.set(ses, n)
  ses.setUserAgent(n.site)
  app.userAgentFallback = n.site
  const filter = { urls: ['http://*/*', 'https://*/*'], types: ['mainFrame' as const] }
  ses.webRequest.onBeforeRequest(filter, (d, cb) => {
    const t = d.webContents && tabs.get(d.webContents)
    // 팝업의 첫 이동을 이 탭의 이름을 따르는 이동으로 바꾼다. 뒤에 구글로 옮겨 갈 때 바꾸면 opener가 끊긴다.
    // 본문이 있으면 다시 열 수 없다: 머리글과 navigator 모두 보통 이름을 쓴다
    if (!t?.bare || d.method !== 'GET') return cb({})
    // 답하지 않은 채 새 이동으로 갈아탄 뒤 버린다 (먼저 취소하면 오류 화면이 뜬다)
    void reopen(d.webContents!, t, () => openPopup(d.webContents!, t, d.url, d.referrer)).then(() => cb({ cancel: true }))
  })
  // 이동을 시작할 때 머리글은 이미 옛 이름으로 만들어져 있다: 탭의 지금 이름으로 맞춘다
  ses.webRequest.onBeforeSendHeaders(filter, (d, cb) => {
    const t = d.webContents && tabs.get(d.webContents)
    if (t) d.requestHeaders['User-Agent'] = d.webContents!.getUserAgent()
    if (t?.referrer) d.requestHeaders['Referer'] = t.referrer
    if (t) t.referrer = undefined
    cb({ requestHeaders: d.requestHeaders })
  })
  ses.webRequest.onHeadersReceived(filter, (d, cb) => {
    const t = d.webContents && tabs.get(d.webContents)
    if (t) t.body = d.method !== 'GET' && d.method !== 'HEAD' && (d.statusCode === 307 || d.statusCode === 308)
    cb({})
  })
}

/** 지금 페이지(격리 월드)에서 주소를 열고, 다 불러올 때까지 기다린다 */
async function fromPage(wc: WebContents, url: string, how: 'assign' | 'replace' = 'assign'): Promise<void> {
  let end = (): void => {}
  const loaded = new Promise<void>((done) => (end = done))
  const started = (): void => void wc.once('did-stop-loading', end)
  wc.once('did-start-navigation', started)
  wc.once('destroyed', end)
  const timer = setTimeout(end, 45_000)
  try {
    await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `location.${how}(${JSON.stringify(url)});0` }], true)
    await loaded
  } finally {
    clearTimeout(timer)
    if (!wc.isDestroyed()) {
      wc.off('did-start-navigation', started)
      wc.off('did-stop-loading', end)
      wc.off('destroyed', end)
    }
  }
}

/**
 * 팝업의 첫 주소를 연다. 같은 출처가 열었으면 loadURL로 충분하다.
 * 다른 출처가 열었으면 빈 페이지에서 옮겨 간다: loadURL은 사용자가 직접 연 것으로 쳐서 SameSite=Strict 쿠키까지 보낸다.
 */
async function openPopup(wc: WebContents, t: Tab, url: string, referrer: string): Promise<void> {
  if (referrer && new URL(referrer).origin === new URL(url).origin) return wc.loadURL(url, { httpReferrer: referrer })
  t.empty = true
  // 멈춘 이동이 버려지면서 loadURL이 먼저 실패로 끝나므로, 빈 페이지에 닿은 것을 직접 기다린다
  const blank = new Promise<void>((done) => {
    wc.once('did-navigate', () => done())
    wc.once('destroyed', () => done())
  })
  wc.loadURL('about:blank').catch(() => {})
  await blank
  if (wc.isDestroyed()) return
  t.referrer = referrer
  await fromPage(wc, url, 'replace')
}

/** 아직 아무 페이지도 열지 않은 팝업인가 (내려받기만 한 새 탭을 닫을 때) */
export const isEmptyPopup = (wc: WebContents): boolean => !wc.getURL() || (tabs.get(wc)?.empty === true && wc.getURL() === 'about:blank')

/** 멈춘 이동을 open으로 다시 연다 */
function reopen(wc: WebContents, t: Tab, open: () => Promise<void>): Promise<void> {
  const moving: Promise<void> = new Promise<void>((done) => setImmediate(done))
    .then(() => {
      if (wc.isDestroyed() || t.moving !== moving) return
      t.bare = false // 이동 시작 이벤트가 open 안에서 바로 온다
      return open()
    })
    .catch(() => {})
    .finally(() => t.moving === moving && (t.moving = undefined))
  return (t.moving = moving)
}

/** 멈춘 이동을 새로 여는 중이면 끝날 때까지 기다릴 약속 (먼저 부른 loadURL은 ERR_ABORTED로 끝난다) */
export const movingOn = (wc: WebContents): Promise<void> | undefined => tabs.get(wc)?.moving

/** 이 탭이 주소에 맞는 이름을 쓰게 한다 */
export function followIdentity(wc: WebContents, popup = false): void {
  const n = names.get(wc.session)
  if (!n || tabs.has(wc)) return
  const t: Tab = { body: false, bare: popup, byPage: false }
  tabs.set(wc, t)
  const nameOf = (url: string) => (isGoogleLogin(url) ? n.login : n.site)
  const use = (name: string) => wc.getUserAgent() !== name && wc.setUserAgent(name)
  use(n.site)
  wc.on('did-start-navigation', (d) => {
    if (!d.isMainFrame || d.isSameDocument) return
    t.byPage = !!d.initiator
    use(t.bare ? n.site : nameOf(d.url))
  })
  wc.on('will-redirect', (d) => {
    if (!d.isMainFrame || d.defaultPrevented || t.body || !/^https?:/i.test(d.url) || wc.getUserAgent() === nameOf(d.url)) return
    d.preventDefault()
    const { url } = d
    // 페이지가 시작한 이동은 그 페이지에서 다시 시작한다: loadURL로 열면 로그인 팝업의 opener가 끊긴다
    const byPage = t.byPage && !t.bare
    void reopen(wc, t, () => (byPage ? fromPage(wc, url).catch(() => wc.loadURL(url)) : wc.loadURL(url)))
  })
  wc.on('did-navigate', (_e, url) => void (url !== 'about:blank' && (t.empty = false)))
  // 내려받기·취소처럼 페이지가 바뀌지 않고 끝난 이동 뒤에는 남아 있는 페이지의 이름으로 되돌린다
  wc.on('did-stop-loading', () => !t.moving && !t.bare && use(nameOf(wc.getURL())))
}
