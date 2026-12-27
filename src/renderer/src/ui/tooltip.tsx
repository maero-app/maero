import type { ReactNode } from 'react'
import { Tooltip } from 'radix-ui'
import { Kbd } from './kbd'

/** 앱 전체에 한 번 둔다. 툴팁은 500ms 뒤에 뜬다 */
export function TipProvider({ children }: { children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={500} skipDelayDuration={200}>
      {children}
    </Tooltip.Provider>
  )
}

interface TipProps {
  label: ReactNode
  shortcut?: ReactNode
  side?: 'top' | 'bottom' | 'left' | 'right'
  children: ReactNode
}

/** 아이콘 버튼 등에 붙는 툴팁 (title 속성 대신) */
export function Tip({ label, shortcut, side = 'bottom', children }: TipProps) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="z-50 flex max-w-80 animate-in items-center gap-2 rounded-md bg-overlay px-2 py-1 text-sm text-fg shadow-overlay"
        >
          {label}
          {shortcut && <Kbd>{shortcut}</Kbd>}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
