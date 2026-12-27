import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { Bot, ChevronDown, ChevronUp, Moon, SquareTerminal, X } from 'lucide-react'
import { cn } from '../lib/cn'
import { elapsedOf, formatElapsed, type GraphSub } from '../lib/subagentNodes'
import { useNow } from '../lib/useNow'
import { StatusBadge, STATUS_VAR } from '../ui/status'
import { tr, locale } from '../lib/i18n'

export type SubagentNodeData = { sub: GraphSub; selected: boolean }

/** 서브에이전트 노드: 점선 테두리(작업자 노드와 구분), 상태 색, 제목·종류·경과·마지막 활동 */
export function SubagentNode({ data }: NodeProps<Node<SubagentNodeData>>) {
  const { sub, selected } = data
  const running = sub.status === 'running'
  const now = useNow(running ? 1000 : 0)
  const Icon = sub.command ? SquareTerminal : Bot
  return (
    <div
      className={cn('w-44 rounded-lg border border-dashed bg-elevated px-2.5 py-1.5 text-left', running && 'animate-pop', selected && 'ring-2 ring-accent/50', !running && 'opacity-80')}
      style={{ borderColor: STATUS_VAR[sub.status] }}
    >
      <Handle type="target" position={Position.Top} className="opacity-0" />
      <Handle id="side" type="target" position={Position.Left} className="opacity-0" />
      <div className="flex items-center gap-1.5 text-xs">
        <Icon size={14} strokeWidth={1.5} className="shrink-0 text-fg-muted" />
        <span className="truncate font-semibold">{sub.title}</span>
      </div>
      <div className="mt-0.5 flex items-center gap-1.5 text-xs text-fg-faint">
        <span className="truncate">{sub.kind}</span>
        {sub.background && !sub.command && <Moon size={12} strokeWidth={1.5} className="shrink-0" aria-label={tr('background')} />}
        <StatusBadge status={sub.status} className="ml-auto" />
      </div>
      <div className="mt-0.5 truncate text-xs text-fg-muted">
        {sub.command ? formatElapsed(elapsedOf(sub, now)) : tr('formatElapsedToolCountVText', { formatElapsed: formatElapsed(elapsedOf(sub, now)), toolCount: sub.toolCount, v: sub.lastActivity && running ? ` · ${sub.lastActivity}` : '' })}
      </div>
      <Handle type="source" position={Position.Bottom} className="opacity-0" />
    </div>
  )
}

export type SubagentMoreData = { hidden: number; expanded: boolean }

/** 한 소유자 아래 서브에이전트가 많을 때 접기/펼치기 노드 (클릭은 SessionGraph가 처리) */
export function SubagentMoreNode({ data }: NodeProps<Node<SubagentMoreData>>) {
  return (
    <div className="flex w-44 items-center gap-1.5 rounded-lg border border-dashed border-line-strong bg-panel px-2.5 py-1.5 text-xs text-fg-muted">
      <Handle type="target" position={Position.Top} className="opacity-0" />
      {data.expanded ? <ChevronUp size={14} strokeWidth={1.5} /> : <ChevronDown size={14} strokeWidth={1.5} />}
      {data.expanded ? tr('collapseSubagents') : tr('more3', { hidden: data.hidden })}
    </div>
  )
}

/** 서브에이전트 요약을 읽기 전용으로 보여 주는 패널 */
export function SubagentPanel({ sub, onClose }: { sub: GraphSub; onClose(): void }) {
  const now = useNow(sub.status === 'running' ? 1000 : 0)
  const Icon = sub.command ? SquareTerminal : Bot
  const rows: [string, string][] = [
    [tr('type'), `${sub.kind}${sub.background && !sub.command ? tr('background2') : ''}`],
    [tr('started'), new Date(sub.startedAt).toLocaleTimeString(locale())],
    [tr('elapsed'), formatElapsed(elapsedOf(sub, now))],
    ...(sub.command ? [] : [[tr('toolCalls'), tr('toolCountText', { toolCount: sub.toolCount })] as [string, string]])
  ]
  return (
    <div role="dialog" aria-label={sub.command ? sub.title : tr('subagentSummary')} className="absolute right-2 top-9 z-40 max-h-[80%] w-80 overflow-y-auto rounded-lg bg-overlay p-3 shadow-overlay">
      <div className="flex items-center gap-1.5">
        <Icon size={16} strokeWidth={1.5} className="shrink-0 text-fg-muted" />
        <span className="min-w-0 flex-1 truncate text-base font-semibold">{sub.title}</span>
        <StatusBadge status={sub.status} className="text-xs" />
        <button onClick={onClose} aria-label={tr('close')} className="rounded-sm p-0.5 text-fg-faint hover:bg-hover hover:text-fg">
          <X size={16} strokeWidth={1.5} />
        </button>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-fg-faint">{k}</dt>
            <dd className="text-fg-muted">{v}</dd>
          </div>
        ))}
      </dl>
      {sub.lastActivity && sub.status === 'running' && <Section label={tr('lastActivity')} text={sub.lastActivity} />}
      {!sub.command && <Section label={tr('promptBeginning')} text={sub.prompt || tr('none2')} />}
      {!sub.command && <Section label={tr('resultSummary')} text={sub.result || (sub.status === 'running' ? tr('running6') : tr('none2'))} />}
    </div>
  )
}

function Section({ label, text }: { label: string; text: string }) {
  return (
    <div className="mt-2">
      <div className="text-xs text-fg-faint">{label}</div>
      <div className="mt-0.5 whitespace-pre-wrap break-words text-xs text-fg-muted">{text}</div>
    </div>
  )
}
