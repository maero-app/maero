import { useState, type DragEvent, type ReactNode } from 'react'
import { setDrag, useDrag, type DragItem } from '../lib/paneDrag'
import { dropIn, paneKeys, zoneAt, zoneRect, type Rect, type Zone } from '../lib/paneLayout'
import type { Panes } from '../lib/usePanes'
import { tr } from '../lib/i18n'

interface Props {
  panes: Panes
  /** 칸과 화면 밖에 둔 터미널 */
  children: ReactNode
  onDrop(item: DragItem, target: string | null, zone: Zone): void
}

/** 작업 영역: 칸을 배치에 맞춰 놓고, 대화를 끄는 동안 놓을 자리를 미리 보인다 */
export default function Workspace({ panes, children, onDrop }: Props) {
  const drag = useDrag()
  return (
    <section ref={panes.areaRef} data-workspace className="relative min-w-0 flex-1 overflow-hidden bg-line-subtle">
      {children}
      {drag && <DropLayer panes={panes} item={drag} onDrop={onDrop} />}
    </section>
  )
}

const LABEL = { left: 'dropLeft', right: 'dropRight', top: 'dropTop', bottom: 'dropBottom' } as const

interface Spot {
  target: string | null
  zone: Zone
  rect: Rect
}

/** 끄는 동안 작업 영역을 덮는 막. 터미널·입력창·그래프가 끌기를 가로채지 않게 한다 */
function DropLayer({ panes, item, onDrop }: { panes: Panes; item: DragItem; onDrop: Props['onDrop'] }) {
  const [spot, setSpot] = useState<Spot | null>(null)
  const key = item.key ?? ''
  const find = (e: DragEvent<HTMLDivElement>): Spot | null => {
    const at = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - at.left
    const y = e.clientY - at.top
    if (!panes.rects.size) return { target: null, zone: 'center', rect: panes.box }
    const hit = [...panes.rects].find(([, r]) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)
    if (!hit || hit[0] === key) return null
    const [target, r] = hit
    // 나눌 자리가 없으면 그 칸을 바꾼다: 미리 보기도 그렇게 보인다
    const { zone } = dropIn(panes.layout, key, target, zoneAt(r, x, y), panes.box, panes.folded)
    return { target, zone, rect: zoneRect(r, zone) }
  }
  const over = (e: DragEvent<HTMLDivElement>) => {
    const next = find(e)
    if (next) e.preventDefault()
    if (next) e.dataTransfer.dropEffect = 'move'
    if (next?.target !== spot?.target || next?.zone !== spot?.zone) setSpot(next)
  }
  const swap = !!spot?.target && paneKeys(panes.layout).includes(key)
  return (
    <div
      data-drop-layer
      className="absolute inset-0 z-20"
      onDragOver={over}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setSpot(null)}
      onDrop={(e) => {
        e.preventDefault()
        const at = find(e)
        setDrag(null)
        if (at) onDrop(item, at.target, at.zone)
      }}
      // 끄는 동안에는 마우스 이벤트가 오지 않는다: 왔으면 끝을 놓친 것이다
      onPointerMove={() => setDrag(null)}
    >
      {spot && (
        <div
          data-drop-zone={spot.zone}
          style={{ left: spot.rect.x + 4, top: spot.rect.y + 4, width: spot.rect.w - 8, height: spot.rect.h - 8 }}
          className="pointer-events-none absolute flex items-center justify-center rounded-lg border-2 border-accent bg-accent-soft p-2"
        >
          <span className="max-w-full truncate rounded-md bg-overlay px-3 py-1.5 text-base text-fg shadow-overlay">{tr(spot.zone !== 'center' ? LABEL[spot.zone] : swap ? 'dropSwap' : 'dropHere')}</span>
        </div>
      )}
    </div>
  )
}
