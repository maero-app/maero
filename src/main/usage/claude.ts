import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { BIN } from '../paths'
import { parseClaudeRateLimitInfo } from './parse'
import type { UsageWindow } from '@shared/types'

const TIMEOUT_MS = 45_000

/**
 * Claude Code에는 한도를 직접 묻는 비대화형 명령이 없다. stream-json이 요청마다 흘리는 rate_limit_event만 공식 출처다.
 * 그래서 아주 짧은 요청(haiku, 1턴, 세션 저장 안 함) 한 번을 보내 그 이벤트만 읽는다.
 * 대화 중에 오는 이벤트는 따로(UsageService.claudeRateLimit) 반영하므로 이 프로브는 드물게만 쓴다.
 */
export function probeClaudeUsage(env: Record<string, string>): Promise<{ windows: UsageWindow[]; status: string | null } | { error: string }> {
  return new Promise((resolve) => {
    let done = false
    let proc: ReturnType<typeof spawn>
    try {
      proc = spawn(BIN.claude, ['-p', 'ok', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--model', 'haiku', '--max-turns', '1'], { env, cwd: env.HOME, stdio: ['ignore', 'pipe', 'ignore'] })
    } catch (e) {
      return resolve({ error: `claude 실행 실패: ${(e as Error).message}` })
    }
    let best: { windows: UsageWindow[]; status: string | null } | null = null
    const finish = (r: { windows: UsageWindow[]; status: string | null } | { error: string }) => {
      if (done) return
      done = true
      clearTimeout(timer)
      proc.kill('SIGTERM')
      resolve(r)
    }
    const timer = setTimeout(() => finish(best ?? { error: 'claude 응답 시간 초과' }), TIMEOUT_MS)
    proc.on('error', (e) => finish({ error: `claude 실행 실패: ${e.message}` }))
    proc.on('close', () => finish(best ?? { error: 'Claude가 한도 정보를 보내지 않았습니다 (로그인이 필요하거나 API 키를 쓰는 중일 수 있음)' }))
    createInterface({ input: proc.stdout! }).on('line', (line) => {
      try {
        const m = JSON.parse(line)
        if (m.type === 'rate_limit_event') {
          const r = parseClaudeRateLimitInfo(m.rate_limit_info)
          if (r.windows.length) best = r
        }
      } catch {
        /* 줄이 JSON이 아니면 무시 */
      }
    })
  })
}
