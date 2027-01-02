import { existsSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { DATA_DIR, HOME_DATA_DIR } from './paths'

/**
 * 승인·허용·잠금·원격 접속을 정하는 파일. 에이전트는 어떤 도구로도 읽거나 고치지 못한다 (승인 카드도 없다: 설정 화면에서만 바꾼다).
 * 같은 목록을 네 곳에서 쓴다: 파일 도구 훅(permission-policy.ts guardCall), CLI 거부 규칙(agents/claude.ts), 셸의 커널 샌드박스(shell-guard.ts), 시험.
 */
/** 데이터 폴더 바로 아래. 뒤에 붙는 글자(.tmp, .bak)까지 막는다. */
export const GUARD_NAMES = [
  'approval-mode.json', 'state.json', 'seal.key', 'seals.json',
  'remote-devices.json', 'remote-lock.json', 'remote-widget-tokens.json', 'remote-macs.json', 'work-in.json', 'work-out.json', 'secret-sites.json',
  'push-subscriptions.json', 'push-apps.json', 'push-prefs.json', 'perm-history.json', 'browser-history.json', 'browser-bookmarks.json', 'projects.json',
  'logs/secret-use.jsonl', 'logs/approvals.jsonl'
]
/** 통째로 막는 폴더. guard는 셸 래퍼 자신이다 */
export const GUARD_DIRS = ['remote-tls', 'guard']
/** 쓰기만 막는 폴더 (대화·세션 기록) */
export const NO_WRITE_DIRS = ['sessions', 'chats', 'transcripts']

/** 없는 경로도 있는 데까지는 심볼릭 링크를 푼다 */
export function realPath(p: string): string {
  let head = p
  const tail: string[] = []
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(basename(head))
    head = dirname(head)
  }
  try {
    return join(realpathSync.native(head), ...tail)
  } catch {
    return p
  }
}

/** 지금 데이터 폴더와 기본 데이터 폴더. 시험용 폴더로 띄운 인스턴스의 에이전트도 사용자의 진짜 폴더는 건드리지 못한다 */
export function guardRoots(): string[] {
  const all = [DATA_DIR, HOME_DATA_DIR]
  return [...new Set(all.flatMap((d) => [d, realPath(d)]))]
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 브리지 소켓 (도구 서버만 붙는다) */
export const socketPattern = (root: string): string => `^${esc(root)}/run/bridge-[^/]*$`

/** 보호 파일의 경로 규칙 (정규식 글자). 파일 시스템이 대소문자를 가리지 않으므로 쓰는 쪽에서 i로 본다. sandbox-exec가 1023자 넘는 글자를 못 읽어 파일마다 나눈다 */
export function guardPatterns(root: string): string[] {
  const r = esc(root)
  return [...GUARD_NAMES.map((n) => `^${r}/${esc(n)}[^/]*$`), `^${r}/(${GUARD_DIRS.join('|')})(/|$)`, socketPattern(root)]
}

const RULES = guardRoots().flatMap(guardPatterns).map((p) => new RegExp(p, 'i'))
const NO_WRITE = guardRoots().map((r) => new RegExp(`^${esc(r)}/(${NO_WRITE_DIRS.join('|')})(/|$)`, 'i'))

export function isGuardFile(path: string, write = false): boolean {
  return [path, realPath(path)].some((p) => RULES.some((re) => re.test(p)) || (write && NO_WRITE.some((re) => re.test(p))))
}

/** Claude CLI 거부 규칙 ('//'는 절대 경로) */
export function guardDenyRules(): string[] {
  const files = [...GUARD_NAMES.map((n) => join(DATA_DIR, n)), ...GUARD_DIRS.map((d) => join(DATA_DIR, d, '**')), join(DATA_DIR, 'run', 'bridge-*')]
  return [...files.flatMap((f) => [`Read(/${f})`, `Edit(/${f})`]), ...NO_WRITE_DIRS.map((d) => `Edit(/${join(DATA_DIR, d, '**')})`)]
}
