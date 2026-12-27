/** ps의 "pgid tpgid" 한 줄에서, 셸이 아닌 프로세스 그룹이 터미널 앞에 있으면 그 그룹 번호 */
export function foregroundGroup(line: string): number | null {
  const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line)
  if (!m || m[1] === m[2] || Number(m[2]) <= 0) return null
  return Number(m[2])
}
