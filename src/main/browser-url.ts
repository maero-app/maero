/** 브라우저 주소 처리 (Electron 없이 시험할 수 있게 떼어 둔다) */

export function normalizeUrl(input: string): string {
  const t = input.trim()
  if (!t) return 'about:blank'
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || t.startsWith('about:')) return t
  if (/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(t)) return 'http://' + t
  if (/^:\d+/.test(t)) return 'http://localhost' + t
  if (/^[^\s]+\.[^\s]{2,}$/.test(t)) return 'https://' + t
  return 'https://www.google.com/search?q=' + encodeURIComponent(t)
}

/** 새 탭(팝업)으로 열어도 되는 주소. 빈 창(about:blank)은 연 페이지가 내용을 채우는 흔한 방식이라 받는다 */
export const popupUrlAllowed = (url: string): boolean => url === '' || /^(https?:\/\/|about:blank$)/i.test(url)

/** 보통 사이트에 보내는 브라우저 이름: 앱 이름과 Electron 표시만 뺀다 (사이트 호환성). 나머지는 그대로 둔다 */
export const cleanUserAgent = (ua: string, appNames: string[]): string => loginUserAgent(ua, ['Electron', ...appNames])

/** 구글 로그인에 보내는 브라우저 이름: 앱 이름만 빼고 Electron 표시는 남긴다 */
export function loginUserAgent(ua: string, appNames: string[]): string {
  const names = appNames.filter(Boolean).flatMap((n) => [n, n.replace(/\s+/g, '')])
  const re = new RegExp(`\\s(?:${[...new Set(names)].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})/\\S+`, 'gi')
  return ua.replace(re, '')
}

/** 구글 로그인 주소 (호스트가 정확히 같을 때만) */
export function isGoogleLogin(raw: string): boolean {
  const u = parse(raw)
  return u?.origin === 'https://accounts.google.com' || u?.origin === 'https://accounts.youtube.com'
}

/** 이름만 봐도 토큰·개인 식별용인 쿼리 */
const SECRET_PARAM = /token|secret|passw|pwd|session|(^|[_-])(sid|sig|key|code|state|nonce|otp|pin|jwt|auth|ticket|hash|email|user|phone|invite|reset|verify|magic)([_-]|$)|apikey|accesskey|signature|credential|oauth|saml|csrf|xsrf|^x-(amz|goog)-|^(utm_|fbclid|gclid)/i
const JWT = /^eyJ[\w-]+\.[\w-]+/
/** 무작위로 만든 값처럼 보이는가: 20자 이상이고 글자와 숫자가 섞여 있거나 JWT */
export function looksLikeToken(v: string): boolean {
  if (JWT.test(v)) return true
  return v.length >= 20 && /^[\w.~+/=%-]+$/.test(v) && /\d/.test(v) && /[a-z]/i.test(v)
}
/** 한 번 쓰는 링크(비밀번호 재설정·초대·인증)의 경로 */
const ONE_TIME_PATH = /\/(reset|verify|verification|confirm|invite|invitation|magic|activate|unsubscribe|oauth|sso|callback)[\w-]*(\/|$)/i

/**
 * 방문 기록·북마크에 남길 주소. 사용자 정보(user:pass@), 토큰류 쿼리, 해시를 뺀다.
 * http/https가 아니거나 한 번 쓰는 링크처럼 보이면 null (남기지 않는다). 해시는 짧은 앵커·경로 모양만 남긴다.
 */
export function historyUrl(raw: string): string | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (!/^https?:$/.test(u.protocol) || !u.hostname || raw.length > 4000) return null
  if (ONE_TIME_PATH.test(u.pathname) && u.pathname.split('/').some(looksLikeToken)) return null
  u.username = ''
  u.password = ''
  for (const [k, v] of [...u.searchParams]) if (SECRET_PARAM.test(k) || looksLikeToken(v) || v.length > 200) u.searchParams.delete(k)
  const h = u.hash.slice(1)
  if (h && (!/^!?[\w/-]{1,60}$/.test(h) || h.split('/').some(looksLikeToken))) u.hash = ''
  const out = u.toString()
  return out.length <= 1000 ? out : null
}

/** 구글 로그인 과정에서만 거치는 주소 (토큰이 실리므로 밖으로 넘기지 않는다) */
const LOGIN_HOST = /^accounts\.(google|youtube)\./i

/**
 * 구글이 앱 안 브라우저의 로그인을 거부한 화면인가 (https://support.google.com/accounts/answer/7675428).
 * - 구글 자체 로그인: /v3/signin/rejected, /signin/rejected, /signin/v2/deniedsigninrejected
 * - "구글로 로그인"(OAuth): /signin/oauth/error 의 authError(base64)에 disallowed_useragent
 */
export function googleLoginBlocked(raw: string): boolean {
  const u = parse(raw)
  if (u?.origin !== 'https://accounts.google.com') return false
  if (/^(\/v\d+)?\/signin(\/v\d+)?\/(deniedsignin)?rejected\/?$/.test(u.pathname)) return true
  if (!/^(\/v\d+)?\/signin\/oauth\/error(\/v\d+)?\/?$/.test(u.pathname)) return false
  return Buffer.from(u.searchParams.get('authError') ?? '', 'base64').toString('latin1').includes('disallowed_useragent')
}

/** 로그인 과정이 아닌 보통 웹페이지인가 (로그인을 시작한 사이트로 기억할 주소) */
export function isSitePage(raw: string): boolean {
  const u = parse(raw)
  return !!u && /^https?:$/.test(u.protocol) && !LOGIN_HOST.test(u.hostname)
}

/**
 * 구글이 로그인을 막았을 때 다른 브라우저에서 열 주소: 원래 가려던 곳(continue) → 로그인을 시작한 페이지 → 구글 계정 첫 화면.
 * 로그인 주소 자체는 넘기지 않고, 토큰이 있을 수 있는 부분은 뺀다.
 */
export function outsideUrl(blocked: string, site?: string): string {
  const next = parse(blocked)?.searchParams.get('continue')
  for (const raw of [next, site]) if (raw && isSitePage(raw)) return withoutSecrets(raw)
  return 'https://accounts.google.com/'
}

/** 기록용 규칙(historyUrl)에 더해, 값이 짧고 단순한 쿼리만 남기고 해시는 버린다 (값 안에 든 다른 주소의 토큰까지 막는다) */
function withoutSecrets(raw: string): string {
  const clean = historyUrl(raw)
  if (!clean) return new URL(raw).origin + '/'
  const u = new URL(clean)
  if (/log-?in|sign-?in|auth|session|token/i.test(u.pathname) && u.pathname.split('/').some(looksLikeToken)) return u.origin + '/'
  u.hash = ''
  for (const [k, v] of [...u.searchParams]) if (!/^[\p{L}\p{N} _.,-]{0,64}$/u.test(v)) u.searchParams.delete(k)
  return u.toString()
}

function parse(raw: string): URL | null {
  try {
    return new URL(raw)
  } catch {
    return null
  }
}
