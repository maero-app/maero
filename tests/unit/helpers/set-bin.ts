/** 에이전트 CLI를 가짜로 바꾼다 (paths.ts의 MAERO_<이름>_BIN). 돌려준 함수를 부르면 처음으로 되돌린다 */
export function setBin(bins: Partial<Record<'claude' | 'codex' | 'gemini' | 'agy', string>>): () => void {
  const undo = Object.entries(bins).map(([n, path]) => {
    const key = `MAERO_${n.toUpperCase()}_BIN`
    const was = process.env[key]
    process.env[key] = path
    return () => {
      if (was === undefined) delete process.env[key]
      else process.env[key] = was
    }
  })
  return () => undo.forEach((f) => f())
}
