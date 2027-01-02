import { useCallback, useEffect, useState } from 'react'
import { Copy, LockOpen, RefreshCw } from 'lucide-react'
import { toast } from '../../lib/toast'
import type { RemoteLink, RemoteStatus } from '@shared/types'
import { Button } from '../../ui/button'
import { Switch } from '../../ui/form'
import { RemoteAccessLogSection, RemoteCaSection, RemoteModeSection, RemotePairSection } from '../RemoteSelfHost'
import { tr, tw } from '../../lib/i18n'
import MacSection from './MacSection'
import { Hint, Setting, useInlineConfirm } from './parts'

const KIND = { tailscale: 'Tailscale', get lan() { return tr('sameWiFiLan') }, get mdns() { return tr('sameWiFiLocal') }, get any() { return tr('allAddresses') } } as const

/** 설정 › 폰 연결. 분류를 옮기거나 창을 닫으면 사라지므로 토큰이 든 링크와 짝 코드도 함께 없어진다 */
export default function RemoteSection() {
  const [st, setSt] = useState<RemoteStatus | null>(null)
  const [links, setLinks] = useState<RemoteLink[]>([])
  const [busy, setBusy] = useState(false)
  const [tokenAsk, askToken] = useInlineConfirm()

  const loadLinks = useCallback(async (s: RemoteStatus) => setLinks(s.running ? await window.api.remote.links().catch(() => []) : []), [])

  useEffect(() => {
    void window.api.remote.status().then((s) => (setSt(s), loadLinks(s)))
    const off = [window.api.remote.onStatus((s) => (setSt(s), void loadLinks(s))), window.api.guard.onFree(() => void window.api.remote.status().then(loadLinks))]
    return () => off.forEach((f) => f())
  }, [loadLinks])

  async function toggle(on: boolean) {
    setBusy(true)
    try {
      const s = await window.api.remote.setEnabled(on)
      setSt(s)
      await loadLinks(s)
    } finally {
      setBusy(false)
    }
  }

  // 폰에서 잠금을 못 풀 때 맥에서 지운다
  async function clearPhoneLock() {
    setSt(await window.api.remote.clearPhoneLock())
    toast.success(tr('phoneLockRemoved'))
  }

  async function regenerate() {
    if (!(await askToken(tr('thisCreatesANewAccess'), tr('reissueToken')))) return
    setBusy(true)
    try {
      const s = await window.api.remote.regenerate()
      setSt(s)
      await loadLinks(s)
      toast.success(tr('createdANewToken'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Setting id="remote" title={tr('remoteAccess')}>
        <Hint>{tr('viewAndControlThisApps')}</Hint>
        <div className="space-y-4 pt-2">
        <Switch checked={!!st?.enabled} onCheckedChange={(v) => void toggle(v)} label={tr('turnOnRemoteAccess')} />
        {st?.error && <p className="text-sm text-danger">{tw(st.error)}</p>}
        {st && <RemoteModeSection st={st} onStatus={setSt} />}
        {st?.enabled && st.running && <RemotePairSection st={st} />}
        {st?.enabled && st.running && st.tls && <RemoteCaSection st={st} />}
        {st?.enabled && st.running && st.tls && st.addresses.length > 0 && (
          <section className="space-y-1 border-t border-line-subtle pt-3">
            <p className="text-sm font-semibold text-fg">{tr('address2')}</p>
            {st.addresses.map((a) => (
              <p key={a.url} className="font-mono text-sm break-all text-fg-muted">
                {a.url} <span className="font-sans text-fg-faint">({KIND[a.kind]})</span>
              </p>
            ))}
          </section>
        )}
        {st?.enabled && st.running && <RemoteAccessLogSection st={st} />}
        {st?.enabled && st.running && !st.tls && !links.length && !st.error && st.config.mode === 'tailscale' && (
          <p className="text-sm text-warning">{tr('couldntFindATailscaleAddress')}</p>
        )}
        {links.map((l) => (
          <section key={l.address} data-secret className="flex gap-4 rounded-lg border border-line-subtle bg-elevated p-3">
            <img alt={tr('connectionQrCode', { v: KIND[l.kind] })} className="size-36 shrink-0 rounded-md bg-fg" src={`data:image/svg+xml;base64,${btoa(l.qrSvg)}`} />
            <div className="min-w-0 flex-1 space-y-2">
              <h3 className="text-sm font-semibold">{l.url.startsWith('https:') ? `${KIND[l.kind]} HTTPS` : KIND[l.kind]}</h3>
              <p className="font-mono text-sm break-all text-fg-muted">{l.url}</p>
              <p className="text-sm text-fg-faint">{l.url.startsWith('https:') ? tr('scanTheQrCodeWith') : tr('scanTheQrCodeWith2')}</p>
              <Button
                size="sm"
                icon={Copy}
                onClick={() => void navigator.clipboard.writeText(l.link).then(() => toast.success(tr('copiedTheLinkItContains')))}
              >
                {tr('copyLink')}
              </Button>
            </div>
          </section>
        ))}
        {st && st.phoneLocks > 0 && (
          <section className="flex items-center gap-3 border-t border-line-subtle pt-3">
            <p className="flex-1 text-sm text-fg-muted">{tr('phoneLocksSet', { n: st.phoneLocks })}</p>
            <Button size="sm" icon={LockOpen} onClick={() => void clearPhoneLock()}>
              {tr('removePhoneLock')}
            </Button>
          </section>
        )}
        {st?.enabled && (
          <div className="flex items-center gap-3 border-t border-line-subtle pt-3">
            <p className="flex-1 text-sm text-fg-muted">
              {tr('connections')}<span className="font-semibold text-fg">{st.devices}</span>{tr('pairedDevices')}<span className="font-semibold text-fg">{st.paired}</span>{tr('text3')}
            </p>
            {st.config.mode === 'tailscale' && (
              <Button icon={RefreshCw} disabled={busy} onClick={() => void regenerate()}>
                {tr('reissueToken')}
              </Button>
            )}
          </div>
        )}
        {tokenAsk}
        <p className="text-xs text-fg-faint">
          {tr('theSharedTokenTailscaleMode')}
        </p>
        </div>
      </Setting>
      <MacSection st={st} />
    </>
  )
}
