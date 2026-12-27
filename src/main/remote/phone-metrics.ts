import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

// 폰 화면 치수 기록 (logs/phone-metrics.jsonl). 상단 흐림·하단 틈처럼 실제 아이폰에서만 보이는 배치 문제를 추측 없이 보려는 것이다.
// 로그인된 WebSocket RPC(ui.metrics)로만 들어오고 아래 숫자·참거짓·버전 글자만 남긴다. 대화·토큰·IP·기기 이름은 받지도 적지도 않는다.

const NUMS = ['innerHeight', 'vvHeight', 'vvTop', 'screenHeight', 'sat', 'sab', 'appTop', 'appBottom', 'tabsTop', 'tabsBottom'] as const
export type PhoneMetrics = { standalone: boolean; os: string; safari: string } & Record<(typeof NUMS)[number], number | null>

const version = (v: unknown): string => (typeof v === 'string' && /^\d{1,3}([._]\d{1,3}){0,2}$/.test(v) ? v : '')

/** 알려진 필드만 골라 새 객체로 만든다. 형식이 틀리면 거부한다 (tabs는 채팅 화면에서 숨겨져 null일 수 있다) */
export function parsePhoneMetrics(v: unknown): PhoneMetrics {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('bad argument')
  const o = v as Record<string, unknown>
  if (typeof o.standalone !== 'boolean') throw new Error('bad argument')
  const out = { standalone: o.standalone, os: version(o.os), safari: version(o.safari) } as PhoneMetrics
  for (const k of NUMS) {
    const n = o[k] ?? null
    if (n !== null && (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 10000)) throw new Error('bad argument')
    out[k] = n === null ? null : Math.round(n * 10) / 10
  }
  return out
}

/** 폰이 자주 보내도 10초에 한 줄까지만 적고, 256KB가 넘으면 .1로 넘긴다 */
export class PhoneMetricsLog {
  private last = -Infinity
  constructor(private file: string, private now: () => number = Date.now) {}

  write(m: PhoneMetrics): void {
    const t = this.now()
    if (t - this.last < 10_000) return
    this.last = t
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      if (existsSync(this.file) && statSync(this.file).size > 256 * 1024) renameSync(this.file, this.file + '.1')
      appendFileSync(this.file, JSON.stringify({ at: new Date(t).toISOString(), ...m }) + '\n', { mode: 0o600 })
    } catch {
      /* 기록 실패는 무시 */
    }
  }
}
