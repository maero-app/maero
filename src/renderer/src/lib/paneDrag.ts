import { useSyncExternalStore, type DragEvent } from 'react'

/** 끌고 있는 대화: 목록의 줄이나 칸 머리 */
export interface DragItem {
  /** 이미 열려 있는 대화·터미널이면 그 열쇠 */
  key?: string
  title: string
  /** 놓았을 때 연다. 열지 못하면 null */
  open(): Promise<string | null>
}

let item: DragItem | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const subs = new Set<() => void>()

export function setDrag(next: DragItem | null): void {
  clearTimeout(timer)
  if (item === next) return
  item = next
  for (const s of subs) s()
}

export const useDrag = (): DragItem | null => useSyncExternalStore((cb) => (subs.add(cb), () => subs.delete(cb)), () => item)

/** 끌 수 있는 요소에 붙인다 */
export const dragProps = (next: DragItem) => ({
  draggable: true,
  onDragStart: (e: DragEvent) => {
    // 글로 떨어지지 않게 이 앱만 아는 형식으로 둔다
    e.dataTransfer.setData('application/x-maero-pane', next.title)
    e.dataTransfer.effectAllowed = 'move'
    // 끌기가 시작되는 중에 화면을 바꾸면 Chromium이 끌기를 취소한다
    clearTimeout(timer)
    timer = setTimeout(() => setDrag(next))
  },
  onDragEnd: () => setDrag(null)
})
