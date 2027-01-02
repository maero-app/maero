import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { isUntrusted, readSealed, writeSealed } from '../sealed'
import type { DeviceKind, MacGrant, RemoteDevice } from '@shared/types'

/** none=등록된 폰이 없음이 확실함, registered=있음, unknown=등록 기록을 읽지 못하거나 믿을 수 없음 */
export type PhoneRegistration = 'none' | 'registered' | 'unknown'

// 기기 짝 맺기: PC 화면의 1회용 짝 코드(5분) → 폰마다 장기 토큰. 저장은 SHA-256 해시만 (토큰 원문은 폰 쿠키에만 있다)

export const PAIR_TTL_MS = 5 * 60_000
const MAX_DEVICES = 20
const TOKEN_RE = /^d1\.([0-9a-f]{16})\.([0-9a-f]{64})$/
/** 짝 코드 글자: Crockford base32 (헷갈리는 I L O U 없음) */
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

const sha = (s: string) => createHash('sha256').update(s).digest()

/** 사용자가 친 짝 코드를 표준형(12자)으로. 하이픈·공백은 무시하고 O→0, I·L→1 */
export function normalizePairCode(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 40) return null
  const s = v.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return s.length === 12 && [...s].every((c) => ALPHA.includes(c)) ? s : null
}

export const formatPairCode = (c: string): string => c.replace(/(.{4})(?=.)/g, '$1-')

/** 1회용 짝 코드. 한 번에 하나만 살아 있고(새로 만들면 이전 것은 무효), 한 번 쓰면 사라진다 */
export class PairingCodes {
  private cur: { hash: Buffer; expiresAt: number; kind: DeviceKind } | null = null
  constructor(private now = () => Date.now(), private ttl = PAIR_TTL_MS) {}

  /** kind: 폰을 연결할 코드인가, 다른 맥을 연결할 코드인가 */
  create(kind: DeviceKind = 'phone'): { code: string; expiresAt: number } {
    let code = ''
    for (let i = 0; i < 12; i++) code += ALPHA[randomInt(ALPHA.length)]
    this.cur = { hash: sha(code), expiresAt: this.now() + this.ttl, kind }
    return { code, expiresAt: this.cur.expiresAt }
  }

  /** 맞으면 true를 돌려주고 코드를 없앤다. 만료됐으면 false */
  consume(input: unknown): boolean {
    const c = normalizePairCode(input)
    const cur = this.cur
    if (!c || !cur) return false
    if (cur.expiresAt <= this.now()) {
      this.cur = null
      return false
    }
    if (!timingSafeEqual(sha(c), cur.hash)) return false
    this.cur = null
    return true
  }

  cancel(): void {
    this.cur = null
  }

  active(): { expiresAt: number; kind: DeviceKind } | null {
    return this.cur && this.cur.expiresAt > this.now() ? { expiresAt: this.cur.expiresAt, kind: this.cur.kind } : null
  }
}

interface Stored extends RemoteDevice {
  /** sha256(비밀 부분) hex */
  hash: string
}

/** 기기 이름: 제어 문자·꺾쇠를 빼고 40자까지 */
export function cleanDeviceName(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 40) : ''
  return s || '이름 없는 기기'
}

/** 파일 내용. 형식이 하나라도 틀리면 null (빈 목록으로 보지 않는다) */
function parseDevices(j: unknown): { items: Stored[]; shared: boolean; clean: boolean } | null {
  const r = j as { devices?: unknown; shared?: unknown } | null
  if (!Array.isArray(r?.devices)) return null
  const items = r.devices.filter((d: Stored) => d && /^[0-9a-f]{16}$/.test(d.id) && /^[0-9a-f]{64}$/.test(d.hash)) as Stored[]
  return { items, shared: r.shared === true, clean: items.length === r.devices.length && (r.shared === undefined || typeof r.shared === 'boolean') }
}

/** 짝 맺은 기기 목록 (파일, 권한 600) */
export class DeviceStore {
  private items: Stored[] = []
  /** 공용 토큰(Tailscale 모드)으로 접속한 폰이 있었다. 토큰을 다시 만들면 지운다 */
  private shared = false
  /** 파일이 있는데 읽지 못했다 */
  private broken = false
  private savedAt = 0

