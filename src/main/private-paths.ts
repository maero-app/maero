import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { ACP_AGENTS, isAcpAgent, type AcpAgentId } from '@shared/acp-agents'
import { PROFILES_DIR } from './paths'
import { GUARD_DIRS, GUARD_NAMES, NO_WRITE_DIRS, guardRoots, realPath } from './guard-files'

/**
 * Codex·Gemini·ACP 에이전트(뮤즈, 그록)의 셸과 파일 도구가 읽지 못하는 곳. 이 CLI들에는 읽기 전에 물어볼 훅이 없어서 커널이 통째로 막는다(승인 카드 없음).
 * 거는 방법은 CLI마다 다르다: Codex는 공식 권한 프로필(codex-permissions.ts), Gemini·agy는 바깥 샌드박스(shell-guard.ts).
 * 막지 않는 것: 그 밖의 폴더(문서, 다운로드 등), 키체인 파일(agy가 로그인에 쓴다. Codex만 막는다), Gemini 자신의 로그인 폴더.
 */

/** 홈 기준. 끝의 *는 뒤에 붙는 글자까지 */
const HOME_PRIVATE = [
  '.ssh', '.aws', '.azure', '.config/gcloud', '.gnupg', '.password-store', '.1password', '.config/op',
  '.netrc', '.npmrc', '.pypirc', '.git-credentials', '.docker', '.kube', '.terraform.d', '.config/gh', '.config/hub',
  '.cargo/credentials*', '.cache/huggingface/token', '.cache/huggingface/stored_tokens',
  '.zsh_history', '.zsh_sessions', '.bash_history', '.python_history', '.node_repl_history',
  'Library/Safari', 'Library/Cookies', 'Library/HTTPStorages', 'Library/Messages', 'Library/Mail',
  ...['Google', 'Chromium', 'BraveSoftware', 'Firefox', 'Arc', 'Microsoft Edge', 'Vivaldi', 'ego*'].map((b) => `Library/Application Support/${b}`)
]

export interface PrivatePaths {
  /** 읽기·쓰기를 막는 곳 (파일이나 폴더 통째로). 끝의 *는 같은 폴더에서 뒤에 붙는 글자까지 */
  deny: string[]
  /** deny 안에서 읽기만 되는 곳 */
  read: string[]
  /** 기준으로 삼은 홈 (시험용으로 바꿀 수 있다) */
  home: string
}

const inside = (p: string, d: string): boolean => p === d || p.startsWith(d.endsWith('/') ? d : d + '/')
const dirs = (d: string): string[] => {
  try {
    return readdirSync(d).map((n) => join(d, n))
  } catch {
    return []
  }
}

/**
 * ownDir: 지금 프로필의 설정 폴더(CODEX_HOME, GEMINI_CLI_HOME). 없으면 기본 위치.
 * 작업 폴더를 사용자가 이 목록 안에 두었으면 그 항목만 뺀다.
 */
export function privatePaths(o: { agent: 'codex' | 'gemini' | AcpAgentId; cwd: string; ownDir?: string; home?: string }): PrivatePaths {
  const home = o.home ?? homedir()
  const at = (p: string) => join(home, p)
  const deny = HOME_PRIVATE.map(at)
  // 다른 에이전트의 로그인·대화 기록. 스킬은 함께 쓰는 자료라 읽게 둔다
  deny.push(at('.claude'), at('.claude.json*'))
  const read = [at('.claude/skills')]
  const own = o.ownDir ?? at(o.agent === 'codex' ? '.codex' : '.gemini')
  // ACP 에이전트의 로그인·대화 폴더는 그 에이전트만 읽는다
  for (const a of ACP_AGENTS) if (a.id !== o.agent) deny.push(...a.home.map(at))
  if (isAcpAgent(o.agent)) {
    // 다른 회사로 내용이 나가므로 함께 쓰는 스킬도 읽지 않게 한다 (그록은 ~/.agents를 끄는 옵션이 없다)
    deny.push(at('.agents'), at('.codex'), at('.gemini'), at('.antigravity'), at('.cursor'))
    read.length = 0
  } else if (o.agent === 'codex') deny.push(at('.gemini'), at('.antigravity'), at('Library/Keychains'))
  else {
    deny.push(at('.codex'))
    read.push(at('.codex/skills'))
  }
  for (const a of ['claude', 'codex', 'gemini']) deny.push(...dirs(join(PROFILES_DIR, a)).filter((d) => isAcpAgent(o.agent) || !inside(own, d)))
  for (const r of guardRoots()) deny.push(...NO_WRITE_DIRS.map((d) => join(r, d)))
  // 홈의 폴더가 다른 곳(dotfiles 저장소 등)을 가리키는 링크면 가리키는 곳도 막는다
  const both = (l: string[]) => [...new Set(l.flatMap((p) => (p.endsWith('*') ? [p, join(realPath(dirname(p)), p.slice(dirname(p).length + 1))] : [p, realPath(p)])))]
  const cwd = realPath(o.cwd)
  return { deny: both(deny).filter((p) => !inside(cwd, p) && !inside(o.cwd, p)), read: both(read), home }
}

/** 이름을 바꿔 규칙을 피하지 못하게 지킬 상위 폴더 (홈 자신은 뺀다) */
export function parentsOf(paths: string[], home = homedir()): string[] {
  const homes = [home, realPath(home)]
  const out = new Set<string>()
  for (const p of paths) {
    const h = homes.find((x) => inside(p, x))
    if (!h) continue
    for (let d = dirname(p); d !== h && relative(h, d) && inside(d, h); d = dirname(d)) out.add(d)
  }
  return [...out]
}

/** 승인·원격 접속 파일을 같은 표기로 (Codex 프로필용. 바깥 샌드박스는 guardPatterns를 쓴다) */
export function guardGlobs(): string[] {
  return guardRoots().flatMap((r) => [...GUARD_NAMES.map((n) => join(r, `${n}*`)), ...GUARD_DIRS.map((d) => join(r, d)), join(r, 'run', 'bridge-*')])
}

/** Codex가 스스로 읽는 로그인 파일. 셸에서는 읽을 까닭이 없다 (Codex 본체는 샌드박스 밖이라 로그인은 그대로 된다) */
export function codexAuthFiles(ownDir?: string, home = homedir()): string[] {
  const l = [join(home, '.codex', 'auth.json'), ...(ownDir ? [join(ownDir, 'auth.json')] : [])]
  return [...new Set(l.flatMap((p) => [p, ...(existsSync(p) ? [realPath(p)] : [])]))]
}
