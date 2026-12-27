import { statSync } from 'node:fs'
import { isAbsolute, join, normalize } from 'node:path'
import { homedir } from 'node:os'
import { inKeyDir, relUnder } from './file-roots'
import { guardRoots, isGuardFile, realPath } from './guard-files'
import { isBroad, protectedPlace } from './read-guard'

/**
 * 사용자가 프로젝트 설정 화면에서 고른 "함께 쓰는 폴더"의 규칙. 저장은 projects.ts가 한다.
 * CLI에 작업 폴더로 알리고(--add-dir) 휴지통 도구가 받는다. 저장된 폴더도 쓸 때마다 다시 검사한다.
 */

/** 보호된 위치 (홈 기준). 이것을 담은 위 폴더도 신뢰할 수 없다. read-guard.ts의 PROTECTED와 같은 곳이다 */
const PROTECTED_HOME = [
  '.ssh', '.aws', '.azure', '.config/gcloud', '.gnupg', '.password-store', '.1password', '.config/op',
  '.netrc', '.npmrc', '.pypirc', '.git-credentials', '.docker', '.kube', '.terraform.d', '.config/gh', '.config/hub', '.cargo/credentials.toml', '.cache/huggingface',
  '.claude', '.codex', '.gemini', '.antigravity', '.grok', '.config/muse', '.local/share/muse', '.local/state/muse', 'Library'
]
/** 여러 사람·앱이 함께 쓰거나 시스템이 쓰는 곳 */
const SYSTEM = /^\/((usr|bin|sbin|System|Library|Applications|cores|dev|etc|nix)(\/.*)?|opt\/homebrew(\/.*)?|private\/(etc|tmp|var)|private\/etc\/.*|private\/var\/(?!folders\/).*|private\/var\/folders(\/[^/]+){0,3}|Users\/[^/]+|[^/]*)$/i
/** 화면에 그대로 보일 수 없는 글자 */
const HIDDEN_CHARS = /[\p{Cc}\p{Cf}\u2028\u2029]/u

const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** 신뢰할 수 없는 이유. null이면 신뢰할 수 있다. path는 링크를 모두 푼 실제 경로여야 한다 */
export function trustProblem(path: string): string | null {
  if (typeof path !== 'string' || !isAbsolute(path) || normalize(path) !== path) return '폴더를 골라 주세요'
  if (!isDir(path)) return '폴더가 없어졌습니다'
  if (realPath(path) !== path) return '다른 곳을 가리키게 바뀌었습니다'
  if (HIDDEN_CHARS.test(path)) return '이름에 보이지 않는 글자가 있습니다'
  if (isBroad(path) || SYSTEM.test(path)) return '너무 넓은 폴더라 신뢰할 수 없습니다'
  if (isGuardFile(path, true) || protectedPlace(path) || inKeyDir(join(path, 'x'))) return '비밀값이나 개인 정보가 있는 위치라 신뢰할 수 없습니다'
  const inner = [...guardRoots(), ...PROTECTED_HOME.map((p) => join(homedir(), p))]
  if (inner.some((p) => relUnder(path, p) !== null || relUnder(path, realPath(p)) !== null)) return '보호된 위치를 담은 폴더라 신뢰할 수 없습니다'
  return null
}
