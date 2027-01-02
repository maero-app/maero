import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Columns2, Ellipsis, Folder, Monitor, Network, Plus, RefreshCw, Settings2, ShieldAlert, Square, SquareTerminal, SquareX } from 'lucide-react'
import { macFilesKey, macKey, macTermKey, threadOf, type MacPast, type MacTermInfo, type MacView } from '@shared/mac-remote'
import { shownStatus } from '@shared/background'
import { GENERAL_NAME } from '@shared/projects'
import type { ChatInfo } from '@shared/types'
import { approvalsOf } from '../lib/pendingPerms'
import { ipcMessage } from '../lib/ipcMessage'
import { cn } from '../lib/cn'
import { dragProps } from '../lib/paneDrag'
import { openSettings } from '../lib/settingsNav'
import { toast } from '../lib/toast'
import { macData, macTermName, useMacs } from '../lib/useMacs'
import { Button, IconButton } from '../ui/button'
import { ActionItems, Menu, MenuContent, MenuTrigger, RightClickMenu, type MenuAction } from '../ui/menu'
import { AGENT_NAME, AgentMark, StatusBadge } from '../ui/status'
import MacNewDialog from './MacNewDialog'
import { MacGrantOff, MacOffline, MacWaiting } from './MacStatus'
import { tr, tw, locale } from '../lib/i18n'

interface Props {
  query: string
  currentId: string | null
  shownIds: string[]
  onShow(key: string, beside?: boolean): void
  onEnd(key: string): void
}

const PAST = 20
const CLOSED_KEY = 'closedMacs'
const loadClosed = (): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
const has = (q: string, ...words: (string | undefined)[]) => !q || words.some((w) => w?.toLowerCase().includes(q))

/** 왼쪽 목록에서 상대 맥들의 자리. 이 맥의 프로젝트와 섞이지 않게 맥마다 따로 묶는다 */
export default function MacList(p: Props) {
  const { views } = useMacs()
  const [closed, setClosed] = useState(loadClosed)
  useEffect(() => localStorage.setItem(CLOSED_KEY, JSON.stringify(closed)), [closed])
  return views.map((v) => <MacGroup key={v.id} {...p} mac={v} open={!!p.query || !closed.includes(v.id)} onToggle={() => setClosed((c) => (c.includes(v.id) ? c.filter((x) => x !== v.id) : [...c, v.id]))} />)
}

