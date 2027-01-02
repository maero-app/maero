import { useEffect, useState } from 'react'
import type { AppPushKeyResult } from '@shared/types'
import { tr } from '../../lib/i18n'
import { Button } from '../../ui/button'
import { Field, Input } from '../../ui/form'
import { Hint, Setting } from './parts'

/** 설정 › 고급의 마지막 항목: 아이폰 앱을 직접 빌드한 사람이 애플 푸시 키를 넣는 자리. 평소에는 접혀 있다 */
export default function AppPushKey() {
  const [st, setSt] = useState<AppPushKeyResult | null>(null)
  const [team, setTeam] = useState('')
  const [keyId, setKeyId] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => void window.api.remote.appPushKey().then(setSt), [])
  const run = async (job: () => Promise<AppPushKeyResult | null>) => {
    setBusy(true)
    try {
      const r = await job()
      if (r) setSt(r)
    } finally {
      setBusy(false)
    }
  }
  const problem = st?.error && { id: tr('setAppPushBadId'), file: tr('setAppPushBadFile'), keychain: tr('setAppPushKeychain') }[st.error]
  return (
    <Setting id="appPushKey">
      <details>
        <summary className="text-sm font-semibold">{tr('setAppPushKey')}</summary>
        <div className="space-y-1 pt-2">
          <Hint>{tr('setAppPushKeyHint')}</Hint>
          {st?.on ? (
            <>
              <p className="text-sm text-fg-muted">{tr('setAppPushOn')}</p>
              <Button disabled={busy} onClick={() => void run(() => window.api.remote.removeAppPushKey())}>
                {tr('setAppPushRemove')}
              </Button>
            </>
          ) : (
            <>
              <Field label={tr('setAppPushTeam')} htmlFor="set-apns-team">
                <Input id="set-apns-team" className="max-w-40 font-mono" value={team} onChange={(e) => setTeam(e.target.value)} />
              </Field>
              <Field label={tr('setAppPushKeyId')} hint={tr('setAppPushKeyIdHint')} htmlFor="set-apns-key">
                <Input id="set-apns-key" className="max-w-40 font-mono" value={keyId} onChange={(e) => setKeyId(e.target.value)} />
              </Field>
              <Button disabled={busy || !team.trim()} onClick={() => void run(() => window.api.remote.setAppPushKey(keyId, team))}>
                {tr('setAppPushPick')}
              </Button>
            </>
          )}
          {problem && (
            <p role="alert" className="text-sm text-danger">
              {problem}
            </p>
          )}
        </div>
      </details>
    </Setting>
  )
}
