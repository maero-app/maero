// 다른 맥에서 온 "허용"을 받아도 되는 승인인가. 받는 맥이 자기 카드를 보고 정한다: 보내는 쪽이 준 값은 쓰지 않는다.
// 위험한 것을 고르는 대신 안전하다고 확인되는 것만 통과시킨다. 모르는 도구, 잘린 글, 풀이가 필요한 명령은 모두 위험으로 본다.
import { isAbsolute, relative, resolve } from 'node:path'
import type { PermissionRequest } from '@shared/types'
import { realPath } from '../guard-files'
import { SECRET_PATH } from '../permission-policy'

/** 요약이 파일 경로 하나인 도구 */
const FILE_TOOLS = new Set(['Read', 'NotebookRead', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
/** 읽기만 하는 명령. 따옴표, 이어 붙이기, 변수, 되돌려 쓰기가 있으면 보지 않고 위험으로 본다 */
const LOOK = /^(pwd|ls|wc|head|tail|cat|git (status|log|diff|show))( |$)/
const PLAIN = /^[\w@%+=:,./ -]+$/
const WRITES = /^(-o|--output|--ext-diff|--textconv)/

/** 프로젝트 폴더 안의 보통 파일인가 (숨김, 비밀 이름, 밖을 가리키는 링크는 아니다) */
function inside(path: string, cwd: string): boolean {
  const at = relative(realPath(cwd), realPath(resolve(cwd, path)))
  return !isAbsolute(at) && !at.split('/').some((x) => x.startsWith('.')) && !SECRET_PATH.test(at)
}

/** cwd: 그 대화의 폴더. 모르면 위험하다 */
export function riskyForMac(p: PermissionRequest, cwd: string | undefined): boolean {
  const s = p.summary
  if (p.approval || !cwd || !s || s.endsWith('…') || /[\p{Cc}\p{Cf}]/u.test(s)) return true
  if (FILE_TOOLS.has(p.tool)) return s.startsWith('~') || s.startsWith('{') || !inside(s, cwd)
  if (p.tool !== 'Bash' || !PLAIN.test(s) || !LOOK.test(s)) return true
  const args = s.split(/ +/).slice(1)
  return args.some((a) => WRITES.test(a) || (!a.startsWith('-') && a !== '.' && !inside(a, cwd)) || (a.startsWith('-') && a.includes('/')))
}
