import { useEffect, useRef, useState } from 'react'
import { Link2, Trash2, X } from 'lucide-react'
import type { MacPairFail, MacView } from '@shared/mac-remote'
import type { RemoteStatus } from '@shared/types'
import { ipcMessage } from '../../lib/ipcMessage'
import { cn } from '../../lib/cn'
import { toast } from '../../lib/toast'
import { MAC_ISSUE, useMacs } from '../../lib/useMacs'
import { useNow } from '../../lib/useNow'
import { Button } from '../../ui/button'
import { Input, Switch } from '../../ui/form'
import { MacGrantOff, MacOffline } from '../MacStatus'
import { tr, tw, type PlainKey } from '../../lib/i18n'
import { Hint, Setting, useInlineConfirm } from './parts'

const FAIL: Record<MacPairFail, PlainKey> = {
  ...MAC_ISSUE,
  'bad-link': 'macFailLink',
  expired: 'macFailExpired',
  'too-many': 'macFailMany',
  'no-vault': 'macFailVault',
  'unsafe-address': 'macFailAddress',
  limit: 'macFailLimit'
}

/** 설정 › 다른 맥 연결. 링크는 비밀번호처럼 다룬다: 만드는 쪽에서는 화면에 보이지 않고, 붙여 넣는 칸은 가린다 */
export default function MacSection({ st }: { st: RemoteStatus | null }) {
  return (
    <Setting id="macs" title={tr('setMacs')}>
      <Hint>{tr('macSetHint')}</Hint>
      <details className="pt-1 text-sm text-fg-muted">
        <summary className="cursor-pointer">{tr('macHow')}</summary>
        <p className="max-w-prose pt-1 whitespace-pre-line">{tr('macHowText')}</p>
      </details>
      <div className="space-y-4 pt-2">
        <Serve st={st} />
        <Join />
      </div>
    </Setting>
  )
}

/** 다른 맥이 이 맥에 붙게 하는 링크 */
function Serve({ st }: { st: RemoteStatus | null }) {
  const until = st?.macLinkExpiresAt ?? null
  const now = useNow(until ? 1000 : 0)
  const left = until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0
  // 만료 전에 링크가 사라졌는데 내가 취소한 것이 아니면, 다른 맥이 쓴 것이다
  const seen = useRef<{ until: number; paired: number } | null>(null)
  useEffect(() => {
    if (!st) return
    if (until) seen.current ??= { until, paired: st.paired }
    else {
      if (seen.current && st.paired > seen.current.paired) toast.success(tr('macSetUsed'))
      seen.current = null
    }
  }, [until, st?.paired])
  const copy = () => void window.api.remote.macLinkCopy().then(() => toast.success(tr('macSetCopied'), { duration: 10000 }), (e) => toast.error(tw(ipcMessage(e))))
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-medium text-fg-muted">{tr('macSetServe')}</h4>
      <Hint>{st?.running ? tr('macSetServeHint') : tr('macSetNeedRemote')}</Hint>
      {st?.running && (
        <div className="flex flex-wrap items-center gap-2">
          <Button icon={Link2} disabled={st.locked} onClick={copy}>{tr('macSetCopy')}</Button>
          {left > 0 && (
            <>
              <Button icon={X} variant="ghost" onClick={() => void window.api.remote.macLinkCancel()}>{tr('macSetCancel')}</Button>
              <span role="timer" className="text-sm text-fg-muted tabular-nums">{tr('macSetLeft', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}</span>
            </>
          )}
        </div>
      )}
      {st?.locked && <p className="text-sm text-danger">{tr('newSignInsAndPairing')}</p>}
    </section>
  )
}

