import { useSyncExternalStore } from 'react'

/** 지휘자마다 고른 작업자 탭 (없으면 메인 대화). 칸을 바꿨다 돌아오거나 맥 알림으로 와도 그 탭이 열린다 */
const picked = new Map<string, string>()
const subs = new Set<() => void>()

export function pickWorkerTab(rootId: string, workerId: string | null): void {
  if (workerId) picked.set(rootId, workerId)
  else picked.delete(rootId)
  for (const s of subs) s()
}

export const useWorkerTab = (rootId: string): string | null => useSyncExternalStore((cb) => (subs.add(cb), () => subs.delete(cb)), () => picked.get(rootId) ?? null)
