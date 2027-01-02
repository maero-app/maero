import { CloudOff, KeyRound, LoaderCircle, Lock, RefreshCw } from 'lucide-react'
import type { MacView } from '@shared/mac-remote'
import type { MacGrant } from '@shared/types'
import { MAC_ISSUE } from '../lib/useMacs'
import { useNow } from '../lib/useNow'
import { cn } from '../lib/cn'
import { Button } from '../ui/button'
import { tr } from '../lib/i18n'

/** 상대 맥과 끊긴 까닭과 다시 연결. 붙어 있으면 아무것도 그리지 않는다 */
export function MacOffline({ mac, className }: { mac: MacView; className?: string }) {
  const now = useNow(mac.retryAt ? 1000 : 0)
  if (mac.state === 'online') return null
  const wait = mac.retryAt ? Math.max(0, Math.ceil((mac.retryAt - now) / 1000)) : 0
  const busy = mac.state === 'connecting'
  return (
    <div role="status" data-mac-issue={mac.issue ?? ''} className={cn('flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-warning/50 bg-elevated px-3 py-2 text-sm', className)}>
      {busy ? <LoaderCircle size={16} strokeWidth={1.5} className="shrink-0 animate-spin text-fg-muted" aria-hidden /> : <CloudOff size={16} strokeWidth={1.5} className="shrink-0 text-warning" aria-hidden />}
      <span className="min-w-40 flex-1 break-words">
        {mac.issue ? tr(MAC_ISSUE[mac.issue]) : tr('macConnecting')}
        {!busy && wait > 0 && <span className="text-fg-faint tabular-nums"> {tr('macRetryIn', { n: wait })}</span>}
      </span>
      {!busy && mac.issue !== 'revoked' && (
        <Button size="sm" icon={RefreshCw} onClick={() => void window.api.macs.retry(mac.id)}>
          {tr('macRetry')}
        </Button>
      )}
    </div>
  )
}

/** 이 맥에서는 넣지 않는 것(비밀값, 숫자 비밀번호, 보여 주기 카드)이 상대 맥에서 기다린다 */
export function MacWaiting({ mac, className }: { mac: MacView; className?: string }) {
  if (mac.state !== 'online') return null
  const { secret, pin, show } = mac.waiting
  if (!secret && !pin && !show) return null
  return (
    <p role="status" className={cn('flex items-start gap-2 rounded-md border border-line bg-elevated px-3 py-2 text-sm text-warning', className)}>
      <KeyRound size={16} strokeWidth={1.5} className="mt-px shrink-0" aria-hidden />
      <span className="min-w-0">{secret || pin ? tr('macEnterThere') : tr('macLookThere')}</span>
    </p>
  )
}

const OFF = { files: 'macFilesOff', terminal: 'macTermsOff', work: 'macWorkOff', approve: 'macApproveOff' } as const satisfies Record<MacGrant, string>

/** 상대 맥이 켜 주지 않은 기능: 켜는 곳을 알린다 (이 맥에서는 켤 수 없다) */
export function MacGrantOff({ mac, what, className }: { mac: MacView; what: MacGrant; className?: string }) {
  return (
    <p role="status" data-grant-off={what} className={cn('flex items-start gap-2 rounded-md border border-line bg-elevated px-3 py-2 text-sm text-fg-muted', className)}>
      <Lock size={16} strokeWidth={1.5} className="mt-px shrink-0" aria-hidden />
      <span className="min-w-0">{tr(OFF[what], { name: mac.name })}</span>
    </p>
  )
}
