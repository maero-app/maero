/** 음성 대화를 쓸 수 있는지와 음성 모델 상태 (렌더러 전용). 내려받기는 main이 하고 여기서는 보여 주기만 한다 */
import { useSyncExternalStore } from 'react'
import { VOICE_POLICY } from '@shared/voice'
import type { VoiceChatInfo, VoiceModelErrorCode, VoiceSupport } from '@shared/types'
import { tr } from './i18n'

let info: VoiceChatInfo | null = null
const listeners = new Set<() => void>()
const set = (next: VoiceChatInfo) => {
  info = next
  listeners.forEach((l) => l())
}

/** 앱을 켤 때 한 번 읽고 진행 알림을 받는다. 구독을 끊는 함수를 돌려준다 */
export function watchVoiceChat(): () => void {
  void window.api.voiceChat.info().then(set, () => {})
  return window.api.voiceChat.onModel((model) => info && set({ ...info, model }))
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const getVoiceChat = () => info
export const useVoiceChat = () => useSyncExternalStore(subscribe, getVoiceChat)

/** 이 Mac에서 쓸 수 없는 이유. 쓸 수 있으면 null */
export function voiceBlocked(support: VoiceSupport | undefined): string | null {
  if (support === 'macos') return tr('voiceNeedsMacos', { min: VOICE_POLICY.minMacOS })
  if (support === 'device') return tr('voiceNoSpeech')
  if (support === 'helper') return tr('voiceNoHelper')
  return null
}

/** 내려받기가 실패한 이유를 사용자가 할 수 있는 말로 */
export function modelErrorText(code: VoiceModelErrorCode): string {
  if (code === 'disk') return tr('voiceModelDisk')
  if (code === 'hash' || code === 'archive') return tr('voiceModelBroken')
  return tr('voiceModelNetwork')
}
/** 받은 파일이 깨졌으면 처음부터 다시 받는다 */
export const needsFresh = (code: VoiceModelErrorCode | undefined) => code === 'hash' || code === 'archive'
