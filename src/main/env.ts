import { CLI_DIRS, toolDirs } from './paths'

/**
 * 자식 CLI용 환경변수. Claude Code 안에서 앱을 띄웠을 때 섞여 들어오는
 * 호스트 세션 변수(CLAUDECODE, CLAUDE_CODE_* 등)를 걷어내 CLI를 직접 쓰는 것과 같게 만든다.
 */
export function baseEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue
    if (
      k === 'CLAUDECODE' ||
      k === 'CLAUDE_PID' ||
      k === 'CLAUDE_EFFORT' ||
      k.startsWith('CLAUDE_CODE_') ||
      k.startsWith('CLAUDE_AGENT_SDK') ||
      k.startsWith('CLAUDE_PREVIEW') ||
      k === 'ANTHROPIC_BASE_URL' ||
      k.startsWith('ELECTRON_') ||
      k.startsWith('VITE_') ||
      k.startsWith('IDE_BRIDGE_') ||
      k === 'NODE_ENV' ||
      k === 'MAERO_HOME'
    )
      continue
    env[k] = v
  }
  const extra = [...CLI_DIRS, '/opt/homebrew/sbin']
  const path = (env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin').split(':')
  const front = [...extra.filter((p) => !path.includes(p)), ...path]
  // npm으로 설치한 CLI는 node로 돈다: nvm 등에만 node가 있는 맥에서도 찾게 맨 뒤에 붙인다
  env.PATH = [...front, ...toolDirs(env.HOME || undefined).filter((p) => !front.includes(p))].join(':')
  // 시험용 데이터 폴더로 띄운 앱의 에이전트가 bin/maero-show로 이 앱에 닿게 한다
  if (process.env.MAERO_HOME) env.MAERO_SHOW_HOME = process.env.MAERO_HOME
  env.TERM = 'xterm-256color'
  env.COLORTERM = 'truecolor'
  env.LANG = env.LANG || 'en_US.UTF-8'
  return env
}

/** Gemini CLI용: 물려받은 API 키를 지워 항상 구독 로그인으로 돌게 한다 */
export function dropApiKeys<T extends Record<string, string | undefined>>(env: T): T {
  delete env.GEMINI_API_KEY
  delete env.GOOGLE_API_KEY
  return env
}

/** 다른 회사 CLI(ACP)에 넘기는 변수. 여기 없는 것(API 키, 토큰, 프록시 비밀번호 등)은 이름이 무엇이든 넘어가지 않는다 */
const ACP_ENV = /^(HOME|PATH|USER|LOGNAME|SHELL|LANG|LC_[A-Z]+|TMPDIR|TZ|TERM|COLORTERM|XDG_[A-Z]+_(HOME|DIR)|__CF_USER_TEXT_ENCODING)$/

export const acpEnv = (extra: Readonly<Record<string, string>>): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(baseEnv()).filter(([k]) => ACP_ENV.test(k))),
  ...extra
})

/** JSON 문자열 표기는 TOML 기본 문자열로도 유효하다 (codex -c 값용). */
export function tomlString(s: string): string {
  return JSON.stringify(s)
}
