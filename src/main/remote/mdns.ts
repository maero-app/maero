import { execFileSync, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { hostname } from 'node:os'
import { APP_SLUG, BONJOUR_NAME } from '@shared/identity'

// 같은 와이파이 직접 연결: Bonjour(mDNS)로 서비스와 이름을 광고한다. 맥 기본 도구 dns-sd를 자식 프로세스로 띄울 뿐 시스템 설정은 바꾸지 않는다

const DNS_SD = '/usr/bin/dns-sd'
let cachedHost: string | null = null

/** 이 맥의 Bonjour 이름(LocalHostName, 소문자). 예: my-macbook-pro */
export function localHostName(): string {
  if (cachedHost) return cachedHost
  let n = ''
  try {
    n = execFileSync('/usr/sbin/scutil', ['--get', 'LocalHostName'], { timeout: 3000, encoding: 'utf8' }).trim()
  } catch {
    n = hostname().replace(/\.local$/i, '')
  }
  cachedHost = n.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '') || APP_SLUG
  return cachedHost
}

export interface MdnsOptions {
  port: number
  /** 따로 광고할 이름 (없으면 맥 이름을 그대로 쓰고 서비스만 광고) */
  name?: string
  /** name을 쓸 때 가리킬 LAN IPv4 */
  ip?: string
}

/** dns-sd 광고 프로세스 하나. 옵션이 바뀌면 다시 띄운다 */
export class MdnsAdvertiser {
  private p: ChildProcess | null = null
  private key = ''

  /** 광고하는 호스트 이름 (<이름>.local) */
  host(o: MdnsOptions): string {
    return `${o.name && o.ip ? o.name : localHostName()}.local`
  }

  start(o: MdnsOptions): void {
    const key = JSON.stringify(o)
    if (this.p && key === this.key) return
    this.stop()
    if (!existsSync(DNS_SD)) return
    this.key = key
    const args = o.name && o.ip ? ['-P', BONJOUR_NAME, '_https._tcp', 'local', String(o.port), `${o.name}.local`, o.ip, 'path=/'] : ['-R', BONJOUR_NAME, '_https._tcp', 'local', String(o.port), 'path=/']
    try {
      const p = spawn(DNS_SD, args, { stdio: 'ignore' })
      p.on('error', () => {})
      p.on('exit', () => {
        if (this.p === p) this.p = null
      })
      this.p = p
    } catch {
      this.p = null
    }
  }

  stop(): void {
    this.p?.kill()
    this.p = null
    this.key = ''
  }
}
