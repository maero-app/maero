import type { ReactNode } from 'react'
import { Dialog as D } from 'radix-ui'
import { X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '../lib/cn'
import { tr } from '../lib/i18n'

interface Props {
  open: boolean
  onOpenChange(open: boolean): void
  title: string
  icon?: LucideIcon
  description?: ReactNode
  width?: 'md' | 'lg'
  footer?: ReactNode
  children: ReactNode
}

/**
 * 모달 대화상자 (Radix Dialog): 포커스 트랩, Esc로 닫기, 바깥 클릭으로 닫기,
 * role="dialog"와 aria-modal, 닫으면 원래 자리로 포커스 복귀.
 */
export function Dialog({ open, onOpenChange, title, icon: I, description, width = 'md', footer, children }: Props) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-app/70 data-[state=open]:animate-in" />
        <D.Content
          onOpenAutoFocus={(e) => {
            // data-autofocus가 있으면 그것, 없으면 닫기 버튼 대신 본문의 첫 입력 요소에 포커스를 준다
            const box = e.currentTarget as HTMLElement
            const el = box.querySelector<HTMLElement>('[data-autofocus]') ?? box.querySelector<HTMLElement>('[data-dialog-body] :is(input, textarea, button, [tabindex]):not([disabled])')
            if (el) {
              e.preventDefault()
              el.focus()
            }
          }}
          className={cn(
            'fixed top-1/2 left-1/2 z-50 flex max-h-[85vh] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl bg-overlay shadow-overlay data-[state=open]:animate-in',
            width === 'lg' ? 'w-[800px] max-w-[calc(100vw-48px)]' : 'w-[480px] max-w-[calc(100vw-48px)]'
          )}
        >
          <div className="flex items-start gap-3 px-5 pt-4 pb-3">
            {I && <I size={18} strokeWidth={1.5} className="mt-0.5 text-fg-muted" />}
            <div className="min-w-0 flex-1">
              <D.Title className="text-lg font-semibold">{title}</D.Title>
              {description ? (
                <D.Description className="mt-1 text-sm text-fg-muted">{description}</D.Description>
              ) : (
                <D.Description className="sr-only">{title}</D.Description>
              )}
            </div>
            <D.Close
              aria-label={tr('close')}
              className="-mt-1 -mr-2 inline-flex size-7 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg"
            >
              <X size={16} strokeWidth={1.5} />
            </D.Close>
          </div>
          <div data-dialog-body className="-mt-1 min-h-0 flex-1 overflow-y-auto px-5 pt-1 pb-4">{children}</div>
          {footer && <div className="flex items-center justify-end gap-2 border-t border-line-subtle px-5 py-3">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}
