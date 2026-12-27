import { useEffect, useRef, useState } from 'react'
import { Folder } from 'lucide-react'
import { resolveLang, type Lang } from '@shared/i18n/core'
import { FIRST_RUN_STEPS, SETUP_TOOLS, canStart, summarize, type FirstRunStep } from '@shared/first-run'
import type { AppSettings } from '@shared/types'
import { cn, tildify } from '../../lib/cn'
import { useSetup } from '../../lib/firstRun'
import { appName, tr, type PlainKey } from '../../lib/i18n'
import { Button } from '../../ui/button'
import { Guide, onControl, plainKey } from './Guide'
import { BOX, Name, OptionalList, ToolList } from './SetupCheck'

const STEP_NAME: Record<FirstRunStep, PlainKey> = { language: 'frStepLanguage', check: 'frStepCheck', guide: 'frGuide' }

interface Props {
  start: FirstRunStep
  settings: AppSettings
  update(patch: Partial<AppSettings>): Promise<void>
  onPickDir(): void
  onDone(): void
}

/** 처음 켰을 때 한 번만 나오는 화면. 어느 단계에서든 넘어갈 수 있고, 중간에 끄면 그 단계부터 잇는다 */
export default function FirstRun({ start, settings, update, onPickDir, onDone }: Props) {
  const [step, setStep] = useState(start)
  const [card, setCard] = useState(0)
  const go = (s: FirstRunStep) => {
    setStep(s)
    setCard(0)
    void window.api.firstRun.setStep(s)
  }
  return (
    <div data-first-run={step} className="flex h-full flex-col">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-line-subtle bg-panel pr-3 pl-20 [-webkit-app-region:drag]">
        <b className="flex-1 text-sm font-medium text-fg-muted">{appName()}</b>
        <ol className="flex gap-4 text-xs text-fg-muted">
          {FIRST_RUN_STEPS.map((s) => (
            <li key={s} aria-current={s === step ? 'step' : undefined} className={cn(s === step && 'font-semibold text-fg')}>
              {tr(STEP_NAME[s])}
            </li>
          ))}
        </ol>
      </header>
      {step === 'language' && <Language settings={settings} update={update} onNext={() => go('check')} />}
      {step === 'check' && <Check settings={settings} onPickDir={onPickDir} onBack={() => go('language')} onNext={() => go('guide')} />}
      {step === 'guide' && <Guide card={card} onCard={setCard} onBack={() => go('check')} onEnd={onDone} />}
    </div>
  )
}

/** 단계가 열리면 제목부터 읽고, Enter로 다음 */
function useStep(onNext: () => void) {
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus({ preventScroll: true }), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !plainKey(e) || onControl(e)) return
      e.preventDefault()
      onNext()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return title
}

function Page({ width, footer, children }: { width: string; footer: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto px-8 py-4">
        <div className={cn('m-auto w-full', width)}>{children}</div>
      </main>
      <footer className="flex h-14 shrink-0 items-center gap-2 border-t border-line-subtle bg-panel px-5">{footer}</footer>
    </>
  )
}

function Language({ settings, update, onNext }: Pick<Props, 'settings' | 'update'> & { onNext(): void }) {
  const title = useStep(onNext)
  const mac = resolveLang('system', navigator.languages)
  // 맥 언어를 그대로 두면 "맥 언어 따르기"로 남긴다
  const pick = (l: Lang) => void update({ language: l === mac ? 'system' : l })
  const now = resolveLang(settings.language, navigator.languages)
  return (
    <Page
      width="max-w-100"
      footer={
        <Button size="lg" variant="primary" className="ml-auto" onClick={onNext}>
          {tr('next')}
        </Button>
      }
    >
      <h1 ref={title} tabIndex={-1} className="text-xl font-semibold outline-none">
        {tr('frLanguage')}
      </h1>
      <p className="mt-1 text-fg-muted">{tr('frLanguageLater')}</p>
      <fieldset aria-label={tr('frLanguage')} className="mt-6 grid gap-2">
        {(
          [
            ['ko', '한국어'],
            ['en', 'English']
          ] as const
        ).map(([v, name]) => (
          <label key={v} className="flex h-13 items-center gap-3 rounded-lg border border-line bg-panel px-4 hover:border-line-strong has-checked:border-accent has-checked:bg-accent-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent">
            <input type="radio" name="language" value={v} checked={now === v} onChange={() => pick(v)} className="size-4 scheme-dark accent-accent outline-none" />
            <span lang={v} className="flex-1 text-md font-medium">
              {name}
            </span>
            {mac === v && <span className="text-xs text-fg-muted">{tr('frMacLanguage')}</span>}
          </label>
        ))}
      </fieldset>
    </Page>
  )
}

function Check({ settings, onPickDir, onBack, onNext }: Pick<Props, 'settings' | 'onPickDir'> & { onBack(): void; onNext(): void }) {
  const title = useStep(onNext)
  const setup = useSetup()
  const ready = canStart(summarize(SETUP_TOOLS.map((t) => setup.rows[t])))
  return (
    <Page
      width="max-w-180"
      footer={
        <>
          <Button size="lg" variant="ghost" onClick={onBack}>
            {tr('frBack')}
          </Button>
          <Button size="lg" variant={ready ? 'primary' : 'secondary'} className="ml-auto" onClick={onNext}>
            {ready ? tr('next') : tr('frLater')}
          </Button>
        </>
      }
    >
      <h1 ref={title} tabIndex={-1} className="text-xl font-semibold outline-none">
        {tr('frCheck')}
      </h1>
      <p className="mt-1 mb-4 text-fg-muted">{tr('frCheckLead')}</p>
      <ToolList setup={setup} />
      <div className={cn(BOX, 'mt-3 flex min-h-12 items-center gap-3 py-1 pr-3 pl-4')}>
        <Folder size={16} strokeWidth={1.5} className="shrink-0 text-fg-muted" aria-hidden />
        <div className="min-w-0 flex-1">
          <Name
            name={
              <>
                {tr('workingFolder')} <span className="ml-1.5 font-mono text-xs font-normal">{tildify(settings.defaultCwd)}</span>
              </>
            }
            about={tr('frFolderAbout')}
          />
        </div>
        <Button onClick={onPickDir}>{tr('frChange')}</Button>
      </div>
      <OptionalList setup={setup} />
    </Page>
  )
}
