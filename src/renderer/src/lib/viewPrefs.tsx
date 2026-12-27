import { createContext, useContext, type ReactNode } from 'react'
import type { AppSettings } from '@shared/types'
import { GRAPH_RATIO_DEFAULT } from './splitHeight'

/** 화면 표시 설정(채팅 글씨 배율·도구 표시 방식·자동 전달 표시·그래프 높이 비율). App이 settings에서 내려 준다 */
export interface ViewPrefs {
  chatScale: number
  toolDisplay: AppSettings['toolDisplay']
  /** 작업자 완료 자동 전달 메시지: 숨김(기본) 또는 작은 접힌 줄 */
  autoDeliveryDisplay: AppSettings['autoDeliveryDisplay']
  graphSplit: number
  /** 기다리는 메시지를 차례가 되면 자동으로 보낸다 */
  autoSendQueue: boolean
  update(patch: Partial<Pick<AppSettings, 'chatScale' | 'toolDisplay' | 'autoDeliveryDisplay' | 'graphSplit' | 'autoSendQueue'>>): void
}

const Ctx = createContext<ViewPrefs>({ chatScale: 1, toolDisplay: 'group', autoDeliveryDisplay: 'hidden', graphSplit: GRAPH_RATIO_DEFAULT, autoSendQueue: true, update: () => {} })

export function ViewPrefsProvider({ settings, update, children }: { settings: AppSettings; update: ViewPrefs['update']; children: ReactNode }) {
  const value: ViewPrefs = { chatScale: settings.chatScale ?? 1, toolDisplay: settings.toolDisplay ?? 'group', autoDeliveryDisplay: settings.autoDeliveryDisplay ?? 'hidden', graphSplit: settings.graphSplit ?? GRAPH_RATIO_DEFAULT, autoSendQueue: settings.autoSendQueue ?? true, update }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const useViewPrefs = () => useContext(Ctx)
