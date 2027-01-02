import { useMemo, useState } from 'react'
import { Check, History, Search, Star, StarOff, Trash2, Pencil } from 'lucide-react'
import type { SessionRecordStatus, SessionSummary } from '@shared/types'
import { Dialog } from '../ui/dialog'
import { IconButton } from '../ui/button'
import { Input } from '../ui/form'
import { AgentMark } from '../ui/status'
import { cn } from '../lib/cn'
import { toast } from '../lib/toast'
import { ipcMessage } from '../lib/ipcMessage'
import { tr, useLang } from '../lib/i18n'

const STATUS_TEXT: Record<SessionRecordStatus, { label: string; cls: string }> = {
  idle: { get label() { return tr('done') }, cls: 'text-fg-faint' },
  done: { get label() { return tr('done') }, cls: 'text-success' },
  running: { get label() { return tr('running2') }, cls: 'text-accent' },
  stopped: { get label() { return tr('interrupted') }, cls: 'text-warning' },
  failed: { get label() { return tr('interrupted') }, cls: 'text-danger' },
  interrupted: { get label() { return tr('wasInProgress') }, cls: 'text-warning' }
}

/** 방금 / n분 전 / n시간 전 / 어제 / M월 d일 */
export function relativeTime(t: number, now = Date.now()): string {
  const m = Math.floor((now - t) / 60000)
  if (m < 1) return tr('justNow')
  if (m < 60) return tr('minAgo', { v: m })
  if (m < 60 * 24 && new Date(t).toDateString() === new Date(now).toDateString()) return tr('hAgo', { n: Math.floor(m / 60) })
  return dayLabel(t, now)
}

export function dayLabel(t: number, now = Date.now()): string {
  const d = new Date(t)
  const n = new Date(now)
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(n) - day(d)) / 86400000)
  if (diff <= 0) return tr('today')
  if (diff === 1) return tr('yesterday')
  return d.getFullYear() === n.getFullYear() ? tr('vGetDateText', { v: d.getMonth() + 1, getDate: d.getDate() }) : tr('getFullYearVGetDateText', { getFullYear: d.getFullYear(), v: d.getMonth() + 1, getDate: d.getDate() })
}

function StatusText({ status, live }: { status: SessionRecordStatus; live: boolean }) {
  const s = live ? { label: tr('open2'), cls: 'text-accent' } : STATUS_TEXT[status]
  return <span className={cn('shrink-0 text-sm', s.cls)}>{s.label}</span>
}

function Row({ s, onRestore, extra }: { s: SessionSummary; onRestore(id: string): void; extra?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1">
      <button
        disabled={!s.restorable}
        title={s.problem}
        onClick={() => onRestore(s.id)}
        className="group flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-3 py-2 text-left transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
      >
        <span className="flex items-center gap-2">
          <AgentMark agent={s.agent} named />
          <span className="min-w-0 flex-1 truncate text-base font-medium">{s.title}</span>
          <StatusText status={s.status} live={!!s.openChatId} />
          <span className="shrink-0 text-sm text-fg-faint">{tr('workerCountText', { workerCount: s.workerCount })}</span>
          <span className="w-16 shrink-0 text-right text-sm text-fg-faint">{relativeTime(s.updatedAt)}</span>
        </span>
        <span className="truncate pl-4 text-sm text-fg-muted">{s.problem ? tr('cantRestore', { problem: s.problem }) : s.lastMessage ? `${s.lastMessageRole === 'user' ? tr('me2') : ''}${s.lastMessage}` : tr('noMessages')}</span>
      </button>
      {extra}
    </div>
  )
}

/** 시작 화면의 "최근 오케스트레이션" 목록 */
export function RecentSessions({ items, onRestore, onShowAll }: { items: SessionSummary[]; onRestore(id: string): void; onShowAll(): void }) {
  if (items.length === 0) return null
  return (
    <div className="mt-8 w-full max-w-2xl">
      <div className="mb-1 flex items-center gap-2 px-3">
        <History size={16} strokeWidth={1.5} className="text-fg-muted" />
        <h2 className="flex-1 text-sm font-semibold text-fg-muted">{tr('recentOrchestrations')}</h2>
        <button onClick={onShowAll} className="text-sm text-fg-faint hover:text-fg">
          {tr('viewAll')}
        </button>
      </div>
      <div className="rounded-lg border border-line-subtle bg-panel py-1">
        {items.slice(0, 6).map((s) => (
          <Row key={s.id} s={s} onRestore={onRestore} />
        ))}
      </div>
    </div>
  )
}

