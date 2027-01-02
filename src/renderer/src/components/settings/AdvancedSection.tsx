import type { WorkerDoneSettings } from '@shared/types'
import { tr } from '../../lib/i18n'
import { Button } from '../../ui/button'
import { Field, Select, Switch } from '../../ui/form'
import AppPushKey from './AppPushKey'
import SecretSites from './SecretSites'
import { Hint, NumberField, Setting, type SectionProps } from './parts'

/** 설정 › 고급: 에이전트 조작 허용, 비밀값을 넣을 사이트, 작업자 전달의 세부 값, 자동 닫기, 맥 권한 */
export default function AdvancedSection({ settings, update }: SectionProps) {
  const wd = settings.workerDone
  const setW = (p: Partial<WorkerDoneSettings>) => void update({ workerDone: { ...wd, ...p } })
  return (
    <>
      <Setting id="agentControl" title={tr('setAgentControl')}>
        <Switch checked={settings.agentComputer} onCheckedChange={(v) => void update({ agentComputer: v })} label={tr('setAgentMac')} />
        <Hint>{tr('letAgentsControlNativeMac')}</Hint>
        <Switch checked={settings.agentBrowser} onCheckedChange={(v) => void update({ agentBrowser: v })} label={tr('setAgentBrowser')} />
        <Field label={tr('setBrowserEngine')} htmlFor="set-engine">
          <Select
            id="set-engine"
            value={settings.browserEngine}
            onValueChange={(browserEngine) => void update({ browserEngine })}
            options={[
              { value: 'builtin', label: tr('builtInBrowser'), hint: tr('defaultWord') },
              { value: 'ego', label: 'ego lite' }
            ]}
          />
        </Field>
      </Setting>
      <SecretSites />
      <Setting id="autoSend" title={tr('setAutoSend')}>
        <Switch checked={settings.autoSendQueue} onCheckedChange={(v) => void update({ autoSendQueue: v })} label={tr('setAutoSendLabel')} />
        <Hint>{tr('claudeGetsMessagesInThe')}</Hint>
      </Setting>
      <Setting id="autoDelivery" title={tr('automaticDeliveryOfWorkerResults')}>
        <Switch checked={wd.autoWake} onCheckedChange={(v) => setW({ autoWake: v })} label={tr('wakeAnIdleOrchestratorTo')} />
        <Hint>{tr('whenAWorkerOrSubagent')}</Hint>
        <NumberField id="set-debounce" label={tr('groupingDelaySeconds030')} hint={tr('resultsThatFinishWithinThis')} min={0} max={30} value={wd.debounceSec} onSave={(v) => setW({ debounceSec: v })} />
        <NumberField id="set-recheck" label={tr('checkIntervalSeconds10600')} hint={tr('aSafetyNetThatLooks')} min={10} max={600} value={wd.recheckSec} onSave={(v) => setW({ recheckSec: v })} />
        <NumberField id="set-stale" label={tr('overdueAfterMinutes1120')} hint={tr('sendsAnOverdueNotificationTo')} min={1} max={120} value={wd.staleMinutes} onSave={(v) => setW({ staleMinutes: v })} />
        <Field label={tr('deliveryMessagesInChat')} hint={tr('theOrchestratorModelAlwaysGets')} htmlFor="set-delivery">
          <Select
            id="set-delivery"
            value={settings.autoDeliveryDisplay}
            onValueChange={(autoDeliveryDisplay) => void update({ autoDeliveryDisplay })}
            options={[
              { value: 'hidden', label: tr('hidden'), hint: tr('defaultWord') },
              { value: 'collapsed', label: tr('collapsedLine'), hint: tr('n2WorkersDone2215') }
            ]}
          />
        </Field>
      </Setting>
      <Setting id="autoClose" title={tr('setAutoClose')}>
        <Switch checked={settings.autoCloseWorkers} onCheckedChange={(v) => void update({ autoCloseWorkers: v })} label={tr('setAutoCloseLabel')} />
        <Hint>{tr('theirRecordsAreInHistory')}</Hint>
        <NumberField id="set-grace" label={tr('setAutoCloseDelay')} min={5} max={3600} value={settings.autoCloseGraceSec} onSave={(v) => void update({ autoCloseGraceSec: v })} />
      </Setting>
      <Setting id="macPermissions" title={tr('setMacPermissions')}>
        <Hint>{tr('setMacPermissionsHint')}</Hint>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button onClick={() => window.api.openPrivacySettings('microphone')}>{tr('microphone')}</Button>
          <Button onClick={() => window.api.openPrivacySettings('speech')}>{tr('speechRecognition')}</Button>
        </div>
      </Setting>
      <AppPushKey />
    </>
  )
}
