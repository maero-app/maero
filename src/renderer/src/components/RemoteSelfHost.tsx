import { useEffect, useRef, useState } from 'react'
import { FileText, Monitor, QrCode, ShieldCheck, Trash2, X } from 'lucide-react'
import { toast } from '../lib/toast'
import { REMOTE_MODES } from '@shared/remote-config'
import type { RemoteConfig, RemoteMode } from '@shared/remote-config'
import type { MacGrant, RemoteAccessEntry, RemoteCaInfo, RemoteDevice, RemotePairing, RemoteStatus } from '@shared/types'
import { ipcMessage } from '../lib/ipcMessage'
import { Button } from '../ui/button'
import { Field, Input, RadioGroup, RadioRow, Switch } from '../ui/form'
import { tr, tw, locale } from '../lib/i18n'
import { clearDraft, getDraft, useDrafts } from '../lib/settingsDrafts'
import { useInlineConfirm } from './settings/parts'

// 원격 접속 설정의 자체 접속(Tailscale 없이) 부분: 모드 선택, 폰 연결(짝 코드 QR), 기기 목록, CA 받기, 접속 기록

const qrSrc = (svg: string) => `data:image/svg+xml;base64,${btoa(svg)}`
const when = (t: number) => new Date(t).toLocaleString(locale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** 모드 선택과 포트·이름 칸 (꺼져 있어도 바꿀 수 있다. 켜져 있으면 저장할 때 다시 띄운다) */
export function RemoteModeSection({ st, onStatus }: { st: RemoteStatus; onStatus(s: RemoteStatus): void }) {
  const cfg = st.config
  const d = useDrafts()
  // 쓰다 만 값은 분류를 옮기거나 창을 닫아도 남는다
  const port = d('remote/port', String(cfg.port))
  const mdns = d('remote/mdnsName', cfg.mdnsName)
  const [busy, setBusy] = useState(false)

  async function save(patch: Partial<RemoteConfig>, okMsg?: string) {
    setBusy(true)
    try {
      const s = await window.api.remote.setConfig(patch)
      onStatus(s)
      const bad = Object.entries(patch).filter(([k, v]) => (s.config as unknown as Record<string, unknown>)[k] !== v)
      for (const k of Object.keys(patch)) if (!bad.some(([b]) => b === k)) clearDraft(`remote/${k}`)
      if (bad.length) toast.error(tr('notSavedBecauseTheFormat', { v: bad.map(([k]) => k).join(', ') }))
      else if (okMsg) toast.success(okMsg)
    } catch (e) {
      toast.error(ipcMessage(e))
    } finally {
      setBusy(false)
    }
  }

  function pickMode(m: string) {
    if (m === cfg.mode) return
    void save({ mode: m as RemoteMode }, tr('changedTheConnectionType'))
  }

  const dirty = port.dirty || mdns.dirty
  const self = cfg.mode !== 'tailscale'

  return (
    <section className="space-y-2">
      <p className="text-sm font-semibold text-fg">{tr('connectionType')}</p>
      <RadioGroup value={cfg.mode} onValueChange={pickMode} disabled={busy} className="space-y-1">
        {REMOTE_MODES.map((m) => (
          <RadioRow key={m.id} value={m.id} disabled={!m.available}>
            <span className="min-w-0">
              <span className="block text-base text-fg">{tw(m.label)}</span>
              <span className="block text-sm text-fg-faint">{tw(m.description)}</span>
            </span>
          </RadioRow>
        ))}
      </RadioGroup>
      {self && (
        <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
          <Field label={tr('httpsPort')} htmlFor="rm-port" hint={tr('caDownloadPort', { v: Number(port.value) + 1 || '-' })}>
            <Input id="rm-port" inputMode="numeric" value={port.value} onChange={(e) => port.set(e.target.value.replace(/\D/g, '').slice(0, 5))} />
          </Field>
          <Field label={tr('mdnsName')} htmlFor="rm-mdns" hint={tr('leaveEmptyForThisMacs')}>
            <Input id="rm-mdns" placeholder="mac-mini" value={mdns.value} onChange={(e) => mdns.set(e.target.value)} />
          </Field>
        </div>
      )}
      {self && dirty && (
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void save({ port: Number(port.value), mdnsName: mdns.value }, tr('saved'))}>
          {tr('save2', { v: st.enabled ? tr('restartsIt') : '' })}
        </Button>
      )}
    </section>
  )
}

const GRANT_ASK = { files: 'macGrantFilesAsk', terminal: 'macGrantTermAsk', work: 'macGrantWorkAsk', approve: 'macGrantApproveAsk' } as const satisfies Record<MacGrant, string>

