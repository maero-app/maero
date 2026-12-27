import { useEffect, useState } from 'react'
import { Star, X } from 'lucide-react'
import type { BrowserLibrary } from '@shared/types'
import { Button, IconButton } from '../ui/button'
import { Input, Switch } from '../ui/form'
import { tr, locale } from '../lib/i18n'

export type LibraryView = 'history' | 'bookmarks'

const KEEP_DAYS = [7, 30, 90]
const when = (ts: number) => new Date(ts).toLocaleString(locale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

/** 방문 기록·북마크 목록 (내 탭만, 이 맥에만 저장). 네이티브 페이지가 덮지 않게 패널 흐름 안에 놓는다 */
export default function BrowserLibraryPanel({ view, onView, onClose }: { view: LibraryView; onView(v: LibraryView): void; onClose(): void }) {
  const [q, setQ] = useState('')
  const [lib, setLib] = useState<BrowserLibrary | null>(null)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    let live = true
    const load = () => void window.api.browser.library(q).then((l) => live && setLib(l))
    const t = setTimeout(load, 80)
    const off = window.api.browser.onLibrary(load)
    return () => {
      live = false
      clearTimeout(t)
      off()
    }
  }, [q])
  useEffect(() => setConfirming(false), [view, q])

  const history = view === 'history'
  const rows = !lib
    ? []
    : history
      ? lib.visits.map((v) => ({ id: v.id, url: v.url, title: v.title, meta: when(v.ts), remove: () => window.api.browser.removeVisit(v.id) }))
      : lib.bookmarks.map((b) => ({ id: b.id, url: b.url, title: b.title, meta: '', remove: () => window.api.browser.removeBookmark(b.id) }))

  return (
    <section aria-label={history ? tr('history2') : tr('bookmarks')} className="flex max-h-[50%] shrink-0 flex-col border-b border-line-subtle bg-app text-sm">
      <div className="flex items-center gap-1 px-2 pt-2">
        <Button size="sm" variant="ghost" aria-pressed={history} onClick={() => onView('history')}>
          {tr('history2')}
        </Button>
        <Button size="sm" variant="ghost" aria-pressed={!history} onClick={() => onView('bookmarks')}>
          {tr('bookmarks')}
        </Button>
        <Input aria-label={tr('searchByTitleOrAddress')} placeholder={tr('searchByTitleOrAddress')} className="ml-1 h-6 min-w-0 flex-1 text-sm" value={q} onChange={(e) => setQ(e.target.value)} />
        <IconButton icon={X} size="sm" label={tr('closeList')} onClick={onClose} />
      </div>
      {history && lib && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pt-2 text-fg-muted">
          <Switch size="sm" checked={lib.on} onCheckedChange={(on) => window.api.browser.configureHistory({ on })} label={tr('keepHistory')} />
          <span role="group" aria-label={tr('keepFor')} className="flex items-center gap-0.5">
            {KEEP_DAYS.map((d) => (
              <Button key={d} size="sm" variant="ghost" aria-pressed={lib.days === d} onClick={() => window.api.browser.configureHistory({ days: d })}>
                {tr('vText', { v: d })}
              </Button>
            ))}
          </span>
          <Button
            size="sm"
            variant={confirming ? 'danger' : 'ghost'}
            className="ml-auto"
            disabled={!lib.visits.length && !confirming}
            onBlur={() => setConfirming(false)}
            onClick={() => {
              if (confirming) window.api.browser.clearVisits()
              setConfirming(!confirming)
            }}
          >
            {confirming ? tr('confirmClearingAllHistory') : tr('clearAll')}
          </Button>
        </div>
      )}
      {lib && !lib.saved && <p className="px-3 pt-1.5 text-warning">{tr('encryptionIsntAvailableOnThis')}</p>}
      <ul className="mt-1.5 min-h-0 flex-1 overflow-auto px-1.5 pb-1.5">
        {rows.map((r) => (
          <li key={r.id} className="group flex h-8 items-center rounded-md hover:bg-hover">
            <button className="flex min-w-0 flex-1 items-baseline gap-2 px-1.5 text-left" title={r.url} onClick={() => window.api.browser.navigate(r.url)}>
              <span className="max-w-[60%] shrink-0 truncate text-fg">{r.title || r.url}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-fg-faint">{r.url.replace(/^https?:\/\//, '')}</span>
              {r.meta && <span className="shrink-0 text-xs text-fg-faint tabular-nums">{r.meta}</span>}
            </button>
            <IconButton icon={X} size="sm" tipSide="left" label={tr('deleteWord2', { v: r.title || r.url })} onClick={r.remove} />
          </li>
        ))}
        {lib && !rows.length && (
          <li className="flex items-center gap-1.5 px-1.5 py-1.5 text-fg-faint">
            {q ? tr('nothingFound') : history ? (lib.on ? tr('noHistoryYet') : tr('historyIsTurnedOff')) : <>{tr('useThe')}<Star size={14} strokeWidth={1.5} aria-label={tr('star')} />{tr('buttonNextToTheAddress')}</>}
          </li>
        )}
      </ul>
    </section>
  )
}
