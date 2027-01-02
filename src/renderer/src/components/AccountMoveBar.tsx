import { useState } from 'react'
import { Clock } from 'lucide-react'
import { accountWait } from '@shared/account'
import { profileLabel } from '@shared/projects'
import type { BackgroundItem, ChatInfo } from '@shared/types'
import { ipcMessage } from '../lib/ipcMessage'
import { tr, tw } from '../lib/i18n'
import { toast } from '../lib/toast'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'

/**
 * 뒤에서 도는 명령 때문에 고른 계정으로 아직 못 옮긴 대화의 안내 한 줄과 "명령을 멈추고 지금 바꾸기".
 * 사용자만 누른다: AI가 화면을 조작하는 동안은 잠기고(data-guard), 메인도 막는다 (main/self-guard.ts).
 */
export default function AccountMoveBar({ info }: { info: ChatInfo }) {
  /** 확인 창에 보여 준 그때의 목록. 그사이 다른 명령이 돌기 시작하면 메인이 거절한다 */
  const [asked, setAsked] = useState<BackgroundItem[] | null>(null)
  if (accountWait(info) !== 'background' || info.agent !== 'claude' || info.nextAgent) return null
  const name = tw(profileLabel(info.nextAccount!))

  async function go(list: BackgroundItem[]) {
    setAsked(null)
    try {
      const r = await window.api.chat.moveNow(info.id, list.map((b) => b.id))
      if (!r.ok) toast.error(`${tr('couldntChangeTheAccount')}. ${tw(r.reason)}`)
    } catch (e) {
      toast.error(`${tr('couldntChangeTheAccount')}. ${tw(ipcMessage(e))}`)
    }
  }

  return (
    <div role="status" data-account-move className="mx-auto mb-1.5 flex max-w-6xl flex-wrap items-center gap-2 rounded-md border border-line-subtle bg-elevated px-3 py-1.5 text-sm text-fg-muted">
      <Clock size={14} strokeWidth={1.5} className="shrink-0 text-accent" aria-hidden />
      <span className="min-w-40 flex-1">
        {tr('moveWaiting', { name })}
        {info.accountHold && ` ${tr('moveHolding')}`}
      </span>
      <Button data-guard size="sm" onClick={() => setAsked(info.background ?? [])}>{tr('moveStopNow')}</Button>
      {asked && (
        <Dialog
          open
          onOpenChange={(o) => !o && setAsked(null)}
          title={tr('moveStopTitle', { name })}
          footer={
            <>
              <Button data-guard variant="danger" onClick={() => void go(asked)}>{tr('moveStopNow')}</Button>
              <Button data-autofocus onClick={() => setAsked(null)}>{tr('cancel')}</Button>
            </>
          }
        >
          <p className="mb-2 text-base text-fg-muted">{tr('moveStopNote')}</p>
          <ul className="list-disc space-y-1 pl-4 text-base text-fg">
            {asked.map((b) => (
              <li key={b.id} className="break-words">{b.title || tr('backgroundCommand')}</li>
            ))}
          </ul>
        </Dialog>
      )}
    </div>
  )
}
