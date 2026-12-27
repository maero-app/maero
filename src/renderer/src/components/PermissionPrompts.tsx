import { ShieldAlert, ShieldQuestion, X } from 'lucide-react'
import { currentTitle } from '@shared/chat-title'
import { localizeRequest, money } from '@shared/i18n/view'
import type { ChatInfo, PhoneApprovalState, PermissionDecision, PermissionRequest, UserApprovalInfo } from '@shared/types'
import { Button, IconButton } from '../ui/button'
import { removePendingPerm, setPermCardHidden, usePendingPerms } from '../lib/pendingPerms'
import { tr, getLang } from '../lib/i18n'

/** CLI의 권한 물음과 에이전트가 부른 승인(request_user_approval)이 화면 오른쪽 아래에 쌓이는 카드. 어느 대화·작업자의 요청이든 여기서 처리한다 */
export default function PermissionPrompts({ chats }: { chats: Record<string, ChatInfo> }) {
  const { reqs, hidden } = usePendingPerms()
  if (!reqs.length || hidden) return null
  // 거의 동시에 온 같은 묶음의 CLI 요청은 카드 한 장에 모은다. request_user_approval에는 groupId가 없어 따로 뜬다
  const cards: PermissionRequest[][] = []
  for (const r of reqs) {
    const g = r.groupId ? cards.find((c) => c[0].groupId === r.groupId) : undefined
    if (g) g.push(r)
    else cards.push([r])
  }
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
        <span className="flex-1">{tr('waiting', { n: reqs.length })}</span>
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
            <Button variant={ap ? 'danger' : 'primary'} onClick={() => answerCard(g, 'once')}>{tr('allowOnce')}</Button>
          </div>
        </div>
        )
      })}
      {cards.length > 3 && <div className="text-center text-xs text-fg-faint">{tr('more2', { v: cards.length - 3 })}</div>}
    </div>
  )
}

const RAW = 'mt-2 max-h-28 overflow-auto rounded-md bg-app px-2.5 py-2 font-mono text-sm break-all whitespace-pre-wrap text-fg-muted'

/** CLI 물음 카드 본문: 에이전트 설명은 구분해 보이고, 명령·경로는 "자세히"에 둔다 */
function ToolBody({ reqs, chats }: { reqs: PermissionRequest[]; chats: Record<string, ChatInfo> }) {
  const r = reqs[0]
  return (
    <div className="mt-2 space-y-2">
      {reqs.length > 1 && (
        <ul className="max-h-48 space-y-1 overflow-auto text-sm">
          {reqs.map((x) => (
            <li key={x.id} className="flex gap-2">
              <span className="min-w-0 flex-1 break-words">{x.headline ?? x.tool}</span>
              <span className="max-w-32 truncate text-xs text-fg-faint">{chats[x.chatId]?.title ?? x.chatTitle}</span>
            </li>
          ))}
        </ul>
      )}
      {reqs.length === 1 && r.agentNote && <p className="text-xs break-words text-fg-muted"><span className="text-fg-faint">{tr('agentsDescription')}</span>{r.agentNote}</p>}
      <details>
        <summary className="cursor-pointer text-xs text-fg-faint">{tr('details')}</summary>
        {reqs.map((x) => <pre key={x.id} className={RAW}>{x.tool === 'Bash' ? x.summary : `${x.tool}\n${x.summary}`}</pre>)}
      </details>
    </div>
  )
}

/** request_user_approval 카드 본문: 제목·금액을 먼저, 그다음 항목. 항목이 길면 표 안에서만 스크롤해 버튼이 밀리지 않는다 */
function ApprovalBody({ a }: { a: UserApprovalInfo }) {
  const amt = a.amount ? money(getLang(), a.amount) : ''
  return (
    <div className="mt-2 space-y-2">
      <div>
        <div className="text-md font-semibold break-words">{a.title}</div>
        {amt && <div className="text-xl font-semibold tabular-nums">{amt}</div>}
      </div>
      {a.items.length > 0 && (
        <dl className="grid max-h-48 grid-cols-[auto_1fr] gap-x-3 gap-y-1 overflow-auto rounded-md bg-app px-2.5 py-2 text-sm">
          {a.items.map((it, i) => (
            <div key={i} className="contents">
              <dt className="text-fg-faint">{it.label}</dt>
              <dd className="min-w-0 break-words">{it.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {a.detail && <p className="text-xs text-fg-muted break-words">{a.detail}</p>}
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
