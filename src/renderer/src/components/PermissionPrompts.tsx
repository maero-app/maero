import { ShieldAlert, ShieldQuestion, X } from 'lucide-react'
import { currentTitle } from '@shared/chat-title'
import { localizeRequest } from '@shared/i18n/view'
import type { ChatInfo, PhoneApprovalState, PermissionDecision, PermissionRequest } from '@shared/types'
import { Button, IconButton } from '../ui/button'
import { removePendingPerm, setPermCardHidden, usePendingPerms } from '../lib/pendingPerms'
import { macData, macPerms, useMacs } from '../lib/useMacs'
import { MacPermCard } from './MacPermCard'
import { useAiHolding } from '../lib/aiControl'
import { ApprovalBody, ToolBody } from './PermBody'
import { tr, getLang } from '../lib/i18n'

/** CLI의 권한 물음과 에이전트가 부른 승인(request_user_approval)이 화면 오른쪽 아래에 쌓이는 카드. 어느 대화·작업자의 요청이든 여기서 처리한다 */
export default function PermissionPrompts({ chats }: { chats: Record<string, ChatInfo> }) {
  const { reqs, hidden } = usePendingPerms()
  const macs = useMacs()
  const holding = useAiHolding()
  const far = macPerms(macs)
  const total = reqs.length + far.length
  if (!total || hidden) return null
  // 거의 동시에 온 같은 묶음의 CLI 요청은 카드 한 장에 모은다. request_user_approval에는 groupId가 없어 따로 뜬다
  const cards: PermissionRequest[][] = []
  for (const r of reqs) {
    const g = r.groupId ? cards.find((c) => c[0].groupId === r.groupId) : undefined
    if (g) g.push(r)
    else cards.push([r])
  }
  const rest = Math.max(0, cards.length - 3) + Math.max(0, far.length - Math.max(1, 3 - cards.length))
  // 답은 이 카드에 보인 요청에만 간다
  const answerCard = (g: PermissionRequest[], d: PermissionDecision) => {
    for (const r of g) {
      window.api.permissions.respond(r.id, d)
      removePendingPerm(r.id)
    }
  }
  return (
    <div className="fixed right-(--over-right) bottom-10 z-30 flex w-[420px] max-w-[calc(100vw-32px)] flex-col gap-2" role="region" aria-label={tr('permissionRequests')}>
      <div className="flex items-center gap-2 rounded-md border border-line bg-overlay py-0.5 pr-1 pl-3 text-xs text-fg-muted shadow-overlay">
        <span className="flex-1">{tr('waiting', { n: total })}{holding && ` · ${tr('aiHolding')}`}</span>
        <IconButton size="sm" icon={X} label={tr('collapseCardsReopenThemFrom')} onClick={() => setPermCardHidden(true)} />
      </div>
      {cards.slice(0, 3).map((g) => {
        const r = localizeRequest(getLang(), g[0])
        const ap = r.approval
        return (
        <div key={r.id} className="rounded-lg border border-line bg-overlay p-3 shadow-overlay">
          <div className="flex items-center gap-2 text-sm">
            {ap ? <ShieldAlert size={16} strokeWidth={1.5} className="text-danger" /> : <ShieldQuestion size={16} strokeWidth={1.5} className="text-accent" />}
            <span className="font-semibold">{g.length > 1 ? tr('allowActions', { n: g.length }) : r.headline ?? r.tool}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-fg-faint">{g.length === 1 && currentTitle(r.chatTitle, r.chatTitle, chats[r.chatId]?.named && chats[r.chatId].title)}</span>
          </div>
          {ap ? <ApprovalBody a={ap} /> : <ToolBody reqs={g.map((x) => localizeRequest(getLang(), x))} chats={chats} />}
          {ap && r.phone && <PhoneLine phone={r.phone} />}
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            <Button onClick={() => answerCard(g, 'deny')}>{tr('deny')}</Button>
            <Button data-guard variant={ap ? 'danger' : 'primary'} onClick={() => answerCard(g, 'once')}>{tr('allowOnce')}</Button>
          </div>
        </div>
        )
      })}
      {/* 이 맥의 카드가 많아도 상대 맥의 것이 하나는 보인다 */}
      {far.slice(0, Math.max(1, 3 - cards.length)).map(({ mac, perm }) => (
        <MacPermCard key={`${mac.id}:${perm.id}`} mac={mac} perm={perm} chats={macData(macs, mac.id).chats} />
      ))}
      {rest > 0 && <div className="text-center text-xs text-fg-faint">{tr('more2', { v: rest })}</div>}
    </div>
  )
}

/** 폰 승인 경로 상태 한 줄: 폰 미연결 / 연결됨 / 알림 구독 여부 */
function PhoneLine({ phone }: { phone: PhoneApprovalState }) {
  const connected = phone.remote && phone.devices > 0
  const push = phone.subscriptions > 0
  const text = !phone.remote
    ? tr('phoneNotConnectedRemoteAccess')
    : connected
      ? tr('phoneConnected', { v: push ? '' : tr('notSubscribedToNotifications') })
      : push
        ? tr('phoneNotConnectedANotification')
        : tr('phoneNotConnectedAndNot')
  return <p className={`mt-1 text-xs ${connected || (push && phone.remote) ? 'text-fg-faint' : 'text-warning'}`}>{text}</p>
}
