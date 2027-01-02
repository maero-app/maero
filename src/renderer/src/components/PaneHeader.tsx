import type { ReactNode } from 'react'
import { Ellipsis, FoldHorizontal, Monitor, X } from 'lucide-react'
import { cn } from '../lib/cn'
import { usePane } from '../lib/pane'
import { dragProps } from '../lib/paneDrag'
import { IconButton } from '../ui/button'
import { ActionItems, Menu, MenuContent, MenuTrigger, type MenuAction } from '../ui/menu'
import { AgentMark, AGENT_NAME, type AgentId } from '../ui/status'
import { tr } from '../lib/i18n'

export interface HeaderAction extends MenuAction {
  pressed?: boolean
  /** 아이콘 버튼일 때의 색 */
  className?: string
}

interface Props {
  /** 상대 맥의 대화면 그 맥의 이름. 좁아도 늘 맨 앞에 보인다 */
  place?: string
  /** 어느 대화인지 아직 모른다: 맥 이름만 보인다 */
  bare?: boolean
  agent: AgentId
  /** 에이전트 이름 옆의 역할 표시 (오케스트레이터, 작업자) */
  role?: string
  /** 흐린 글씨로 보여 줄 폴더나 제목. 길면 줄임표 */
  sub?: string
  subTitle?: string
  /** 이 대화를 하는 계정. 좁은 칸에서는 더 보기 메뉴 맨 위에 온다 */
  account?: string
  /** 상태 표시 등 이름 뒤에 붙는 요소 */
  meta?: ReactNode
  /** 넓으면 아이콘 버튼, 좁으면 더 보기 메뉴에 들어가는 것 */
  actions: HeaderAction[]
  /** 늘 더 보기 메뉴에 있는 것 (중지, 끝내기) */
  more: MenuAction[]
}

/**
 * 칸 머리줄 (32px): 에이전트 점·이름 · 역할 · 프로젝트나 폴더 · 계정 · 상태 | 아이콘 버튼.
 * 왼쪽 묶음은 넘치면 안에서 잘리고 오른쪽 버튼은 줄지 않아 서로 겹치지 않는다. 끌어서 칸을 나누거나 옮긴다
 */
export default function PaneHeader({ place, bare, agent, role, sub, subTitle, account, meta, actions, more }: Props) {
  const pane = usePane()
  const compact = !!pane?.compact
  return (
    <div
      data-pane-head
      {...(pane ? dragProps({ key: pane.id, title: pane.title, open: async () => pane.id }) : {})}
      className={cn('flex h-8 shrink-0 cursor-grab items-center gap-1 border-b border-line-subtle bg-panel pr-1 pl-3 active:cursor-grabbing', pane?.current && 'bg-elevated')}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
        {place && (
          <span data-pane-place title={tr('macOther', { name: place })} className="inline-flex max-w-[45%] shrink-0 items-center gap-1 rounded-sm bg-accent-soft px-1.5 py-0.5 text-sm font-semibold text-accent">
            <Monitor size={14} strokeWidth={1.5} className="shrink-0" aria-label={tr('macOther', { name: place })} />
            <span className="truncate">{place}</span>
          </span>
        )}
        {!bare && <AgentMark agent={agent} />}
        {!bare && <span className="shrink-0 text-sm font-semibold">{AGENT_NAME[agent]}</span>}
        {role && <span className="min-w-4 shrink-[2] truncate text-sm text-fg-muted" title={role}>{role}</span>}
        {sub && (
          <span className="min-w-6 shrink-[20] truncate text-sm text-fg-faint" title={subTitle ?? sub}>
            {sub}
          </span>
        )}
        {account && !compact && (
          <span className="max-w-48 shrink-0 truncate border-l border-line pl-2 text-sm text-fg-faint" title={tr('account2', { account })}>
            {account}
          </span>
        )}
        {meta}
      </div>
      <div className="flex shrink-0 items-center">
        {!compact &&
          actions.map((a) => <IconButton key={a.label} icon={a.icon} label={a.label} disabled={a.disabled} aria-pressed={a.pressed} className={a.className} onClick={a.onSelect} />)}
        {!bare && <Menu>
          <MenuTrigger asChild>
            <IconButton data-pane-more icon={Ellipsis} label={tr('paneMore')} />
          </MenuTrigger>
          <MenuContent align="end">
            <ActionItems label={compact && account ? tr('account2', { account }) : undefined} groups={[compact ? actions : [], more]} />
          </MenuContent>
        </Menu>}
        {pane && (
          <>
            <IconButton data-pane-fold icon={FoldHorizontal} label={tr('foldPane')} onClick={pane.fold} />
            <IconButton data-pane-close icon={X} label={tr('closePane')} onClick={pane.close} />
          </>
        )}
      </div>
    </div>
  )
}
