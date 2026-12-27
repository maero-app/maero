import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import { badSegs, inKeyDir, openRoots } from './file-roots'
import type { Projects } from './projects'

/** 등록 규칙(Projects.check)에, 등록해도 쓸 때 막히는 곳(숨김 폴더·홈 위·키 폴더)까지 미리 거른다 */
export function checkAddable(projects: Pick<Projects, 'check'>, raw: unknown): ReturnType<Projects['check']> {
  const text = typeof raw === 'string' ? raw.trim() : ''
  const path = text === '~' || text.startsWith('~/') ? join(homedir(), text.slice(1)) : text
  if (!path.startsWith('/')) return { ok: false, reason: '폴더의 절대 경로를 적어 주세요' }
  const c = projects.check(path)
  if (!c.ok) return c
  if (badSegs(c.path.slice(1))) return { ok: false, reason: '숨김 폴더나 그 안의 폴더는 프로젝트로 쓸 수 없습니다' }
  if (inKeyDir(c.path + sep) || !openRoots([c]).length) return { ok: false, reason: '비밀값이나 개인 정보가 있는 폴더는 프로젝트로 쓸 수 없습니다' }
  return c
}

/** 에이전트의 프로젝트 등록 (request_add_project 도구). 검사를 지나면 묻지 않고 등록한다 */
export function addProject(projects: Pick<Projects, 'check' | 'add'>, raw: unknown): { status: 'added' | 'refused'; name?: string; message: string } {
  const c = checkAddable(projects, raw)
  const r = c.ok ? projects.add(c.path) : c
  if (!c.ok || !r.ok) return { status: 'refused', message: `등록하지 않았습니다: ${r.ok ? '' : r.reason}. 같은 요청을 반복하지 말고 사용자에게 알리세요` }
  return { status: 'added', name: c.name, message: `프로젝트로 등록했습니다: ${c.name}` }
}
