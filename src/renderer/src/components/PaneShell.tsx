import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ShieldAlert, UnfoldHorizontal } from 'lucide-react'
import type { ChatInfo, SpawnResult } from '@shared/types'
import { cn } from '../lib/cn'
import { PaneContext, type PaneSlot } from '../lib/pane'
import { paneBusy, stripStatus } from '../lib/paneCollapse'
import { paneFocusProps } from '../lib/paneFocus'
import type { Rect } from '../lib/paneLayout'
import { approvalsOf, usePendingPerms } from '../lib/pendingPerms'
import { useSubagents } from '../lib/useSubagents'
import { AgentMark, STATUS_LABEL, StatusBadge, terminalTitle, type AgentId, type Status } from '../ui/status'
import { tr } from '../lib/i18n'

interface ShellProps {
  /** 작업 영역 안의 자리. null이면 화면 밖에 두고 내용만 살려 둔다 (터미널) */
  rect: Rect | null
  folded: boolean
  slot: PaneSlot
  onFocus(): void
  /** 접었을 때 보일 줄 */
  strip: ReactNode
  children: ReactNode
}

/**
 * 칸 하나를 배치가 정한 자리에 놓고, 접고 편다. 접어도 내용을 내리지 않는다: 쓰던 글·스크롤·터미널 화면이 그대로 남도록
 * 접기 직전 크기를 지킨 채 줄 바깥으로 밀어 두고, inert로 포커스와 보조 기술에서 뺀다.
 */
export default function PaneShell({ rect, folded, slot, onFocus, strip, children }: ShellProps) {
  const box = useRef<HTMLDivElement>(null)
  const last = useRef({ width: 480, height: 600 })
  if (rect && !folded) last.current = { width: rect.w, height: rect.h }
  // 누른 버튼이 사라지므로 키보드 포커스를 짝이 되는 버튼으로 옮긴다. 다른 곳에 포커스가 있으면 둔다 (펼친 터미널은 이미 스스로 포커스를 받았다)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) return void (first.current = false)
    const at = document.activeElement
    if (at && at !== document.body && !(folded && box.current?.contains(at))) return
    box.current?.querySelector<HTMLElement>(folded ? '[data-pane-strip]' : '[data-pane-fold]')?.focus()
  }, [folded])
  return (
    <div ref={box} data-pane={slot.id} style={rect ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h } : undefined} className={rect ? 'absolute overflow-clip bg-panel' : 'hidden'}>
      {folded ? strip : null}
      <div inert={folded} style={folded ? last.current : undefined} className={folded ? 'absolute top-0 left-full flex' : 'flex h-full'} {...paneFocusProps(onFocus)}>
        <PaneContext value={slot}>{children}</PaneContext>
      </div>
    </div>
  )
}

/** flat: 위아래로 나눈 칸을 접은 가로줄 */
function Strip({ agent, title, status, approvals = 0, flat, onOpen }: { agent: AgentId; title: string; status: Status | null; approvals?: number; flat: boolean; onOpen(): void }) {
  const label = [tr('unfoldPane', { title }), approvals > 0 && tr('foldedApprovals', { n: approvals }), status && STATUS_LABEL[status]].filter(Boolean).join(', ')
  return (
    // 접으면 바로 포커스를 받는다: Tip은 포커스에도 떠서 옆 칸의 버튼을 가리므로 title을 쓴다
    <button type="button" data-pane-strip title={label} aria-label={label} aria-expanded={false} onClick={onOpen} className={cn('absolute inset-0 flex items-center gap-2.5 text-fg-muted hover:bg-hover hover:text-fg', flat ? 'px-3' : 'flex-col py-2')}>
      <UnfoldHorizontal size={16} strokeWidth={1.5} className={cn('shrink-0', flat && 'rotate-90')} aria-hidden />
      <AgentMark agent={agent} />
      {approvals > 0 && (
        <span className={cn('inline-flex shrink-0 items-center text-xs text-warning', flat ? 'gap-1' : 'flex-col')}>
          <ShieldAlert size={16} strokeWidth={1.5} aria-hidden />
          {approvals}
        </span>
      )}
      {status && <StatusBadge status={status} label={false} />}
      <span className={cn('truncate text-sm', flat ? 'min-w-0' : 'min-h-0 [writing-mode:vertical-rl]')}>{title}</span>
    </button>
  )
}

/** 접은 대화(오케스트레이션·채팅)의 줄. 펼치면 내려가므로 끝남 표시도 함께 지워진다 */
export function ChatStrip({ info, all, flat, onOpen }: { info: ChatInfo; all: ChatInfo[]; flat: boolean; onOpen(): void }) {
  const { list, commands } = useSubagents(info.id)
  const { reqs } = usePendingPerms()
  const workers = all.filter((c) => c.parentId === info.id)
  const busy = paneBusy(info, { workers, subagents: list, commands })
  const [ran, setRan] = useState(busy)
  useEffect(() => {
    if (busy) setRan(true)
  }, [busy])
  return <Strip agent={info.agent} title={info.title} status={stripStatus(info.status, busy, ran)} approvals={approvalsOf(info.id, all, reqs)} flat={flat} onOpen={onOpen} />
}

/** 접은 상대 맥 대화의 줄 */
export function MacStrip({ mac, info, approvals, flat, onOpen }: { mac: string; info?: ChatInfo; approvals: number; flat: boolean; onOpen(): void }) {
  return <Strip agent={info?.agent ?? 'shell'} title={info ? `${mac} · ${info.title}` : mac} status={info && info.status !== 'idle' ? info.status : null} approvals={approvals} flat={flat} onOpen={onOpen} />
}

/** 접은 상대 맥 터미널·파일의 줄 */
export function MacToolStrip({ agent, title, flat, onOpen }: { agent: AgentId; title: string; flat: boolean; onOpen(): void }) {
  return <Strip agent={agent} title={title} status={null} flat={flat} onOpen={onOpen} />
}

/** 접은 터미널의 줄. 안에서 무엇이 도는지는 알 수 없으므로 끝난 것만 알린다 */
export function TerminalStrip({ session, exit, flat, onOpen }: { session: SpawnResult; exit: number | null; flat: boolean; onOpen(): void }) {
  return <Strip agent={session.agent} title={terminalTitle(session)} status={exit === null ? null : exit === 0 ? 'done' : 'failed'} flat={flat} onOpen={onOpen} />
}
