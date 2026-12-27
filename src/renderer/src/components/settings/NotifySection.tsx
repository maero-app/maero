import { useEffect, useState } from 'react'
import { BellRing, Lock, ShieldAlert } from 'lucide-react'
import type { MacNotifyKinds, RemoteStatus } from '@shared/types'
import { tr } from '../../lib/i18n'
import { Button } from '../../ui/button'
import { Switch } from '../../ui/form'
import { Hint, NumberField, Setting, type SectionProps } from './parts'

/** 설정 › 알림: 맥 알림과 폰 알림 */
export default function NotifySection({ settings, update }: SectionProps) {
  const [st, setSt] = useState<RemoteStatus | null>(null)
  useEffect(() => {
    void window.api.remote.status().then(setSt)
    return window.api.remote.onStatus(setSt)
  }, [])
  const kind = (k: keyof MacNotifyKinds, label: string) => (
    <Switch checked={settings.macNotifyKinds[k]} onCheckedChange={(v) => void update({ macNotifyKinds: { ...settings.macNotifyKinds, [k]: v } })} label={label} />
  )
  return (
    <>
      <Setting id="macNotify" title={tr('macNotifications')}>
        <Switch checked={settings.macNotify} onCheckedChange={(v) => void update({ macNotify: v })} label={tr('macNotifySwitch')} />
        <Hint>{tr('macNotifyExplained')}</Hint>
        {settings.macNotify && (
          <div role="group" aria-label={tr('macNotifications')} className="flex flex-col items-start gap-2 pt-2">
            {kind('done', tr('notifyDone'))}
            <Hint>{tr('notifyDoneExplained')}</Hint>
            {kind('worker', tr('notifyWorkerDone'))}
            <p className="flex items-center gap-2 text-base">
              <Lock size={16} strokeWidth={1.5} aria-hidden className="mx-2 shrink-0 text-fg-faint" />
              {tr('notifyApproval')}
              <span className="text-sm text-fg-faint">{tr('notifyAlwaysOn')}</span>
            </p>
            {kind('failure', tr('notifyFailure'))}
          </div>
        )}
      </Setting>
      <Setting id="phonePush" title={tr('phoneNotifications')}>
        <Hint>{tr('phoneKindsOnPhone')}</Hint>
        {st?.enabled && st.push ? (
          <div className="space-y-2">
            <p className="text-sm text-fg-muted">
              {st.push.subscriptions > 0 ? tr('notifications', { subscriptions: st.push.subscriptions }) : tr('noPhonesGetNotificationsOn')}
            </p>
            {st.push.lastResult && st.push.lastResult !== 'ok' && (
              <p className="flex gap-2 text-sm text-warning">
                <ShieldAlert size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                <span>{st.push.lastResult === 'none' ? tr('theLastApprovalNotificationCouldnt') : tr('theLastApprovalNotificationCouldnt2')}</span>
              </p>
            )}
            {st.push.lastResult === 'ok' && <p className="text-sm text-fg-faint">{tr('lastOneWasSentCheck')}</p>}
            <Button icon={BellRing} disabled={st.push.subscriptions === 0} onClick={() => void window.api.remote.pushTest().then(setSt)}>
              {tr('sendTestNotification')}
            </Button>
          </div>
        ) : (
          <Hint>{tr('setNeedsRemote')}</Hint>
        )}
      </Setting>
      <Setting id="phoneInterval">
        <NumberField id="set-push" label={tr('minimumTimeBetweenPhoneNotifications')} hint={tr('regularRequestsWithinThisTime')} min={0} max={300} value={settings.settingsApproval.pushCoalesceSec} onSave={(v) => void update({ settingsApproval: { ...settings.settingsApproval, pushCoalesceSec: v } })} />
      </Setting>
    </>
  )
}
