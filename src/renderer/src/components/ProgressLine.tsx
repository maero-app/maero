import { useLayoutEffect, type Ref } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { TurnActivity } from '@shared/types'
import { cn } from '../lib/cn'
import { progressLabel, progressText } from '../lib/progress'
import { useNow } from '../lib/useNow'

/** 턴이 도는 동안의 진행 줄: 움직이는 표시, 하는 일, 지난 시간. 초마다 이 줄만 다시 그린다. onResize: 아랫줄이 생기거나 없어졌다 */
export function ProgressLine({ activity, className, onResize, ref }: { activity: TurnActivity; className?: string; onResize?(): void; ref?: Ref<HTMLDivElement> }) {
  const p = progressText(activity, Math.max(useNow(1000), activity.startedAt))
  useLayoutEffect(() => onResize?.(), [!p.note, onResize])
  return (
    <div ref={ref} data-progress={activity.kind} className={cn('text-sm text-fg-muted', className)}>
      <div className="flex items-center gap-2">
        <LoaderCircle size={14} strokeWidth={1.5} className="shrink-0 animate-spin text-accent" aria-hidden />
        <span className={cn('font-medium text-accent', activity.kind === 'compacting' ? 'min-w-0 truncate' : 'shrink-0')}>{p.label}</span>
        {p.detail && <span className="min-w-0 truncate font-mono text-fg-faint">{p.detail}</span>}
        <span className="shrink-0 tabular-nums">{p.time}</span>
      </div>
      {p.note && <div className="pl-[22px] text-fg-faint tabular-nums">{p.note}</div>}
    </div>
  )
}

/** 화면 읽기 프로그램에는 하는 일이 바뀔 때만 알린다 (초는 읽지 않는다) */
export const ProgressStatus = ({ activity }: { activity?: TurnActivity }) => (
  <span role="status" className="sr-only">
    {activity && progressLabel(activity)}
  </span>
)
