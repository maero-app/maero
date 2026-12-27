import type { ReactNode } from 'react'
import { Tabs as T } from 'radix-ui'
import { cn } from '../lib/cn'

export const Tabs = T.Root
export const TabContent = T.Content

/** 밑줄형 탭 목록 */
export function TabList({ children, className }: { children: ReactNode; className?: string }) {
  return <T.List className={cn('flex items-center gap-1 border-b border-line-subtle', className)}>{children}</T.List>
}

export function Tab({ value, children }: { value: string; children: ReactNode }) {
  return (
    <T.Trigger
      value={value}
      className="relative -mb-px inline-flex h-8 items-center gap-1.5 border-b-2 border-transparent px-2 text-base text-fg-muted transition-colors hover:text-fg data-[state=active]:border-accent data-[state=active]:text-fg"
    >
      {children}
    </T.Trigger>
  )
}
