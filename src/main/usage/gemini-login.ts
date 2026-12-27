import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Gemini 로그인 흔적을 "있는지"만 본다. 파일 내용은 읽지 않는다.
 * OAuth는 <GEMINI_CLI_HOME 또는 홈>/.gemini/oauth_creds.json, API 키는 환경 변수.
 */
export function geminiLoginState(bin: string, profileDir: string | null, env: NodeJS.ProcessEnv = process.env): 'ok' | 'login-required' | 'not-installed' {
  if (!existsSync(bin)) return 'not-installed'
  if (env.GEMINI_API_KEY || env.GOOGLE_API_KEY || env.GOOGLE_GENAI_USE_VERTEXAI) return 'ok'
  const home = profileDir ?? env.GEMINI_CLI_HOME ?? homedir()
  return existsSync(join(home, '.gemini', 'oauth_creds.json')) ? 'ok' : 'login-required'
}

/** agy 로그인 여부. `agy login --status`의 종료 코드(0이면 로그인됨)만 본다. 토큰 파일·키체인은 읽지 않는다 */
export function agyLoginState(bin: string, env: NodeJS.ProcessEnv = process.env): 'ok' | 'login-required' | 'not-installed' {
  if (!existsSync(bin)) return 'not-installed'
  const r = spawnSync(bin, ['login', '--status'], { env, stdio: 'ignore', timeout: 4000 })
  return r.status === 0 ? 'ok' : 'login-required'
}
