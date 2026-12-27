import type { ReactNode } from 'react'
import { toast as sonner, type ExternalToast } from 'sonner'
import { tw } from './i18n'

/** 화면 알림. 메인이 만든 글(오류 이유 등)이 그대로 들어오는 자리라 여기서 한 번에 언어를 맞춘다. sonner의 toast를 직접 쓰지 않는다 */
const text = (v: ReactNode): ReactNode => (typeof v === 'string' ? tw(v) : v)
const opts = (o?: ExternalToast): ExternalToast | undefined => (o && typeof o.description === 'string' ? { ...o, description: tw(o.description) } : o)
type Show = (message: ReactNode, o?: ExternalToast) => string | number
const wrap = (f: Show): Show => (m, o) => f(text(m), opts(o))

export const toast = Object.assign(wrap(sonner), {
  success: wrap(sonner.success),
  error: wrap(sonner.error),
  info: wrap(sonner.info),
  warning: wrap(sonner.warning),
  loading: wrap(sonner.loading),
  dismiss: sonner.dismiss
})
