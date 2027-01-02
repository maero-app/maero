import { useEffect, useState } from 'react'
import { Monitor } from 'lucide-react'
import type { MacNewOptions, MacView } from '@shared/mac-remote'
import { GENERAL_NAME } from '@shared/projects'
import type { ChatAgent } from '@shared/types'
import { ipcMessage } from '../lib/ipcMessage'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Field, Select } from '../ui/form'
import { AGENT_NAME } from '../ui/status'
import { tr, tw } from '../lib/i18n'

/** 선택 상자는 빈 문자열을 값으로 쓸 수 없다 */
const GENERAL = '_'

/** 상대 맥에서 새 대화를 시작한다. 고를 것은 모두 상대 맥이 알려 준다 */
export default function MacNewDialog({ mac, onClose, onCreated }: { mac: MacView; onClose(): void; onCreated(chat: string): void }) {
  const [o, setO] = useState<MacNewOptions | null>(null)
  const [project, setProject] = useState(GENERAL)
  const [kind, setKind] = useState<'chat' | 'orchestrator'>('chat')
  const [agent, setAgent] = useState<ChatAgent>('claude')
  const [profile, setProfile] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    window.api.macs.newOptions(mac.id).then(
      (x) => {
        if (!live) return
        setO(x)
        setAgent((x.agents.find((a) => a.ready) ?? x.agents[0])?.agent ?? 'claude')
      },
      (e) => live && setError(tw(ipcMessage(e)))
    )
    return () => void (live = false)
  }, [mac.id])
  const accounts = o?.profiles[agent]
  const account = profile || accounts?.active || accounts?.items[0]?.id || 'default'
  const ready = !!o?.agents.find((a) => a.agent === agent)?.ready

  async function create() {
    if (!ready || busy) return
    setBusy(true)
    setError('')
    try {
      onCreated(await window.api.macs.create(mac.id, { projectId: project === GENERAL ? null : project, kind, agent, profile: account }))
      onClose()
    } catch (e) {
      setError(tw(ipcMessage(e)))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      icon={Monitor}
      title={tr('newIn', { name: mac.name })}
      description={tr('macRunsThere')}
      footer={
        <>
          <Button onClick={onClose}>{tr('cancel')}</Button>
          <Button variant="primary" disabled={!ready || busy} onClick={() => void create()}>{tr('create')}</Button>
        </>
      }
    >
      {!o && !error && <p role="status" className="py-4 text-base text-fg-faint">{tr('loading')}</p>}
      {o && (
        <>
          <Field label={tr('project')}>
            <Select ariaLabel={tr('project')} value={project} onValueChange={setProject} options={[{ value: GENERAL, label: tw(GENERAL_NAME) }, ...o.projects.filter((p) => !p.missing).map((p) => ({ value: p.id, label: p.name }))]} />
          </Field>
          {mac.features.includes('orchestrator') && (
            <Field label={tr('macKind')}>
              <Select<'chat' | 'orchestrator'> ariaLabel={tr('macKind')} value={kind} onValueChange={(v: 'chat' | 'orchestrator') => setKind(v)} options={[{ value: 'chat', label: tr('chat') }, { value: 'orchestrator', label: tr('orchestration') }]} />
            </Field>
          )}
          <Field label="AI">
            <Select ariaLabel="AI" value={agent} onValueChange={(a) => (setAgent(a), setProfile(''))} options={o.agents.map((a) => ({ value: a.agent, label: AGENT_NAME[a.agent], ...(a.ready ? {} : { hint: tr('macNotReady') }) }))} />
          </Field>
          {(accounts?.items.length ?? 0) > 1 && (
            <Field label={tr('account')}>
              <Select ariaLabel={tr('account')} value={account} onValueChange={setProfile} options={accounts!.items.map((i) => ({ value: i.id, label: tw(i.name) }))} />
            </Field>
          )}
        </>
      )}
      {error && <p role="alert" className="py-2 text-sm text-danger">{error}</p>}
    </Dialog>
  )
}
