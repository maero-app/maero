/** 채팅 글씨 배율(순수 함수). 앱 전체 화면 확대(zoomFactor)와는 별개로 채팅 본문·도구 줄·입력창만 바꾼다 */

export const CHAT_SCALE_STEPS = [0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.2, 1.3, 1.4, 1.5] as const
export const CHAT_SCALE_MIN = CHAT_SCALE_STEPS[0]
export const CHAT_SCALE_MAX = CHAT_SCALE_STEPS[CHAT_SCALE_STEPS.length - 1]

/** 아무 값이나 받아 가장 가까운 단계로 맞춘다. 숫자가 아니면 100% */
export function snapScale(v: unknown): number {
  if (typeof v !== 'number' || !isFinite(v)) return 1
  let best: number = CHAT_SCALE_STEPS[0]
  for (const s of CHAT_SCALE_STEPS) if (Math.abs(s - v) < Math.abs(best - v)) best = s
  return best
}

/** 한 단계 키우기(+1) / 줄이기(-1). 끝에서는 그대로 */
export function stepScale(cur: number, dir: 1 | -1): number {
  const i = CHAT_SCALE_STEPS.indexOf(snapScale(cur) as (typeof CHAT_SCALE_STEPS)[number])
  return CHAT_SCALE_STEPS[Math.min(CHAT_SCALE_STEPS.length - 1, Math.max(0, i + dir))]
}

export const formatScale = (v: number) => `${Math.round(snapScale(v) * 100)}%`

/** 키 이벤트를 동작으로 바꾼다. 물리 키(code)로 본다: Option을 누르면 key가 바뀌고 한글 입력 상태에서도 code는 같다 */
export type ScaleAction = 'up' | 'down' | 'reset'
export function scaleActionFor(e: { code: string; metaKey: boolean; altKey: boolean; ctrlKey: boolean }): ScaleAction | null {
  if (!e.metaKey || !e.altKey || e.ctrlKey) return null
  if (e.code === 'Equal' || e.code === 'NumpadAdd') return 'up'
  if (e.code === 'Minus' || e.code === 'NumpadSubtract') return 'down'
  if (e.code === 'Digit0' || e.code === 'Numpad0') return 'reset'
  return null
}
