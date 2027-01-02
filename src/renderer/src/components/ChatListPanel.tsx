import { useEffect, useMemo, useRef, useState } from 'react'
import { Laptop, ChevronDown, ChevronRight, Columns2, Ellipsis, Folder, FolderInput, FolderOpen, FolderPlus, FolderX, ListX, MessagesSquare, Network, Pencil, Pin, PinOff, Plus, Search, Settings2, ShieldAlert, Square, SquareX, Star, StarOff, Trash2, X } from 'lucide-react'
import { toast } from '../lib/toast'
import { GENERAL_NAME, GENERAL_PLACE, profileLabel, type MoveResult, type ProjectInfo, type ProjectPatch, type ProjectResult } from '@shared/projects'
import type { ChatInfo, FavoriteResult, SessionSummary, SpawnResult } from '@shared/types'
import { cn, tildify } from '../lib/cn'
import { ipcMessage } from '../lib/ipcMessage'
import { dragProps } from '../lib/paneDrag'
import { approvalsOf, usePendingPerms } from '../lib/pendingPerms'
import { convRows, groupRows, type ConvRow } from '../lib/projectRows'
import { useUnread } from '../lib/unread'
import { useChatLogs } from '../lib/useChatLogs'
import { useMacs } from '../lib/useMacs'
import { useProjects } from '../lib/useProjects'
import { Button, IconButton } from '../ui/button'
import { Input } from '../ui/form'
import { Kbd, ShortcutKeys } from '../ui/kbd'
import { ActionItems, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, RightClickMenu, type MenuAction } from '../ui/menu'
import { AGENT_NAME, AgentMark, StatusBadge, terminalTitle } from '../ui/status'
import MacList from './MacList'
import { MoveDialog, NewProjectDialog, ProjectSettingsDialog } from './ProjectDialogs'
import { RenameDialog } from './RenameDialog'
import { tr, tw, locale } from '../lib/i18n'

interface Props {
  /** 살아 있는 대화 (상태 표시가 기록 저장보다 먼저 바뀐다) */
  chats: Record<string, ChatInfo>
  /** 오케스트레이션 이력 */
  history: SessionSummary[]
  baseDir: string
  /** 열려 있는 터미널. exit: 끝났으면 종료 코드 */
  terminals: { session: SpawnResult; exit: number | null }[]
  /** 보고 있는 칸과, 그 밖에 칸에 보이는 것들 */
  currentId: string | null
  shownIds: string[]
  /** 대화를 연다 (화면에는 두지 않는다). 열지 못하면 null */
  onOpen(r: ConvRow): Promise<string | null>
  /** 보고 있는 칸에 보인다. beside면 옆에 나누어 연다 */
  onShow(key: string, beside?: boolean): void
  onEnd(key: string): void
  onDelete(r: ConvRow): void
  /** projectId: null이면 "일반", 안 주면 마지막에 고른 프로젝트 */
  onNew(projectId?: string | null): void
  onClose(): void
  /** Cmd+K에서 고른 프로젝트: 펼치고 그 줄로 간다. n은 같은 프로젝트를 다시 골라도 알아보는 번호 */
  reveal: { id: string; n: number } | null
  onPalette(): void
}

const PAGE = 60
const FEW = 8
const GENERAL = 'general'
const FAVORITES = 'favorites'
const OPEN_KEY = 'openProjects'

function when(ms: number): string {
  const d = new Date(ms)
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hour12: false }) : d.toLocaleDateString(locale(), { month: 'numeric', day: 'numeric' })
}

function loadOpen(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? 'null')
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string')
  } catch {
    /* 처음 상태로 */
  }
  return [GENERAL]
}

const failed = (title: string, reason: string) => toast.error(title, { description: reason })

const ApprovalMark = ({ n }: { n: number }) => (
  <span className="inline-flex shrink-0 items-center gap-1 text-sm text-warning">
    <ShieldAlert size={14} strokeWidth={1.75} aria-hidden />
    {tr('foldedApprovals', { n })}
  </span>
)

