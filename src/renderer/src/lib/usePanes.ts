import { useCallback, useMemo, useRef, useState } from 'react'
import { expandedKeys, fold, unfold } from './paneCollapse'
import { currentPane, touchPane } from './paneFocus'
import { dropIn, fitLayout, layoutRects, paneKeys, removePanes, showIn, type PaneNode, type Rect, type Zone } from './paneLayout'

interface State {
  layout: PaneNode | null
  /** 접어 둔 칸. 내용은 그대로 살아 있다 */
  folded: string[]
  /** 본 순서. 보던 칸이 닫히거나 접히면 그 전에 보던 펼친 칸이 된다 */
  log: string[]
}

const NONE: Rect = { x: 0, y: 0, w: 0, h: 0 }

/** 작업 영역의 칸: 무엇이 어디에 보이는가. 대화를 열고 끝내는 일은 하지 않는다 (칸에서 빠져도 메인에서 계속 돈다) */
export function usePanes() {
  const [state, setState] = useState<State>({ layout: null, folded: [], log: [] })
  // 대화를 여는 동안(비동기) 바뀐 배치도 바로 보도록 최신 값을 따로 둔다
  const now = useRef(state)
  const update = useCallback((f: (s: State) => State) => {
    now.current = f(now.current)
    setState(now.current)
  }, [])

  const [box, setBox] = useState(NONE)
  const boxNow = useRef(NONE)
  /** 작업 영역 요소에 붙인다: 크기를 잰다 */
  const areaRef = useCallback((el: HTMLElement | null) => {
    if (!el) return
    const measure = () => {
      const next = { x: 0, y: 0, w: el.clientWidth, h: el.clientHeight }
      if (next.w === boxNow.current.w && next.h === boxNow.current.h) return
      boxNow.current = next
      setBox(next)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    return () => ro.disconnect()
  }, [])

  const { layout, folded, log } = state
  const focusKey = currentPane(log, expandedKeys(paneKeys(layout), folded))
  /** 지금 폭에 들어가는 칸들 */
  const shown = useMemo(() => fitLayout(layout, box, folded, log), [layout, box, folded, log])
  const rects = useMemo(() => layoutRects(shown, box, folded), [shown, box, folded])

  const actions = useMemo(() => {
    const slot = (s: State) => currentPane(s.log, expandedKeys(paneKeys(s.layout), s.folded)) ?? expandedKeys(paneKeys(s.layout), s.folded)[0] ?? null
    /** 배치에서 빠진 칸의 접힘은 잊는다: 다시 열면 펼쳐진 채 나온다 */
    const put = (s: State, next: PaneNode | null, key?: string): State => {
      const keys = paneKeys(next)
      return { layout: next, folded: s.folded.filter((k) => k !== key && keys.includes(k)), log: key ? touchPane(s.log, key) : s.log }
    }
    const drop = (key: string, target: string | null, zone: Zone): Zone => {
      const s = now.current
      const r = dropIn(s.layout, key, target, zone, boxNow.current, s.folded)
      update(() => put(s, r.layout, key))
      return r.zone
    }
    return {
      focus: (key: string) => update((s) => (s.log[s.log.length - 1] === key ? s : { ...s, log: touchPane(s.log, key) })),
      /** 그 대화를 보인다. 이미 보이면 그 칸으로 가고, 아니면 보고 있는 칸의 내용을 바꾼다 */
      show: (key: string) => update((s) => put(s, showIn(s.layout, key, slot(s)), key)),
      drop,
      /** 보고 있는 칸 옆에 나누어 연다. 나눌 자리가 없어 그 칸을 바꿨으면 false */
      beside: (key: string): boolean => {
        const s = now.current
        if (paneKeys(s.layout).includes(key) || !s.layout) {
          update(() => put(s, showIn(s.layout, key, slot(s)), key))
          return true
        }
        return drop(key, slot(s) ?? paneKeys(s.layout)[0], 'right') !== 'center'
      },
      /** 화면에서만 치운다 */
      remove: (keys: string[]) => update((s) => (paneKeys(s.layout).some((k) => keys.includes(k)) ? put(s, removePanes(s.layout, keys)) : s)),
      fold: (key: string) => update((s) => ({ ...s, folded: fold(s.folded, key) })),
      unfold: (key: string) => update((s) => ({ ...s, folded: unfold(s.folded, key), log: touchPane(s.log, key) })),
      unfoldAll: () => update((s) => ({ ...s, folded: [] })),
      /** 저장한 배치로 되돌린다. 그사이 연 대화(알림을 눌렀다)가 있으면 그것을 보고 있는 칸에 보인다 */
      restore: (r: { layout: PaneNode | null; folded: string[]; focus: string | null }) =>
        update((s) => {
          const base = { layout: r.layout, folded: r.folded, log: r.focus ? [r.focus] : [] }
          const opened = s.layout ? s.log[s.log.length - 1] : undefined
          return opened ? put(base, showIn(base.layout, opened, slot(base)), opened) : base
        })
    }
  }, [update])

  return { layout, folded, focusKey, box, rects, areaRef, ...actions }
}

export type Panes = ReturnType<typeof usePanes>
