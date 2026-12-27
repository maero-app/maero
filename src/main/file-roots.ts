// 결과물 카드(remote/artifacts.ts)와 생성 이미지(gen-images.ts)가 함께 쓰는 허용 폴더 규칙.
// 기본 작업 폴더 말고는 등록된 프로젝트 폴더만 연다. 목록은 쓸 때마다 다시 읽으므로 추가·빼기가 바로 반영된다.
import { existsSync, lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, normalize, relative, sep } from 'node:path'
import { realPath } from './guard-files'
import { KEY_DIR, SECRET_NAME, protectedPlace } from './read-guard'

export interface ProjectRoot {
  name: string
  path: string
}

const SECRET_WORD = /(?:^|[-_.\s])(?:secrets?|credentials?|passwords?|passwd|private[-_]?key|service[-_]?account)(?:[-_.\s]|$)/i

export const isSecretName = (name: string): boolean => SECRET_NAME.test(name) || SECRET_WORD.test(name.replace(/\.[^.]+$/, ''))

/** 키를 모아 두는 폴더 안인가. 안의 파일은 이름·확장자가 평범해도(README.md 등) 주지 않는다 */
export const inKeyDir = (path: string): boolean => path.split(sep).slice(0, -1).some((s) => KEY_DIR.test(s))

/** 상대 경로 조각 중 숨김(.으로 시작)·비어 있음·..이 있으면 거부 */
export const badSegs = (rel: string): boolean => rel.split(sep).some((s) => !s || s.startsWith('.'))

/** dir 아래면 상대 경로(자기 자신은 ''), 밖이면 null */
export function relUnder(dir: string, path: string): string | null {
  const r = relative(dir, path)
  return r === '..' || r.startsWith('..' + sep) || isAbsolute(r) ? null : r
}

/**
 * 지금 등록된 프로젝트 중 파일을 내줘도 되는 폴더. 등록할 때(projects.ts add)의 검사를 쓸 때도 다시 한다:
 * 등록 뒤 링크로 바뀐 폴더, 숨김 폴더 안, 홈이나 그 위, 비밀값·개인 정보가 있는 곳은 뺀다.
 */
export function openRoots(list: readonly ProjectRoot[], home = homedir()): ProjectRoot[] {
  const h = realPath(home)
  return list.filter(({ path }) => {
    if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0') || normalize(path) !== path) return false
    if (path === sep || badSegs(path.slice(1)) || realPath(path) !== path) return false
    return relUnder(path, h) === null && !protectedPlace(path)
  })
}

/** 가리키는 곳이 없는 링크가 경로에 있는가. 그 링크로 쓰면 링크가 가리키는 자리에 파일이 생기는데 실제 위치를 미리 알 수 없다 */
export function deadLink(path: string): boolean {
  for (let p = path; dirname(p) !== p; p = dirname(p)) {
    if (!existsSync(p) && lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) return true
  }
  return false
}
