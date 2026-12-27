import { useState } from 'react'
import { CircleAlert, CircleCheck, Download, LoaderCircle, RotateCw, ScrollText, X } from 'lucide-react'
import type { VoiceModelView } from '@shared/types'
import { modelErrorText, needsFresh } from '../lib/voiceChat'
import { Button } from '../ui/button'
import { tr } from '../lib/i18n'

const mb = (n: number) => String(Math.round(n / 1_000_000))
const busy = (m: VoiceModelView) => m.state === 'downloading' || m.state === 'verifying' || m.state === 'extracting'

/** 음성 모델의 설명·조건·진행·실패. 준비 창과 설정이 같이 쓴다 */
export function VoiceModelBody({ model }: { model: VoiceModelView }) {
  const [license, setLicense] = useState<string | null>(null)
  if (model.state === 'ready')
    return (
      <p className="flex items-center gap-2 text-sm text-fg-muted">
        <CircleCheck size={16} strokeWidth={1.5} className="shrink-0 text-success" />
        {tr('voiceModelReady')}
      </p>
    )
  if (busy(model)) {
    const pct = Math.min(100, Math.round((model.received / model.total) * 100))
    return (
      <div className="space-y-2">
        <p className="flex items-center gap-2 text-sm" aria-live="polite">
          <LoaderCircle size={16} strokeWidth={1.5} className="shrink-0 animate-spin text-accent" />
          {model.state === 'downloading' ? tr('voiceModelDownloading', { got: mb(model.received), total: mb(model.total) }) : tr('voiceModelChecking')}
        </p>
        <div className="h-1.5 overflow-hidden rounded-full bg-elevated" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={tr('voiceModel')}>
          <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-sm text-fg-faint">{tr('voiceModelKeepsGoing')}</p>
      </div>
    )
  }
  return (
    <div className="space-y-2 text-sm text-fg-muted">
      {model.error && (
        <p role="alert" className="flex items-start gap-2 text-danger">
          <CircleAlert size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          {modelErrorText(model.error.code)}
        </p>
      )}
      <p>{tr('voiceModelSize')}</p>
      <p>{tr('voiceModelTerms')}</p>
      <Button size="sm" icon={ScrollText} aria-expanded={license !== null} onClick={() => (license === null ? void window.api.voiceChat.license().then(setLicense, () => setLicense('')) : setLicense(null))}>
        {license === null ? tr('voiceViewLicense') : tr('voiceHideLicense')}
      </Button>
      {license !== null && (
        <pre tabIndex={0} className="max-h-64 overflow-y-auto rounded border border-line-subtle bg-app px-3 py-2 font-mono text-xs whitespace-pre-wrap text-fg select-text">
          {license || tr('voiceLicenseMissing')}
        </pre>
      )}
    </div>
  )
}

/** 지금 할 수 있는 단추 하나: 동의하고 내려받기 / 취소 / 다시. 다 받았으면 없다 */
export function VoiceModelAction({ model, onAgree }: { model: VoiceModelView; onAgree?(): void }) {
  if (model.state === 'ready') return null
  if (busy(model))
    return (
      <Button icon={X} disabled={model.state !== 'downloading'} onClick={() => window.api.voiceChat.cancel()}>
        {tr('voiceCancelDownload')}
      </Button>
    )
  const fresh = needsFresh(model.error?.code)
  return (
    <Button
      variant="primary"
      icon={model.error ? RotateCw : Download}
      data-voice-agree
      onClick={() => {
        onAgree?.()
        window.api.voiceChat.install(fresh)
      }}
    >
      {!model.error ? tr('voiceAgreeDownload') : fresh ? tr('voiceDownloadAgain') : tr('tryLoadingAgain')}
    </Button>
  )
}
