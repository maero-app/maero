// 연결 링크: 상대 맥이 만들고 이 맥이 읽는다. 1회용 코드가 들어 있으므로 비밀번호처럼 다룬다 (기록·화면·오류 글에 넣지 않는다)
import { X509Certificate } from 'node:crypto'
import { isMagicDnsName, isTailscaleIp } from '../remote/net'
import { normalizePairCode } from '../remote/devices'
import { cleanName } from './clean'

export interface PairLink {
  name: string
  urls: string[]
  code: string
  /** 상대가 자체 HTTPS를 쓰면 그 CA 인증서(공개값) */
  ca?: string
}

const HEAD = 'maero-mac://pair#'
const MAX_LINK = 8192
const MAX_URLS = 8

export const makeLink = (l: PairLink): string => HEAD + Buffer.from(JSON.stringify({ v: 1, n: l.name, u: l.urls.slice(0, MAX_URLS), p: l.code, ...(l.ca ? { ca: l.ca } : {}) })).toString('base64url')

/** 주소만 남긴다: http(s)와 이름, 포트. 경로·사용자 이름·질의가 있으면 받지 않는다 */
export function cleanUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 300) return null
  let u: URL
  try {
    u = new URL(v)
  } catch {
    return null
  }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return null
  return u.origin
}

/** http로 토큰을 보내도 되는 곳인가: 테일스케일이 암호화하는 주소뿐이다. https는 인증서가 지킨다 */
export function isSafeUrl(url: string): boolean {
  const u = new URL(url)
  return u.protocol === 'https:' || isTailscaleIp(u.hostname) || isMagicDnsName(u.hostname)
}

/** 테일스케일을 거쳐야 닿는 주소인가 */
export const viaTailscale = (url: string): boolean => {
  const h = new URL(url).hostname
  return isTailscaleIp(h) || isMagicDnsName(h)
}

function cleanCa(v: unknown): string | undefined | null {
  if (v === undefined) return undefined
  if (typeof v !== 'string' || v.length > 4096) return null
  try {
    const c = new X509Certificate(v)
    return c.ca ? c.toString() : null
  } catch {
    return null
  }
}

/** 읽지 못하면 null. 폰용 링크(http(s)://주소/#p=코드)도 받는다: 옛 판은 이것만 만든다 */
export function parseLink(raw: unknown): PairLink | null {
  if (typeof raw !== 'string' || raw.length > MAX_LINK) return null
  const s = raw.trim()
  if (s.startsWith(HEAD)) {
    let j: { v?: unknown; n?: unknown; u?: unknown; p?: unknown; ca?: unknown } | null
    try {
      j = JSON.parse(Buffer.from(s.slice(HEAD.length), 'base64url').toString('utf8'))
    } catch {
      return null
    }
    if (!j || typeof j !== 'object' || j.v !== 1 || !Array.isArray(j.u)) return null
    const urls = [...new Set(j.u.slice(0, MAX_URLS).map(cleanUrl).filter((x): x is string => !!x))]
    const code = normalizePairCode(j.p)
    const ca = cleanCa(j.ca)
    if (!urls.length || !code || ca === null) return null
    return { name: cleanName(j.n) || new URL(urls[0]).hostname, urls, code, ...(ca ? { ca } : {}) }
  }
  const m = /^(https?:\/\/[^/#?]+)\/?#p=([^&#]+)$/.exec(s)
  const url = m && cleanUrl(m[1])
  const code = m && normalizePairCode(m[2])
  return url && code ? { name: new URL(url).hostname, urls: [url], code } : null
}

export const linkHost = (l: PairLink): string => new URL(l.urls.find(isSafeUrl) ?? l.urls[0]).host

