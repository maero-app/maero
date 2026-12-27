import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { FirstRunState, OptionalState, SetupState, SetupTool } from '@shared/first-run'
import { egoBin } from './ego-bin'
import { baseEnv } from './env'
import { BIN } from './paths'
import { listProfiles, profileDir } from './profiles'
import { ffmpegBin } from './remote/voice'
import { whisperBins } from './voice/whisper'

/** 앱을 쓰면 생기는 것. 하나라도 있으면 이미 쓰던 사용자다 (설정을 바꾼 적이 없으면 state.json은 없을 수 있다) */
const TRACES = ['state.json', 'projects.json', 'approval-mode.json', 'rules.md', 'chats', 'sessions', 'transcripts', 'profiles']
export function isFreshInstall(dataDir: string): boolean {
  return !TRACES.some((name) => {
    const p = join(dataDir, name)
    try {
      return readdirSync(p).length > 0
    } catch {
      return existsSync(p) // 파일이거나 읽을 수 없는 폴더
    }
  })
}

/** 첫 실행 화면을 띄울 단계. 끝났거나 이미 쓰던 사용자면 null */
export const firstRunStep = (s: FirstRunState | undefined) => (s && !s.doneAt ? s.step : null)

/** 확인에 쓰는 시간. 넘으면 "확인 못 함"이다 */
const LIMIT_MS = 5000

/** CLI의 상태 명령을 돌려 종료 코드만 본다: 0 로그인됨, 1 로그인 필요, 그 밖(시간 초과, 실행 오류)은 확인 못 함. 출력에는 계정 정보가 있을 수 있어 받지 않는다 */
export function loginStatus(bin: string, args: string[], env: NodeJS.ProcessEnv, limit = LIMIT_MS): Promise<Exclude<SetupState, 'none'>> {
  return new Promise((done) => {
    const p = spawn(bin, args, { env, stdio: 'ignore' })
    const timer = setTimeout(() => {
      p.kill('SIGKILL')
      done('unknown')
    }, limit)
    p.on('error', () => (clearTimeout(timer), done('unknown')))
    p.on('exit', (code) => (clearTimeout(timer), done(code === 0 ? 'ok' : code === 1 ? 'login' : 'unknown')))
  })
}

/** 도구 하나의 설치와 로그인. 자격 증명 파일이나 키체인은 보지 않고 CLI에게만 묻는다 */
export async function checkTool(tool: SetupTool, limit?: number): Promise<SetupState> {
  try {
    const env = baseEnv()
    if (tool === 'gemini') {
      if (existsSync(BIN.agy)) return await loginStatus(BIN.agy, ['login', '--status'], env, limit)
      return existsSync(BIN.gemini) ? 'unknown' : 'none' // 옛 gemini CLI에는 상태 명령이 없다
    }
    const bin = BIN[tool]
    if (!existsSync(bin)) return 'none'
    const dir = profileDir(tool, listProfiles().active[tool])
    if (dir) env[tool === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'] = dir
    return await loginStatus(bin, tool === 'claude' ? ['auth', 'status'] : ['login', 'status'], env, limit)
  } catch {
    return 'unknown'
  }
}

/** 없어도 되는 도구가 설치돼 있나 */
export function optionalTools(): OptionalState {
  const w = whisperBins()
  return { ego: !!egoBin(), whisper: !!(w.server || w.cli), ffmpeg: !!ffmpegBin() }
}

const LOGIN_LIMIT_MS = 10 * 60_000
const logins = new Map<SetupTool, () => void>()

/** 로그인 명령을 띄우는 것 (pty.ts의 runLogin) */
type StartLogin = (tool: SetupTool, profile: string) => { done: Promise<void>; cancel(): void }

/** CLI의 로그인 명령을 뒤에서 돌린다. 브라우저는 CLI가 연다. 끝나거나 취소되거나 10분이 지나면 다시 확인한 상태를 돌려준다 */
export async function loginTool(tool: SetupTool, start: StartLogin, limit = LOGIN_LIMIT_MS): Promise<SetupState> {
  cancelLogin(tool)
  try {
    const run = start(tool, listProfiles().active[tool])
    logins.set(tool, run.cancel)
    const timer = setTimeout(run.cancel, limit)
    await run.done
    clearTimeout(timer)
    if (logins.get(tool) === run.cancel) logins.delete(tool)
  } catch {
    /* 띄우지 못했다: 아래에서 지금 상태를 돌려준다 */
  }
  return checkTool(tool)
}
export function cancelLogin(tool: SetupTool): void {
  logins.get(tool)?.()
  logins.delete(tool)
}
