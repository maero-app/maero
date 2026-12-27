import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { accessSync, constants, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { acpAgent, type AcpAgentId } from '@shared/acp-agents'
import { DATA_DIR_PARTS, WORK_DIR_PARTS } from '@shared/identity'

/** 기본 데이터 폴더. 시험용 폴더로 띄운 인스턴스도 이 폴더는 보호한다 (guard-files.ts) */
export const HOME_DATA_DIR = join(homedir(), ...DATA_DIR_PARTS)
/** 앱 데이터 폴더. 시험할 때는 MAERO_HOME으로 바꿀 수 있다 */
export const DATA_DIR = process.env.MAERO_HOME || HOME_DATA_DIR
export const GLOBAL_RULES = join(DATA_DIR, 'rules.md')
export const PROFILES_DIR = join(DATA_DIR, 'profiles')
export const STATE_FILE = join(DATA_DIR, 'state.json')
export const DEFAULT_CWD = join(homedir(), ...WORK_DIR_PARTS)

export function ensureDir(p: string): string {
  mkdirSync(p, { recursive: true })
  return p
}

/** 기본 작업 폴더면 없을 때 만든다. 사용자가 고른 다른 폴더는 만들지 않는다 (지웠거나 디스크가 빠진 것일 수 있다) */
export function ensureWorkDir(dir: string): string {
  if (dir === DEFAULT_CWD && !existsSync(dir)) ensureDir(dir)
  return dir
}

/** PATH 다음으로 CLI를 찾는 곳. Finder에서 연 앱은 셸의 PATH를 물려받지 않는다 */
export const CLI_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local/bin')]

/** Node 버전 관리자나 다른 패키지 도구가 CLI를 두는 곳. 이 맥에 있는 폴더만, 버전마다 폴더가 있으면 새 버전부터 */
export function toolDirs(home = homedir()): string[] {
  const versions = (dir: string, bin: string): string[] => {
    try {
      return readdirSync(join(home, dir))
        .filter((v) => /^v?\d/.test(v))
        .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
        .map((v) => join(home, dir, v, bin))
    } catch {
      return []
    }
  }
  return [
    ...['.claude/local', '.npm-global/bin', '.volta/bin', '.bun/bin', 'Library/pnpm', '.local/share/mise/shims', '.asdf/shims'].map((d) => join(home, d)),
    ...versions('.nvm/versions/node', 'bin'),
    ...versions('.local/share/fnm/node-versions', 'installation/bin'),
    ...versions('Library/Application Support/fnm/node-versions', 'installation/bin')
  ].filter((d) => existsSync(d))
}

const runnable = (p: string): boolean => {
  try {
    accessSync(p, constants.X_OK)
    return statSync(p).isFile()
  } catch {
    return false
  }
}

/** CLI의 절대 경로: PATH, CLI_DIRS, toolDirs, extra 순서로 처음 찾은 것. 없으면 null */
export function findCli(name: string, extra: string[] = [], path = process.env.PATH ?? '', dirs = [...CLI_DIRS, ...toolDirs()]): string | null {
  const list = [...path.split(delimiter).filter(isAbsolute), ...dirs].map((d) => join(d, name))
  return [...list, ...extra].find(runnable) ?? null
}

/** 찾은 자리는 기억하고, 못 찾았으면 부를 때마다 다시 본다 (앱을 켜 둔 채 설치해도 된다) */
const found = new Map<string, string>()
function cli(name: string, env: string | undefined, extra: string[] = []): string {
  if (env) return env
  const hit = found.get(name)
  if (hit && runnable(hit)) return hit
  const p = findCli(name, extra)
  if (p) found.set(name, p)
  // 없으면 첫 자리를 돌려준다: 부르는 쪽이 existsSync로 "설치 안 됨"을 알린다
  return p ?? join(CLI_DIRS[0], name)
}

/** 에이전트 CLI의 실행 파일. MAERO_<이름>_BIN으로 고정할 수 있다 */
export const BIN = {
  get claude() {
    return cli('claude', process.env.MAERO_CLAUDE_BIN)
  },
  get codex() {
    return cli('codex', process.env.MAERO_CODEX_BIN)
  },
  get gemini() {
    return cli('gemini', process.env.MAERO_GEMINI_BIN)
  },
  /** Antigravity CLI. 있으면 Gemini 채팅은 agy를 쓴다 */
  get agy() {
    return cli('agy', process.env.MAERO_AGY_BIN)
  }
}

/** ACP 에이전트의 실행 파일: PATH와 CLI_DIRS, 그 에이전트의 설치 위치에서 찾는다. MAERO_<ID>_BIN으로 고정할 수 있다 */
export function acpBin(id: AcpAgentId): string {
  const list = acpAgent(id).bin.map((p) => (p.startsWith('~/') ? join(homedir(), p.slice(2)) : p))
  return process.env[`MAERO_${id.toUpperCase()}_BIN`] || list.find((p) => existsSync(p)) || findCli(list[0].split('/').pop()!) || list[0]
}
