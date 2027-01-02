import { useEffect, useState } from 'react'
import { Check, ChevronRight, CircleAlert, CircleDot, Copy, Maximize2, Minimize2, ShieldQuestion, Wrench } from 'lucide-react'
import { cn } from '../lib/cn'
import { isSubagentTool, shortToolName, summarizeTools, summaryText, toolSummary, type ToolItem } from '../lib/toolGroups'
import { IconButton } from '../ui/button'
import { StatusBadge } from '../ui/status'
import { tr, tw } from '../lib/i18n'

/** 이 대화에 승인을 기다리는 도구 권한 요청이 있는지. 승인 카드는 화면 오른쪽 아래 PermissionPrompts에 뜬다 */
export function usePermissionPending(chatId: string): boolean {
  const [ids, setIds] = useState<Set<string>>(new Set())
  useEffect(() => {
    let alive = true
    void window.api.permissions.pending().then((l) => alive && setIds((cur) => new Set([...cur, ...l.filter((r) => r.chatId === chatId).map((r) => r.id)])))
    const a = window.api.permissions.onRequest((r) => r.chatId === chatId && setIds((cur) => new Set(cur).add(r.id)))
    const b = window.api.permissions.onResolved((id) =>
      setIds((cur) => {
        if (!cur.has(id)) return cur
        const n = new Set(cur)
        n.delete(id)
        return n
      })
    )
    return () => {
      alive = false
      a()
      b()
    }
  }, [chatId])
  return ids.size > 0
}

function ToolBlock({ label, text, fullText }: { label: string; text: string; fullText?: string }) {
  const [copied, setCopied] = useState(false)
  const [wide, setWide] = useState(false)
  return (
    <div>
      <div className="mb-1 flex items-center gap-1 text-xs font-medium text-fg-faint">
        <span className="flex-1">{label}</span>
        <IconButton size="sm" icon={wide ? Minimize2 : Maximize2} label={wide ? tr('showLess') : tr('viewAll')} aria-pressed={wide} onClick={() => setWide((v) => !v)} />
        <IconButton
          size="sm"
          icon={copied ? Check : Copy}
          label={copied ? tr('copied') : tr('copy2', { label })}
          onClick={() => {
            void navigator.clipboard.writeText(fullText ?? text)
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
        />
      </div>
      <pre className={cn('overflow-auto rounded-md bg-app px-2.5 py-2 font-mono text-sm break-all whitespace-pre-wrap text-fg-muted', wide ? 'max-h-[70vh]' : 'max-h-64')}>{text}</pre>
    </div>
  )
}

/** 도구 한 건: 한 줄(도구 이름 + 명령 요약, 길면 말줄임), 누르면 입력·결과 전체 */
export function ToolCard({ item, defaultOpen = false }: { item: ToolItem; defaultOpen?: boolean }) {
  const [override, setOverride] = useState<boolean | null>(null)
  const sub = isSubagentTool(item.name)
  // 서브에이전트 호출은 그래프에 별도 노드가 있어 한 줄 항목으로만 보인다
  const open = !sub && (override ?? defaultOpen)
  const summary = toolSummary(item.input, 200)
  return (
    <div className={cn('rounded-md border', item.status === 'failed' ? 'border-danger/40' : 'border-line-subtle', open && 'bg-panel')}>
      <button
        aria-expanded={sub ? undefined : open}
        title={sub ? tr('seeSubagentsInTheSession', { summary }) : summary}
        className={cn('flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left', !sub && 'hover:bg-hover')}
        onClick={() => !sub && setOverride(!open)}
      >
        {sub ? <span className="size-3.5 shrink-0" /> : <ChevronRight size={14} strokeWidth={1.5} className={cn('shrink-0 text-fg-faint transition-transform duration-150', open && 'rotate-90')} />}
        <StatusBadge status={item.status === 'running' ? 'running' : item.status === 'failed' ? 'failed' : 'done'} label={false} className="[&_svg]:animate-none" />
        <span className="min-w-0 truncate font-mono text-sm text-fg">{shortToolName(item.name)}</span>
        <span className="min-w-0 shrink-[9999] truncate font-mono text-sm text-fg-faint">{summary}</span>
      </button>
      {open && (
        <div className="space-y-2 px-2 pt-1 pb-2">
          <ToolBlock label={tr('input')} text={item.input} />
          {item.output !== undefined && (
            <ToolBlock label={tr('result')} text={item.output.length > 6000 ? tr('truncated', { output: item.output.slice(0, 6000) }) : item.output} fullText={item.output} />
          )}
        </div>
      )}
    </div>
  )
}

interface GroupProps {
  id: string
  tools: ToolItem[]
  open: boolean
  onToggle(): void
  permissionPending: boolean
}

/** 연속된 도구 호출을 접은 한 덩어리: 요약 한 줄(개수·종류·실패), 실행 중이면 스피너와 현재 명령 한 줄, 승인 대기는 눈에 띄게 */
export function ToolGroup({ id, tools, open, onToggle, permissionPending }: GroupProps) {
  const s = summarizeTools(tools, permissionPending)
  const cur = s.current
  const body = `${id}:body`
  const summary = tw(summaryText({ ...s, failed: 0 }))
  return (
    <div className={cn('rounded-md border', s.waiting ? 'border-warning/60 bg-warning/10' : s.failed ? 'border-danger/40' : 'border-line-subtle', open && !s.waiting && 'bg-panel')}>
      <button
        aria-expanded={open}
        aria-controls={body}
        className="flex min-h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-hover"
        onClick={onToggle}
      >
        <ChevronRight size={14} strokeWidth={1.5} className={cn('shrink-0 text-fg-faint transition-transform duration-150', open && 'rotate-90')} />
        {s.running > 0 ? (
          <CircleDot size={14} strokeWidth={1.5} className="shrink-0 text-accent" aria-label={tr('running2')} />
        ) : s.failed > 0 ? (
          <CircleAlert size={14} strokeWidth={1.5} className="shrink-0 text-danger" aria-label={tr('someFailed')} />
        ) : (
          <Wrench size={14} strokeWidth={1.5} className="shrink-0 text-fg-faint" />
        )}
        {/* 창이 좁으면 현재 명령, 요약 순으로 줄인다. 실패와 승인 표시는 줄이지 않는다 */}
        <span className={cn('flex min-w-0 text-sm', s.failed > 0 ? 'text-fg' : 'text-fg-muted')} title={summary}>
          <span className="min-w-0 truncate">{summary}</span>
          {s.failed > 0 && <span className="shrink-0 font-medium whitespace-pre text-danger">{tr('failed', { failed: s.failed })}</span>}
        </span>
        {s.waiting && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-sm bg-warning/20 px-1.5 text-xs font-medium text-warning">
            <ShieldQuestion size={12} strokeWidth={1.5} />{tr('needsApproval')}
          </span>
        )}
        {cur && (
          <span className="min-w-0 shrink-[9999] truncate font-mono text-sm text-fg-faint" title={toolSummary(cur.input, 400)}>
            {shortToolName(cur.name)} {toolSummary(cur.input, 120)}
          </span>
        )}
      </button>
      {open && (
        <div id={body} className="space-y-1 border-t border-line-subtle p-1.5">
          {tools.map((t, i) => (
            <ToolCard key={t.toolId || i} item={t} />
          ))}
        </div>
      )}
    </div>
  )
}