/** 폰 연결(짝 코드 QR) + 짝 맺은 기기 목록 */
export function RemotePairSection({ st }: { st: RemoteStatus }) {
  const [pair, setPair] = useState<RemotePairing | null>(null)
  const [left, setLeft] = useState(0)
  const [devices, setDevices] = useState<RemoteDevice[]>([])
  const [ask, confirm] = useInlineConfirm()
  const [busy, setBusy] = useState(false)
  const [log, setLog] = useState<RemoteAccessEntry[] | null>(null)

  useEffect(() => {
    void window.api.remote.devices().then(setDevices)
  }, [st.paired, st.devices, st.macs])

  useEffect(() => {
    if (!pair) return
    const tick = () => {
      const s = Math.max(0, Math.round((pair.expiresAt - Date.now()) / 1000))
      setLeft(s)
      if (!s) setPair(null)
    }
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [pair])

  // 짝 맺기가 끝나면(서버가 코드를 지운다) QR을 닫는다. 코드가 살아 있는 상태를 한 번 본 뒤에 사라질 때만
  const seen = useRef(false)
  useEffect(() => {
    if (!pair) {
      seen.current = false
      return
    }
    if (st.pairingExpiresAt) seen.current = true
    else if (seen.current && pair.expiresAt > Date.now()) {
      setPair(null)
      toast.success(tr('phoneConnected2'))
    }
  }, [st.pairingExpiresAt, pair])

  useEffect(() => () => void window.api.remote.pairCancel(), [])

  async function start() {
    try {
      setPair(await window.api.remote.pairStart())
    } catch (e) {
      toast.error(ipcMessage(e))
    }
  }

  async function revoke(d: RemoteDevice) {
    if (!(await confirm(tr('thisDisconnectsRightAwayYoull', { name: d.name }), tr('disconnect')))) return
    setDevices(await window.api.remote.revokeDevice(d.id))
    toast.success(tr('disconnected'))
  }

  /** 파일·터미널·일 받기·위험한 승인 켜고 끄기. 파일 말고는 켤 때 main이 Touch ID나 맥 암호로 한 번 더 확인한다 */
  async function grant(d: RemoteDevice, what: MacGrant, on: boolean) {
    if (busy) return
    if (on && !(await confirm(tr(GRANT_ASK[what], { name: d.name }), tr('macGrantOn')))) return
    // 끄면 도는 일도 멈춘다
    if (!on && what === 'work' && (await window.api.chat.list()).some((c) => c.from && c.status === 'running') && !(await confirm(tr('macGrantWorkOffAsk', { name: d.name }), tr('macGrantOff')))) return
    setBusy(true)
    try {
      const r = await window.api.remote.grantDevice(d.id, what, on)
      setDevices(r.devices)
      if (!r.ok) toast.error(tr('macGrantNotConfirmed'))
    } catch (e) {
      toast.error(tw(ipcMessage(e)))
    }
    setBusy(false)
  }

  return (
    <section className="space-y-3 border-t border-line-subtle pt-3">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-sm font-semibold text-fg">{tr('connectPhone')}</p>
        {!pair ? (
          <Button size="sm" icon={QrCode} onClick={() => void start()} disabled={st.locked}>
            {tr('connectPhone')}
          </Button>
        ) : (
          <Button size="sm" icon={X} onClick={() => void window.api.remote.pairCancel().then(() => setPair(null))}>
            {tr('cancel')}
          </Button>
        )}
      </div>
      {st.locked && <p className="text-sm text-danger">{tr('newSignInsAndPairing')}</p>}
      {pair && (
        <div data-secret className="flex gap-4 rounded-lg border border-line-subtle bg-elevated p-3">
          <img alt={tr('qrCodeForConnectingA')} className="size-40 shrink-0 rounded-md bg-fg" src={qrSrc(pair.qrSvg)} />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="font-mono text-lg font-semibold tracking-wider text-fg">{pair.code}</p>
            <p className="text-sm text-fg-muted">
              {tr('expiresInCanBeUsed', { n: Math.floor(left / 60), padStart: String(left % 60).padStart(2, '0') })}
            </p>
            <p className="font-mono text-sm break-all text-fg-faint">{pair.link.replace(/#.*/, '')}</p>
            <p className="text-sm text-fg-faint">{tr('scanTheQrCodeWith3')}</p>
          </div>
        </div>
      )}
      {ask}
      {devices.length > 0 ? (
        <ul className="divide-y divide-line-subtle rounded-lg border border-line-subtle">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-3 py-2">
              <span className={d.connected ? 'size-2 shrink-0 rounded-full bg-success' : 'size-2 shrink-0 rounded-full bg-line-strong'} aria-label={d.connected ? tr('connected') : tr('notConnected')} />
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-2 text-base text-fg">
                  <span className="truncate">{d.name}</span>
                  {d.kind === 'mac' && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-sm text-fg-muted">
                      <Monitor size={14} strokeWidth={1.5} aria-hidden />
                      {tr('macDevice')}
                    </span>
                  )}
                </p>
                <p className="text-sm text-fg-faint">
                  {tr('lastConnectedAdded', { when: when(d.lastSeenAt), lastIp: d.lastIp, when2: when(d.createdAt) })}
                </p>
                {d.kind === 'mac' && (
                  <div role="group" aria-label={tr('macGrants', { name: d.name })} data-mac-grants={d.id} className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1.5">
                    <Switch size="sm" checked={!!d.files} onCheckedChange={(v) => void grant(d, 'files', v)} label={tr('macGrantFiles')} />
                    <Switch size="sm" checked={!!d.terminal} onCheckedChange={(v) => void grant(d, 'terminal', v)} label={tr('terminal')} />
                    <Switch size="sm" checked={!!d.work} onCheckedChange={(v) => void grant(d, 'work', v)} label={tr('macGrantWork')} />
                    <Switch size="sm" checked={!!d.approve} onCheckedChange={(v) => void grant(d, 'approve', v)} label={tr('macGrantApprove')} />
                  </div>
                )}
              </div>
              <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void revoke(d)}>
                {tr('disconnect')}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-fg-faint">{tr('noPairedDevices')}</p>
      )}
      {st.config.mode === 'tailscale' && devices.some((d) => d.kind === 'mac') && (
        <Button size="sm" icon={FileText} onClick={() => void window.api.remote.accessLog().then(setLog)}>
          {tr('accessLog')}
        </Button>
      )}
      {log && <AccessLog log={log} />}
    </section>
  )
}

/** 자체 HTTPS의 로컬 CA: 지문·받기 페이지 QR */
export function RemoteCaSection({ st }: { st: RemoteStatus }) {
  const [ca, setCa] = useState<RemoteCaInfo | null>(null)
  useEffect(() => {
    if (st.running && st.tls) void window.api.remote.caInfo().then(setCa, () => setCa(null))
  }, [st.running, st.tls, st.bootstrap.join(',')])
  if (!ca) return null
  return (
    <section className="space-y-2 border-t border-line-subtle pt-3">
      <p className="flex items-center gap-2 text-sm font-semibold text-fg">
        <ShieldCheck size={16} strokeWidth={1.5} />
        {tr('caCertificateInstallOnceOn')}
      </p>
      <p className="text-sm text-fg-muted">{tr('openTheQrCodeOn')}</p>
      <p className="font-mono text-xs break-all text-fg-faint">SHA-256 {ca.fingerprint}</p>
      <p className="text-sm text-fg-faint">
        {tr('expiresPrivateKeyStoredIn', { toLocaleDateString: new Date(ca.notAfter).toLocaleDateString(locale()), v: ca.keyStore === 'keychain' ? tr('keychain') : tr('fileMode600') })}
      </p>
      <div className="flex flex-wrap gap-3">
        {ca.pages.slice(0, 2).map((p) => (
          <figure key={p.url} className="space-y-1">
            <img alt={tr('qrCodeForTheCa')} className="size-32 rounded-md bg-fg" src={qrSrc(p.qrSvg)} />
            <figcaption className="max-w-32 font-mono text-xs break-all text-fg-faint">{p.url}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  )
}

function AccessLog({ log }: { log: RemoteAccessEntry[] }) {
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => void window.api.remote.devices().then((l) => setNames(Object.fromEntries(l.map((d) => [d.id, d.name])))), [log])
  return (
    <div className="max-h-48 overflow-auto rounded-lg border border-line-subtle">
      {log.length === 0 ? (
        <p className="p-2 text-sm text-fg-faint">{tr('noRecords')}</p>
      ) : (
        <table className="w-full font-mono text-xs">
          <tbody>
            {log.slice(0, 100).map((e, i) => (
              <tr key={i} className={e.status >= 400 ? 'text-warning' : 'text-fg-muted'}>
                <td className="px-2 py-0.5 whitespace-nowrap">{when(e.ts)}</td>
                <td className="px-2 py-0.5">{e.ip}</td>
                <td className="px-2 py-0.5">
                  {e.method} {e.path}
                </td>
                <td className="px-2 py-0.5">{e.status}</td>
                <td className="px-2 py-0.5">{[names[e.device ?? ''] ?? (e.device && tr('device')), e.note && tw(e.note)].filter(Boolean).join(' · ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

/** 자체 접속의 최근 접속 기록 */
export function RemoteAccessLogSection({ st }: { st: RemoteStatus }) {
  const [log, setLog] = useState<RemoteAccessEntry[] | null>(null)
  if (st.config.mode === 'tailscale') return null

  return (
    <section className="space-y-2 border-t border-line-subtle pt-3">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" icon={FileText} onClick={() => void window.api.remote.accessLog().then(setLog)}>
          {tr('accessLog')}
        </Button>
      </div>
      {log && <AccessLog log={log} />}
    </section>
  )
}
