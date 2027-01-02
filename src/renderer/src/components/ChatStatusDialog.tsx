import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import { specLabel } from '@shared/models'
import { profileLabel } from '@shared/projects'
import { shownStatus } from '@shared/background'
import type { ChatInfo } from '@shared/types'
import { tildify } from '../lib/cn'
import { tr, tw } from '../lib/i18n'
import { useApprovalModes } from '../lib/useApprovalModes'
import { Dialog } from '../ui/dialog'
import { AGENT_NAME, StatusBadge } from '../ui/status'
import { MODE_NAME } from './ApprovalModes'

/** /status: 이 대화의 AI·모델·계정·승인 등급·폴더 */
export default function ChatStatusDialog({ info, workers, open, onOpenChange }: { info: ChatInfo; workers?: ChatInfo[]; open: boolean; onOpenChange(open: boolean): void }) {
  const st = useApprovalModes(info.id)
  const mode = st ? (st.chats[info.id] ?? st.default) : undefined
  const rows: [string, ReactNode][] = [
    [tr('statusState'), <StatusBadge status={shownStatus(info, workers ?? [])} />],
    [tr('statusAi'), AGENT_NAME[info.agent]],
    [tr('statusModel'), tw(specLabel(info.agent, { model: info.model ?? '', effort: info.effort ?? '' }, info.cliModel))],
    [tr('account'), tw(profileLabel(info.profile))],
    [tr('statusApproval'), mode ? tr(MODE_NAME[mode]) : '…'],
    [tr('statusFolder'), <span className="font-mono text-sm">{tildify(info.cwd)}</span>]
  ]
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={tr('statusTitle')} icon={Info}>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-base">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-fg-muted">{k}</dt>
            <dd className="break-words">{v}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  )
}
