import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Bot, ChevronDown, ChevronUp, Clock, FolderDown, Globe, Hand, History, Info, Maximize, MoreHorizontal, Plus, RotateCw, Search, Star, X, ZoomIn, ZoomOut } from 'lucide-react'
import type { BrowserAction, BrowserEngine, BrowserState, BrowserTab } from '@shared/types'
import { cn } from '../lib/cn'
import { Button, IconButton } from '../ui/button'
import { Input } from '../ui/form'
import { ShortcutKeys } from '../ui/kbd'
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../ui/menu'
import BrowserAddressBar from './BrowserAddressBar'
import BrowserLibraryPanel, { type LibraryView } from './BrowserLibraryPanel'
import { tr, tw, locale } from '../lib/i18n'

/**
 * 내장 브라우저 패널. 실제 페이지는 메인 프로세스의 WebContentsView가 .browser-slot 위에 겹쳐 그린다.
 * 네이티브 뷰가 DOM을 덮으므로, 메뉴나 주소 제안이 열린 동안에는 찍어 둔 정지 그림을 깔고 뷰를 뗀다.
 * 에이전트 엔진은 기본이 이 내장 브라우저다. 사용자가 ego lite로 바꾸면 에이전트는 ego lite 창에서 일하고, 이 패널은 사용자용 브라우저와 에이전트 조작 기록으로 남는다.
 */
const ACTION_LABEL: Record<string, string> = {
  get navigate() { return tr('go') },
  get snapshot() { return tr('readPage') },
  get click() { return tr('click') },
  get type() { return tr('input') },
  get press_key() { return tr('key') },
  get scroll() { return tr('scroll') },
  get wait() { return tr('wait') },
  get back() { return tr('back') },
  get screenshot() { return tr('screenshot') },
  get find() { return tr('find') },
  get select() { return tr('choose') },
  get batch() { return tr('batch2') },
  get tabs() { return tr('tab') },
  get upload() { return tr('uploadFile') },
  get fill_secret() { return tr('fillSecret') },
  get request_pin() { return tr('fillPin') }
}

interface Props {
  hidden: boolean
  agentEnabled: boolean
  onToggleAgent(v: boolean): void
  engine: BrowserEngine
  onEngine(v: BrowserEngine): void
}

