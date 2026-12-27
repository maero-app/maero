import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

// 폰 Face ID 잠금 실패 기록 (logs/phone-lock.jsonl). 실제 아이폰에서만 나는 등록·열기 실패를 추측 없이 보려는 것이다.
// 단계·오류 이름·주소 종류·참거짓만 남긴다. 키·도전값·자격 증명 id·주소 원문·기기 id·오류 문구는 받지도 적지도 않는다.

const STEPS = ['begin', 'create', 'get', 'finish'] as const
const ADDRS = ['https-name', 'ip', 'http'] as const
const ERRORS = new Set(['NotAllowedError', 'AbortError', 'SecurityError', 'InvalidStateError', 'NotSupportedError', 'ConstraintError', 'NotReadableError', 'OperationError', 'DataError', 'EncodingError', 'UnknownError', 'TypeError', 'TimeoutError', 'NetworkError', 'Rejected', 'BadOrigin', 'Hidden'])
export type LockAddr = (typeof ADDRS)[number]

export interface LockReport {
  step: (typeof STEPS)[number]
  error: string
  /** 폰이 본 주소 종류. 맥이 거부해 폰의 보고가 없으면 null */
  page: LockAddr | null
  standalone: boolean | null
  /** PublicKeyCredential이 있는가 */
  pkc: boolean | null
  /** isUserVerifyingPlatformAuthenticatorAvailable 결과. 모르면 null */
  uvpaa: boolean | null
}

const one = <T extends string>(list: readonly T[], v: unknown): T => {
  if (!list.includes(v as T)) throw new Error('bad argument')
  return v as T
}
const flag = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)

/** 알려진 값만 골라 새 객체로 만든다. 모르는 오류 이름은 Other로 적는다 */
export function parseLockReport(o: Record<string, unknown>): LockReport {
  return { step: one(STEPS, o.step), error: ERRORS.has(o.error as string) ? (o.error as string) : 'Other', page: one(ADDRS, o.page), standalone: flag(o.standalone), pkc: flag(o.pkc), uvpaa: flag(o.uvpaa) }
}

const MAX_LINES = 20
const WINDOW_MS = 10 * 60_000

/** 10분에 20줄까지만 적고, 128KB가 넘으면 .1로 넘긴다 */
export class LockReportLog {
  private times: number[] = []
  constructor(private file: string, private now: () => number = Date.now) {}

  /** site: 맥이 본 주소 종류. page와 다르면 프록시·주소 인식 문제다 */
  write(r: LockReport, site: LockAddr): void {
    const t = this.now()
    this.times = this.times.filter((x) => t - x < WINDOW_MS)
    if (this.times.length >= MAX_LINES) return
    this.times.push(t)
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      if (existsSync(this.file) && statSync(this.file).size > 128 * 1024) renameSync(this.file, this.file + '.1')
      appendFileSync(this.file, JSON.stringify({ at: new Date(t).toISOString(), ...r, site }) + '\n', { mode: 0o600 })
    } catch {
      /* 기록 실패는 무시 */
    }
  }
}
