import { useEffect, useRef, useState } from 'react'
import { Clock, Star } from 'lucide-react'
import type { BrowserSuggestion } from '@shared/types'
import { cn } from '../lib/cn'
import { tr } from '../lib/i18n'

/** 주소창. 북마크와 방문 기록으로 간단히 자동 완성한다. 목록이 열리면 onOpen으로 알려 네이티브 페이지를 잠시 비키게 한다 */
export default function BrowserAddressBar({ url, onOpen }: { url: string; onOpen(open: boolean): void }) {
  const ref = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(url)
  const [editing, setEditing] = useState(false)
  const [list, setList] = useState<BrowserSuggestion[]>([])
  const [pick, setPick] = useState(-1)
  const asked = useRef(0)
  const open = editing && list.length > 0

  useEffect(() => {
    if (!editing) setText(url)
  }, [url, editing])
  useEffect(() => onOpen(open), [open, onOpen])
  useEffect(
    () =>
      window.api.browser.onCommand((c) => {
        if (c !== 'address') return
        ref.current?.focus()
        ref.current?.select()
      }),
    []
  )

  const suggest = (q: string) => {
    const n = ++asked.current
    setPick(-1)
    if (!q.trim()) return setList([])
    void window.api.browser.suggest(q).then((l) => n === asked.current && setList(l))
  }
  const go = (to: string) => {
    asked.current++
    setList([])
    if (to.trim()) window.api.browser.navigate(to)
    ref.current?.blur()
  }

  return (
    <div className="relative mx-1 min-w-0 flex-1">
      <input
        ref={ref}
        role="combobox"
        aria-label={tr('address')}
        aria-expanded={open}
        aria-controls="browser-suggest"
        aria-activedescendant={pick >= 0 ? `browser-suggest-${pick}` : undefined}
        className="h-7 w-full rounded-md border border-line bg-app px-2.5 text-sm text-fg-muted transition-colors hover:border-line-strong focus:border-accent focus:text-fg focus:outline-none"
        value={text}
        placeholder={tr('urlLocalhost3000OrSearch')}
        onFocus={(e) => {
          setEditing(true)
          e.target.select()
        }}
        onBlur={() => {
          asked.current++
          setEditing(false)
          setList([])
        }}
        onChange={(e) => {
          setText(e.target.value)
          suggest(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') go(list[pick]?.url ?? text)
          else if (e.key === 'Escape') {
            if (open) setList([])
            else {
              setText(url)
              ref.current?.blur()
            }
          } else if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault()
            const n = list.length + 1
            setPick((p) => ((p + 1 + (e.key === 'ArrowDown' ? 1 : -1) + n) % n) - 1)
          }
        }}
      />
      {open && (
        <ul id="browser-suggest" role="listbox" aria-label={tr('addressSuggestions')} className="absolute top-full right-0 left-0 z-50 mt-1 animate-in rounded-lg bg-overlay p-1 shadow-overlay">
          {list.map((s, i) => (
            <li
              key={s.url}
              id={`browser-suggest-${i}`}
              role="option"
              aria-selected={i === pick}
              aria-label={`${s.kind === 'bookmark' ? tr('bookmarks') : tr('history2')} ${s.title || s.url}`}
              className={cn('flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-sm hover:bg-active', i === pick && 'bg-active')}
              onMouseDown={(e) => {
                e.preventDefault()
                go(s.url)
              }}
            >
              {s.kind === 'bookmark' ? <Star size={16} strokeWidth={1.5} className="shrink-0 text-fg-muted" /> : <Clock size={16} strokeWidth={1.5} className="shrink-0 text-fg-muted" />}
              <span className="max-w-[60%] shrink-0 truncate text-fg">{s.title || s.url}</span>
              <span className="truncate text-xs text-fg-faint">{s.url.replace(/^https?:\/\//, '')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
