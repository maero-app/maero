import { useEffect, useState } from 'react'
import type { ChatLogSummary } from '@shared/types'
import type { ProjectInfo } from '@shared/projects'

// 저장된 채팅 목록. 왼쪽 목록과 Cmd+K가 함께 쓴다. 보는 화면이 하나라도 있을 때만 새로 읽고, 닫았다 열면 읽어 둔 것을 먼저 보인다
let list: ChatLogSummary[] | null = null
const listeners = new Set<(l: ChatLogSummary[] | null) => void>()
let timer: ReturnType<typeof setTimeout> | undefined
let off: (() => void) | undefined

const load = () =>
  void window.api.chatLogs.list().then(
    (l) => {
      list = l
      for (const f of listeners) f(l)
    },
    () => {}
  )

/** projects: 프로젝트를 추가하거나 빼면 대화가 속한 곳도 다시 받는다 */
export function useChatLogs(projects: ProjectInfo[]): ChatLogSummary[] | null {
  const [l, setL] = useState(list)
  useEffect(() => {
    // 답이 이어지는 동안 자주 바뀌므로 잠깐 모아서 한 번 읽는다
    off ??= window.api.chatLogs.onChanged(() => {
      clearTimeout(timer)
      timer = setTimeout(load, 250)
    })
    listeners.add(setL)
    setL(list)
    return () => {
      listeners.delete(setL)
      if (listeners.size) return
      off?.()
      off = undefined
      clearTimeout(timer)
    }
  }, [])
  useEffect(load, [projects])
  return l
}
