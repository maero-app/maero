import { appendFileSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DATA_DIR, ensureDir } from './paths'
import type { SecretUse } from '@shared/types'

/** browser_fill_secret이 비밀값을 넣은 기록. 값도 글자 수도 남기지 않는다. 보호 파일이다 (guard-files.ts) */
export const SECRET_USE_FILE = join(DATA_DIR, 'logs', 'secret-use.jsonl')

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$/

/** 비밀값을 넣어도 되는 주소의 출처. https, 또는 이 맥의 http(localhost)만. 아니면 null */
export function secretOrigin(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.protocol === 'https:' && u.hostname) return u.origin
    return u.protocol === 'http:' && LOCAL_HOST.test(u.hostname) ? u.origin : null
  } catch {
    return null
  }
}

export class SecretUses {
  constructor(private file = SECRET_USE_FILE) {}

  /** 기록 한 줄. 알려진 필드만 쓴다 */
  record(u: Omit<SecretUse, 'ts'>): void {
    try {
      ensureDir(dirname(this.file))
      const row: SecretUse = { ts: new Date().toISOString(), chat: u.chat, name: u.name, site: u.site, ...(u.frame ? { frame: u.frame } : {}), result: u.result }
      appendFileSync(this.file, JSON.stringify(row) + '\n', { mode: 0o600 })
    } catch {
      /* 기록 실패가 입력 흐름을 막지 않는다 */
    }
  }

  /** 최근 기록 (최신순) */
  list(limit = 100): SecretUse[] {
    try {
      const rows: SecretUse[] = []
      for (const l of readFileSync(this.file, 'utf8').trimEnd().split('\n').slice(-Math.max(1, Math.min(1000, limit))).reverse()) {
        try {
          rows.push(JSON.parse(l))
        } catch {
          /* 깨진 줄은 건너뛴다 */
        }
      }
      return rows
    } catch {
      return []
    }
  }
}
