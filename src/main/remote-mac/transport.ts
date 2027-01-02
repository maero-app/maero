// 상대 맥에 붙는 통로: 주소 판정, HTTP 요청, 실패를 이유로 바꾸기. 인증서 확인을 끄는 길은 없고 리디렉션도 따르지 않는다.
import { lookup as dnsLookup } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import type { MacIssue } from '@shared/mac-remote'
import { detectAddresses, isMagicDnsName, isTailscaleIp } from '../remote/net'
import { isSafeUrl, viaTailscale } from './link'

/** 주소 판정. 시험은 테일스케일 없이 127.0.0.1로 붙으므로 갈아 끼운다 */
export interface NetRules {
  /** 이 맥에서 테일스케일이 켜져 있는가. 꺼져 있을 때 100.x로 보내면 통신사 안의 남에게 갈 수 있다 */
  tailscaleUp(): boolean
  safe(url: string): boolean
  viaTailscale(url: string): boolean
  lookup?: LookupFunction
}

/** 테일스케일 이름이 실제로도 테일스케일 주소로 풀리는지 본다. 아니면 붙지 않는다 */
const guardedLookup: LookupFunction = (host, options, cb) => {
  dnsLookup(host, { family: options.family, all: true }, (err, all) => {
    const ok = err ? [] : isMagicDnsName(host.toLowerCase()) ? all.filter((a) => isTailscaleIp(a.address) || a.address.toLowerCase().startsWith('fd7a:115c:a1e0:')) : all
    const fail = err ?? (ok.length ? null : Object.assign(new Error('not a tailscale address'), { code: 'ENOTFOUND' }))
    if (options.all) cb(fail, fail ? [] : ok)
    else cb(fail, ok[0]?.address ?? '', ok[0]?.family)
  })
}

export const realRules: NetRules = {
  tailscaleUp: () => detectAddresses().some((a) => a.kind === 'tailscale'),
  safe: isSafeUrl,
  viaTailscale,
  lookup: guardedLookup
}

/** 지금 붙어 봐도 되는 주소들. 하나도 없으면 이유 */
export function usable(urls: string[], rules: NetRules): { urls: string[] } | { issue: MacIssue } {
  const safe = urls.filter(rules.safe)
  const up = rules.tailscaleUp()
  const now = safe.filter((u) => up || !rules.viaTailscale(u))
  if (now.length) return { urls: now }
  return { issue: safe.length ? 'tailscale-off' : 'refused' }
}

/** 소켓 오류를 이유로 */
export function issueOf(e: unknown): MacIssue {
  const code = String((e as { code?: unknown })?.code ?? '')
  const text = String((e as Error)?.message ?? '')
  if (/CERT|SELF_SIGNED|UNABLE_TO|ERR_TLS|ERR_SSL|EPROTO/.test(code) || /certificate|altnames/i.test(text)) return 'cert'
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET') return 'app-off'
  return 'mac-off'
}
/** HTTP 상태를 이유로 */
export const issueOfStatus = (code: number): MacIssue => (code === 401 ? 'revoked' : code === 503 || code === 429 ? 'busy' : code === 502 || code === 504 ? 'app-off' : 'refused')

/** 여러 주소를 해 봤을 때 가장 쓸모 있는 이유 */
const RANK: MacIssue[] = ['revoked', 'same-mac', 'update-here', 'busy', 'cert', 'refused', 'app-off', 'mac-off', 'tailscale-off', 'vault']
export const worst = (l: MacIssue[]): MacIssue => [...l].sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b))[0] ?? 'mac-off'

export interface Dest {
  url: string
  ca?: string
  token?: string
}

export const authHeaders = (token?: string): Record<string, string> => ({
  // 상대가 만든 문장은 한국어 원문으로 받아 이 맥의 화면 언어로 옮긴다 (i18n/wire)
  Cookie: 'maero_lang=ko',
  ...(token ? { Authorization: `Bearer ${token}` } : {})
})

export interface Answer {
  status: number
  type: string
  body: Buffer
}

export function request(d: Dest, rules: NetRules, o: { method?: string; path: string; type?: string; body?: Buffer; max: number; timeoutMs?: number }): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const u = new URL(d.url)
    const mod = u.protocol === 'https:' ? https : http
    const host = u.hostname.replace(/^\[|\]$/g, '')
    const req = mod.request(
      {
        host, port: u.port || undefined, path: o.path, method: o.method ?? 'GET',
        headers: { ...authHeaders(d.token), ...(o.body ? { 'Content-Type': o.type ?? 'application/json', 'Content-Length': String(o.body.length) } : {}) },
        ...(d.ca && u.protocol === 'https:' ? { ca: d.ca } : {}),
        ...(rules.lookup && !isIP(host) ? { lookup: rules.lookup } : {}),
        agent: false
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (c: Buffer) => {
          size += c.length
          if (size > o.max) return void req.destroy(new Error('too large'))
          chunks.push(c)
        })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type'] ?? ''), body: Buffer.concat(chunks) }))
        res.on('error', reject)
      }
    )
    const timer = setTimeout(() => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), o.timeoutMs ?? 15_000)
    req.on('close', () => clearTimeout(timer))
    req.on('error', reject)
    req.end(o.body)
  })
}
