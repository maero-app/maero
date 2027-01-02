import { money } from '@shared/i18n/view'
import type { ChatInfo, PermissionRequest, UserApprovalInfo } from '@shared/types'
import { getLang, tr } from '../lib/i18n'

const RAW = 'mt-2 max-h-28 overflow-auto rounded-md bg-app px-2.5 py-2 font-mono text-sm break-all whitespace-pre-wrap text-fg-muted'

/** CLI 물음 카드 본문: 에이전트 설명은 구분해 보이고, 명령·경로는 "자세히"에 둔다. open: 처음부터 펼친다 */
export function ToolBody({ reqs, chats, open }: { reqs: PermissionRequest[]; chats: Record<string, ChatInfo>; open?: boolean }) {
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
      <details open={open}>
        <summary className="cursor-pointer text-xs text-fg-faint">{tr('details')}</summary>
        {reqs.map((x) => <pre key={x.id} className={RAW}>{x.tool === 'Bash' ? x.summary : `${x.tool}\n${x.summary}`}</pre>)}
      </details>
    </div>
  )
}

/** request_user_approval 카드 본문: 제목·금액을 먼저, 그다음 항목. 항목이 길면 표 안에서만 스크롤해 버튼이 밀리지 않는다 */
export function ApprovalBody({ a }: { a: UserApprovalInfo }) {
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