const NewMark = ({ label }: { label: string }) => (
  <span className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-accent">
    <span aria-hidden className="size-2 rounded-full bg-current" />
    {label}
  </span>
)

/** 우클릭 메뉴와 같은 메뉴. 키보드로도 닿게 줄에 초점이 오면 보인다 */
const RowMenu = ({ groups }: { groups: MenuAction[][] }) => (
  <Menu>
    <MenuTrigger asChild>
      <IconButton icon={Ellipsis} label={tr('paneMore')} size="sm" className="mr-1 hidden group-focus-within:inline-flex group-hover:inline-flex data-[state=open]:inline-flex" />
    </MenuTrigger>
    <MenuContent align="end">
      <ActionItems groups={groups} />
    </MenuContent>
  </Menu>
)

/** 왼쪽 프로젝트 목록: 찾기, 즐겨찾기, 고정·최근·일반, 프로젝트마다 채팅과 오케스트레이션 */
export default function ChatListPanel({ chats, history, baseDir, terminals, currentId, shownIds, onOpen, onShow, onEnd, onDelete, onNew, onClose, reveal, onPalette }: Props) {
  const { projects, problem } = useProjects()
  const list = useChatLogs(projects)
  const { views: macs } = useMacs()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(loadOpen)
  const [more, setMore] = useState<Record<string, number>>({})
  const [renaming, setRenaming] = useState<ConvRow | null>(null)
  const [moving, setMoving] = useState<ConvRow | null>(null)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<ProjectInfo | null>(null)
  useEffect(() => localStorage.setItem(OPEN_KEY, JSON.stringify(open)), [open])

  const rows = useMemo(() => convRows(list ?? [], history, chats, projects), [list, history, chats, projects])
  const groups = useMemo(() => groupRows(rows, projects, query), [rows, projects, query])
  const searching = !!query.trim()
  const { reqs } = usePendingPerms()
  const unread = useUnread()
  const all = Object.values(chats)
  const approvals = (r: ConvRow) => (r.openChatId ? approvalsOf(r.openChatId, all, reqs) : 0)
  const show = (r: ConvRow, beside = false) => void onOpen(r).then((key) => key && onShow(key, beside))

  const expand = (id: string) => setOpen((o) => (o.includes(id) ? o : [...o, id]))
  const toggle = (id: string) => setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]))

  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!reveal) return
    setQuery('')
    expand(reveal.id)
    // 명령 창이 닫히며 초점을 돌려놓은 뒤에 옮긴다
    const t = setTimeout(() => {
      const head = body.current?.querySelector<HTMLElement>(`[aria-controls="proj-${CSS.escape(reveal.id)}"]`)
      head?.scrollIntoView({ block: 'start' })
      head?.focus({ preventScroll: true })
    }, 60)
    return () => clearTimeout(t)
  }, [reveal])

  async function pick() {
    const r = await window.api.projects.pick().catch((e: Error): ProjectResult => ({ ok: false, reason: e.message }))
    if (!r) return
    if (r.ok) expand(r.id)
    else failed(tr('couldntAddTheProject'), r.reason)
  }
  async function patch(id: string, p: ProjectPatch) {
    const r = await window.api.projects.update(id, p).catch((e: Error): ProjectResult => ({ ok: false, reason: e.message }))
    if (!r.ok) failed(tr('couldntChangeTheProject'), r.reason)
  }
  async function remove(p: ProjectInfo) {
    const r = await window.api.projects.remove(p.id).catch((e: Error): ProjectResult => ({ ok: false, reason: e.message }))
    if (!r.ok) return failed(tr('couldntRemoveItFromThe'), r.reason)
    expand(GENERAL)
    toast(tr('removedFromTheList', { name: p.name }), { description: tr('theFolderAndFilesAre', { GENERALNAME: tw(GENERAL_NAME) }) })
  }
  async function rename(r: ConvRow, title: string) {
    if (r.kind === 'chat') return window.api.chatLogs.rename(r.id, title)
    if (r.openChatId) return window.api.chat.rename(r.openChatId, title)
    await window.api.history.patch(r.id, { title })
    return { ok: true as const, title }
  }

  /** place: 프로젝트 id나 'general', null이면 작업 폴더에 맞게 */
  async function move(r: ConvRow, place: string | null): Promise<MoveResult> {
    const res = await (r.kind === 'chat' ? window.api.chatLogs.move(r.id, place) : r.openChatId ? window.api.chat.move(r.openChatId, place) : window.api.history.move(r.id, place)).catch((e): MoveResult => ({ ok: false, reason: ipcMessage(e) }))
    if (res.ok) {
      expand(res.projectId ?? GENERAL)
      toast(tr('movedToProject', { name: projects.find((p) => p.id === res.projectId)?.name ?? tw(GENERAL_NAME) }))
    }
    return res
  }

  async function favorite(r: ConvRow) {
    const on = !r.favorite
    const res = await (r.kind === 'chat' ? window.api.chatLogs.favorite(r.id, on) : window.api.history.patch(r.id, { pinned: on }).then((): FavoriteResult => ({ ok: true }))).catch((e): FavoriteResult => ({ ok: false, reason: ipcMessage(e) }))
    if (!res.ok) failed(tr('couldntChangeFavorite'), res.reason)
  }

  const rowTint = (key: string | undefined) => (!key ? '' : key === currentId ? 'bg-active' : shownIds.includes(key) ? 'bg-hover' : '')

  /** where: 즐겨찾기 구역의 줄에만 붙이는 프로젝트 이름 */
  const conv = (r: ConvRow, where?: string) => {
    const sub = r.text || AGENT_NAME[r.agent]
    const live = r.openChatId ? chats[r.openChatId] : undefined
    const asking = approvals(r)
    const fresh = unread.has(r.id)
    const star = r.favorite === undefined ? null : { icon: r.favorite ? StarOff : Star, label: r.favorite ? tr('removeFromFavorites') : tr('addToFavorites'), onSelect: () => void favorite(r) }
    const menu: MenuAction[][] = [
      [{ icon: Columns2, label: tr('openBeside'), onSelect: () => show(r, true) }],
      [...(star ? [star] : []), { icon: Pencil, label: tr('rename'), onSelect: () => setRenaming(r) }, ...(projects.length ? [{ icon: FolderInput, label: tr('moveToProject'), onSelect: () => setMoving(r) }] : [])],
      [
        ...(live?.status === 'running' ? [{ icon: Square, label: tr('stopReply'), onSelect: () => window.api.chat.stop(live.id) }] : []),
        ...(live ? [{ icon: SquareX, label: tr('endChat'), danger: true, onSelect: () => onEnd(live.id) }] : []),
        // 기록이 아직 없는 대화는 끝내면 사라진다
        ...(r.favorite !== undefined ? [{ icon: Trash2, label: tr('deleteWord3'), danger: true, onSelect: () => onDelete(r) }] : [])
      ]
    ]
    return (
      <RightClickMenu key={r.key} groups={menu}>
        <li {...dragProps({ key: r.openChatId, title: r.title, open: () => onOpen(r) })} data-row={r.id} className={cn('group flex items-center rounded-md transition-colors hover:bg-hover', rowTint(r.openChatId))}>
          <button
            type="button"
            onClick={() => show(r)}
            title={`${r.title}\n${r.kind === 'chat' ? tr('chat') : tr('orchestration')} · ${AGENT_NAME[r.agent]} · ${tw(profileLabel(r.profile))}`}
            className={cn('min-w-0 flex-1 py-1.5 pr-2 text-left', where ? 'pl-2' : 'pl-6')}
          >
            <span className="flex items-center gap-2">
              <AgentMark agent={r.agent} named />
              <span className={cn('min-w-0 flex-1 truncate text-base', fresh && 'font-semibold')}>{r.title}</span>
              <span className="shrink-0 text-xs text-fg-faint">{when(r.updatedAt)}</span>
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 pl-5.5 text-sm text-fg-faint">
              {r.kind === 'orchestrator' && <Network size={14} strokeWidth={1.5} className="shrink-0" aria-label={tr('orchestration')} />}
              {where && <span className="max-w-28 shrink-0 truncate text-fg-muted">{where}</span>}
              {r.from && <span data-work-from className="min-w-0 max-w-40 shrink-0 truncate text-fg-muted">{tr('macWorkFrom', { name: r.from })}</span>}
              <span className="min-w-0 flex-1 truncate">{sub}</span>
              {r.profile !== 'default' && <span className="max-w-20 shrink-0 truncate">{r.profile}</span>}
              {asking > 0 && <ApprovalMark n={asking} />}
              {fresh && r.status !== 'running' && r.status !== 'background' ? <NewMark label={tr('newAnswer')} /> : r.status ? <StatusBadge status={r.status} label={!asking} /> : null}
            </span>
          </button>
          <RowMenu groups={menu} />
          {star && (
            <IconButton
              icon={Star}
              label={star.label}
              size="sm"
              className={cn('mr-1', r.favorite ? 'text-accent [&_svg]:fill-current' : 'hidden group-focus-within:inline-flex group-hover:inline-flex')}
              onClick={star.onSelect}
            />
          )}
        </li>
      </RightClickMenu>
    )
  }

  const terminal = ({ session, exit }: Props['terminals'][number]) => {
    const title = terminalTitle(session)
    const menu: MenuAction[][] = [[{ icon: Columns2, label: tr('openBeside'), onSelect: () => onShow(session.id, true) }], [{ icon: SquareX, label: tr('endTerminal'), danger: true, onSelect: () => onEnd(session.id) }]]
    return (
      <RightClickMenu key={session.id} groups={menu}>
        <li {...dragProps({ key: session.id, title, open: async () => session.id })} className={cn('group flex items-center rounded-md transition-colors hover:bg-hover', rowTint(session.id))}>
          <button type="button" onClick={() => onShow(session.id)} title={`${title}\n${tildify(session.cwd)}`} className="flex h-8 min-w-0 flex-1 items-center gap-2 pr-2 pl-2 text-left">
            <AgentMark agent={session.agent} />
            <span className="min-w-0 flex-1 truncate text-base">{title}</span>
            {exit !== null && <span className="shrink-0 text-sm text-warning">{tr('exited')}</span>}
          </button>
          <RowMenu groups={menu} />
        </li>
      </RightClickMenu>
    )
  }

  const conversations = (id: string, all: ConvRow[], first: number, starred = 0) => {
    const n = more[id] ?? first
    return (
      <ul id={`proj-${id}`}>
        {!all.length && <li className="py-1.5 pl-6 text-sm text-fg-faint">{!list ? tr('loading') : starred ? tr('allInFavorites') : tr('noChatsYet')}</li>}
        {all.slice(0, n).map((r) => conv(r, id === FAVORITES ? (projects.find((p) => p.id === r.projectId)?.name ?? tw(GENERAL_NAME)) : undefined))}
        {all.length > n && (
          <li className="py-1 pl-4">
            <Button size="sm" variant="ghost" onClick={() => setMore((m) => ({ ...m, [id]: n + PAGE }))}>
              {tr('showMore', { v: all.length - n })}
            </Button>
          </li>
        )}
      </ul>
    )
  }

  const head = (id: string, name: string, all: ConvRow[], p?: ProjectInfo) => {
    const on = searching || open.includes(id)
    const Chevron = on ? ChevronDown : ChevronRight
    const Icon = !p ? MessagesSquare : p.missing ? FolderX : on ? FolderOpen : Folder
    const running = all.filter((r) => r.status === 'running').length
    const background = all.filter((r) => r.status === 'background').length
    const asking = on ? 0 : all.reduce((n, r) => n + approvals(r), 0)
    const fresh = on ? 0 : all.filter((r) => unread.has(r.id)).length
    return (
      <div className="group flex h-8 items-center rounded-md pr-1 transition-colors hover:bg-hover">
        <button type="button" aria-expanded={on} aria-controls={`proj-${id}`} title={p ? tildify(p.path) : tr('chatsWithoutAProject', { tildify: tildify(baseDir) })} onClick={() => toggle(id)} className="flex h-full min-w-0 flex-1 items-center gap-1.5 pl-1 text-left">
          <Chevron size={14} strokeWidth={1.5} className="shrink-0 text-fg-faint" />
          <Icon size={16} strokeWidth={1.5} className={cn('shrink-0', p?.missing ? 'text-warning' : 'text-fg-muted')} />
          <span className="min-w-0 truncate text-base font-medium">{name}</span>
          {p?.missing && <span className="shrink-0 text-xs text-warning">{tr('folderMissing')}</span>}
          {asking > 0 && <ApprovalMark n={asking} />}
          {fresh > 0 && <NewMark label={tr('newAnswers', { n: fresh })} />}
          {running > 0 && !on && <span className="shrink-0 text-xs text-accent">{tr('running', { running })}</span>}
          {background > 0 && !on && <span className="shrink-0 text-xs text-accent">{tr('backgroundN', { n: background })}</span>}
        </button>
        {!p?.missing && <IconButton icon={Plus} label={tr('newIn', { name })} size="sm" onClick={() => onNew(p ? p.id : null)} />}
        {p && (
          <Menu>
            <MenuTrigger asChild>
              <IconButton icon={Ellipsis} label={tr('menu', { name })} size="sm" />
            </MenuTrigger>
            <MenuContent align="end">
              <MenuItem icon={p.pinned ? PinOff : Pin} onSelect={() => void patch(p.id, { pinned: !p.pinned })}>
                {p.pinned ? tr('unpin') : tr('pinToTop')}
              </MenuItem>
              <MenuItem icon={Settings2} onSelect={() => setEditing(p)}>
                {tr('nameDefaultModelInstructions')}
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={ListX} onSelect={() => void remove(p)}>
                {tr('removeFromList')}
              </MenuItem>
              <MenuLabel>{tr('theFolderFilesAndChats')}</MenuLabel>
            </MenuContent>
          </Menu>
        )}
      </div>
    )
  }

  const section = (label: string, items: typeof groups.pinned) =>
    items.length > 0 && (
      <section aria-label={label} className="pb-2">
        <h3 className="px-2 pt-1 pb-0.5 text-xs font-medium text-fg-faint">{label}</h3>
        {items.map(({ project: p, rows: r, starred }) => (
          <div key={p.id}>
            {head(p.id, p.name, r, p)}
            {(searching || open.includes(p.id)) && conversations(p.id, r, FEW, starred)}
          </div>
        ))}
      </section>
    )
  const nothing = searching && !groups.favorites.length && !groups.pinned.length && !groups.recent.length && !groups.general.length

  return (
    <aside aria-label={tr('projectsAndChats')} className="flex w-72 shrink-0 flex-col border-r border-line-subtle bg-panel">
      <div className="flex h-8 shrink-0 items-center border-b border-line-subtle pr-1 pl-3">
        <span className="flex-1 text-sm font-semibold">{tr('projects')}</span>
        <Menu>
          <MenuTrigger asChild>
            <IconButton icon={FolderPlus} label={tr('addProject')} />
          </MenuTrigger>
          <MenuContent align="end">
            <MenuItem icon={FolderOpen} onSelect={() => void pick()}>
              {tr('addAnExistingFolder')}
            </MenuItem>
            <MenuItem icon={FolderPlus} onSelect={() => setCreating(true)}>
              {tr('createANewFolder')}
            </MenuItem>
          </MenuContent>
        </Menu>
        <IconButton icon={X} label={tr('closeProjectList')} onClick={onClose} />
      </div>
      <div className="flex shrink-0 gap-2 px-3 pt-2">
        <Button className="flex-1" icon={Plus} onClick={() => onNew()}>
          {tr('newWord')}
        </Button>
      </div>
      <div className="relative shrink-0 px-3 py-2">
        <Search size={14} strokeWidth={1.5} className="pointer-events-none absolute top-1/2 left-5.5 -translate-y-1/2 text-fg-faint" />
        <Input className={cn('pl-8', !query && 'pr-14')} aria-label={tr('findProjectsAndChats')} placeholder={tr('findProjectsAndChats')} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} />
        {!query && (
          <button type="button" aria-label={tr('searchCommands')} title={tr('searchCommands')} onClick={onPalette} className="absolute top-1/2 right-5 flex -translate-y-1/2">
            <Kbd className="hover:text-fg">
              <ShortcutKeys id="palette" />
            </Kbd>
          </button>
        )}
      </div>
      {problem && (
        <p role="alert" className="mx-3 mb-2 rounded-md border border-line px-2.5 py-2 text-sm text-warning">
          {problem}
        </p>
      )}
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {macs.length > 0 && (
          <h3 data-this-mac className="flex h-8 items-center gap-1.5 px-2 text-base font-semibold">
            <Laptop size={16} strokeWidth={1.5} className="shrink-0 text-fg-muted" aria-hidden />
            {tr('macThis')}
          </h3>
        )}
        {terminals.length > 0 && !searching && (
          <section aria-label={tr('terminals')} className="pb-2">
            <h3 className="px-2 pt-1 pb-0.5 text-xs font-medium text-fg-faint">{tr('terminals')}</h3>
            <ul>{terminals.map(terminal)}</ul>
          </section>
        )}
        {groups.favorites.length > 0 && (
          <section aria-label={tr('favorites')} className="pb-2">
            <h3 className="px-2 pt-1 pb-0.5 text-xs font-medium text-fg-faint">{tr('favorites')}</h3>
            {conversations(FAVORITES, groups.favorites, PAGE)}
          </section>
        )}
        {section(tr('pinned'), groups.pinned)}
        {section(tr('recent'), groups.recent)}
        {!projects.length && !searching && !problem && (
          <p className="px-2 pt-1 pb-3 text-sm break-keep text-fg-faint">{tr('addAFolderAsA')}</p>
        )}
        {(!searching || groups.general.length > 0) && (
          <section aria-label={tw(GENERAL_NAME)}>
            {head(GENERAL, tw(GENERAL_NAME), groups.general)}
            {(searching || open.includes(GENERAL)) && conversations(GENERAL, groups.general, PAGE, groups.generalStarred)}
          </section>
        )}
        {nothing && <p className="px-2 py-6 text-center text-sm text-fg-faint">{tr('noMatchingProjectsOrChats')}</p>}
        <MacList query={query} currentId={currentId} shownIds={shownIds} onShow={onShow} onEnd={onEnd} />
      </div>
      {renaming && <RenameDialog name={renaming.title} onSave={(t) => rename(renaming, t)} onClose={() => setRenaming(null)} />}
      {moving && <MoveDialog title={moving.title} projects={projects} current={projects.some((p) => p.id === moving.projectId) ? moving.projectId! : GENERAL_PLACE} placed={!!moving.placed} onMove={(place) => move(moving, place)} onClose={() => setMoving(null)} />}
      {creating && <NewProjectDialog baseDir={baseDir} onCreated={expand} onClose={() => setCreating(false)} />}
      {editing && <ProjectSettingsDialog project={editing} onClose={() => setEditing(null)} />}
    </aside>
  )
}