export default function BrowserPanel({ hidden, agentEnabled, onToggleAgent, engine, onEngine }: Props) {
  const slotRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<BrowserState>({ url: '', title: '', canGoBack: false, canGoForward: false, loading: false, tabId: '', zoom: 1, bookmarked: false })
  const [log, setLog] = useState<BrowserAction[]>([])
  const [showLog, setShowLog] = useState(false)
  const [tabs, setTabs] = useState<BrowserTab[]>([])
  useEffect(() => window.api.browser.onTabs(setTabs), [])
  const [library, setLibrary] = useState<LibraryView | null>(null)
  const [finding, setFinding] = useState(false)
  const [menu, setMenu] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  const covered = menu || suggesting
  const [still, setStill] = useState<string | null>(null)

  useEffect(
    () =>
      window.api.browser.onAgent((a) =>
        setLog((l) => {
          const i = l.findIndex((x) => x.id === a.id)
          const next = i >= 0 ? l.map((x, j) => (j === i ? a : x)) : [...l, a]
          return next.slice(-200)
        })
      ),
    []
  )
  const last = log[log.length - 1]
  // 끝난 조작 표시는 4초 뒤 사라지게 다시 그린다
  const [, tick] = useState(0)
  useEffect(() => {
    if (!last || last.status === 'running') return
    const t = setTimeout(() => tick((n) => n + 1), 4100)
    return () => clearTimeout(t)
  }, [last])
  const active = last && (last.status === 'running' || Date.now() - last.ts < 4000) ? last : null

  useEffect(() => window.api.browser.onState(setState), [])
  useEffect(() => window.api.browser.onCommand((c) => c === 'find' && setFinding(true)), [])
  // 찾기는 보던 탭에서만 이어진다
  useEffect(() => setFinding(false), [state.tabId])

  useEffect(() => {
    const el = slotRef.current!
    let live = true
    const report = () => {
      if (hidden) return window.api.browser.setBounds(null)
      const r = el.getBoundingClientRect()
      window.api.browser.setBounds({ x: r.left, y: r.top, width: r.width, height: r.height })
    }
    if (covered && !hidden) {
      void window.api.browser.freeze().then((img) => {
        if (!live) return
        setStill(img)
        window.api.browser.setBounds(null)
      })
      return () => {
        live = false
        setStill(null)
      }
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    window.addEventListener('resize', report)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', report)
    }
  }, [hidden, covered])

  useEffect(() => () => window.api.browser.setBounds(null), [])

  return (
    <div className="flex w-[42%] min-w-[360px] flex-col border-l border-line-subtle bg-panel">
      <div className="relative flex h-10 shrink-0 items-center gap-0.5 border-b border-line-subtle px-1.5">
        <IconButton icon={ArrowLeft} label={tr('back')} disabled={!state.canGoBack} onClick={() => window.api.browser.back()} />
        <IconButton icon={ArrowRight} label={tr('forward')} disabled={!state.canGoForward} onClick={() => window.api.browser.forward()} />
        {state.loading ? (
          <IconButton icon={X} label={tr('stopLoading')} onClick={() => window.api.browser.stop()} />
        ) : (
          <IconButton icon={RotateCw} label={tr('reload')} onClick={() => window.api.browser.reload()} />
        )}
        <BrowserAddressBar url={state.url} onOpen={setSuggesting} />
        <IconButton
          icon={Star}
          label={state.owner ? tr('agentTabsCantBeBookmarked') : state.bookmarked ? tr('removeBookmark') : tr('addBookmark')}
          aria-pressed={state.bookmarked}
          disabled={!!state.owner || !state.url || state.failed}
          className={cn(state.bookmarked && '[&_svg]:fill-current')}
          onClick={() => window.api.browser.toggleBookmark()}
        />
        <Menu open={menu} onOpenChange={setMenu} modal={false}>
          <MenuTrigger asChild>
            <IconButton icon={MoreHorizontal} label={tr('more')} tipSide="left" />
          </MenuTrigger>
          <MenuContent align="end">
            <MenuItem icon={Plus} shortcut={<ShortcutKeys id="browserNewTab" />} onSelect={() => window.api.browser.newTab()}>
              {tr('newTab')}
            </MenuItem>
            <MenuItem icon={Star} onSelect={() => setLibrary('bookmarks')}>
              {tr('bookmarks')}
            </MenuItem>
            <MenuItem icon={Clock} onSelect={() => setLibrary('history')}>
              {tr('history2')}
            </MenuItem>
            <MenuItem icon={FolderDown} onSelect={() => window.api.browser.openDownloads()}>
              {tr('folderForFilesAgentsDownloaded')}
            </MenuItem>
            {!state.owner && (
              <>
                <MenuSeparator />
                <MenuItem icon={Search} shortcut={<ShortcutKeys id="browserFind" />} onSelect={() => setFinding(true)}>
                  {tr('findInPage')}
                </MenuItem>
                <MenuItem icon={ZoomIn} shortcut={<ShortcutKeys id="zoomIn" />} onSelect={() => window.api.browser.zoom(0.1)}>
                  {tr('zoomIn')}
                </MenuItem>
                <MenuItem icon={ZoomOut} shortcut={<ShortcutKeys id="zoomOut" />} onSelect={() => window.api.browser.zoom(-0.1)}>
                  {tr('zoomOut')}
                </MenuItem>
                <MenuItem icon={Maximize} hint={tr('now', { n: Math.round(state.zoom * 100) })} shortcut={<ShortcutKeys id="zoomReset" />} onSelect={() => window.api.browser.zoom(0)}>
                  {tr('actualSize')}
                </MenuItem>
              </>
            )}
            <MenuSeparator />
            <MenuItem icon={History} hint={log.length ? tr('nText2', { n: log.length }) : undefined} onSelect={() => setShowLog((v) => !v)}>
              {showLog ? tr('hideAgentActivity') : tr('showAgentActivity')}
            </MenuItem>
            <MenuItem icon={Bot} hint={agentEnabled ? tr('on') : tr('off')} onSelect={() => onToggleAgent(!agentEnabled)}>
              {tr('aiControlFromNewChats')}
            </MenuItem>
            <MenuItem icon={Globe} hint={engine === 'ego' ? tr('on') : tr('off')} onSelect={() => onEngine(engine === 'ego' ? 'builtin' : 'ego')}>
              {tr('agentsWorkInEgoLite')}
            </MenuItem>
          </MenuContent>
        </Menu>
        {state.loading && <span className="absolute right-0 bottom-0 left-0 h-0.5 animate-pulse bg-accent" />}
      </div>
      {tabs.length > 1 && (
        <div role="tablist" aria-label={tr('browserTabs')} className="flex h-8 shrink-0 items-stretch gap-px overflow-x-auto border-b border-line-subtle bg-app px-1">
          {tabs.map((t) => (
            <div
              key={t.id}
              role="tab"
              aria-selected={t.active}
              tabIndex={0}
              title={t.owner ? tr('agentsTab', { owner: t.owner, title: t.title }) : t.title}
              onClick={() => window.api.browser.selectTab(t.id)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && window.api.browser.selectTab(t.id)}
              className={cn(
                'group flex max-w-[200px] min-w-0 cursor-default items-center gap-1.5 px-2 text-sm transition-colors',
                t.active ? 'border-b-2 border-accent bg-panel text-fg' : 'text-fg-muted hover:bg-hover'
              )}
            >
              {t.owner ? <Bot size={14} strokeWidth={1.5} className="shrink-0 text-fg-faint" /> : <Globe size={14} strokeWidth={1.5} className="shrink-0 text-fg-faint" />}
              {t.held && <span className="shrink-0 text-xs text-warning">{tr('takenOver')}</span>}
              {t.owner && <span className="max-w-24 shrink-0 truncate">{t.owner}</span>}
              <span className={cn('truncate', t.owner && 'text-xs text-fg-faint')}>{t.title || tr('newTab')}</span>
              <button
                aria-label={tr('closeTab', { v: t.owner ? `${t.owner} · ` : '', v2: t.title || tr('newTab') })}
                className="ml-0.5 shrink-0 rounded-sm text-fg-faint opacity-0 group-hover:opacity-100 hover:text-fg focus:opacity-100"
                onKeyDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  window.api.browser.closeTab(t.id)
                }}
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
          ))}
          <IconButton icon={Plus} size="sm" label={tr('newTab')} shortcut={<ShortcutKeys id="browserNewTab" />} className="my-auto ml-0.5" onClick={() => window.api.browser.newTab()} />
        </div>
      )}
      {state.owner && (
        <div role="status" className={cn('flex min-h-9 shrink-0 items-center gap-2 border-b border-line-subtle px-3 py-1 text-sm', state.held && 'bg-warning/10')}>
          {state.held ? <Hand size={16} strokeWidth={1.5} className="shrink-0 text-warning" /> : <Bot size={16} strokeWidth={1.5} className="shrink-0 text-fg-muted" />}
          <span className="min-w-0 flex-1 truncate" title={state.owner}>
            {state.held ? tr('youreInControlTheAgent', { owner: state.owner }) : tr('tabUsedByTheAgent', { owner: state.owner })}
          </span>
          <Button size="sm" variant={state.held ? 'primary' : 'secondary'} onClick={() => window.api.browser.hold(state.tabId, !state.held)}>
            {state.held ? tr('handBack') : tr('takeOver')}
          </Button>
        </div>
      )}
      {state.loginBlocked && (
        <div role="status" className="flex min-h-9 shrink-0 items-center gap-2 border-b border-line-subtle px-3 py-1 text-sm">
          <Info size={16} strokeWidth={1.5} className="shrink-0 text-fg-muted" />
          <span className="min-w-0 flex-1">{tr('googleBlocksSignInHere')}</span>
          <Button size="sm" variant="secondary" className="shrink-0" onClick={() => window.api.browser.openOutside()}>
            {state.loginBlocked === 'ego' ? tr('openInEgoLite') : tr('openInDefaultBrowser')}
          </Button>
        </div>
      )}
      {finding && !state.owner && <FindBar onClose={() => setFinding(false)} />}
      {library && <BrowserLibraryPanel view={library} onView={setLibrary} onClose={() => setLibrary(null)} />}
      {active && (
        <div
          className={cn(
            'flex h-7 shrink-0 items-center gap-2 overflow-hidden border-b border-l-2 border-b-line-subtle px-3 text-sm whitespace-nowrap',
            active.status === 'running' && 'border-l-accent bg-accent-soft',
            active.status === 'ok' && 'border-l-success bg-success/10',
            active.status === 'error' && 'border-l-danger bg-danger/10'
          )}
        >
          <Bot size={14} strokeWidth={1.5} className="shrink-0 text-fg-muted" />
          <span className="shrink-0 text-fg-muted">{active.actor}</span>
          {active.status === 'running' && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent" />}
          <span className="shrink-0 font-medium">{ACTION_LABEL[active.action] ?? active.action}</span>
          <span className="truncate font-mono text-xs text-fg-muted">{tw(active.detail)}</span>
          {active.message && <span className={cn('truncate', active.status === 'error' ? 'text-danger' : 'text-fg-muted')}>{tw(active.message)}</span>}
        </div>
      )}
      {showLog && (
        <div className="max-h-[34%] shrink-0 overflow-auto border-b border-line-subtle bg-app py-1 text-sm">
          {log.length === 0 && <div className="px-3 py-1 text-fg-faint">{tr('noBrowserActivityByAgents')}</div>}
          {[...log].reverse().map((a) => (
            <div
              key={a.id}
              className={cn(
                'grid grid-cols-[64px_100px_72px_1fr] gap-2 px-3 py-0.5',
                a.status === 'error' ? 'text-danger' : a.status === 'running' ? 'text-accent' : 'text-fg-muted'
              )}
            >
              <span className="font-mono text-xs text-fg-faint tabular-nums">{new Date(a.ts).toLocaleTimeString(locale(), { hour12: false })}</span>
              <span className="truncate">{a.actor}</span>
              <span className="text-fg">{ACTION_LABEL[a.action] ?? a.action}</span>
              <span className="truncate font-mono text-xs">
                {tw(a.detail)}
                {a.message ? ` · ${tw(a.message)}` : ''}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className={cn('flex-1 bg-fg', active?.status === 'running' && 'ring-2 ring-accent ring-inset')} ref={slotRef}>
        {covered && !hidden && still && <img src={still} alt="" className="size-full object-cover object-top-left" />}
        {hidden && <div className="flex h-full items-center justify-center bg-panel text-sm text-fg-faint">{tr('theBrowserIsHiddenWhile')}</div>}
      </div>
    </div>
  )
}

/** 페이지에서 찾기 */
function FindBar({ onClose }: { onClose(): void }) {
  const ref = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [found, setFound] = useState<{ active: number; total: number } | null>(null)
  useEffect(() => {
    ref.current?.focus()
    const off = [window.api.browser.onFound(setFound), window.api.browser.onCommand((c) => c === 'find' && ref.current?.select())]
    return () => {
      off.forEach((f) => f())
      window.api.browser.stopFind()
    }
  }, [])
  const step = (forward: boolean) => text && window.api.browser.find(text, forward)
  return (
    <div role="search" className="flex h-9 shrink-0 items-center gap-1 border-b border-line-subtle px-2">
      <Input
        ref={ref}
        aria-label={tr('findInPage')}
        placeholder={tr('findInPage')}
        className="h-6 min-w-0 flex-1 text-sm"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          if (!e.target.value) setFound(null)
          window.api.browser.find(e.target.value, true)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') step(!e.shiftKey)
          if (e.key === 'Escape') onClose()
        }}
      />
      <span aria-live="polite" className="min-w-14 text-center text-sm text-fg-muted tabular-nums">
        {text && found ? (found.total ? `${found.active}/${found.total}` : tr('none')) : ''}
      </span>
      <IconButton icon={ChevronUp} size="sm" label={tr('findPrevious')} onClick={() => step(false)} />
      <IconButton icon={ChevronDown} size="sm" label={tr('next')} onClick={() => step(true)} />
      <IconButton icon={X} size="sm" tipSide="left" label={tr('closeFind')} onClick={onClose} />
    </div>
  )
}
