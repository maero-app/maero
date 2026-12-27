import { useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronRight, CircleDashed, Copy, ExternalLink, LoaderCircle, LogIn, RefreshCw, TriangleAlert, type LucideIcon } from 'lucide-react'
import { OPTIONAL_TOOLS, SETUP_TOOLS, summarize, type OptionalTool, type SetupRow, type SetupTool } from '@shared/first-run'
import { cn } from '../../lib/cn'
import type { Setup } from '../../lib/firstRun'
import { tr, type PlainKey } from '../../lib/i18n'
import { Button } from '../../ui/button'

interface Install {
  name: string
  about: PlainKey
  command: string
  guide: string
}
/** 설치는 앱이 대신 하지 않는다: 명령을 보여 주고 공식 안내를 연다 */
const TOOL: Record<SetupTool, Install> = {
  claude: { name: 'Claude Code', about: 'frByClaude', command: 'brew install --cask claude-code', guide: 'https://code.claude.com/docs' },
  codex: { name: 'Codex', about: 'frByCodex', command: 'brew install --cask codex', guide: 'https://github.com/openai/codex' },
  gemini: { name: 'Gemini', about: 'frByGemini', command: 'brew install --cask antigravity-cli', guide: 'https://antigravity.google/' }
}
const EXTRA: Record<OptionalTool, Omit<Install, 'name'> & { name: PlainKey }> = {
  ego: { name: 'frEgo', about: 'frEgoAbout', command: 'brew install --cask ego-lite', guide: 'https://lite.ego.app/download' },
  whisper: { name: 'frWhisper', about: 'frWhisperAbout', command: 'brew install whisper-cpp', guide: 'https://github.com/ggml-org/whisper.cpp' },
  ffmpeg: { name: 'frFfmpeg', about: 'frFfmpegAbout', command: 'brew install ffmpeg', guide: 'https://ffmpeg.org/download.html' }
}

export const BOX = 'rounded-lg border border-line bg-panel'
const LIST = `${BOX} divide-y divide-line-subtle`

function Mark({ icon: I, cls, text }: { icon: LucideIcon; cls: string; text: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap">
      <I size={16} strokeWidth={1.5} className={cn('shrink-0', cls, I === LoaderCircle && 'animate-spin')} aria-hidden />
      {text}
    </span>
  )
}

export function Name({ name, about }: { name: React.ReactNode; about: string }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-base font-semibold">{name}</div>
      <div className="text-xs text-fg-muted">{about}</div>
    </div>
  )
}

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <div className="my-2 flex items-center gap-2">
      <code tabIndex={0} className="h-7 min-w-0 flex-1 overflow-x-auto rounded-sm border border-line bg-elevated px-2.5 font-mono text-xs leading-6.5 whitespace-nowrap">
        {command}
      </code>
      <Button icon={copied ? Check : Copy} onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(true), () => {})}>
        <span aria-live="polite">{copied ? tr('copied') : tr('frCopyCommand')}</span>
      </Button>
    </div>
  )
}

function HowTo({ id, command, guide, onCheck }: { id: string; command: string; guide: string; onCheck(): void }) {
  return (
    <div id={id} className="mx-3 mb-3 rounded-md border border-line-subtle bg-app p-3 text-sm">
      <p className="text-fg-muted">{tr('frHow')}</p>
      <CopyCommand command={command} />
      <div className="flex flex-wrap gap-2">
        <a href={guide} target="_blank" rel="noreferrer" className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-base font-medium text-fg-muted hover:bg-hover hover:text-fg">
          <ExternalLink size={16} strokeWidth={1.5} aria-hidden />
          {tr('frOpenGuide')}
        </a>
        <Button variant="ghost" icon={RefreshCw} onClick={onCheck}>
          {tr('frCheckAgain')}
        </Button>
      </div>
    </div>
  )
}

/** 펼친 [설치 방법]은 한 번에 하나 */
function HowButton({ id, name, open, onToggle }: { id: string; name: string; open: boolean; onToggle(): void }) {
  return (
    <Button aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`${name}: ${open ? tr('frHide') : tr('frHowTo')}`} onClick={onToggle}>
      {open ? tr('frHide') : tr('frHowTo')}
    </Button>
  )
}

const LOGIN: Partial<Record<SetupRow, { icon: LucideIcon; cls: string; text: PlainKey }>> = {
  ok: { icon: Check, cls: 'text-success', text: 'frSignedIn' },
  login: { icon: LogIn, cls: 'text-warning', text: 'frNotSignedIn' },
  unknown: { icon: TriangleAlert, cls: 'text-warning', text: 'frUnknown' },
  waiting: { icon: LoaderCircle, cls: 'text-fg-muted', text: 'frWaiting' }
}