interface DialogProps {
  open: boolean
  items: SessionSummary[]
  onClose(): void
  onRestore(id: string): void
  onChanged(): void
}

/** 전체 목록: 날짜별 그룹, 검색, 이름 변경, 즐겨찾기, 삭제 */
export function SessionHistoryDialog({ open, items, onClose, onRestore, onChanged }: DialogProps) {
  const lang = useLang()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const hit = items.filter((s) => !needle || [s.title, s.lastMessage, s.cwd].some((x) => x.toLowerCase().includes(needle)))
    const out: { label: string; rows: SessionSummary[] }[] = []
    const starred = hit.filter((s) => s.pinned)
    if (starred.length) out.push({ label: tr('favorites'), rows: starred })
    for (const s of hit.filter((x) => !x.pinned)) {
      const label = dayLabel(s.updatedAt)
      const g = out.find((x) => x.label === label)
      if (g) g.rows.push(s)
      else out.push({ label, rows: [s] })
    }
    return out
  }, [items, q, lang])

  async function commitRename() {
    if (!editing) return
    if (editing.text.trim()) await window.api.history.patch(editing.id, { title: editing.text })
    setEditing(null)
    onChanged()
  }

  /** 휴지통으로 옮긴다 (요약과 대화 내용). 알림의 "실행 취소"로 되살린다 */
  async function remove(id: string) {
    setConfirmDel(null)
    try {
      await window.api.history.remove(id)
    } catch (e) {
      return void toast.error(ipcMessage(e))
    }
    onChanged()
    const undo = async () => {
      if (await window.api.history.undelete(id).catch(() => false)) onChanged()
      else toast.error(tr('couldntUndoDeletion'))
    }
    toast(tr('deletedTheOrchestration'), { duration: 10000, action: { label: tr('undoDeletion'), onClick: () => void undo() } })
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title={tr('orchestrationHistory')} icon={History} width="lg" description={tr('clickAnItemToReopen')}>
      <div className="relative mb-3">
        <Search size={14} strokeWidth={1.5} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-faint" />
        <Input className="pl-8" placeholder={tr('searchTitlesLastMessagesAnd')} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {groups.length === 0 && <p className="py-8 text-center text-sm text-fg-faint">{items.length === 0 ? tr('noSavedOrchestrations') : tr('noResults')}</p>}
      {groups.map((g) => (
        <section key={g.label} className="mb-3">
          <h3 className="mb-1 px-3 text-sm font-semibold text-fg-faint">{g.label}</h3>
          {g.rows.map((s) =>
            editing?.id === s.id ? (
              <div key={s.id} className="flex items-center gap-1 px-3 py-1">
                <Input
                  autoFocus
                  value={editing.text}
                  maxLength={80}
                  onChange={(e) => setEditing({ id: s.id, text: e.target.value })}
                  onKeyDown={(e) => (e.nativeEvent.isComposing ? undefined : e.key === 'Enter' ? void commitRename() : e.key === 'Escape' && setEditing(null))}
                />
                <IconButton icon={Check} label={tr('saveName')} onClick={() => void commitRename()} />
              </div>
            ) : (
              <Row
                key={s.id}
                s={s}
                onRestore={onRestore}
                extra={
                  <>
                    <IconButton
                      icon={s.pinned ? StarOff : Star}
                      label={s.pinned ? tr('removeFromFavorites') : tr('addToFavorites')}
                      size="sm"
                      onClick={async () => {
                        try {
                          await window.api.history.patch(s.id, { pinned: !s.pinned })
                        } catch (e) {
                          toast.error(tr('couldntChangeFavorite'), { description: ipcMessage(e) })
                        }
                        onChanged()
                      }}
                    />
                    <IconButton icon={Pencil} label={tr('rename2')} size="sm" onClick={() => setEditing({ id: s.id, text: s.title })} />
                    {confirmDel === s.id ? (
                      <button
                        className="h-6 rounded-md bg-danger/90 px-2 text-sm text-accent-fg hover:bg-danger"
                        onClick={() => void remove(s.id)}
                        onBlur={() => setConfirmDel(null)}
                        autoFocus
                      >
                        {tr('confirmDeletion')}
                      </button>
                    ) : (
                      <IconButton icon={Trash2} label={tr('deleteFromHistory')} size="sm" disabled={!!s.openChatId} onClick={() => setConfirmDel(s.id)} />
                    )}
                  </>
                }
              />
            )
          )}
        </section>
      ))}
    </Dialog>
  )
}
