import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react'
import { Switch as S, Select as Sel, RadioGroup as R } from 'radix-ui'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '../lib/cn'

const control = 'h-8 w-full rounded-md border border-line bg-panel px-2.5 text-base text-fg transition-colors hover:border-line-strong focus-visible:border-accent focus-visible:outline-none'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(control, className)} {...rest} />
})

/** 이름표 + 컨트롤 + 설명 */
export function Field({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5 py-2">
      <label htmlFor={htmlFor} className="text-sm font-medium text-fg-muted">
        {label}
      </label>
      {children}
      {hint && <p className="text-sm text-fg-faint">{hint}</p>}
    </div>
  )
}

interface SwitchProps {
  checked: boolean
  onCheckedChange(v: boolean): void
  label?: ReactNode
  size?: 'sm' | 'md'
  id?: string
}

/** 네이티브 체크박스 대신 쓰는 스위치 */
export function Switch({ checked, onCheckedChange, label, size = 'md', id }: SwitchProps) {
  const sw = (
    <S.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      className={cn(
        'relative shrink-0 rounded-full bg-line-strong transition-colors data-[state=checked]:bg-accent',
        size === 'sm' ? 'h-3.5 w-6' : 'h-4.5 w-8'
      )}
    >
      <S.Thumb
        className={cn(
          'block rounded-full bg-fg shadow transition-transform',
          size === 'sm' ? 'size-2.5 translate-x-0.5 data-[state=checked]:translate-x-3' : 'size-3.5 translate-x-0.5 data-[state=checked]:translate-x-4'
        )}
      />
    </S.Root>
  )
  if (!label) return sw
  return (
    <label className={cn('inline-flex cursor-default items-center gap-2 select-none', size === 'sm' ? 'text-xs' : 'text-base')}>
      {sw}
      {label}
    </label>
  )
}

interface SelectProps<T extends string> {
  value: T
  onValueChange(v: T): void
  options: { value: T; label: string; hint?: string }[]
  id?: string
  /** 고른 값이 없을 때(빈 문자열) 보일 글 */
  placeholder?: string
  /** 이름표(Field)가 따로 없을 때의 접근성 이름 */
  ariaLabel?: string
}

/** 네이티브 <select> 대신 쓰는 선택 상자 */
export function Select<T extends string>({ value, onValueChange, options, id, placeholder, ariaLabel }: SelectProps<T>) {
  return (
    <Sel.Root value={value} onValueChange={(v) => onValueChange(v as T)}>
      <Sel.Trigger id={id} aria-label={ariaLabel} className={cn(control, 'flex items-center justify-between gap-2 text-left')}>
        <Sel.Value placeholder={placeholder} />
        <Sel.Icon>
          <ChevronDown size={14} strokeWidth={1.5} className="text-fg-muted" />
        </Sel.Icon>
      </Sel.Trigger>
      <Sel.Portal>
        <Sel.Content position="popper" sideOffset={4} className="z-50 max-h-(--radix-select-content-available-height) w-(--radix-select-trigger-width) animate-in rounded-lg bg-overlay p-1 shadow-overlay">
          <Sel.Viewport>
            {options.map((o) => (
              <Sel.Item
                key={o.value}
                value={o.value}
                className="flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-base outline-none select-none data-[highlighted]:bg-active"
              >
                <Sel.ItemText>{o.label}</Sel.ItemText>
                {o.hint && <span className="text-sm text-fg-faint">{o.hint}</span>}
                <Sel.ItemIndicator className="ml-auto">
                  <Check size={14} strokeWidth={1.75} className="text-accent" />
                </Sel.ItemIndicator>
              </Sel.Item>
            ))}
          </Sel.Viewport>
        </Sel.Content>
      </Sel.Portal>
    </Sel.Root>
  )
}

export const RadioGroup = R.Root

/** 행 전체가 눌리는 라디오 항목 */
export function RadioRow({ value, children, disabled, onClick }: { value: string; children: ReactNode; disabled?: boolean; onClick?(): void }) {
  return (
    <R.Item
      value={value}
      disabled={disabled}
      onClick={onClick}
      className="group flex w-full items-center gap-2.5 rounded-md border border-transparent px-2.5 py-2 text-left transition-colors hover:bg-hover data-[disabled]:opacity-50 data-[disabled]:hover:bg-transparent data-[state=checked]:border-accent/50 data-[state=checked]:bg-accent-soft"
    >
      <span className="flex size-3.5 shrink-0 items-center justify-center rounded-full border border-line-strong group-data-[state=checked]:border-accent">
        <R.Indicator className="size-1.5 rounded-full bg-accent" />
      </span>
      {children}
    </R.Item>
  )
}
