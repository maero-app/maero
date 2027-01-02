import { useState } from 'react'
import { Monitor, ShieldAlert, ShieldQuestion } from 'lucide-react'
import type { MacPerm, MacView } from '@shared/mac-remote'
import { localizeRequest } from '@shared/i18n/view'
import type { ChatInfo } from '@shared/types'
import { ipcMessage } from '../lib/ipcMessage'
import { toast } from '../lib/toast'
import { Button } from '../ui/button'
import { MacGrantOff } from './MacStatus'
import { ApprovalBody, ToolBody } from './PermBody'
import { getLang, tr, tw } from '../lib/i18n'

/** 상대 맥의 승인 카드. 어느 맥의 일인지 맨 위에 크게 보인다. 위험한 일의 허용은 메인이 한 번 더 확인한다 */
export function MacPermCard({ mac, perm, chats }: { mac: MacView; perm: MacPerm; chats: ChatInfo[] }) {
  const [busy, setBusy] = useState(false)
  const r = localizeRequest(getLang(), perm)
  const ap = r.approval
  // 상대 맥이 어차피 거부한다: 왜 못 누르는지와 누를 곳을 보인다. 거부는 언제나 된다
  const held = !!perm.held && !mac.grants?.approve
  // 카드는 처리됐다는 소식이 오면 사라진다. 그만두었거나 실패했으면 그대로 둔다
  async function answer(d: 'once' | 'deny') {
    setBusy(true)
    try {
      await window.api.macs.respond(mac.id, perm.id, d)
    } catch (e) {
      toast.error(tr('macAnswerFailed'), { description: tw(ipcMessage(e)) })
    }
    setBusy(false)
  }
  return (
    <div data-mac-perm={perm.id} role="group" aria-label={tr('macPermOf', { name: mac.name })} className="overflow-hidden rounded-lg border border-accent bg-overlay shadow-overlay">
      <div className="flex items-center gap-2 bg-accent-soft px-3 py-2 text-lg font-semibold text-accent">
        <Monitor size={18} strokeWidth={1.5} className="shrink-0" aria-hidden />
        <span className="min-w-0 truncate" title={mac.name}>{mac.name}</span>
        <span className="shrink-0 text-sm font-medium">{tr('macPermHere')}</span>
      </div>
      <div className="p-3">
        <div className="flex items-center gap-2 text-sm">
          {ap ? <ShieldAlert size={16} strokeWidth={1.5} className="shrink-0 text-danger" /> : <ShieldQuestion size={16} strokeWidth={1.5} className="shrink-0 text-accent" />}
          <span className="font-semibold">{r.headline ?? r.tool}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-fg-faint">{chats.find((c) => c.id === r.chatId)?.title ?? r.chatTitle}</span>
        </div>
        {ap ? <ApprovalBody a={ap} /> : <ToolBody reqs={[r]} chats={{}} open={perm.risky} />}
        {held ? <MacGrantOff mac={mac} what="approve" className="mt-3" /> : perm.risky && <p className="mt-2 text-xs text-fg-muted">{tr('macRisky')}</p>}
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <Button disabled={busy} onClick={() => void answer('deny')}>{tr('deny')}</Button>
          <Button data-guard variant={ap ? 'danger' : 'primary'} disabled={busy || held} onClick={() => void answer('once')}>{tr('allowOnce')}</Button>
        </div>
      </div>
    </div>
  )
}
