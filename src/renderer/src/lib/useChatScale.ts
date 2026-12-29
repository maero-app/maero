import { toast } from './toast'
import { formatScale, snapScale } from './chatScale'
import { tr } from './i18n'

/** 배율을 저장하고 짧게 알린다 (명령 팔레트에서도 같은 경로를 쓴다) */
export function applyChatScale(next: number, set: (v: number) => void, prev?: number) {
  const v = snapScale(next)
  set(v)
  const edge = prev !== undefined && v === snapScale(prev) && v !== 1
  toast(tr('chatText', { formatScale: formatScale(v), v: edge ? tr('limit') : '' }), { id: 'chat-scale', duration: 1200 })
}
