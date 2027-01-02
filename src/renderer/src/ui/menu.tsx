import { Fragment, type ReactNode } from 'react'
import { ContextMenu as C, DropdownMenu as M } from 'radix-ui'
import type { IconType } from './status'
import { Kbd } from './kbd'

export const Menu = M.Root
export const MenuTrigger = M.Trigger

/** 메뉴에서 고른 일이 대화상자를 열었으면 포커스를 메뉴 버튼으로 되돌리지 않는다 (대화상자가 첫 포커스를 정한다) */
const keepDialogFocus = (e: Event) => {
  if (document.querySelector('[role=dialog][data-state=open]')) e.preventDefault()
}

export function MenuContent({ children, align = 'start' }: { children: ReactNode; align?: 'start' | 'end' }) {
  return (
    <M.Portal>
      <M.Content
        onCloseAutoFocus={keepDialogFocus}
        align={align}
        sideOffset={4}
        collisionPadding={8}
        className="z-50 min-w-56 animate-in rounded-lg bg-overlay p-1 shadow-overlay"
      >
        {children}
      </M.Content>
    </M.Portal>
  )
}

const ITEM = 'flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-base text-fg outline-none select-none data-[disabled]:text-fg-faint data-[highlighted]:bg-active'

interface ItemProps {
  icon?: IconType
  iconClass?: string
  shortcut?: ReactNode
  hint?: string
  disabled?: boolean
  /** AI가 마에로를 조작하는 동안 잠근다 (lib/aiControl.ts) */
  'data-guard'?: boolean
  /** 고른 뒤에도 메뉴를 열어 두려면 e.preventDefault() */
  onSelect(e: Event): void
  children: ReactNode
}

export function MenuItem({ icon: I, iconClass, shortcut, hint, disabled, onSelect, children, ...rest }: ItemProps) {
  return (
    <M.Item data-guard={rest['data-guard'] ? '' : undefined} onSelect={onSelect} disabled={disabled} className={ITEM}>
      {I && <I size={16} strokeWidth={1.5} className={iconClass ?? 'text-fg-muted'} />}
      <span className="flex-1">{children}</span>
      {hint && <span className="text-sm text-fg-faint">{hint}</span>}
      {shortcut && <Kbd>{shortcut}</Kbd>}
    </M.Item>
  )
}

export interface MenuAction {
  icon: IconType
  label: string
  disabled?: boolean
  /** 끝내기·지우기처럼 되돌리기 어려운 것 */
  danger?: boolean
  onSelect(): void
}

const iconColor = (a: MenuAction) => (a.danger ? 'text-danger' : 'text-fg-muted')

/** 묶음 사이에 선을 넣은 메뉴 항목들 (빈 묶음은 건너뛴다) */
export function ActionItems({ label, groups }: { label?: string; groups: MenuAction[][] }) {
  return (
    <>
      {label && <MenuLabel>{label}</MenuLabel>}
      {groups.filter((g) => g.length).map((g, i) => (
        <Fragment key={i}>
          {i > 0 && <MenuSeparator />}
          {g.map((a) => (
            <MenuItem key={a.label} icon={a.icon} iconClass={iconColor(a)} disabled={a.disabled} onSelect={a.onSelect}>
              {a.label}
            </MenuItem>
          ))}
        </Fragment>
      ))}
    </>
  )
}

/** 우클릭 메뉴. children은 우클릭을 받을 요소 하나다 */
export function RightClickMenu({ children, groups }: { children: ReactNode; groups: MenuAction[][] }) {
  return (
    <C.Root>
      <C.Trigger asChild>{children}</C.Trigger>
      <C.Portal>
        <C.Content onCloseAutoFocus={keepDialogFocus} collisionPadding={8} className="z-50 min-w-56 animate-in rounded-lg bg-overlay p-1 shadow-overlay">
          {groups.filter((g) => g.length).map((g, i) => (
            <Fragment key={i}>
              {i > 0 && <C.Separator className="my-1 h-px bg-line-subtle" />}
              {g.map((a) => (
                <C.Item key={a.label} disabled={a.disabled} onSelect={a.onSelect} className={ITEM}>
                  <a.icon size={16} strokeWidth={1.5} className={iconColor(a)} />
                  <span className="flex-1">{a.label}</span>
                </C.Item>
              ))}
            </Fragment>
          ))}
        </C.Content>
      </C.Portal>
    </C.Root>
  )
}

export const MenuSeparator = () => <M.Separator className="my-1 h-px bg-line-subtle" />
export const MenuLabel = ({ children }: { children: ReactNode }) => (
  <M.Label className="px-2 pt-1.5 pb-1 text-xs font-medium text-fg-faint">{children}</M.Label>
)
