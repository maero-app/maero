import { useCallback, useSyncExternalStore } from 'react'
import type { ChatInfo, TurnActivity } from '@shared/types'
import { activityOf } from './progress'

/** 앱이 받아 둔 대화 정보보다 새로운 활동 (대화창을 닫았다 열어도 이어진다). 대화 정보가 새로 오면 그쪽이 최신이다 */
const latest = new Map<string, TurnActivity | null>()
if (typeof window !== 'undefined' && window.api) {
  window.api.chat.onActivity((id, a) => latest.set(id, a))
  window.api.chat.onInfo((i) => latest.delete(i.id))
}

/** 이 대화가 지금 하는 일. 바뀔 때만 다시 그린다 (초는 ProgressLine이 센다) */
export function useActivity(info: ChatInfo): TurnActivity | undefined {
  const { id } = info
  const now = useSyncExternalStore(
    useCallback((cb: () => void) => window.api.chat.onActivity((x) => x === id && cb()), [id]),
    () => latest.get(id)
  )
  return now === undefined ? activityOf(info) : now ?? undefined
}