/** 이 맥에서 다른 맥에 붙기 */
function Join() {
  const { views } = useMacs()
  // 값을 state로 두면 React가 value 속성에도 써서 링크가 문서에 글자로 남는다: 칸만 들고 있게 한다
  const link = useRef<HTMLInputElement>(null)
  const [found, setFound] = useState<{ name: string; host: string } | null>(null)
  const [error, setError] = useState<PlainKey | null>(null)
  const [busy, setBusy] = useState(false)
  const [ask, confirm] = useInlineConfirm()
  const reset = () => {
    if (link.current) link.current.value = ''
    setFound(null)
    setError(null)
  }

  async function check(text: string) {
    setFound(null)
    setError(null)
    if (!text.trim()) return
    const r = await window.api.macs.preview(text)
    if (link.current?.value !== text) return // 그사이 다른 글로 바뀌었다
    if (r.ok) setFound(r)
    else setError(FAIL[r.why])
  }
  async function connect() {
    if (!found || busy) return
    setBusy(true)
    setError(null)
    try {
      const r = await window.api.macs.connect(link.current?.value ?? '')
      if (r.ok) {
        toast.success(tr('macSetConnected', { name: found.name }))
        reset()
      } else setError(FAIL[r.why])
    } catch (e) {
      toast.error(tw(ipcMessage(e)))
    }
    setBusy(false)
  }
  async function remove(v: MacView) {
    if (!(await confirm(tr('macSetRemoveAsk', { name: v.name }), tr('macSetRemove')))) return
    try {
      // 상대가 이미 끊은 연결은 그쪽에 남은 것이 없다
      const both = (await window.api.macs.remove(v.id)) === 'both' || v.issue === 'revoked'
      if (both) toast.success(tr('macSetRemoved', { name: v.name }))
      else toast.warning(tr('macSetRemovedHere', { name: v.name }), { description: tr('macSetRemovedHow', { name: v.name }), duration: 15000 })
    } catch (e) {
      toast.error(tw(ipcMessage(e)))
    }
  }
  async function allow(v: MacView, on: boolean) {
    if (on && !(await confirm(tr('macWorkAllowAsk', { name: v.name }), tr('macGrantOn')))) return
    await window.api.macs.setWork(v.id, on).catch((e) => void toast.error(tw(ipcMessage(e))))
  }
  return (
    <section className="space-y-2 border-t border-line-subtle pt-3">
      <h4 className="text-sm font-medium text-fg-muted">{tr('macSetJoin')}</h4>
      <Hint>{tr('macSetJoinHint')}</Hint>
      <Input data-secret type="password" autoComplete="off" spellCheck={false} className="max-w-md" aria-label={tr('macSetPaste')} placeholder={tr('macSetPaste')} aria-invalid={!!error} ref={link} disabled={busy} onChange={(e) => void check(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void connect()} />
      {error && <p role="alert" className="text-sm text-danger">{tr(error)}</p>}
      {found && (
        <div role="group" aria-label={tr('macSetAsk')} className="max-w-md space-y-2 rounded-lg border border-line-strong bg-elevated p-3">
          <p className="text-sm text-fg-muted">{tr('macSetAsk')}</p>
          <p className="text-lg font-semibold break-words">{found.name}</p>
          <p className="font-mono text-sm break-all text-fg-faint">{found.host}</p>
          <div className="flex justify-end gap-2">
            <Button disabled={busy} onClick={reset}>{tr('cancel')}</Button>
            <Button variant="primary" disabled={busy} onClick={() => void connect()}>{busy ? tr('macConnecting') : tr('macSetConnect')}</Button>
          </div>
        </div>
      )}
      {views.length > 0 && (
        <ul className="divide-y divide-line-subtle rounded-lg border border-line-subtle" aria-label={tr('macSetList')}>
          {views.map((v) => (
            <li key={v.id} className="space-y-2 px-3 py-2">
              <div className="flex items-center gap-3">
                <span role="img" aria-label={v.state === 'online' ? tr('connected') : tr('notConnected')} className={cn('size-2 shrink-0 rounded-full', v.state === 'online' ? 'bg-success' : 'bg-line-strong')} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base text-fg">{v.name}</p>
                  {v.state === 'online' && <p className="text-sm text-fg-faint">{v.version ? tr('macVersion', { v: v.version }) : tr('macOldVersion')}</p>}
                </div>
                <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void remove(v)}>{tr('macSetRemove')}</Button>
              </div>
              <MacOffline mac={v} />
              {/* 붙어 있는데 일 받기를 알려 주지 않으면 모르는 옛 판이다 */}
              {(v.work || v.state !== 'online' || v.grants?.work !== undefined) && (
                <div data-mac-work={v.id} className="space-y-1.5">
                  <Switch size="sm" checked={!!v.work} onCheckedChange={(on) => void allow(v, on)} label={tr('macWorkAllow')} />
                  {v.work && <p className="text-sm text-fg-faint">{tr('macWorkAllowed')}</p>}
                  {v.work && v.state === 'online' && !v.grants?.work && <MacGrantOff mac={v} what="work" />}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {ask}
    </section>
  )
}
