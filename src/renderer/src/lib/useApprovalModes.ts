import { useEffect, useState } from 'react'
import type { ApprovalModeState } from '@shared/approval-mode'

/** 승인 모드와 "추가로 물어볼 일". 어디서 바꾸든 열린 화면이 함께 바뀐다. chatId를 주면 그 대화가 목록에 없을 때 다시 읽는다 (방금 연 대화) */
export function useApprovalModes(chatId?: string): ApprovalModeState | null {
  const [st, setSt] = useState<ApprovalModeState | null>(null)
  useEffect(() => {
    let live = true
    void window.api.permissions.modes().then((s) => live && setSt(s))
    const off = window.api.permissions.onModes((s) => live && setSt(s))
    return () => {
      live = false
      off()
    }
  }, [chatId])
  return st
}
