import { useEffect, useState } from 'react'
import { CircleAlert, CircleCheck, Download, LoaderCircle, RotateCw, Trash2, X } from 'lucide-react'
import { DICTATION_ENGINES, isDictationEngine, type DictationEngine, type DictationEngineView } from '@shared/dictation'
import { tr, tw } from '../../lib/i18n'
import { ENGINE_ABOUT, engineName } from '../../lib/dictationEngines'
import { Button } from '../../ui/button'
import { RadioGroup, RadioRow } from '../../ui/form'
import { useInlineConfirm } from './parts'

const mb = (n: number) => String(Math.round(n / 1_000_000))
/** 내려받는 크기. 1GB부터는 GB로 적는다 */
const sizeText = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}GB` : `${mb(n)}MB`)

/** 받아쓰기 엔진 고르기: 크기, 특징, 상태를 보이고 모델을 받거나 지운다. 고르는 것과 받는 것은 따로다 (고르고 켜면 그때도 받는다) */
export default function DictationEngines({ value, onChange }: { value: DictationEngine; onChange(e: DictationEngine): void }) {
  const [views, setViews] = useState<DictationEngineView[]>([])
  const [confirming, ask] = useInlineConfirm()
  const [removing, setRemoving] = useState<DictationEngine | null>(null)
  useEffect(() => {
    const off = window.api.voice.onEngines(setViews)
    void window.api.voice.engines().then(setViews, () => {})
    return off
  }, [])

  const remove = async (v: DictationEngineView) => {
    setRemoving(v.engine)
    if (await ask(tr('dictRemoveAsk', { name: engineName(v.engine), size: sizeText(v.total) }), tr('dictRemove'))) window.api.voice.removeModel(v.engine)
  }

  return (
    <RadioGroup value={value} onValueChange={(v) => isDictationEngine(v) && onChange(v)} aria-label={tr('setDictationEngine')} className="space-y-1">
      {DICTATION_ENGINES.map((engine) => {
        const v = views.find((x) => x.engine === engine)
        return (
          <div key={engine} data-engine={engine}>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <RadioRow value={engine}>
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-baseline gap-x-2 text-base text-fg">
                      {engineName(engine)}
                      <span className="text-sm text-fg-faint">
                        {[engine === 'whisper' && tr('defaultWord'), v && (v.total ? sizeText(v.total) : tr('dictNoDownload'))].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className="block text-sm text-fg-faint">{tr(ENGINE_ABOUT[engine])}</span>
                  </span>
                </RadioRow>
              </div>
              {v && <Action v={v} onRemove={() => void remove(v)} />}
            </div>
            {v && <Status v={v} />}
            {removing === engine && confirming && <div className="pt-1 pl-8">{confirming}</div>}
          </div>
        )
      })}
    </RadioGroup>
  )
}

/** 지금 할 수 있는 단추 하나 */
function Action({ v, onRemove }: { v: DictationEngineView; onRemove(): void }) {
  const name = engineName(v.engine)
  if (!v.total || v.state === 'checking') return null
  if (v.state === 'downloading')
    return (
      <Button data-guard size="sm" icon={X} aria-label={`${name} · ${tr('voiceCancelDownload')}`} onClick={() => window.api.voice.cancelModel(v.engine)}>
        {tr('cancel')}
      </Button>
    )
  // 프로그램이 없어도 받아 둔 모델은 지울 수 있다
  if (v.received === v.total)
    return (
      <Button data-guard size="sm" variant="ghost" icon={Trash2} aria-label={`${name} · ${tr('dictRemove')}`} onClick={onRemove}>
        {tr('dictRemove')}
      </Button>
    )
  if (v.state === 'missing') return null
  return (
    <Button data-guard size="sm" icon={v.error ? RotateCw : Download} aria-label={`${name} · ${tr('dictDownload')}`} onClick={() => window.api.voice.installModel(v.engine)}>
      {v.error ? tr('tryLoadingAgain') : tr('dictDownload')}
    </Button>
  )
}

function Status({ v }: { v: DictationEngineView }) {
  const pct = v.total ? Math.min(100, Math.floor((v.received / v.total) * 100)) : 0
  return (
    <div className="space-y-1 pt-1 pr-2.5 pb-1.5 pl-8.5 text-sm text-fg-muted" aria-live="polite">
      {v.state === 'ready' && (
        <p className="flex items-center gap-1.5">
          <CircleCheck size={16} strokeWidth={1.5} className="shrink-0 text-success" />
          {tr('dictReady')}
        </p>
      )}
      {v.state === 'absent' && !v.error && <p>{tr('dictAbsent')}</p>}
      {v.state === 'missing' && <p className="text-warning">{v.engine === 'whisper' ? tr('dictNeedsBrew') : tr('dictNotIncluded')}</p>}
      {(v.state === 'downloading' || v.state === 'checking') && (
        <>
          <p className="flex items-center gap-1.5">
            <LoaderCircle size={16} strokeWidth={1.5} className="shrink-0 animate-spin text-accent" />
            {v.state === 'downloading' ? tr('dictDownloadingPct', { pct, got: mb(v.received), total: mb(v.total) }) : tr('voiceModelChecking')}
          </p>
          <div className="h-1.5 overflow-hidden rounded-full bg-elevated" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={engineName(v.engine)}>
            <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
          </div>
        </>
      )}
      {v.error && (
        <p role="alert" className="flex items-start gap-1.5 text-danger">
          <CircleAlert size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          {tw(v.error)}
        </p>
      )}
    </div>
  )
}
