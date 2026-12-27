import type { ReactNode } from 'react'
import { ArrowBigUp, Command, CornerDownLeft, Option } from 'lucide-react'
import { hotkeyLabel, parseHotkey } from '@shared/voice'
import { cn } from '../lib/cn'

/** 단축키 표시. 기호 문자 대신 아이콘을 쓴다: <Kbd><CmdKey />K</Kbd> */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-4.5 min-w-4.5 items-center justify-center gap-0.5 rounded-sm border border-line bg-elevated px-1 font-sans text-xs text-fg-muted',
        className
      )}
    >
      {children}
    </kbd>
  )
}

export const CmdKey = () => <Command size={11} strokeWidth={1.75} aria-label="Command" />
export const EnterKey = () => <CornerDownLeft size={11} strokeWidth={1.75} aria-label="Enter" />
export const OptKey = () => <Option size={11} strokeWidth={1.75} aria-label="Option" />
export const ShiftKey = () => <ArrowBigUp size={11} strokeWidth={1.75} aria-label="Shift" />

/** 설정된 단축키(Electron accelerator, 예: Alt+Space)를 아이콘으로: <OptKey />Space */
export function HotkeyKeys({ accelerator }: { accelerator: string }) {
  const h = parseHotkey(accelerator)
  if (!h) return <>{accelerator}</>
  const key = hotkeyLabel(accelerator).split('+').pop()
  return (
    <>
      {h.ctrl && 'Control+'}
      {h.alt && <OptKey />}
      {h.shift && <ShiftKey />}
      {h.cmd && <CmdKey />}
      {key}
    </>
  )
}
