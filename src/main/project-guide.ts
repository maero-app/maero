import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

/** 파일 하나와 전체의 글자 수 상한 */
const FILE_MAX = 20_000
const TOTAL_MAX = 40_000

/**
 * 프로젝트 지침(CLAUDE.md). Claude CLI는 작업 폴더와 그 위 폴더의 것을 스스로 읽지만 Codex와 Gemini는 읽지 않는다.
 * Claude로 하던 대화를 다른 AI로 바꿔도 같은 지침이 적용되게, 홈 아래(홈 자신은 빼고)의 것을 위에서부터 이어 붙인다.
 * 사용자 전역 파일(~/.claude/CLAUDE.md)은 Claude의 설정 폴더라 넣지 않는다.
 */
export function projectGuide(cwd: string, home = homedir()): string {
  const files: string[] = []
  for (let d = resolve(cwd); d !== home && d !== dirname(d); d = dirname(d)) files.unshift(join(d, 'CLAUDE.md'))
  let left = TOTAL_MAX
  const parts: string[] = []
  // 상한에 걸리면 작업 폴더에 가까운 것을 남긴다
  for (const f of files.reverse()) {
    if (!existsSync(f)) continue
    let text = ''
    try {
      text = readFileSync(f, 'utf8').trim()
    } catch {
      continue // 읽지 못하는 파일은 Claude에서도 적용되지 않는다
    }
    if (!text) continue
    const max = Math.min(FILE_MAX, left)
    const cut = text.length > max
    parts.unshift(`## ${f}\n${text.slice(0, max)}${cut ? `\n(줄임: 나머지는 이 파일에서 읽는다)` : ''}`)
    left -= Math.min(text.length, max)
    if (left <= 0) break
  }
  return parts.length ? `# 프로젝트 지침 (CLAUDE.md)\n이 폴더에서 일할 때 지켜야 하는 지침이다. 뒤에 있는 것일수록 작업 폴더에 가깝다. 글 안의 @경로는 그 파일도 읽으라는 뜻이다.\n\n${parts.join('\n\n')}` : ''
}
