import { ArrowUp, AudioLines, Bell, Bot, Check, FileText, Globe, Hand, LoaderCircle, Mic, MousePointer2, Network, Paperclip, Plus, ScrollText, Settings, ShieldAlert, ShieldCheck, SlidersHorizontal, Smartphone, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/cn'
import { tr } from '../../lib/i18n'

/** 사용법 카드의 작은 그림 (480×320). 실제 화면을 닮게 그린 예시이고 누를 수 없다 */
const Ic = ({ i: I, s = 14, c }: { i: LucideIcon; s?: number; c?: string }) => <I size={s} strokeWidth={1.5} className={cn('shrink-0', c)} />
const Fake = ({ children, look = 'plain', className }: { children: React.ReactNode; look?: 'plain' | 'primary' | 'danger'; className?: string }) => (
  <span className={cn('inline-flex h-6 items-center justify-center gap-1 rounded-md border px-2 font-medium whitespace-nowrap', look === 'plain' ? 'border-line bg-elevated' : look === 'primary' ? 'border-transparent bg-accent-solid text-accent-fg' : 'border-transparent bg-danger/90 text-accent-fg', className)}>{children}</span>
)
const Knob = ({ on }: { on: boolean }) => (
  <span className={cn('relative h-4 w-6.5 shrink-0 rounded-full', on ? 'bg-accent' : 'bg-line-strong')}>
    <span className={cn('absolute top-0.5 size-3 rounded-full bg-fg', on ? 'left-3' : 'left-0.5')} />
  </span>
)
const Head = ({ i, children }: { i: LucideIcon; children: React.ReactNode }) => (
  <div className="flex h-8 items-center gap-2 border-b border-line-subtle bg-panel px-3 font-medium">
    <Ic i={i} c="text-fg-muted" />
    {children}
  </div>
)
const CARD = 'rounded-lg border border-line bg-elevated'
const FLOAT = 'rounded-lg bg-overlay shadow-overlay'
const Phone = ({ children }: { children: React.ReactNode }) => (
  <div className="absolute top-4.5 right-7 flex h-71 w-37.5 flex-col rounded-[22px] border-[1.5px] border-line-strong bg-panel px-2 pt-6.5 pb-2.5">
    <span className="absolute top-2 left-1/2 h-1.5 w-9 -translate-x-1/2 rounded-full bg-line-strong" />
    {children}
  </div>
)

function Chat() {
  return (
    <div className="grid h-full grid-cols-[156px_1fr]">
      <div className="border-r border-line-subtle bg-panel p-2.5">
        <Fake className="h-7 w-full !justify-start">
          <Ic i={Plus} />
          {tr('newWord')}
        </Fake>
        <div className={cn(FLOAT, 'mt-1 p-1')}>
          {['Claude', 'Codex', 'Gemini'].map((n, i) => (
            <div key={n} className={cn('flex h-6.5 items-center justify-between rounded-md px-2', i === 0 && 'bg-active')}>
              {n}
              <span className="text-fg-muted">{tr('chat')}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-2.5 p-3">
        <div className="max-w-[88%] self-end rounded-lg border border-accent/40 bg-accent-soft px-2.5 py-1.5">
          {tr('frPicAsk')}
          <div className="mt-1 flex items-center gap-1 text-fg-muted">
            <Ic i={FileText} s={12} />
            {tr('frPicFile')}
          </div>
        </div>
        <div className={cn(CARD, 'w-[92%] px-2.5 py-2')}>
          {tr('frPicAnswer')}
          <div className="mt-1.5 grid grid-cols-2 gap-px border border-line bg-line *:bg-elevated *:px-1.5 *:py-0.5">
            <span className="text-fg-muted">{tr('frPicTask')}</span>
            <span className="text-fg-muted">{tr('frPicDue')}</span>
            <span>{tr('frPicTask1')}</span>
            <span>{tr('frPicDue1')}</span>
            <span>{tr('frPicTask2')}</span>
            <span>{tr('frPicDue2')}</span>
          </div>
        </div>
        <div className={cn(CARD, 'mt-auto px-2.5 py-2 text-fg-muted')}>
          {tr('typeAMessage')}
          <div className="mt-2.5 flex items-center justify-between">
            <Ic i={Paperclip} />
            <span className="grid size-6 place-items-center rounded-md bg-accent-solid text-accent-fg">
              <Ic i={ArrowUp} />
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

function Split() {
  const running = (
    <span className="mt-1.5 flex items-center gap-1 text-accent">
      <Ic i={LoaderCircle} s={12} />
      {tr('running2')}
    </span>
  )
  const nodes = [
    { n: 'Claude', job: tr('frPicJob1'), left: 'left-4', st: <span className="mt-1.5 flex items-center gap-1 text-success"><Ic i={Check} s={12} />{tr('done')}</span> },
    { n: 'Codex', job: tr('frPicJob2'), left: 'left-43', st: running },
    { n: 'Gemini', job: tr('frPicJob3'), left: 'left-82', st: <span className="mt-1.5 flex items-center gap-1 text-fg-muted"><span className="size-1.5 rounded-full bg-current" />{tr('idle')}</span> }
  ]
  return (
    <>
      <Head i={Network}>{tr('sessionGraph')}</Head>
      <div className="relative h-72">
        <svg className="absolute inset-0 fill-none stroke-line-strong" strokeWidth={1.5} width={478} height={287}>
          <path d="M240 100V132M84 172V152Q84 132 104 132H376Q396 132 396 152V172M240 132V172" />
        </svg>
        <div className={cn(CARD, 'absolute top-8 left-34.5 w-51 border-accent px-2.5 py-2')}>
          <b className="font-semibold">{tr('orchestrator')}</b>
          <div className="text-fg-muted">{tr('frPicBigJob')}</div>
          {running}
        </div>
        {nodes.map((x) => (
          <div key={x.n} className={cn(CARD, 'absolute top-43 w-34 px-2.5 py-2', x.left)}>
            <b className="font-semibold">{x.n}</b>
            <div className="truncate text-fg-muted">{x.job}</div>
            {x.st}
          </div>
        ))}
      </div>
    </>
  )
}

function Ask() {
  const modes = [
    [tr('modeBypass'), tr('frPicBypass')],
    [tr('modeAuto'), tr('frPicAuto')],
    [tr('modeManual'), tr('frPicManual')]
  ]
  return (
    <div className="flex h-full flex-col gap-3 p-3.5">
      <div className="grid gap-0.5 rounded-lg border border-line-subtle bg-panel p-1">
        {modes.map(([n, d], i) => (
          <div key={n} className={cn('flex h-7 items-center gap-2 rounded-md px-2.5', i === 1 && 'bg-active')}>
            <b className="w-20 font-medium">{n}</b>
            <span className="flex-1 text-fg-muted">{d}</span>
            {i === 1 && <Ic i={Check} c="text-accent" />}
          </div>
        ))}
      </div>
      <div className={cn(FLOAT, 'flex flex-1 flex-col p-3.5')}>
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Ic i={ShieldAlert} s={16} c="text-danger" />
          {tr('frPicMail')}
        </div>
        <div className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1 rounded-md bg-app px-2.5 py-2">
          <span className="text-fg-muted">{tr('frPicTo')}</span>
          <span>team@example.com</span>
          <span className="text-fg-muted">{tr('frPicSubject')}</span>
          <span>{tr('frPicSubject1')}</span>
        </div>
        <div className="mt-auto flex justify-end gap-1.5">
          <Fake>{tr('deny')}</Fake>
          <Fake look="danger">{tr('allowOnce')}</Fake>
        </div>
      </div>
    </div>
  )
}

/** 설정 › 규칙 화면 (RulesSection) */
function Rules() {
  const menu: [LucideIcon, string][] = [
    [ShieldCheck, tr('setTabApproval')],
    [SlidersHorizontal, tr('setTabGeneral')],
    [ScrollText, tr('setTabRules')],
    [Bell, tr('setTabNotify')],
    [Smartphone, tr('setTabPhone')]
  ]
  return (
    <div className={cn(FLOAT, 'absolute inset-3.5 flex flex-col overflow-hidden')}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line-subtle px-3.5 text-sm font-semibold">
        <Ic i={Settings} c="text-fg-muted" />
        {tr('settings')}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[116px_1fr]">
        <div className="grid content-start gap-0.5 border-r border-line-subtle p-1.5">
          {menu.map(([i, n]) => (
            <div key={n} className={cn('flex h-7 items-center gap-2 rounded-md px-2 whitespace-nowrap', i === ScrollText ? 'bg-active font-medium' : 'text-fg-muted')}>
              <Ic i={i} />
              {n}
            </div>
          ))}
        </div>
        <div className="flex min-w-0 flex-col p-3.5">
          <b className="font-semibold">{tr('absoluteRules')}</b>
          <div className="mt-1.5 flex gap-1 border-b border-line-subtle">
            {[tr('global'), tr('project'), tr('whatGetsIncluded')].map((n, i) => (
              <span key={n} className={cn('-mb-px border-b-2 px-2 pb-1.5 whitespace-nowrap', i ? 'border-transparent text-fg-muted' : 'border-accent')}>
                {n}
              </span>
            ))}
          </div>
          <div className="my-2.5 flex-1 rounded-md border border-line bg-panel px-2.5 py-2 font-mono leading-5">
            <div>- {tr('frPicRule1')}</div>
            <div>- {tr('frPicRule2')}</div>
          </div>
          <Fake look="primary" className="self-end">{tr('save')}</Fake>
        </div>
      </div>
    </div>
  )
}

/** 진짜 QR이 아닌 모양 (찍어도 읽히지 않는다) */
const QR = (() => {
  let d = ''
  let r = 7
  for (let y = 0; y < 21; y++)
    for (let x = 0; x < 21; x++) {
      r = (r * 73 + 41) % 1009
      if ((x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12)) continue
      if (r % 2) d += `M${x} ${y}h1v1h-1z`
    }
  const eye = (x: number, y: number) => `M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5zM${x + 2} ${y + 2}h3v3h-3z`
  return d + eye(0, 0) + eye(14, 0) + eye(0, 14)
})()

function Remote() {
  return (
    <>
      <div className={cn(FLOAT, 'absolute top-13 left-5 h-53.5 w-61.5 p-3.5')}>
        <div className="flex items-center gap-2 text-base font-medium">
          <Ic i={Smartphone} s={16} c="text-fg-muted" />
          <span className="flex-1">{tr('remoteAccess')}</span>
          <Knob on />
        </div>
        <svg className="mx-auto mt-2.5 size-31 rounded-md bg-fg fill-app p-2" viewBox="0 0 21 21" shapeRendering="crispEdges" fillRule="evenodd">
          <path d={QR} />
        </svg>
        <p className="mt-2 text-center text-fg-muted">{tr('frPicScan')}</p>
      </div>
      <Phone>
        <b className="px-1 pb-2 font-semibold">{tr('setTabApproval')}</b>
        <div className={cn(CARD, 'p-2')}>
          <Ic i={ShieldAlert} c="text-danger" />
          <b className="my-1 block font-semibold">{tr('frPicSend')}</b>
          <span className="text-fg-muted">{tr('frPicSubject1')}</span>
          <div className="mt-2.5 grid gap-1.5">
            <Fake look="danger" className="h-7 px-0">{tr('frPicHold')}</Fake>
            <Fake className="h-7">{tr('deny')}</Fake>
          </div>
        </div>
      </Phone>
    </>
  )
}

function Browser() {
  return (
    <>
      <Head i={Globe}>
        <span className="h-5.5 flex-1 rounded-md border border-line-subtle bg-app px-2 leading-5 font-normal text-fg-muted">rooms.example.com</span>
        <Fake>
          <Ic i={Hand} />
          {tr('takeOver')}
        </Fake>
      </Head>
      <div className="flex h-7 items-center gap-2 border-b border-l-2 border-b-line-subtle border-l-accent bg-accent-soft px-3">
        <Ic i={Bot} c="text-fg-muted" />
        <span className="text-fg-muted">Claude</span>
        <span className="size-1.5 rounded-full bg-accent" />
        <span className="font-medium">{tr('frPicTyping')}</span>
      </div>
      <div className="px-6 py-3.5">
        <div className="mb-2.5 text-md font-semibold">{tr('frPicRoom')}</div>
        {[
          [tr('frPicDate'), tr('frPicDate1')],
          [tr('frPicTime'), tr('frPicTime1')]
        ].map(([k, v], i) => (
          <div key={k}>
            <span className="text-fg-muted">{k}</span>
            <div className={cn('mt-0.5 mb-2 flex h-7 w-62.5 items-center rounded-md border bg-panel px-2.5', i ? 'border-accent' : 'border-line')}>{v}</div>
          </div>
        ))}
      </div>
      <MousePointer2 size={18} strokeWidth={1.5} className="absolute top-49 left-57 text-accent" />
      <div className="absolute inset-x-0 bottom-0 flex h-15 items-center gap-2.5 border-t border-line bg-panel px-3.5">
        <Knob on={false} />
        <span>
          <b className="block font-medium">{tr('macControl')}</b>
          <span className="text-fg-muted">{tr('frPicMacOff')}</span>
        </span>
      </div>
    </>
  )
}

const WAVE = [10, 22, 34, 18, 44, 28, 52, 36, 20, 40, 26, 14]
const Wave = ({ small }: { small?: boolean }) => (
  <span className="flex items-center justify-center gap-1">
    {WAVE.slice(0, small ? 7 : undefined).map((h, i) => (
      <span key={i} className="w-1 rounded-full bg-accent" style={{ height: small ? h * 0.7 : h }} />
    ))}
  </span>
)
const Listening = () => (
  <span className="inline-flex items-center gap-1.5 font-medium text-success">
    <Ic i={Mic} />
    <span className="text-fg">{tr('listening')}</span>
  </span>
)
/** 말한 내용은 그리지 않는다: 한국어만 알아들으므로 영어 화면에 영어 대화를 그리면 틀린 그림이 된다 */
function Voice() {
  return (
    <>
      <div className={cn(FLOAT, 'absolute top-13 left-5 flex h-53.5 w-61.5 flex-col p-3.5')}>
        <div className="flex items-center gap-2 text-base font-medium">
          <Ic i={AudioLines} s={16} c="text-accent" />
          <span className="flex-1">{tr('voiceChat')}</span>
          <span className="rounded-sm bg-hover px-1.5 py-0.5 text-xs font-normal text-fg-muted">{tr('frPicKorean')}</span>
        </div>
        <span className="my-auto">
          <Wave />
        </span>
        <div className="flex justify-center">
          <Listening />
        </div>
        <p className="mt-2 border-t border-line-subtle pt-2 text-center text-fg-muted">{tr('frPicBigJob')}</p>
      </div>
      <Phone>
        <b className="px-1 font-semibold">{tr('voiceChat')}</b>
        <span className="my-auto grid justify-items-center gap-4">
          <span className="grid size-24 place-items-center rounded-full border border-accent bg-accent-soft">
            <Wave small />
          </span>
          <Listening />
        </span>
      </Phone>
    </>
  )
}

const PIC = { chat: Chat, split: Split, ask: Ask, rules: Rules, remote: Remote, browser: Browser, voice: Voice }
export type PicId = keyof typeof PIC
export default function GuidePic({ id, label }: { id: PicId; label: string }) {
  const P = PIC[id]
  return (
    <div role="img" aria-label={label} className="relative h-80 w-120 max-w-full overflow-hidden rounded-xl border border-line bg-app text-xs select-none">
      <div aria-hidden className="h-full">
        <P />
      </div>
    </div>
  )
}
