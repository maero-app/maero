import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { SecretSitesResult, SiteProblem } from '@shared/types'
import { ipcMessage } from '../../lib/ipcMessage'
import { tr, tw, type PlainKey } from '../../lib/i18n'
import { Button, IconButton } from '../../ui/button'
import { Field, Input } from '../../ui/form'
import { Hint, Setting } from './parts'

const PROBLEM: Record<SiteProblem, PlainKey> = { name: 'setSitesBadName', site: 'setSitesBadSite', shared: 'setSitesShared', many: 'setSitesMany', broken: 'setSitesBroken' }

/** 설정 › 고급: 저장된 비밀값마다 넣어도 되는 사이트. 값은 보이지 않고, 바꾸는 길은 이 화면뿐이다 */
export default function SecretSites() {
  const [st, setSt] = useState<SecretSitesResult | null>(null)
  const [name, setName] = useState('')
  const [site, setSite] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')
  const run = async (job: Promise<SecretSitesResult | null>) => {
    setBusy(true)
    setFailed('')
    try {
      const r = await job
      if (r) setSt(r)
      return !!r && !r.problem
    } catch (e) {
      setFailed(tw(ipcMessage(e)))
      return false
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => void run(window.api.permissions.secretSites()), [])
  const add = async () => {
    if (busy || !name.trim() || !site.trim()) return
    if (await run(window.api.permissions.addSecretSite(name.trim(), site.trim()))) setSite('')
  }
  const items = st?.items ?? []
  const problem = failed || (st?.problem && st.problem !== 'broken' ? tr(PROBLEM[st.problem]) : '')
  return (
    <Setting id="secretSites" title={tr('setSites')}>
      <Hint>{tr('setSitesHint')}</Hint>
      {st?.broken && (
        <div role="alert" className="space-y-2 rounded-md border border-warning px-3 py-2.5">
          <p className="text-sm">{tr('setSitesBroken')}</p>
          <Button disabled={busy} onClick={() => void run(window.api.permissions.trustSecretSites())}>
            {tr('setSitesTrust')}
          </Button>
        </div>
      )}
      {items.length > 0 && (
        <ul className="divide-y divide-line-subtle rounded-lg border border-line bg-panel">
          {items.map((it) => (
            <li key={it.name} data-secret={it.name} className="space-y-1 px-3 py-2">
              <div className="truncate font-mono text-sm">{it.name}</div>
              {it.sites.length === 0 && <p className="text-sm text-fg-faint">{tr('setSitesNone')}</p>}
              {it.sites.map((s) => (
                <div key={s} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-sm text-fg-muted" title={s}>{s}</span>
                  {!st?.broken && <IconButton icon={X} size="sm" disabled={busy} label={tr('setSitesRemove', { site: s })} onClick={() => void run(window.api.permissions.removeSecretSite(it.name, s))} />}
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
      {st && !st.broken && (
        <>
          <Field label={tr('setSitesName')} htmlFor="set-site-name">
            <Input id="set-site-name" className="max-w-md font-mono" placeholder="EXAMPLE_PASSWORD" list="set-site-names" value={name} onChange={(e) => setName(e.target.value)} />
            <datalist id="set-site-names">{items.map((i) => <option key={i.name} value={i.name} />)}</datalist>
          </Field>
          <Field label={tr('setSitesSite')} htmlFor="set-site-host" hint={tr('setSitesSiteHint')}>
            <div className="flex max-w-md gap-2">
              <Input id="set-site-host" className="font-mono" placeholder="login.example.com" value={site} onChange={(e) => setSite(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void add()} />
              <Button size="lg" disabled={busy || !name.trim() || !site.trim()} onClick={() => void add()}>
                {tr('setSitesAdd')}
              </Button>
            </div>
          </Field>
        </>
      )}
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
    </Setting>
  )
}
