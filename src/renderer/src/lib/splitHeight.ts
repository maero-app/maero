/** 세션 그래프 영역 높이 계산(순수 함수). 저장 값은 컨테이너 높이에 대한 비율이라 창 크기가 바뀌어도 비율이 유지된다 */

export const GRAPH_RATIO_DEFAULT = 0.42
/** 그래프 최소 높이(px) */
export const GRAPH_MIN = 80
/** 그래프 아래(탭·대화·입력창)에 항상 남겨 둘 높이(px). 입력창이 가려지지 않게 한다 */
export const BELOW_MIN = 300
/** 키보드 한 번에 움직이는 높이(px). Shift를 누르면 큰 걸음 */
export const KEY_STEP = 16
export const KEY_STEP_BIG = 64

/** 그래프가 가질 수 있는 최대 높이. 컨테이너가 너무 작으면 최소 높이를 우선한다 */
export function graphMax(containerH: number): number {
  return Math.max(GRAPH_MIN, containerH - BELOW_MIN)
}

export function clampGraphPx(px: number, containerH: number): number {
  if (!isFinite(px)) return GRAPH_MIN
  return Math.round(Math.min(graphMax(containerH), Math.max(GRAPH_MIN, px)))
}

/** 저장된 비율로 지금 컨테이너에서의 높이(px)를 구한다. 잘못된 값은 기본 비율로 본다 */
export function graphPx(ratio: number, containerH: number): number {
  const r = typeof ratio === 'number' && isFinite(ratio) && ratio > 0 ? ratio : GRAPH_RATIO_DEFAULT
  return clampGraphPx(r * containerH, containerH)
}

/** 드래그로 정한 높이(px)를 저장할 비율로 바꾼다 (소수 셋째 자리) */
export function ratioFromPx(px: number, containerH: number): number {
  if (containerH <= 0) return GRAPH_RATIO_DEFAULT
  return Math.round((clampGraphPx(px, containerH) / containerH) * 1000) / 1000
}

/** 설정에 저장할 비율의 허용 범위 (main 검증과 같이 쓴다) */
export function sanitizeRatio(v: unknown): number | null {
  return typeof v === 'number' && isFinite(v) && v >= 0.05 && v <= 0.9 ? Math.round(v * 1000) / 1000 : null
}

/** 키보드 조작: 방향키·Home·End로 새 높이(px)를 구한다. 처리하지 않는 키는 null */
export function keyResize(key: string, curPx: number, containerH: number, big: boolean): number | null {
  const step = big ? KEY_STEP_BIG : KEY_STEP
  if (key === 'ArrowUp') return clampGraphPx(curPx - step, containerH)
  if (key === 'ArrowDown') return clampGraphPx(curPx + step, containerH)
  if (key === 'Home') return GRAPH_MIN
  if (key === 'End') return graphMax(containerH)
  return null
}
