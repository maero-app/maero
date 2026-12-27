import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import type { RemoteAccessEntry } from '@shared/types'

// 원격 접속 로그 (JSONL). 경로는 쿼리·조각 없이 앞 80자만, 토큰·쿠키는 남기지 않는다. 1MB가 넘으면 .1로 넘긴다

const MAX_BYTES = 1024 * 1024

export class AccessLog {
  constructor(private file: string) {}

  write(e: RemoteAccessEntry): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      if (existsSync(this.file) && statSync(this.file).size > MAX_BYTES) renameSync(this.file, this.file + '.1')
      const rec: RemoteAccessEntry = { ...e, path: e.path.split(/[?#]/)[0].slice(0, 80), note: e.note?.slice(0, 80) }
      appendFileSync(this.file, JSON.stringify(rec) + '\n', { mode: 0o600 })
    } catch {
      /* 기록 실패는 무시 */
    }
  }

  /** 최신순 n줄 */
  tail(n = 100): RemoteAccessEntry[] {
    try {
      const lines = readFileSync(this.file, 'utf8').trim().split('\n').slice(-n)
      return lines.flatMap((l) => {
        try {
          return [JSON.parse(l) as RemoteAccessEntry]
        } catch {
          return []
        }
      }).reverse()
    } catch {
      return []
    }
  }
}
