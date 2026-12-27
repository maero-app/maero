import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { BIN } from '../paths'
import { APP_SLUG } from '@shared/identity'
import type { AccountWho } from '@shared/account'
import type { AgentUsage } from '@shared/types'
import { parseCodexAccount } from '../account-names'
import { parseCodexRateLimits } from './parse'

const TIMEOUT_MS = 15_000

/**
 * codex app-server(JSON-RPC, stdio)를 잠깐 띄워 묻고 바로 끝낸다. 모델은 부르지 않는다.
 * 인증은 app-server가 알아서 쓰며, 이 코드는 토큰·자격 증명 파일을 읽거나 출력하지 않는다.
 * env에는 프로필의 CODEX_HOME이 들어 있다. 답은 물은 순서대로 온다. 하나도 묻지 못했으면 오류를 던진다.
 */
function ask(env: Record<string, string>, asks: { method: string; params?: unknown }[]): Promise<{ result?: unknown; error?: string }[]> {
  return new Promise((resolve, reject) => {
    const got: { result?: unknown; error?: string }[] = []
    let left = asks.length
    let done = false
    const proc = spawn(BIN.codex, ['app-server'], { env, stdio: ['pipe', 'pipe', 'ignore'] })
    const finish = (error?: string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      proc.kill('SIGTERM')
      if (error && left === asks.length) reject(new Error(error))
      else resolve(asks.map((_, i) => got[i] ?? { error }))
    }
    const timer = setTimeout(() => finish('GPT(Codex)가 제때 응답하지 않았습니다'), TIMEOUT_MS)
    proc.on('error', (e) => finish(`GPT(Codex)를 실행하지 못했습니다: ${e.message}`))
    proc.on('close', () => finish('GPT(Codex)가 응답 없이 종료되었습니다'))
    proc.stdin.on('error', () => {}) // 먼저 끝난 프로세스에 쓴 것: close가 알린다
    const send = (o: unknown) => proc.stdin.write(JSON.stringify(o) + '\n')
    createInterface({ input: proc.stdout }).on('line', (line) => {
      let m: any
      try {
        m = JSON.parse(line)
      } catch {
        return
      }
      if (m.id === 1) {
        send({ method: 'initialized' })
        asks.forEach((a, i) => send({ id: i + 2, ...a }))
      } else if (typeof m.id === 'number' && !m.method && asks[m.id - 2] && !got[m.id - 2]) {
        got[m.id - 2] = m.error ? { error: String(m.error.message ?? '한도 조회 실패').slice(0, 200) } : { result: m.result }
        if (!--left) finish()
      }
    })
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: APP_SLUG, version: '0.1' } } })
  })
}

const LIMITS = { method: 'account/rateLimits/read' }
const failed = (note: string): AgentUsage => ({ agent: 'codex', state: 'error', windows: [], note, fetchedAt: Date.now(), source: 'codex app-server' })
const usageOf = (r: { result?: unknown; error?: string }): AgentUsage => (r.error !== undefined ? failed(r.error) : parseCodexRateLimits(r.result))

export const fetchCodexUsage = (env: Record<string, string>): Promise<AgentUsage> => ask(env, [LIMITS]).then(([r]) => usageOf(r), (e: Error) => failed(e.message))

/** 로그인한 사람과 남은 한도를 한 번에 (account/read, account/rateLimits/read) */
export async function readCodexAccount(env: Record<string, string>): Promise<{ who: AccountWho; usage: AgentUsage }> {
  try {
    const [who, limits] = await ask(env, [{ method: 'account/read', params: { refreshToken: false } }, LIMITS])
    return { who: who.error === undefined ? parseCodexAccount(who.result) : { state: 'unknown' }, usage: usageOf(limits) }
  } catch (e) {
    return { who: { state: 'unknown' }, usage: failed((e as Error).message) }
  }
}
