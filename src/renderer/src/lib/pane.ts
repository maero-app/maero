import { createContext, useContext } from 'react'

/** 칸 머리와 그 안의 내용이 알아야 하는, 자기 칸의 일 */
export interface PaneSlot {
  /** 배치의 열쇠 (작업자 탭을 보고 있어도 최상위 대화의 id) */
  id: string
  /** 폭이 좁아 덜 중요한 것을 더 보기 메뉴로 넣는가 */
  compact: boolean
  /** 칸이 여럿일 때 지금 보고 있는 칸인가 */
  current: boolean
  title: string
  fold(): void
  /** 화면에서만 치운다 */
  close(): void
}

export const PaneContext = createContext<PaneSlot | null>(null)
export const usePane = (): PaneSlot | null => useContext(PaneContext)

/** 이보다 좁으면 머리의 덜 중요한 아이콘은 더 보기 메뉴로, 상태는 아이콘만 */
export const COMPACT_W = 600
