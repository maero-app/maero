import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { AgentUsage } from '@shared/types'
import { parseAgyUsage } from './parse'

const TIMEOUT_MS = 15_000

/**
 * `agy usage --json`을 한 번 실행해 Gemini(및 agy 안의 Claude·GPT) 한도를 읽는다.
 * 모델을 부르지 않으므로 토큰을 쓰지 않는다. 토큰·자격 증명 파일은 읽지 않는다.
 * 로그인 전이면 agy가 "Please sign in" 오류로 끝나므로 login-required로 돌려준다.
 */
export function fetchAgyUsage(bin: string, env: NodeJS.ProcessEnv): Promise<AgentUsage> {
  return new Promise((resolve) => {
    if (!existsSync(bin)) return resolve({ agent: 'gemini', state: 'unavailable', windows: [], fetchedAt: null, source: 'agy usage --json', note: 'Gemini 프로그램(agy)이 설치되어 있지 않습니다' })
    execFile(bin, ['usage', '--json'], { env, timeout: TIMEOUT_MS, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      const out = String(stdout ?? '').trim()
      // 실패하면 오류문이 stdout이나 stderr로 온다. 로그인 문구 판정은 parseAgyUsage가 한다
      if (err && !out.startsWith('{')) return resolve(parseAgyUsage(out || String(stderr ?? '') || `Gemini(agy)를 실행하지 못했습니다: ${err.message}`))
      resolve(parseAgyUsage(out))
    })
  })
}
