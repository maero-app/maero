import { Command } from 'cmdk'
import { Search } from 'lucide-react'
import type { ReactNode } from 'react'
import { Kbd } from '../ui/kbd'
import type { IconType } from '../ui/status'
import { tr } from '../lib/i18n'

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

interface Props {
  open: boolean
  onOpenChange(v: boolean): void
  items: PaletteItem[]
}

/** 명령 팔레트 (Cmd+K): 새 대화, 규칙, 프로필, 브라우저 등 모든 동작을 검색해서 실행 */
export default function CommandPalette({ open, onOpenChange, items }: Props) {
  const groups = [...new Set(items.map((i) => i.group))]
  // cmdk는 value가 같은 줄을 한꺼번에 고른 것으로 본다. 이름이 겹치면 뒤에 번호를 붙여 가른다
  const seen = new Map<string, number>()
  const values = new Map(
    items.map((i) => {
      const n = (seen.get(i.label) ?? 0) + 1
      seen.set(i.label, n)
      return [i.id, n > 1 ? `${i.label} ${n}` : i.label]
    })
  )
  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label={tr('commandPalette')}
      overlayClassName="fixed inset-0 z-40 bg-app/60"
      contentClassName="fixed top-[18%] left-1/2 z-50 w-[560px] max-w-[calc(100vw-48px)] -translate-x-1/2 animate-in overflow-hidden rounded-xl bg-overlay shadow-overlay"
    >
      <div className="flex h-11 items-center gap-2 border-b border-line-subtle px-3">
        <Search size={16} strokeWidth={1.5} className="text-fg-faint" />
        <Command.Input placeholder={tr('searchCommands')} className="h-full flex-1 bg-transparent text-md outline-none" />
        <Kbd>Esc</Kbd>
      </div>
      <Command.List className="max-h-80 overflow-y-auto p-1">
        <Command.Empty className="px-3 py-6 text-center text-sm text-fg-faint">{tr('noMatchingCommands')}</Command.Empty>
        {groups.map((g) => (
          <Command.Group key={g} heading={g} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-fg-faint">
            {items
              .filter((i) => i.group === g)
              .map((i) => (
                <Command.Item
                  key={i.id}
                  value={values.get(i.id)}
                  keywords={i.keywords}
                  onSelect={() => {
                    onOpenChange(false)
                    i.run()
                  }}
                  className="flex h-8 cursor-default items-center gap-2.5 rounded-md px-2 text-base select-none data-[selected=true]:bg-active"
                >
                  <i.icon size={16} strokeWidth={1.5} className={i.iconClass ?? 'text-fg-muted'} />
                  <span className="flex-1">{i.label}</span>
                  {i.shortcut && <Kbd>{i.shortcut}</Kbd>}
                </Command.Item>
              ))}
          </Command.Group>
        ))}
      </Command.List>
    </Command.Dialog>
  )
}