function MacGroup({ mac, query, currentId, shownIds, open, onToggle, onShow, onEnd }: Props & { mac: MacView; open: boolean; onToggle(): void }) {
  const { chats, projects, perms } = macData(useMacs(), mac.id)
  const [creating, setCreating] = useState(false)
  const [showPast, setShowPast] = useState(false)
  const online = mac.state === 'online'
  const can = (f: string) => online && mac.features.includes(f)
  const q = query.trim().toLowerCase()
  const nameOf = (id?: string) => projects.find((x) => x.id === id)?.name ?? tw(GENERAL_NAME)
  const roots = chats.filter((c) => !c.parentId || !chats.some((x) => x.id === c.parentId))
  const workers = (c: ChatInfo) => chats.filter((w) => w.parentId === c.id)
  const groups = [...new Set(roots.map((c) => projects.find((x) => x.id === c.projectId)?.id))]
    .map((id) => ({ id: id ?? '', name: nameOf(id), rows: roots.filter((c) => (projects.some((x) => x.id === c.projectId) ? c.projectId : undefined) === id && (has(q, c.title, nameOf(id)) || workers(c).some((w) => has(q, w.title)))) }))
    .filter((g) => g.rows.length)
    .sort((a, b) => Number(!a.id) - Number(!b.id) || a.name.localeCompare(b.name, locale()))
  const Chevron = open ? ChevronDown : ChevronRight
  const asking = online ? perms.length : 0

  const row = (c: ChatInfo, worker = false) => {
    const key = macKey(mac.id, threadOf(c))
    const n = online ? approvalsOf(c.id, chats, perms) : 0
    const menu: MenuAction[][] = [
      [{ icon: Columns2, label: tr('openBeside'), onSelect: () => onShow(key, true) }],
      [
        ...(c.status === 'running' && online ? [{ icon: Square, label: tr('stopReply'), onSelect: () => void window.api.macs.stop(mac.id, c.id).catch((e) => toast.error(tw(ipcMessage(e)))) }] : []),
        { icon: SquareX, label: tr('endChat'), danger: true, disabled: !online, onSelect: () => onEnd(key) }
      ]
    ]
    return (
      <RightClickMenu key={c.id} groups={menu}>
        <li {...dragProps({ key, title: c.title, open: async () => key })} data-mac-row={key} className={cn('group flex items-center rounded-md transition-colors hover:bg-hover', key === currentId ? 'bg-active' : shownIds.includes(key) && 'bg-hover')}>
          <button type="button" onClick={() => onShow(key)} title={`${mac.name}\n${c.title} · ${AGENT_NAME[c.agent]}`} className={cn('flex h-8 min-w-0 flex-1 items-center gap-2 pr-2 text-left', worker ? 'pl-11' : 'pl-6', !online && 'text-fg-faint')}>
            <AgentMark agent={c.agent} named />
            {c.role === 'orchestrator' && <Network size={14} strokeWidth={1.5} className="shrink-0 text-fg-faint" aria-label={tr('orchestration')} />}
            <span className="min-w-0 flex-1 truncate text-base">{c.title}</span>
            {c.from && <Monitor size={14} strokeWidth={1.5} className="shrink-0 text-fg-faint" aria-label={tr('macWorkFrom', { name: c.from })} />}
            {n > 0 && <ShieldAlert size={14} strokeWidth={1.75} className="shrink-0 text-warning" aria-label={tr('foldedApprovals', { n })} />}
            {online && <StatusBadge status={shownStatus(c, chats)} label={false} />}
          </button>
          <Menu>
            <MenuTrigger asChild>
              <IconButton icon={Ellipsis} label={tr('paneMore')} size="sm" className="mr-1 hidden group-focus-within:inline-flex group-hover:inline-flex data-[state=open]:inline-flex" />
            </MenuTrigger>
            <MenuContent align="end">
              <ActionItems groups={menu} />
            </MenuContent>
          </Menu>
        </li>
      </RightClickMenu>
    )
  }

  return (
    <section aria-label={mac.name} data-mac-group={mac.id} className="mt-1 border-t border-line pt-1 pb-2">
      <div className="flex h-8 items-center rounded-md pr-1 transition-colors hover:bg-hover">
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex h-full min-w-0 flex-1 items-center gap-1.5 pl-1 text-left">
          <Chevron size={14} strokeWidth={1.5} className="shrink-0 text-fg-faint" />
          <Monitor size={16} strokeWidth={1.5} className="shrink-0 text-accent" />
          <span className="min-w-0 truncate text-base font-semibold">{mac.name}</span>
          <span className={cn('size-2 shrink-0 rounded-full', online ? 'bg-success' : 'bg-warning')} role="img" aria-label={online ? tr('connected') : tr('notConnected')} />
          {!open && asking > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 text-sm text-warning">
              <ShieldAlert size={14} strokeWidth={1.75} aria-hidden />
              {tr('foldedApprovals', { n: asking })}
            </span>
          )}
        </button>
        {can('new') && <IconButton icon={Plus} label={tr('newIn', { name: mac.name })} size="sm" onClick={() => setCreating(true)} />}
        <Menu>
          <MenuTrigger asChild>
            <IconButton icon={Ellipsis} label={tr('menu', { name: mac.name })} size="sm" />
          </MenuTrigger>
          <MenuContent align="end">
            <ActionItems
              label={mac.version ? tr('macVersion', { v: mac.version }) : online ? tr('macOldVersion') : undefined}
              groups={[[{ icon: RefreshCw, label: tr('macRetry'), disabled: online || mac.issue === 'revoked', onSelect: () => void window.api.macs.retry(mac.id) }, { icon: Settings2, label: tr('macManage'), onSelect: () => openSettings('macs') }]]}
            />
          </MenuContent>
        </Menu>
      </div>
      {open && (
        <>
          <MacOffline mac={mac} className="mx-1 my-1" />
          <MacWaiting mac={mac} className="mx-1 my-1" />
          {groups.map((g) => (
            <div key={g.id}>
              <h4 className="truncate px-2 pt-1 pb-0.5 pl-6 text-xs font-medium text-fg-faint">{g.name}</h4>
              <ul>{g.rows.flatMap((c) => [row(c), ...workers(c).map((w) => row(w, true))])}</ul>
            </div>
          ))}
          {online && !groups.length && !q && <p className="py-1.5 pl-6 text-sm text-fg-faint">{tr('macNoChats')}</p>}
          {can('open') && (
            <>
              <button type="button" aria-expanded={showPast || !!q} onClick={() => setShowPast((v) => !v)} className="flex h-7 w-full items-center gap-1.5 rounded-md pl-5 text-left text-sm text-fg-muted hover:bg-hover hover:text-fg">
                {showPast || q ? <ChevronDown size={14} strokeWidth={1.5} /> : <ChevronRight size={14} strokeWidth={1.5} />}
                {tr('macPast')}
              </button>
              {(showPast || !!q) && <Past mac={mac} query={q} open={new Set(chats.map(threadOf))} nameOf={nameOf} onShow={onShow} />}
            </>
          )}
          {/* grants가 없으면 파일과 터미널을 모르는 옛 판이다 */}
          {online && mac.grants && <Tools mac={mac} query={q} currentId={currentId} shownIds={shownIds} onShow={onShow} onEnd={onEnd} />}
        </>
      )}
      {creating && <MacNewDialog mac={mac} onClose={() => setCreating(false)} onCreated={(chat) => onShow(macKey(mac.id, chat))} />}
    </section>
  )
}

