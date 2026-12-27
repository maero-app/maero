import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { cn } from '../lib/cn'
import { GRAPH_MIN, GRAPH_RATIO_DEFAULT, clampGraphPx, graphMax, graphPx, keyResize, ratioFromPx } from '../lib/splitHeight'
import { tr } from '../lib/i18n'

/** 컨테이너 높이를 재서 그래프 영역 높이(px)를 돌려준다. 드래그 중에는 로컬 값, 놓으면 비율을 저장한다 */
export function useGraphSplit(ref: RefObject<HTMLElement | null>, ratio: number, save: (r: number) => void) {
  const [containerH, setContainerH] = useState(0)
  const [drag, setDrag] = useState<number | null>(null)
  // 저장 응답이 오기 전에도 다음 키 입력이 최신 높이에서 이어지도록 놓은 값을 잠시 들고 있는다
  const [settled, setSettled] = useState<number | null>(null)
  useEffect(() => setSettled(null), [ratio])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setContainerH(el.clientHeight))
    ro.observe(el)
    setContainerH(el.clientHeight)
    return () => ro.disconnect()
  }, [ref])
  const px = containerH > 0 ? (drag ?? settled ?? graphPx(ratio, containerH)) : undefined
  const commit = useCallback(
    (v: number) => {
      setSettled(clampGraphPx(v, containerH))
      save(ratioFromPx(v, containerH))
    },
    [save, containerH]
  )
  return { px, containerH, drag, setDrag, commit, reset: () => (setSettled(null), save(GRAPH_RATIO_DEFAULT)) }
}

type Split = ReturnType<typeof useGraphSplit>

/** 그래프와 채팅 사이 경계: 마우스·트랙패드 드래그, 더블클릭 기본값 복원, 포커스 후 방향키 조절 */
export function SplitHandle({ split }: { split: Split }) {
  const { px, containerH, setDrag, commit, reset } = split
  const start = useRef<{ y: number; h: number } | null>(null)
  const [active, setActive] = useState(false)
  if (px === undefined) return null
  const max = graphMax(containerH)
  const cur = Math.min(max, Math.max(GRAPH_MIN, px))
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    start.current = { y: e.clientY, h: px }
    setActive(true)
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return
    setDrag(Math.round(Math.min(max, Math.max(GRAPH_MIN, start.current.h + e.clientY - start.current.y))))
  }
  const end = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return
    const from = start.current.h
    const h = Math.min(max, Math.max(GRAPH_MIN, from + e.clientY - start.current.y))
    start.current = null
    setActive(false)
    setDrag(null)
    if (Math.abs(h - from) >= 1) commit(h)
  }
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const n = keyResize(e.key, px, containerH, e.shiftKey)
    if (n === null) return
    e.preventDefault()
    commit(n)
  }
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={tr('resizeSessionGraphUpAnd')}
      aria-valuemin={GRAPH_MIN}
      aria-valuemax={max}
      aria-valuenow={Math.round(cur)}
      tabIndex={0}
      title={tr('dragToResizeDoubleClick')}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={() => {
        if (start.current) {
          start.current = null
          setActive(false)
          setDrag(null)
        }
      }}
      onDoubleClick={reset}
      onKeyDown={onKey}
      className={cn(
        'group/split absolute inset-x-0 -bottom-1 z-10 h-2 cursor-row-resize touch-none select-none outline-none',
        'focus-visible:bg-accent-soft'
      )}
    >
      <div className={cn('absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 transition-colors', active ? 'bg-accent' : 'bg-line group-hover/split:bg-accent group-focus-visible/split:bg-accent')} />
      <div
        aria-hidden
        className={cn(
          'absolute top-1/2 left-1/2 h-1 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full transition-colors',
          active ? 'bg-accent' : 'bg-line-strong group-hover/split:bg-accent group-focus-visible/split:bg-accent'
        )}
      />
    </div>
  )
}
