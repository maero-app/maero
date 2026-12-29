import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { toast } from '../lib/toast'
import type { ChatInfo } from '@shared/types'
import { cn } from '../lib/cn'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { shownStatus } from '@shared/background'
import { AgentMark, StatusBadge } from '../ui/status'
import ChatPane from './ChatPane'
import { RenameDialog } from './RenameDialog'
import SessionGraph from './SessionGraph'
import { SplitHandle, useGraphSplit } from './ResizableSplit'
import { runningIn } from '../lib/activity'
import { useViewPrefs } from '../lib/viewPrefs'
import { pickWorkerTab, useWorkerTab } from '../lib/workerTab'
import { tr } from '../lib/i18n'

interface Props {
  root: ChatInfo
  all: ChatInfo[]
  prependRules: boolean
  onEnd(): void
  onOpenTerminal(info: ChatInfo): void
}

/** 오케스트레이터(또는 IDE 브리지가 붙은 일반 채팅): 위에는 세션 그래프, 아래에는 메인(또는 선택한 작업자) 대화 */
export default function OrchestratorPane({ root, all, prependRules, onEnd, onOpenTerminal }: Props) {
  const selected = useWorkerTab(root.id)
  const setSelected = (id: string | null) => pickWorkerTab(root.id, id)
  const workers = all.filter((c) => c.parentId === root.id)
  const sel = selected ? workers.find((w) => w.id === selected) : null
  const prefs = useViewPrefs()
  const boxRef = useRef<HTMLDivElement>(null)
  const split = useGraphSplit(boxRef, prefs.graphSplit, (r) => prefs.update({ graphSplit: r }))
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  const [confirm, setConfirm] = useState<ChatInfo | null>(null)
  const [renaming, setRenaming] = useState<ChatInfo | null>(null)
  useEffect(() => {
    if (!menu) return
    const off = () => setMenu(null)
    window.addEventListener('click', off)
    window.addEventListener('keydown', off)
    return () => {
      window.removeEventListener('click', off)
      window.removeEventListener('keydown', off)
    }
  }, [menu])
  const finished = workers.filter((w) => w.status === 'done' || w.status === 'failed' || w.status === 'stopped')

  async function closeWorker(w: ChatInfo) {
    // 끝난 작업자는 바로 닫고, 실행 중·대기 중이면 확인을 받는다
    if (w.status === 'running' || w.status === 'idle') return setConfirm(w)
    // 답은 끝났어도 띄워 둔 서브에이전트나 명령이 돌고 있으면 함께 멈추므로 묻는다
    const [subagents, commands] = await Promise.all([window.api.chat.subagents(root.id), window.api.chat.commands(root.id)]).catch(() => [[], []])
    if (runningIn(w.id, { workers: [], subagents, commands }).length) return setConfirm(w)
    await window.api.chat.closeWorker(w.id)
  }
  async function closeFinished() {
    const n = await window.api.chat.closeFinished(root.id)
    if (!n) toast(tr('noFinishedWorkToClose'))
  }

  const tab = (id: string | null, label: string, info: ChatInfo) => {
    const on = (sel?.id ?? null) === id
    return (
      <div
        key={id ?? 'main'}
        className={cn('group relative inline-flex h-8 max-w-60 shrink-0 items-center border-b-2 transition-colors', on ? 'border-accent text-fg' : 'border-transparent text-fg-muted hover:text-fg')}
        onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, id: info.id }) }}
      >
        <button role="tab" aria-selected={on} onClick={() => setSelected(id)} className={cn('inline-flex h-8 min-w-0 items-center gap-1.5 pl-2 text-sm', id ? 'pr-0.5' : 'pr-2')}>
          <AgentMark agent={info.agent} />
          <span className="truncate">{label}</span>
          <StatusBadge status={shownStatus(info, workers)} label={false} />
        </button>
        {id && (
          <button
            aria-label={tr('closeWorker', { label })}
            title={tr('closeWorkerItsRecordStays')}
            onClick={() => void closeWorker(info)}
            className="mr-1 inline-flex size-5 shrink-0 items-center justify-center rounded text-fg-faint hover:bg-hover hover:text-fg"
          >
            <X size={14} strokeWidth={1.5} />
          </button>
        )}
      </div>
    )
  }
  return (
    <div ref={boxRef} className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel">
      <SessionGraph root={root} workers={workers} selected={selected} onSelect={setSelected} onReopened={(i) => setSelected(i.id)} height={split.px} handle={<SplitHandle split={split} />} />
      {(root.role === 'orchestrator' || workers.length > 0) && (
        <div role="tablist" aria-label={tr('chooseAChat')} className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line-subtle px-2">
          {tab(null, root.named ? root.title : tr('mainChat'), root)}
          {workers.map((w) => tab(w.id, w.title, w))}
        </div>
      )}
      {menu && (
        <div role="menu" style={{ left: menu.x, top: menu.y }} className="fixed z-50 min-w-48 rounded-lg bg-overlay p-1 shadow-overlay">
          {[
            { label: tr('rename'), run: () => setRenaming(all.find((x) => x.id === menu.id) ?? null) },
            ...(menu.id === root.id ? [] : [{ label: tr('closeThisWorker'), run: () => { const w = workers.find((x) => x.id === menu.id); if (w) void closeWorker(w) } }]),
            { label: tr('closeAllFinishedWork2', { v: finished.length ? ` (${finished.length})` : '' }), run: () => void closeFinished() }
          ].map((m) => (
            <button key={m.label} role="menuitem" onClick={m.run} className="flex h-8 w-full items-center rounded-md px-2 text-left text-base text-fg hover:bg-active">
              {m.label}
            </button>
          ))}
        </div>
      )}
      <Dialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={tr('closeThisWorker2')}
        description={tr('itsRunningSoItWill')}
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>{tr('cancel')}</Button>
            <Button
              variant="danger"
              onClick={() => {
                const w = confirm
                setConfirm(null)
                if (w) void window.api.chat.closeWorker(w.id)
              }}
            >
              {tr('stopAndClose')}
            </Button>
          </>
        }
      >
        <p className="text-base text-fg-muted">{confirm?.title}</p>
      </Dialog>
      {renaming && <RenameDialog name={renaming.title} onSave={(t) => window.api.chat.rename(renaming.id, t)} onClose={() => setRenaming(null)} />}
      {sel ? (
        <ChatPane key={sel.id} info={sel} root={root} prependRules={prependRules} embedded onOpenTerminal={onOpenTerminal} />
      ) : (
        <ChatPane key={root.id} info={root} workers={workers} prependRules={prependRules} embedded onEnd={onEnd} onOpenTerminal={onOpenTerminal} />
      )}
    </div>
  )
}