/** 상대 맥의 닫힌 지난 대화. 누르면 상대 맥에서 다시 열고 이 창에 보인다 */
function Past({ mac, query, open, nameOf, onShow }: { mac: MacView; query: string; open: Set<string>; nameOf(id?: string): string; onShow(key: string): void }) {
  const [list, setList] = useState<MacPast[] | null>(null)
  const [n, setN] = useState(PAST)
  const [busy, setBusy] = useState('')
  useEffect(() => {
    let live = true
    let t: ReturnType<typeof setTimeout> | undefined
    const load = () => window.api.macs.past(mac.id).then((l) => live && setList(l), () => live && setList((c) => c ?? []))
    void load()
    // 상대 맥에서 답이 끝날 때마다 바뀌므로 모아서 다시 받는다
    const off = window.api.macs.onEvent((e) => {
      if (e.k !== 'past' || e.id !== mac.id) return
      clearTimeout(t)
      t = setTimeout(() => void load(), 1000)
    })
    return () => {
      live = false
      clearTimeout(t)
      off()
    }
  }, [mac.id])
  const rows = (list ?? []).filter((r) => !open.has(r.id) && has(query, r.title, nameOf(r.projectId)))
  async function show(r: MacPast) {
    setBusy(r.id)
    try {
      await window.api.macs.open(mac.id, r.kind, r.id)
      onShow(macKey(mac.id, r.id))
    } catch (e) {
      toast.error(tr('macCantOpen'), { description: tw(ipcMessage(e)) })
    }
    setBusy('')
  }
  return (
    <ul>
      {!rows.length && <li className="py-1.5 pl-6 text-sm text-fg-faint">{list ? tr('macNoPast') : tr('loading')}</li>}
      {rows.slice(0, n).map((r) => (
        <li key={r.id}>
          <button type="button" disabled={!!busy} onClick={() => void show(r)} title={`${mac.name}\n${r.title} · ${nameOf(r.projectId)}`} className="flex h-8 w-full items-center gap-2 rounded-md pr-2 pl-6 text-left text-fg-muted hover:bg-hover hover:text-fg disabled:opacity-60">
            <AgentMark agent={r.agent} named />
            {r.kind === 'orchestrator' && <Network size={14} strokeWidth={1.5} className="shrink-0 text-fg-faint" aria-label={tr('orchestration')} />}
            <span className="min-w-0 flex-1 truncate text-base">{r.title}</span>
            <span className="shrink-0 text-xs text-fg-faint">{new Date(r.updatedAt).toLocaleDateString(locale(), { month: 'numeric', day: 'numeric' })}</span>
          </button>
        </li>
      ))}
      {rows.length > n && (
        <li className="py-1 pl-4">
          <Button size="sm" variant="ghost" onClick={() => setN(n + PAST * 3)}>
            {tr('showMore', { v: rows.length - n })}
          </Button>
        </li>
      )}
    </ul>
  )
}

