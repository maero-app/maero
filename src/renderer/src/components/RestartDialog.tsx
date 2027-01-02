import { useEffect, useRef, useState } from 'react'
import { RotateCw } from 'lucide-react'
import { localizeTitles } from '@shared/i18n/view'
import type { RestartPlan } from '@shared/restart'
import { ipcMessage } from '../lib/ipcMessage'
import { getLang, tr, tw } from '../lib/i18n'
import { toast } from '../lib/toast'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'

const SHOWN = 8

/** 마에로 다시 시작: 끊기는 것의 이름을 보여 주고 한 번 묻는다 (열 때 마운트한다). 폰의 확인 화면과 같은 말이다 */
export default function RestartDialog({ onClose }: { onClose(): void }) {
  const [plan, setPlan] = useState<RestartPlan | null>(null)
  const [busy, setBusy] = useState(false)
  const sent = useRef(false) // 화면이 다시 그려지기 전에 또 누른 것도 막는다
  const failed = (why: string) => {
    toast.error(tr('restartFailed'), { description: tw(why) })
    onClose()
  }
  useEffect(() => {
    let gone = false
    window.api.restart.plan().then((p) => !gone && setPlan(p), (e) => !gone && failed(ipcMessage(e)))
    return () => void (gone = true)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  async function go() {
    if (sent.current) return
    sent.current = true
    setBusy(true)
    try {
      const r = await window.api.restart.run()
      if (!r.ok) return failed(r.reason)
      toast.loading(tr('restartGoing'), { duration: 60_000 })
      onClose()
    } catch (e) {
      failed(ipcMessage(e))
    }
  }
  if (!plan) return null
  const names = localizeTitles(getLang(), plan.items).map((i) => (!i.title ? tr('worker') : i.kind === 'worker' ? tr('restartWorker', { title: i.title }) : i.kind === 'terminal' ? tr('restartTerminal', { title: i.title }) : i.title))
  const more = names.length - SHOWN
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      icon={RotateCw}
      title={names.length ? tr('restartAskCut', { n: names.length }) : tr('restartAsk')}
      footer={
        <>
          <Button data-autofocus onClick={onClose}>{tr('cancel')}</Button>
          <Button variant={names.length ? 'danger' : 'primary'} disabled={busy} onClick={() => void go()}>{tr('updateRestart')}</Button>
        </>
      }
    >
      {names.length > 0 && (
        <ul className="mb-3 list-disc space-y-1 pl-4 text-base">
          {names.slice(0, SHOWN).map((n, i) => (
            <li key={i}><div className="truncate">{n}</div></li>
          ))}
          {more > 0 && <li>{tr('restartMore', { n: more })}</li>}
        </ul>
      )}
      <div className="space-y-1 text-sm text-fg-muted">
        <p>{tr('restartKeeps')}</p>
        {plan.waiting > 0 && <p>{tr('restartWaiting', { n: plan.waiting })}</p>}
        {plan.update && <p>{tr(plan.update === 'staged' ? 'restartUpdateStaged' : 'restartUpdateReady')}</p>}
      </div>
    </Dialog>
  )
}
