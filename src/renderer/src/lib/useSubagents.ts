import { useEffect, useState } from 'react'
import type { BackgroundCommandInfo, SubagentInfo } from '@shared/types'

/** 알림이 몰릴 때 다시 읽는 간격(ms) */
const RELOAD_MS = 200

/** 한 오케스트레이션(또는 채팅)의 서브에이전트와 백그라운드 명령. 바뀔 때마다 다시 읽되, 알림이 몰리면 모아서 읽는다 */
export function useSubagents(rootId: string): { list: SubagentInfo[]; commands: BackgroundCommandInfo[] } {
  const [state, setState] = useState<{ list: SubagentInfo[]; commands: BackgroundCommandInfo[] }>({ list: [], commands: [] })
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () =>
      void Promise.all([window.api.chat.subagents(rootId), window.api.chat.commands(rootId)]).then(
        ([list, commands]) => alive && setState({ list, commands }),
        () => {}
      )
    setState({ list: [], commands: [] })
    load()
    const off = window.api.chat.onSubagents((n) => {
      if (n.rootId !== rootId) return
      timer ??= setTimeout(() => {
        timer = undefined
        load()
      }, RELOAD_MS)
    })
    return () => {
      alive = false
      clearTimeout(timer)
      off()
    }
  }, [rootId])
  return state
}
