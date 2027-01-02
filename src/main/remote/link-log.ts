import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

// 폰 연결 기록 (logs/phone-link.jsonl). 언제 붙고 끊겼는지, 왜 끊겼는지, 다시 붙는 데 얼마나 걸렸는지를 추측 없이 보려는 것이다.
// 숫자·참거짓·정해 둔 낱말만 남긴다. 주소·기기 이름과 id·대화는 받지도 적지도 않는다. c는 앱을 켠 뒤 붙은 순서일 뿐이다.

/** 폰이 본 끊긴 이유. closed: 끊김을 통보받음, slow: 돌아왔는데 답이 늦어 나란히 연 새 연결로 옮김, silent: 오래 답이 없음, timeout: 연결 시도가 멈춤, reload: 새 연결이 거듭 멈춰 화면을 새로 받음 */
const WHY = ['closed', 'slow', 'silent', 'timeout', 'reload'] as const

export interface LinkReport {
  why: (typeof WHY)[number]
  /** WebSocket 종료 코드 (모르면 null) */
  code: number | null
  /** 끊긴 것을 안 순간 앱이 화면에 있었는가 */
  visible: boolean
  /** 앱으로 막 돌아온 때인가 */
  back: boolean
  /** 끊김을 안 때(돌아온 뒤면 돌아온 때)부터 다시 붙을 때까지. 못 쟀으면 null */
  ms: number | null
  /** 그 사이 새로 연 연결 수 */
  tries: number
  /** 끊긴 지 얼마나 지나 알리는가 */
  ago: number
}

const num = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), max) : null)
const WEEK = 7 * 24 * 3600_000

/** 아는 칸만 골라 새로 만든다. 모르는 이유는 버린다 */
export function parseLinkReports(v: unknown): LinkReport[] {
  if (!Array.isArray(v)) throw new Error('bad argument')
  return v.slice(-20).flatMap((o) =>
    o && typeof o === 'object' && WHY.includes(o.why)
      ? [{ why: o.why, code: num(o.code, 4999), visible: o.visible === true, back: o.back === true, ms: num(o.ms, WEEK), tries: num(o.tries, 999) ?? 0, ago: num(o.ago, WEEK) ?? 0 }]
      : []
  )
}

// 알림을 눌러 앱에 왔을 때 무슨 일이 있었는지. 대화 id·제목·내용은 받지도 적지도 않는다
/** chat: 한 대화, many: 여러 대화 묶음, late: 고정 문구, perm: 승인·비밀값 등 */
const TAP_KIND = ['chat', 'many', 'late', 'perm'] as const
/** signal: postMessage, cache: 적어 둔 캐시, url: 새로 열린 주소, none: 신호 없이 앞으로 옴 */
const TAP_VIA = ['signal', 'cache', 'url', 'none'] as const
/** same: 이미 그 대화, held: 사용자가 먼저 다른 곳을 눌러 옮기지 않음, there/gone: 신호가 없었고 알림이 알림 센터에 남아 있음/사라짐 */
const TAP_RESULT = ['opened', 'same', 'list', 'perms', 'missing', 'failed', 'held', 'there', 'gone'] as const

export interface TapReport {
  kind: (typeof TAP_KIND)[number]
  via: (typeof TAP_VIA)[number]
  result: (typeof TAP_RESULT)[number]
  /** 누른 때(주소로 왔으면 화면이 열린 때, 신호가 없으면 앞으로 온 때)부터 결과까지. 모르면 null */
  ms: number | null
  ago: number
}

export function parseTapReports(v: unknown): TapReport[] {
  if (!Array.isArray(v)) throw new Error('bad argument')
  return v.slice(-20).flatMap((o) =>
    o && typeof o === 'object' && TAP_KIND.includes(o.kind) && TAP_VIA.includes(o.via) && TAP_RESULT.includes(o.result)
      ? [{ kind: o.kind, via: o.via, result: o.result, ms: num(o.ms, WEEK), ago: num(o.ago, WEEK) ?? 0 }]
      : []
  )
}

export type LinkEvent =
  | ({ ev: 'tap'; c: number } & TapReport)
  | { ev: 'open'; c: number; open: number }
  /** why: phone(폰이나 망이 끊음) / dead(핑에 오래 답이 없어 맥이 정리) / full(자리가 모자라 답 없는 연결을 정리) / mac(끄기·해지) */
  | { ev: 'close'; c: number; why: 'phone' | 'dead' | 'full' | 'mac'; code: number; secs: number; front: boolean | null; missed: number }
  | ({ ev: 'phone'; c: number } & LinkReport)
  /** 이 맥이 다른 맥에 붙은 상태 (logs/mac-link.jsonl). mac은 이 맥에서 붙인 번호다 */
  | { ev: 'mac'; mac: string; state: string; issue?: string }

const MAX_LINES = 120
const WINDOW_MS = 10 * 60_000
const MAX_BYTES = 256 * 1024

/** 10분에 120줄까지만 적고, 256KB가 넘으면 .1로 넘긴다 */
export class LinkLog {
  private times: number[] = []
  constructor(private file: string, private now: () => number = Date.now) {}

  write(e: LinkEvent): void {
    const t = this.now()
    this.times = this.times.filter((x) => t - x < WINDOW_MS)
    if (this.times.length >= MAX_LINES) return
    this.times.push(t)
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      if (existsSync(this.file) && statSync(this.file).size > MAX_BYTES) renameSync(this.file, this.file + '.1')
      appendFileSync(this.file, JSON.stringify({ at: new Date(t).toISOString(), ...e }) + '\n', { mode: 0o600 })
    } catch {
      /* 기록 실패는 무시 */
    }
  }
}
