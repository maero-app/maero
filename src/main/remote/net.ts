import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'

/** 원격 접속이 허용하는 주소 종류 */
export type NetKind = 'tailscale' | 'lan'

export interface LocalAddress {
  address: string
  kind: NetKind
  iface: string
}

function octets(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (!m) return null
  const o = m.slice(1).map(Number)
  return o.every((n) => n <= 255) ? o : null
}

/** IPv4-mapped IPv6(::ffff:1.2.3.4)를 IPv4로 풀어 준다 */
export function normalizeIp(ip: string | undefined): string {
  if (!ip) return ''
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip
}

/** Tailscale(CGNAT 100.64.0.0/10) 대역 */
export function isTailscaleIp(ip: string): boolean {
  const o = octets(normalizeIp(ip))
  return !!o && o[0] === 100 && o[1] >= 64 && o[1] <= 127
}

/** 사설 LAN 대역 (192.168.0.0/16, 10.0.0.0/8, 172.16.0.0/12) */
export function isPrivateLanIp(ip: string): boolean {
  const o = octets(normalizeIp(ip))
  if (!o) return false
  return o[0] === 10 || (o[0] === 172 && o[1] >= 16 && o[1] <= 31) || (o[0] === 192 && o[1] === 168)
}

/** 접속을 받을 수 있는 출발지인가 (공인 IP·루프백·링크로컬은 거부) */
export function isAllowedPeer(ip: string | undefined): boolean {
  const n = normalizeIp(ip)
  return isTailscaleIp(n) || isPrivateLanIp(n)
}

type Ifaces = Record<string, { address: string; family: string; internal: boolean }[] | undefined>

/**
 * 지금 맥의 Tailscale·사설 LAN IPv4 주소 (인터페이스는 호출할 때마다 다시 읽는다).
 * 100.64.0.0/10은 업무용 VPN과 통신사도 쓴다. Tailscale IPv6(fd7a:115c:a1e0::/48)가 붙은 인터페이스가 있으면 그것만 Tailscale로 본다
 */
export function detectAddresses(ifaces: Ifaces = networkInterfaces()): LocalAddress[] {
  const out: LocalAddress[] = []
  const ts = Object.entries(ifaces).filter(([, l]) => l?.some((a) => a.address.toLowerCase().startsWith('fd7a:115c:a1e0:'))).map(([n]) => n)
  for (const [iface, list] of Object.entries(ifaces)) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue
      if (isTailscaleIp(a.address)) {
        if (!ts.length || ts.includes(iface)) out.push({ address: a.address, kind: 'tailscale', iface })
      } else if (isPrivateLanIp(a.address)) out.push({ address: a.address, kind: 'lan', iface })
    }
  }
  // Tailscale을 먼저 (어디서든 닿는다)
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'tailscale' ? -1 : 1))
}

const TAILSCALE_CLIS = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale']

/** MagicDNS 이름으로 쓸 수 있는 형태인가 (소문자 호스트명 + .ts.net) */
export function isMagicDnsName(n: string): boolean {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.ts\.net$/.test(n)
}

/** 이 기기의 MagicDNS 이름 (`tailscale status --json`의 Self.DNSName, 끝 점 제거). 못 읽으면 빈 배열 */
export function detectMagicDnsNames(): Promise<string[]> {
  const cli = TAILSCALE_CLIS.find((p) => existsSync(p))
  if (!cli) return Promise.resolve([])
  return new Promise((resolve) => {
    execFile(cli, ['status', '--json'], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
      if (err) return resolve([])
      try {
        const n = String(JSON.parse(out)?.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase()
        resolve(isMagicDnsName(n) ? [n] : [])
      } catch {
        resolve([])
      }
    })
  })
}
