import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { isGuardFile, realPath } from './guard-files'

/** 지휘자가 정한 작업자 폴더를 링크와 ../를 푼 실제 경로로 바꾼다. 비었으면 지휘자의 폴더다. 묻지 않는다 */
export function workerCwd(raw: unknown, parentCwd: string): string {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return parentCwd
  const given = text === '~' || text.startsWith('~/') ? join(homedir(), text.slice(1)) : text
  const path = realPath(isAbsolute(given) ? given : join(realPath(parentCwd), given))
  let dir = false
  try {
    dir = statSync(path).isDirectory()
  } catch {
    /* 없는 폴더 */
  }
  // 없는 폴더를 그냥 넘기면 세션이 홈 폴더에서 열린다
  if (!dir) throw new Error(`작업 폴더가 없습니다: ${text.slice(0, 200)}`)
  if (isGuardFile(path, true)) throw new Error('승인·원격 접속 설정이 있는 폴더에서는 작업자를 열 수 없습니다')
  return path
}
