import { execFile } from 'node:child_process'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { APP_SLUG, KEYCHAIN_SERVICE as SERVICE } from '@shared/identity'

/** 접속 토큰 저장소. 값은 키체인에만 둔다 (파일·로그에 남기지 않는다) */
export interface TokenStore {
  read(): Promise<string | null>
  write(token: string): Promise<void>
}

const ACCOUNT = 'remote-token'

function run(args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = execFile('security', args, { timeout: 10000 }, (err, stdout) => (err ? reject(new Error('keychain')) : resolve(stdout.trim())))
    if (input !== undefined) p.stdin?.end(input)
  })
}

/** macOS 키체인 항목 하나. 값은 공백 없는 base64·hex만. 쓸 때는 `security -i`의 stdin으로 넘겨 ps에 값이 보이지 않게 한다 */
export function keychainItem(account: string): TokenStore {
  return {
    async read() {
      try {
        return (await run(['find-generic-password', '-s', SERVICE, '-a', account, '-w'])) || null
      } catch {
        return null
      }
    },
    async write(value) {
      if (!/^[A-Za-z0-9+/=]{16,4096}$/.test(value)) throw new Error('bad value')
      await run(['-i'], `add-generic-password -U -s ${SERVICE} -a ${account} -w ${value}\n`)
    }
  }
}

/** 항목을 지운다. 없으면 false */
export const deleteKeychainItem = (account: string): Promise<boolean> => run(['delete-generic-password', '-s', SERVICE, '-a', account]).then(() => true, () => false)

/** 공용 접속 토큰(Tailscale 모드): 키체인 계정 remote-token */
export function keychainTokenStore(): TokenStore {
  const item = keychainItem(ACCOUNT)
  return {
    read: () => item.read(),
    async write(token) {
      if (!/^[0-9a-f]{32,128}$/.test(token)) throw new Error('bad token')
      await item.write(token)
    }
  }
}

export const newToken = (): string => randomBytes(32).toString('hex')

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** 인증 실패 레이트 리밋: 출발지 IP마다 윈도 안에 max회 넘게 틀리면 lockMs 동안 막는다 */
export class RateLimiter {
  private fails = new Map<string, { n: number; first: number; until: number }>()
  constructor(private max = 5, private windowMs = 60_000, private lockMs = 5 * 60_000, private now = () => Date.now()) {}

  /** 막혀 있으면 남은 ms, 아니면 0 */
  blocked(ip: string): number {
    const f = this.fails.get(ip)
    if (!f) return 0
    const t = this.now()
    if (f.until > t) return f.until - t
    if (t - f.first > this.windowMs) this.fails.delete(ip)
    return 0
  }

  fail(ip: string): void {
    const t = this.now()
    const f = this.fails.get(ip)
    if (!f || t - f.first > this.windowMs) {
      this.fails.set(ip, { n: 1, first: t, until: 0 })
      return
    }
    f.n++
    if (f.n >= this.max) f.until = t + this.lockMs
    if (this.fails.size > 1000) this.fails.clear()
  }

  ok(ip: string): void {
    this.fails.delete(ip)
  }
}

/** 출발지와 상관없는 전체 실패 한도: 여러 IP로 나눠 두드려도 windowMs 안에 max회를 넘으면 lockMs 동안 새 로그인·짝 맺기를 막는다 (이미 짝 맺은 기기는 계속 쓴다) */
export class GlobalLimiter {
  private hits: number[] = []
  private until = 0
  constructor(private max = 30, private windowMs = 10 * 60_000, private lockMs = 15 * 60_000, private now = () => Date.now()) {}

  blocked(): number {
    const t = this.now()
    return this.until > t ? this.until - t : 0
  }

  fail(): void {
    const t = this.now()
    this.hits = this.hits.filter((h) => t - h < this.windowMs)
    this.hits.push(t)
    if (this.hits.length >= this.max) {
      this.until = t + this.lockMs
      this.hits = []
    }
  }
}

/** 폰에 심는 쿠키 값: 토큰에서 HMAC으로 만든 값이라 토큰 자체는 폰 쿠키에 없고, IDE를 다시 켜도 유효하며, 토큰을 재발급하면 모두 무효가 된다 */
export function sessionCookieValue(token: string): string {
  return createHmac('sha256', token).update(`${APP_SLUG}-remote-session`).digest('hex')
}