/** 상대 맥의 파일과 터미널. 꺼져 있으면 켜는 곳을 알린다 */
function Tools({ mac, query, currentId, shownIds, onShow, onEnd }: Props & { mac: MacView }) {
  const macs = useMacs()
  const { projects } = macData(macs, mac.id)
  const terms = macs.terms[mac.id] ?? []
  const [open, setOpen] = useState<{ files?: boolean; terminal?: boolean }>({})
  const [busy, setBusy] = useState(false)
  const grants = mac.grants!
  const files = projects.filter((p) => !p.missing && has(query, p.name))
  const shown = terms.filter((t) => has(query, t.folder, AGENT_NAME[t.agent]))

  async function start(project: string) {
    if (busy) return
    setBusy(true)
    setOpen((o) => ({ ...o, terminal: true }))
    try {
      onShow(macTermKey(mac.id, await window.api.macs.termOpen(mac.id, project, 80, 24)))
    } catch (e) {
      toast.error(tr('macTermCantOpen'), { description: tw(ipcMessage(e)) })
    }
    setBusy(false)
  }
  const item = (key: string, title: string, icon: ReactNode, end?: boolean) => {
    const menu: MenuAction[][] = [[{ icon: Columns2, label: tr('openBeside'), onSelect: () => onShow(key, true) }], ...(end ? [[{ icon: SquareX, label: tr('endTerminal'), danger: true, onSelect: () => onEnd(key) }]] : [])]
    return (
      <RightClickMenu key={key} groups={menu}>
        <li {...dragProps({ key, title, open: async () => key })} data-mac-row={key} className={cn('group flex items-center rounded-md transition-colors hover:bg-hover', key === currentId ? 'bg-active' : shownIds.includes(key) && 'bg-hover')}>
          <button type="button" onClick={() => onShow(key)} title={`${mac.name}\n${title}`} className="flex h-8 min-w-0 flex-1 items-center gap-2 pr-2 pl-6 text-left">
            {icon}
            <span className="min-w-0 flex-1 truncate text-base">{title}</span>
          </button>
          <Menu>
            <MenuTrigger asChild>
              <IconButton icon={Ellipsis} label={tr('paneMore')} size="sm" className="mr-1 hidden group-focus-within:inline-flex group-hover:inline-flex data-[state=open]:inline-flex" />
            </MenuTrigger>
            <MenuContent align="end">
              <ActionItems groups={menu} />
            </MenuContent>
          </Menu>
        </li>
      </RightClickMenu>
    )
  }
  const head = (what: 'files' | 'terminal', label: string, extra?: ReactNode) => {
    const on = open[what] || !!query
    const C = on ? ChevronDown : ChevronRight
    return (
      <div className="flex h-7 items-center rounded-md pr-1 hover:bg-hover">
        <button type="button" data-mac-tool={what} aria-expanded={on} onClick={() => setOpen((o) => ({ ...o, [what]: !o[what] }))} className="flex h-full min-w-0 flex-1 items-center gap-1.5 pl-5 text-left text-sm text-fg-muted hover:text-fg">
          <C size={14} strokeWidth={1.5} />
          {label}
        </button>
        {extra}
      </div>
    )
  }
  const usable = projects.filter((p) => !p.missing)
  const termName = (t: MacTermInfo) => ([t.agent !== 'shell' && AGENT_NAME[t.agent], macTermName(terms, t)].filter(Boolean).join(' · '))
  return (
    <>
      {head('files', tr('macFiles'))}
      {(open.files || !!query) &&
        (grants.files ? (
          <ul>
            {files.map((p) => item(macFilesKey(mac.id, p.id), p.name, <Folder size={16} strokeWidth={1.5} className="shrink-0 text-fg-faint" aria-hidden />))}
            {!files.length && <li className="py-1.5 pl-6 text-sm text-fg-faint">{tr('macNoProjects')}</li>}
          </ul>
        ) : (
          <MacGrantOff mac={mac} what="files" className="mx-1 my-1" />
        ))}
      {head(
        'terminal',
        tr('terminal'),
        grants.terminal && usable.length > 0 && (
          <Menu>
            <MenuTrigger asChild>
              <IconButton icon={Plus} label={tr('macNewTerm', { name: mac.name })} size="sm" disabled={busy} />
            </MenuTrigger>
            <MenuContent align="end">
              <ActionItems label={tr('macPickProject')} groups={[usable.map((p) => ({ icon: Folder, label: p.name, onSelect: () => void start(p.id) }))]} />
            </MenuContent>
          </Menu>
        )
      )}
      {(open.terminal || !!query) &&
        (grants.terminal ? (
          <ul>
            {shown.map((t) => item(macTermKey(mac.id, t.id), termName(t), t.agent === 'shell' ? <SquareTerminal size={16} strokeWidth={1.5} className="shrink-0 text-fg-faint" aria-hidden /> : <AgentMark agent={t.agent} />, true))}
            {!shown.length && <li className="py-1.5 pl-6 text-sm text-fg-faint">{tr('macNoTerms')}</li>}
          </ul>
        ) : (
          <MacGrantOff mac={mac} what="terminal" className="mx-1 my-1" />
        ))}
    </>
  )
}