function summaryText(rows: Setup['rows']): string {
  const s = summarize(SETUP_TOOLS.map((t) => rows[t]))
  if (s === 'some') return tr('frSumSome', { names: SETUP_TOOLS.filter((t) => rows[t] === 'ok').map((t) => TOOL[t].name).join(', ') })
  return tr(({ checking: 'frSumChecking', ready: 'frSumReady', unknown: 'frSumUnknown', login: 'frSumLogin', none: 'frSumNone' } as const)[s])
}

/** AI 도구 세 줄과 한 줄 요약 */
export function ToolList({ setup }: { setup: Setup }) {
  const [how, setHow] = useState<SetupTool | null>(null)
  const { rows } = setup
  return (
    <>
      <ul className={LIST}>
        {SETUP_TOOLS.map((t) => {
          const x = TOOL[t]
          const r = rows[t]
          const login = LOGIN[r]
          return (
            <li key={t} data-tool={t} data-state={r}>
              <div className="grid min-h-12 grid-cols-[minmax(0,1fr)_112px_124px_104px] items-center gap-2 py-1 pr-3 pl-4">
                <Name name={x.name} about={tr(x.about)} />
                {r === 'checking' ? <Mark icon={LoaderCircle} cls="text-fg-muted" text={tr('frChecking')} /> : r === 'none' ? <Mark icon={CircleDashed} cls="text-fg-muted" text={tr('frNotInstalled')} /> : <Mark icon={Check} cls="text-success" text={tr('frInstalled')} />}
                {login ? <Mark icon={login.icon} cls={login.cls} text={tr(login.text)} /> : <span />}
                <div className="flex justify-end">
                  {r === 'none' && <HowButton id={`how-${t}`} name={x.name} open={how === t} onToggle={() => setHow(how === t ? null : t)} />}
                  {r === 'login' && (
                    <Button aria-label={`${x.name}: ${tr('signIn')}`} onClick={() => setup.login(t)}>
                      {tr('signIn')}
                    </Button>
                  )}
                  {r === 'waiting' && (
                    <Button variant="ghost" aria-label={`${x.name}: ${tr('cancel')}`} onClick={() => setup.cancel(t)}>
                      {tr('cancel')}
                    </Button>
                  )}
                </div>
              </div>
              {r === 'waiting' && <p className="px-4 pb-2.5 text-sm text-fg-muted">{tr('frWaitingHint')}</p>}
              {r === 'none' && how === t && <HowTo id={`how-${t}`} command={x.command} guide={x.guide} onCheck={setup.checkAll} />}
            </li>
          )
        })}
      </ul>
      <div className="mt-3 flex min-h-7 items-center gap-2">
        <span role="status" className="min-w-0 flex-1">
          {summaryText(rows)}
        </span>
        <Button variant="ghost" icon={RefreshCw} onClick={setup.checkAll}>
          {tr('frCheckAgain')}
        </Button>
      </div>
    </>
  )
}

/** 없어도 되는 도구. 다 있으면 접어 두고, 없는 것이 있으면 펼쳐 설치 명령을 보인다 */
export function OptionalList({ setup }: { setup: Setup }) {
  const [picked, setPicked] = useState<boolean | null>(null)
  const [how, setHow] = useState<string | null>(null)
  const { optional } = setup
  const open = picked ?? (!!optional && OPTIONAL_TOOLS.some((k) => !optional[k]))
  const I = open ? ChevronDown : ChevronRight
  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => setPicked(!open)} className="mt-2 flex h-7 items-center gap-1.5 rounded-md pr-2 pl-1 text-sm text-fg-muted hover:bg-hover hover:text-fg">
        <I size={16} strokeWidth={1.5} aria-hidden />
        {tr('frOptional', { n: OPTIONAL_TOOLS.length })}
      </button>
      {open && (
        <ul className={cn(LIST, 'mt-1')}>
          {OPTIONAL_TOOLS.map((k) => {
            const x = EXTRA[k]
            const missing = !!optional && !optional[k]
            return (
              <li key={k} data-optional={k} data-missing={missing}>
                <div className="flex min-h-12 items-center gap-3 py-1 pr-3 pl-4">
                  <div className="min-w-0 flex-1">
                    <Name name={tr(x.name)} about={tr(x.about)} />
                    {missing && how !== k && <code className="mt-0.5 block font-mono text-xs text-fg-muted select-text">{x.command}</code>}
                  </div>
                  {!missing ? optional && <Mark icon={Check} cls="text-success" text={tr('frInstalled')} /> : <HowButton id={`how-${k}`} name={tr(x.name)} open={how === k} onToggle={() => setHow(how === k ? null : k)} />}
                </div>
                {missing && how === k && <HowTo id={`how-${k}`} command={x.command} guide={x.guide} onCheck={setup.checkAll} />}
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
