import { Command } from 'cmdk'
import { Ellipsis, Folder, FolderX, Network, Search } from 'lucide-react'
import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { GENERAL_NAME, type ProjectInfo } from '@shared/projects'
import type { ChatInfo, SessionSummary } from '@shared/types'
import { Kbd } from '../ui/kbd'
import { AGENT_LOGO, AGENT_TEXT, type IconType } from '../ui/status'
import { tr, tw } from '../lib/i18n'
import { PALETTE_PAGE, countUse, loadUsed, searchPalette, type PaletteGroup } from '../lib/paletteSearch'
import { convRows, type ConvRow } from '../lib/projectRows'
import { useChatLogs } from '../lib/useChatLogs'
import { useProjects } from '../lib/useProjects'

export interface PaletteItem {
  id: string
  group: string
  label: string
  icon: IconType
  iconClass?: string
  keywords?: string[]
  shortcut?: ReactNode
  run(): void
}

interface BodyProps {
  items: PaletteItem[]
  chats: Record<string, ChatInfo>
  history: SessionSummary[]
  currentId: string | null
  /** 왼쪽 목록에서 누른 것과 같게 연다 */
  onChat(r: ConvRow): void
  onProject(p: ProjectInfo): void
  onClose(): void
}
interface Props extends Omit<BodyProps, 'onClose'> {
  open: boolean
  onOpenChange(v: boolean): void
}

/** Cmd+K: 명령, 프로젝트, 대화를 한곳에서 찾아 연다 */
export default function CommandPalette({ open, onOpenChange, ...body }: Props) {
  const [value, setValue] = useState('')
  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label={tr('searchCommands')}
      shouldFilter={false}
      value={value}
      onValueChange={setValue}
      overlayClassName="fixed inset-0 z-40 bg-app/60"
      contentClassName="fixed top-[18%] left-1/2 z-50 w-[560px] max-w-[calc(100vw-48px)] -translate-x-1/2 animate-in overflow-hidden rounded-xl bg-overlay shadow-overlay"
    >
      <Body {...body} onSelect={setValue} onClose={() => onOpenChange(false)} />
    </Command.Dialog>
  )
}

const HEADING =
  '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-fg-faint'

const headingOf = (g: PaletteGroup<PaletteItem>) => (g.kind === 'projects' ? tr('projects') : g.kind === 'chats' ? tr(g.recent ? 'recentChats' : 'chats') : g.frequent ? tr('frequentCommands') : g.name)
const firstOf = (g: PaletteGroup<PaletteItem> | undefined) => (!g ? '' : g.kind === 'chats' ? g.items[0].key : g.kind === 'projects' ? `p:${g.items[0].id}` : g.items[0].id)

/** 열려 있을 때만 있다: 닫혀 있으면 목록을 읽거나 찾지 않는다 */
function Body({ items, chats, history, currentId, onChat, onProject, onClose, onSelect }: BodyProps & { onSelect(id: string): void }) {
  const { projects } = useProjects()
  const list = useChatLogs(projects)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PALETTE_PAGE)
  const [used] = useState(loadUsed)
  const rows = useMemo(() => convRows(list ?? [], history, chats, projects), [list, history, chats, projects])
  const groups = searchPalette({ commands: items, rows, projects, query, used, currentId, limit })
  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects])
  const first = firstOf(groups[0])
  // 찾는 글이 바뀌면 맨 위를 고른다. 화살표로 옮긴 뒤 목록만 바뀌면 그대로 둔다
  useLayoutEffect(() => onSelect(first), [query, first])
  const pick = (run: () => void) => () => {
    onClose()
    run()
  }
  return (
    <>
      <div className="flex h-11 items-center gap-2 border-b border-line-subtle px-3">
        <Search size={16} strokeWidth={1.5} className="text-fg-faint" />
        <Command.Input value={query} onValueChange={(v) => (setQuery(v), setLimit(PALETTE_PAGE))} placeholder={tr('searchCommands')} className="h-full flex-1 bg-transparent text-md outline-none" />
        <Kbd>Esc</Kbd>
      </div>
      <Command.List className="max-h-80 overflow-y-auto p-1">
        {!groups.length && <p role="status" className="px-3 py-6 text-center text-sm text-fg-faint">{list ? tr('noMatchingCommands') : tr('loading')}</p>}
        {groups.map((g) => (
          <Command.Group key={`${g.kind}-${g.kind === 'commands' ? g.name : ''}`} heading={headingOf(g)} className={HEADING}>
            {g.kind === 'commands' &&
              g.items.map((i) => (
                <Row key={i.id} id={i.id} icon={i.icon} iconClass={i.iconClass} label={i.label} onSelect={pick(() => (countUse(i.id), i.run()))}>
                  {i.shortcut && <Kbd>{i.shortcut}</Kbd>}
                </Row>
              ))}
            {g.kind === 'projects' &&
              g.items.map((p) => (
                <Row key={p.id} id={`p:${p.id}`} icon={p.missing ? FolderX : Folder} iconClass={p.missing ? 'text-warning' : undefined} label={p.name} onSelect={pick(() => onProject(p))}>
                  {p.missing && <span className="shrink-0 text-xs text-warning">{tr('folderMissing')}</span>}
                </Row>
              ))}
            {g.kind === 'chats' &&
              g.items.map((r) => (
                <Row key={r.key} id={r.key} icon={r.kind === 'orchestrator' ? Network : AGENT_LOGO[r.agent]} iconClass={r.kind === 'orchestrator' ? undefined : AGENT_TEXT[r.agent]} label={r.title} onSelect={pick(() => onChat(r))}>
                  <span className="max-w-40 shrink-0 truncate text-sm text-fg-faint">{(r.projectId && names.get(r.projectId)) || tw(GENERAL_NAME)}</span>
                </Row>
              ))}
            {g.kind !== 'commands' && g.more > 0 && <Row id={`more-${g.kind}`} icon={Ellipsis} label={tr('showMore', { v: g.more })} onSelect={() => setLimit((n) => n + PALETTE_PAGE * 2)} />}
          </Command.Group>
        ))}
      </Command.List>
    </>
  )
}

function Row({ id, icon: I, iconClass, label, onSelect, children }: { id: string; icon: IconType; iconClass?: string; label: string; onSelect(): void; children?: ReactNode }) {
  return (
    <Command.Item value={id} onSelect={onSelect} className="flex h-8 cursor-default items-center gap-2.5 rounded-md px-2 text-base select-none data-[selected=true]:bg-active">
      <I size={16} strokeWidth={1.5} className={iconClass ?? 'text-fg-muted'} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {children}
    </Command.Item>
  )
}
