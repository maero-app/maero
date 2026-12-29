import type { ResourcePartKind } from '@shared/resource'

/** 마에로가 띄운 도우미 프로세스의 쓰임새 (맥 자원 보기가 몫을 나눌 때 쓴다). 끝나면 스스로 지워진다 */
const tags = new Map<number, ResourcePartKind>()

export function tagProc(p: { pid?: number; once?(ev: 'exit', cb: () => void): unknown }, kind: ResourcePartKind): void {
  const pid = p.pid
  if (!pid) return
  tags.set(pid, kind)
  p.once?.('exit', () => tags.delete(pid))
}
export const untagProc = (pid: number): void => void tags.delete(pid)
export const procTags = (): ReadonlyMap<number, ResourcePartKind> => tags
