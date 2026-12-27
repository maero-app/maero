import { useEffect, useState } from 'react'
import { Bot, ChevronDown, ChevronRight, LoaderCircle, Network, SquareTerminal } from 'lucide-react'
import type { ChatInfo } from '@shared/types'
import { activityLine, activitySummary, runningUnder } from '../lib/activity'
import { formatElapsed } from '../lib/subagentNodes'
import { useNow } from '../lib/useNow'
import { useSubagents } from '../lib/useSubagents'
import { cn } from '../lib/cn'
import { tr } from '../lib/i18n'

const ICON = { worker: Network, subagent: Bot, command: SquareTerminal }
const NONE: ChatInfo[] = []

/** 입력창 바로 위 한 줄: 이 대화와 그 작업자가 띄운 작업자·서브에이전트·백그라운드 명령 가운데 지금 도는 것. 메인이 답을 마쳐도 남은 일이 있으면 보인다 */
export default function ActivityBar({ info, workers = NONE }: { info: ChatInfo; workers?: ChatInfo[] }) {
  const { list, commands } = useSubagents(info.parentId ?? info.id)
  const [last, setLast] = useState<Record<string, string>>({})
  const [open, setOpen] = useState(false)
  const ids = workers.map((w) => w.id).join(' ')
  useEffect(() => {
    if (!ids) return
    const mine = new Set(ids.split(' '))
    return window.api.chat.onEvent((id, ev) => {
      const line = mine.has(id) ? activityLine(ev) : null
      if (line) setLast((cur) => (cur[id] === line ? cur : { ...cur, [id]: line }))
    })
  }, [ids])
  const items = runningUnder(info.id, { workers, subagents: list, commands }, last)
  const now = useNow(items.length ? 1000 : 0)
  if (!items.length) return null
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <section aria-label={tr('activityBar')} className="mx-auto mb-1.5 max-w-6xl rounded-md border border-line-subtle bg-elevated text-sm">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex h-8 w-full items-center gap-2 rounded-md px-3 text-left text-fg-muted hover:bg-hover hover:text-fg">
        <LoaderCircle size={14} strokeWidth={1.5} className={cn('shrink-0 text-accent', info.status !== 'running' && 'animate-spin')} aria-hidden />
        <span className="min-w-0 flex-1 truncate tabular-nums">{activitySummary(items, now)}</span>
        <Chevron size={16} strokeWidth={1.5} className="shrink-0 text-fg-faint" aria-hidden />
      </button>
      {open && (
        <ul className="max-h-[min(12rem,18vh)] overflow-y-auto border-t border-line-subtle px-3 py-1.5">
          {items.map((i) => {
            const Icon = ICON[i.kind]
            return (
              <li key={i.id} className="flex h-7 items-center gap-2">
                <Icon size={14} strokeWidth={1.5} className="shrink-0 text-fg-faint" aria-hidden />
                <span className="max-w-[45%] shrink-0 truncate text-fg" title={i.title}>{i.title}</span>
                <span className="min-w-0 flex-1 truncate text-fg-faint" title={i.last || undefined}>{i.last || (i.kind === 'command' ? '' : tr('noActivityYet'))}</span>
                {i.startedAt !== undefined && <span className="shrink-0 text-xs tabular-nums text-fg-faint">{formatElapsed(now - i.startedAt)}</span>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