  constructor(private file: string, private now = () => Date.now()) {
    try {
      if (existsSync(file)) {
        const d = parseDevices(JSON.parse(readFileSync(file, 'utf8')))
        this.items = d?.items ?? []
        this.shared = !!d?.shared
        this.broken = !d?.clean
      }
    } catch {
      this.items = []
      this.broken = true
    }
  }

  private save(): void {
    writeSealed(this.file, { devices: this.items, ...(this.shared ? { shared: true } : {}) }, true)
    this.broken = false
    this.savedAt = this.now()
  }

  /**
   * 등록된 폰이 있는가. 지금 닿는지와는 상관없다.
   * 메모리와 디스크를 함께 본다: 디스크가 몰래 바뀌었으면 readSealed가 되돌리고, 읽지 못하면 "없음"이 아니라 unknown이다.
   */
  registration(): PhoneRegistration {
    if (isUntrusted(this.file)) return 'unknown'
    if (this.items.length || this.shared) return 'registered'
    if (this.broken) return 'unknown'
    const j = readSealed(this.file)
    if (isUntrusted(this.file)) return 'unknown'
    if (!j) return existsSync(this.file) ? 'unknown' : 'none'
    const d = parseDevices(j)
    if (!d?.clean) return 'unknown'
    return d.items.length || d.shared ? 'registered' : 'none'
  }

  /** 공용 토큰으로 접속한 폰을 기억한다 (기기별 토큰이 없어 목록에는 없다) */
  setShared(on: boolean): void {
    if (this.shared === on) return
    this.shared = on
    this.save()
  }

  list(): RemoteDevice[] {
    return this.items.map(({ hash: _h, ...d }) => d)
  }

  /** 새 기기 토큰을 만든다. 원문은 이 반환값에만 있고 저장하지 않는다 */
  add(name: unknown, ip: string, kind: DeviceKind = 'phone'): { device: RemoteDevice; token: string } {
    const id = randomBytes(8).toString('hex')
    const secret = randomBytes(32).toString('hex')
    const t = this.now()
    const d: Stored = { id, name: cleanDeviceName(name), createdAt: t, lastSeenAt: t, lastIp: ip, ...(kind === 'mac' ? { kind } : {}), hash: sha(secret).toString('hex') }
    this.items.push(d)
    // 상한을 넘으면 가장 오래 안 쓴 기기부터 해지
    if (this.items.length > MAX_DEVICES) this.items = this.items.sort((a, b) => b.lastSeenAt - a.lastSeenAt).slice(0, MAX_DEVICES)
    this.save()
    const { hash: _h, ...pub } = d
    return { device: pub, token: `d1.${id}.${secret}` }
  }

  /** 토큰이 유효한 기기의 id, 아니면 null */
  verify(token: unknown): string | null {
    if (typeof token !== 'string') return null
    const m = TOKEN_RE.exec(token)
    if (!m) return null
    const d = this.items.find((x) => x.id === m[1])
    if (!d) return null
    return timingSafeEqual(sha(m[2]), Buffer.from(d.hash, 'hex')) ? d.id : null
  }

  isMac(id: string | undefined): boolean {
    return !!id && this.items.some((d) => d.id === id && d.kind === 'mac')
  }

  can(id: string | undefined, what: MacGrant): boolean {
    return !!id && this.items.some((d) => d.id === id && d.kind === 'mac' && d[what] === true)
  }

  /** 맥에만 켤 수 있다. 바뀌었으면 true */
  grant(id: string, what: MacGrant, on: boolean): boolean {
    const d = this.items.find((x) => x.id === id && x.kind === 'mac')
    if (!d || (d[what] === true) === on) return false
    if (on) d[what] = true
    else delete d[what]
    this.save()
    return true
  }

  /** 마지막 접속 시각·IP (파일 쓰기는 1분에 한 번까지) */
  touch(id: string, ip: string): void {
    const d = this.items.find((x) => x.id === id)
    if (!d) return
    d.lastSeenAt = this.now()
    const ipChanged = d.lastIp !== ip
    d.lastIp = ip
    if (ipChanged || this.now() - this.savedAt > 60_000) this.save()
  }

  revoke(id: unknown): boolean {
    const n = this.items.length
    this.items = this.items.filter((d) => d.id !== id)
    if (this.items.length === n) return false
    this.save()
    return true
  }

  revokeAll(): void {
    this.items = []
    this.save()
  }

  get size(): number {
    return this.items.length
  }
}
