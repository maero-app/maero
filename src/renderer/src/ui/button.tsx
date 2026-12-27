import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import type { IconType } from './status'
import { cn } from '../lib/cn'
import { Tip } from './tooltip'

/** 버튼은 세 종류: primary(화면당 하나), secondary(테두리), ghost(툴바·헤더). danger는 중지 같은 파괴적 동작 */
const button = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors duration-150 select-none disabled:pointer-events-none disabled:opacity-40 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-accent-solid text-accent-fg hover:bg-accent-solid-hover active:bg-accent-solid-hover',
        secondary: 'border border-line bg-elevated text-fg hover:bg-overlay hover:border-line-strong active:bg-active',
        ghost: 'text-fg-muted hover:bg-hover hover:text-fg active:bg-active data-[state=open]:bg-active data-[state=open]:text-fg aria-pressed:bg-active aria-pressed:text-fg',
        danger: 'bg-danger/90 text-accent-fg hover:bg-danger'
      },
      size: {
        sm: 'h-6 px-2 text-sm',
        md: 'h-7 px-2.5 text-base',
        lg: 'h-8 px-3 text-base'
      }
    },
    defaultVariants: { variant: 'secondary', size: 'md' }
  }
)

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof button> {
  icon?: IconType
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ className, variant, size, icon: I, children, ...rest }, ref) {
  return (
    <button ref={ref} className={cn(button({ variant, size }), className)} {...rest}>
      {I && <I size={size === 'sm' ? 14 : 16} strokeWidth={1.5} />}
      {children}
    </button>
  )
})

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconType
  /** 툴팁과 접근성 이름 */
  label: string
  shortcut?: ReactNode
  size?: 'sm' | 'md'
  tipSide?: 'top' | 'bottom' | 'left' | 'right'
  badge?: number
}

/** 테두리 없는 아이콘 버튼 (28×28, 작은 것은 24×24). 툴팁이 항상 붙는다 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon: I, label, shortcut, size = 'md', tipSide = 'bottom', badge, className, ...rest },
  ref
) {
  return (
    <Tip label={label} shortcut={shortcut} side={tipSide}>
      <button
        ref={ref}
        aria-label={label}
        className={cn(
          button({ variant: 'ghost' }),
          'relative p-0',
          size === 'sm' ? 'size-6' : 'size-7',
          className
        )}
        {...rest}
      >
        <I size={size === 'sm' ? 14 : 16} strokeWidth={1.5} />
        {badge ? (
          <span className="absolute -top-0.5 -right-0.5 min-w-3.5 rounded-full bg-accent-solid px-1 text-center text-xs leading-3.5 font-semibold text-accent-fg">
            {badge > 99 ? '99+' : badge}
          </span>
        ) : null}
      </button>
    </Tip>
  )
})
