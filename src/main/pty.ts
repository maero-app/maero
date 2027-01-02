import * as pty from 'node-pty'
import { execFile } from 'node:child_process'
import { existsSync, chmodSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { BIN } from './paths'
import { geminiLogin } from './gemini-backend'
import { baseEnv, dropApiKeys, tomlString } from './env'
import { getRules } from './rules'
import { profileDir } from './profiles'
import { shellGuard } from './shell-guard'
import { remotePort } from './state'
import { foregroundGroup } from './pty-foreground'
import type { SpawnRequest, SpawnResult } from '@shared/types'
import { tagProc, untagProc } from './proc-tags'

const sessions = new Map<string, pty.IPty>()
/** 화면이 새로고침돼도 터미널을 다시 붙일 수 있게 두는 것: 연 정보와 최근 출력, 지금까지 보낸 조각 수 */
const screens = new Map<string, { info: SpawnResult; tail: string; seq: number; login: boolean }>()
const TAIL = 256 * 1024
/** 창으로 보내는 것 말고 출력을 함께 받는 곳 (다른 맥에 보여 주는 remote/mac-terminals.ts) */
export interface PtyWatcher {
  data(id: string, data: string): void
  exit(id: string, code: number): void
}
let watcher: PtyWatcher | null = null
export const watchPty = (w: PtyWatcher): void => void (watcher = w)
/** 셸로 연 터미널 (앞에서 도는 프로그램을 알 수 있는 것) */
const shells = new Set<string>()

// node-pty 프리빌드의 spawn-helper가 실행 권한 없이 설치되는 경우 대비
function fixSpawnHelper(): void {
  try {
    const root = dirname(require.resolve('node-pty/package.json'))
    const helper = join(root, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper')
    if (existsSync(helper)) chmodSync(helper, 0o755)
  } catch {
    /* 무시 */
  }
}
fixSpawnHelper()

interface Plan {
  file: string
  args: string[]
  env: Record<string, string>
  display: string
  rules: string
}

function plan(req: SpawnRequest): Plan {
  const env = baseEnv()
  const rules = req.injectRules && !req.loginFlow ? getRules(req.cwd).combined : ''

  if (req.agent === 'claude') {
    const dir = profileDir('claude', req.profile)
    if (dir) env.CLAUDE_CONFIG_DIR = dir
    const prefix = req.loginFlow ? null : shellGuard(remotePort())
    if (prefix) env.CLAUDE_CODE_SHELL_PREFIX = prefix
    const resume = req.resumeId ? ['--resume', req.resumeId] : []
    const args = req.loginFlow ? ['auth', 'login'] : [...resume, ...(rules ? ['--append-system-prompt', rules] : [])]
    const display = `claude ${req.loginFlow ? 'auth login' : `${req.resumeId ? '--resume ' + req.resumeId + ' ' : ''}${rules ? '--append-system-prompt <절대 규칙>' : ''}`}`
    return { file: BIN.claude, args, env, display: (dir ? `CLAUDE_CONFIG_DIR=${dir} ` : '') + display, rules }
  }

  if (req.agent === 'codex') {
    const dir = profileDir('codex', req.profile)
    if (dir) env.CODEX_HOME = dir
    const resume = req.resumeId ? ['resume', req.resumeId] : []
    const args = req.loginFlow ? ['login'] : [...resume, ...(rules ? ['-c', `developer_instructions=${tomlString(rules)}`] : [])]
    const display = `codex ${req.loginFlow ? 'login' : `${req.resumeId ? 'resume ' + req.resumeId + ' ' : ''}${rules ? '-c developer_instructions=<절대 규칙>' : ''}`}`
    return { file: BIN.codex, args, env, display: (dir ? `CODEX_HOME=${dir} ` : '') + display, rules }
  }

  if (req.agent === 'gemini') {
    // 로그인 전용 프로필 폴더는 GEMINI_CLI_HOME으로 격리한다. 절대 규칙은 대화 첫 메시지에 붙이는 방식이라 터미널에서는 주입하지 않는다
    const dir = profileDir('gemini', req.profile)
    if (dir) env.GEMINI_CLI_HOME = dir
    dropApiKeys(env) // 구독 로그인으로만 돈다: 셸 환경에 남은 API 키로 요금이 나가지 않게 한다
    const login = req.loginFlow ? geminiLogin() : null
    const args = login?.args ?? (req.resumeId ? ['--resume', req.resumeId] : [])
    const name = login?.name ?? 'gemini'
    return { file: login?.file ?? BIN.gemini, args, env, display: (dir ? `GEMINI_CLI_HOME=${dir} ` : '') + [name, ...args].join(' '), rules: '' }
  }

  if (req.agent !== 'shell') throw new Error('이 에이전트는 터미널로 열 수 없습니다')
  const shell = env.SHELL || '/bin/zsh'
  return { file: shell, args: ['-l'], env, display: `${shell} -l`, rules: '' }
}

export function spawnSession(req: SpawnRequest, send: (channel: string, ...args: unknown[]) => void, size = { cols: 100, rows: 30 }): SpawnResult {
  const cwd = existsSync(req.cwd) ? req.cwd : homedir()
  const p = plan({ ...req, cwd })
  const id = randomUUID()
  const proc = pty.spawn(p.file, p.args, { name: 'xterm-256color', ...size, cwd, env: p.env })
  sessions.set(id, proc)
  tagProc({ pid: proc.pid }, 'terminal')
  if (req.agent === 'shell') shells.add(id)
  const info: SpawnResult = { id, agent: req.agent, profile: req.profile, cwd, commandLine: p.display.trim(), rulesInjected: p.rules }
  const screen = { info, tail: '', seq: 0, login: !!req.loginFlow }
  screens.set(id, screen)
  proc.onData((d) => {
    screen.tail = (screen.tail + d).slice(-TAIL)
    screen.seq++
    send('pty:data', id, d, screen.seq)
    watcher?.data(id, d)
  })
  proc.onExit(({ exitCode }) => {
    untagProc(proc.pid)
    watcher?.exit(id, exitCode) // 마지막 화면이 남아 있을 때
    sessions.delete(id)
    shells.delete(id)
    screens.delete(id)
    send('pty:exit', id, exitCode)
  })
  return info
}

/** 살아 있는 터미널 (연 순서) */
export const listSessions = (): SpawnResult[] => [...screens.values()].map((s) => s.info)
/** 다른 맥에 보여도 되는 터미널. 계정 로그인용은 인증 코드가 보일 수 있어 뺀다 */
export const sharedSessions = (): SpawnResult[] => [...screens.values()].filter((s) => !s.login).map((s) => s.info)
/** 지금 창 크기 */
export function sessionSize(id: string): { cols: number; rows: number } | null {
  const s = sessions.get(id)
  return s ? { cols: s.cols, rows: s.rows } : null
}

/** 최근 출력과 그 마지막 조각 번호. 이 번호까지의 pty:data는 이미 들어 있다 */
export function sessionScreen(id: string): { tail: string; seq: number } | null {
  const s = screens.get(id)
  return s ? { tail: s.tail, seq: s.seq } : null
}

/** 로그인 명령만 화면 없이 돌린다 (첫 실행의 준비 확인). 출력에는 계정 정보나 주소가 있을 수 있어 보지도 남기지도 않는다 */
export function runLogin(agent: 'claude' | 'codex' | 'gemini', profile: string): { done: Promise<void>; cancel(): void } {
  const cwd = homedir()
  // Gemini는 Antigravity CLI(agy)로 로그인한다 (옛 gemini는 화면 없이 로그인할 수 없다)
  const p = agent === 'gemini' ? { file: BIN.agy, args: ['login'], env: baseEnv() } : plan({ agent, profile, cwd, injectRules: false, loginFlow: true })
  const id = randomUUID()
  const proc = pty.spawn(p.file, p.args, { name: 'xterm-256color', cols: 100, rows: 30, cwd, env: p.env })
  sessions.set(id, proc)
  const done = new Promise<void>((ok) =>
    proc.onExit(() => {
      sessions.delete(id)
      ok()
    })
  )
  return { done, cancel: () => killSession(id) }
}

export function writeSession(id: string, data: string): void {
  sessions.get(id)?.write(data)
}

export function resizeSession(id: string, cols: number, rows: number): void {
  if (cols > 0 && rows > 0) sessions.get(id)?.resize(cols, rows)
}

const ps = (args: string[]): Promise<string> => new Promise((ok) => execFile('/bin/ps', args, { timeout: 2000 }, (e, out) => ok(e ? '' : String(out))))

/** 셸 터미널에서 지금 앞에 도는 프로그램 이름. 쉬는 중이거나 알 수 없으면 null (뒤로 보낸 작업은 구분하지 못한다) */
export async function foregroundProgram(id: string): Promise<string | null> {
  const s = sessions.get(id)
  if (!s || !shells.has(id)) return null
  const group = foregroundGroup(await ps(['-o', 'pgid=,tpgid=', '-p', String(s.pid)]))
  if (!group) return null
  return basename((await ps(['-o', 'comm=', '-p', String(group)])).trim()) || null
}

/** 도는 일이 있는 터미널의 이름 ("vim · maero"). AI나 로그인 명령으로 연 것은 늘 도는 것으로 본다 */
export async function busyTerminals(): Promise<string[]> {
  const names = await Promise.all(
    [...screens.values()].map(async ({ info }) => {
      const program = info.agent === 'shell' ? await foregroundProgram(info.id) : info.agent
      return program ? [`${program} · ${basename(info.cwd)}`] : []
    })
  )
  return names.flat()
}

export function killSession(id: string): void {
  const s = sessions.get(id)
  if (s) {
    s.kill()
    sessions.delete(id)
    screens.delete(id)
  }
}

export function killAll(): void {
  for (const id of [...sessions.keys()]) killSession(id)
}
