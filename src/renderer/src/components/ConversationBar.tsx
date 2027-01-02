import { useEffect, useRef, useState } from 'react'
import { AudioLines, Brain, ChevronDown, ChevronUp, CircleAlert, LoaderCircle, Mic, Pin, PinOff, RotateCw, Square, Volume2, Workflow, X, type LucideIcon } from 'lucide-react'
import type { ConvPhase } from '@shared/types'
import { isOwnSay } from '@shared/voice'
import { cn } from '../lib/cn'
import { clearConvEntries, endedView, useConversation, type ConvEndedView, type ConvEntry } from '../lib/conversation'
import { Button, IconButton } from '../ui/button'
import { Switch } from '../ui/form'
import { Tip } from '../ui/tooltip'
import { tr, tw } from '../lib/i18n'

/** 단계별 아이콘·글·색 (테마 토큰만) */
const PHASE: Record<Exclude<ConvPhase, 'off'>, { icon: LucideIcon; label: string; cls: string; spin?: boolean; blink?: boolean }> = {
  starting: { icon: LoaderCircle, get label() { return tr('gettingReady') }, cls: 'text-fg-muted', spin: true },
  listening: { icon: Mic, get label() { return tr('listening') }, cls: 'text-success', blink: true },
  thinking: { icon: Brain, get label() { return tr('thinking') }, cls: 'text-accent' },
  speaking: { icon: Volume2, get label() { return tr('speaking') }, cls: 'text-accent' },
  running: { icon: Workflow, get label() { return tr('running2') }, cls: 'text-warning' }
}

const ROUTE_LABEL: Record<string, string> = { get chat() { return tr('conversation') }, get task() { return tr('session') }, get act() { return tr('control') }, get simple() { return tr('runNow') }, get blocked() { return tr('dontRun') }, get stop() { return tr('stopped') } }
const SOURCE_LABEL: Record<string, string> = { get session() { return tr('sessionReply') }, get 'hands-free'() { return tr('handsFree') }, get simple() { return tr('run') } }

function Entry({ e }: { e: ConvEntry }) {
  if (e.kind === 'user')
    return (
      <div className="flex gap-2">
        <span className="w-14 shrink-0 text-fg-faint">{tr('me')}</span>
        <span className="min-w-0 text-fg">{e.text}</span>
      </div>
    )
  if (e.kind === 'reply')
    return (
      <div className="flex gap-2">
        <span className="w-14 shrink-0 text-fg-faint">{ROUTE_LABEL[e.route] ?? e.route}</span>
        <span className="min-w-0 text-fg-muted">{e.route === 'simple' || isOwnSay(e.text) ? tw(e.text) : e.text}</span>
      </div>
    )
  if (e.kind === 'notice')
    return (
      <div className="flex gap-2">
        <span className="w-14 shrink-0 text-fg-faint">{tr('info')}</span>
        <span className="min-w-0 text-fg-muted">{tw(e.text)}</span>
      </div>
    )
  if (e.kind === 'error')
    return (
      <div className="flex gap-2">
        <span className="w-14 shrink-0 text-danger">{tr('error')}</span>
        <span className="min-w-0 text-danger">{tw(e.text)}</span>
      </div>
    )
  return (
    <div className="flex gap-2">
      <span className={cn('w-14 shrink-0', e.ok ? 'text-fg-faint' : 'text-danger')}>{SOURCE_LABEL[e.source] ?? e.source}</span>
      <div className="min-w-0 flex-1">
        {e.summary && e.summary !== e.full && <div className="text-fg-muted">{e.ok && !isOwnSay(e.summary) ? e.summary : tw(e.summary)}</div>}
        <div className="mt-0.5 max-h-48 overflow-y-auto whitespace-pre-wrap rounded border border-line-subtle bg-app px-2 py-1 font-mono text-xs text-fg">{e.ok && !isOwnSay(e.full) ? e.full : tw(e.full)}</div>
      </div>
    </div>
  )
}

/** 대화 중에 다른 대화를 보고 있을 때 묻는 줄. 답하지 않으면 넘길 세션은 그대로다 */
function SwitchAskRow({ id, title }: { id: string; title: string }) {
  const answer = (move: boolean) => void window.api.conversation.answerSwitch(id, move)
  return (
    // 눌러도 쓰던 입력칸의 포커스를 가져오지 않는다
    <div className="flex h-9 items-center gap-2 border-b border-line-subtle px-3" onMouseDown={(e) => e.preventDefault()}>
      <span className="min-w-0 truncate text-fg-muted" role="status">
        {tr('voiceSwitchAsk', { title })}
      </span>
      <Button size="sm" variant="primary" className="shrink-0" onClick={() => answer(true)}>
        {tr('voiceSwitchMove')}
      </Button>
      <Button size="sm" className="shrink-0" onClick={() => answer(false)}>
        {tr('voiceSwitchKeep')}
      </Button>
    </div>
  )
}

/** 꺼진 뒤 띠: 정상 종료(중립·시각) 또는 꺼진 이유와 다시 켜기. 세션 작업이 남아 있으면 계속 진행 중이라고 알린다 */
function EndedRow({ v, open, setOpen, onRestart, onDismiss }: { v: ConvEndedView; open: boolean; setOpen(f: (v: boolean) => boolean): void; onRestart(): void; onDismiss(): void }) {
  const danger = v.tone === 'danger'
  return (
    <div className="flex h-8 items-center gap-3 px-3">
      {danger ? <CircleAlert size={16} strokeWidth={1.5} className="text-danger" /> : <AudioLines size={16} strokeWidth={1.5} className="text-fg-faint" />}
      <span className={cn('font-semibold', danger ? 'text-danger' : 'text-fg-muted')} aria-live="polite">
        {v.title}
      </span>
      {v.detail && <span className="min-w-0 truncate text-xs text-fg-muted">{v.detail}</span>}
      {v.continuing > 0 && (
        <span className="inline-flex items-center gap-1.5 text-warning">
          <LoaderCircle size={16} strokeWidth={1.5} className="animate-spin" />
          {tr('sessionWorkStillRunning', { continuing: v.continuing })}
        </span>
      )}
      <span className="flex-1" />
      {v.canRestart && (
        <Button size="sm" icon={RotateCw} onClick={onRestart}>
          {tr('reopen')}
        </Button>
      )}
      <IconButton icon={open ? ChevronDown : ChevronUp} label={open ? tr('collapseLog') : tr('expandLog')} tipSide="top" onClick={() => setOpen((x) => !x)} />
      <IconButton icon={X} label={tr('close')} tipSide="top" onClick={onDismiss} />
    </div>
  )
}

/**
 * 음성 대화 모드 띠: 켜져 있으면 단계 표시 · 넘길 세션 · 끄기.
 * 꺼진 뒤에는 종료 표시(정상 종료는 중립, 오류는 이유 + 다시 켜기)를 잠깐 보이고, 세션 작업이 남아 있으면 끝날 때까지 남긴다.
 * 펼치면 최근 주고받은 말과 세션 답 원문 전체를 보여 준다.
 */
export default function ConversationBar({ targetTitle, askTitle, onStop, onRestart }: { targetTitle: string | null; askTitle: string | null; onStop(): void; onRestart(): void }) {
  const { state, entries } = useConversation()
  const [open, setOpen] = useState(true)
  const [dismissedAt, setDismissedAt] = useState<number | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const ended = endedView(state)
  const endedAt = state.ended?.at ?? null
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [entries.length, open])
  // 정상 종료이고 남은 작업이 없으면 잠시 뒤 저절로 닫는다
  useEffect(() => {
    if (!ended?.autoHideMs || endedAt === null) return
    const t = setTimeout(() => setDismissedAt(endedAt), ended.autoHideMs)
    return () => clearTimeout(t)
  }, [endedAt, ended?.autoHideMs])
  if (state.phase === 'off' && (!ended || dismissedAt === endedAt)) return null
  const list = open && (
    <div ref={listRef} className="max-h-64 space-y-1.5 overflow-y-auto border-t border-line-subtle px-3 py-2 text-sm">
      {entries.length === 0 ? (
        <div className="text-fg-faint">{tr('speakAndItAnswersAloud')}</div>
      ) : (
        entries.map((e, i) => <Entry key={i} e={e} />)
      )}
      {entries.length > 0 && (
        <button className="text-xs text-fg-faint hover:text-fg" onClick={clearConvEntries}>
          {tr('clearLog')}
        </button>
      )}
    </div>
  )
  if (state.phase === 'off')
    return (
      <div className="shrink-0 border-t border-line-subtle bg-panel text-sm" data-conv-bar="ended">
        <EndedRow v={ended!} open={open} setOpen={setOpen} onRestart={onRestart} onDismiss={() => setDismissedAt(endedAt)} />
        {list}
      </div>
    )
  const p = PHASE[state.phase]
  // 폰 대화는 맥의 고정을 쓰지 않는다
  const pinned = !!state.pin && state.source !== 'phone'
  const Icon = p.icon
  return (
    <div className="shrink-0 border-t border-line-subtle bg-panel text-sm" data-conv-bar="on">
      {state.switchAsk && <SwitchAskRow id={state.switchAsk.id} title={askTitle ?? state.switchAsk.title} />}
      <div className="flex h-8 items-center gap-3 px-3">
        <AudioLines size={16} strokeWidth={1.5} className="text-fg-muted" />
        <span className="font-semibold">{state.source === 'phone' ? tr('inUseOnThePhone') : tr('voiceChat')}</span>
        <span className={cn('inline-flex items-center gap-1.5', p.cls)} aria-live="polite">
          <Icon size={16} strokeWidth={1.5} className={cn(p.spin && 'animate-spin', p.blink && 'animate-blink')} />
          {state.message && state.phase === 'starting' ? tw(state.message) : p.label}
          {state.running > 0 && state.phase !== 'running' && <span className="text-warning">{tr('running3', { running: state.running })}</span>}
        </span>
        <span className="flex min-w-0 items-center gap-1">
          <span className={cn('min-w-0 truncate text-xs', pinned ? 'text-accent' : 'text-fg-faint')}>{targetTitle ? tr(pinned ? 'targetSessionPinned' : 'targetSession', { targetTitle }) : tr('noTargetSessionOpenAn')}</span>
          {state.source !== 'phone' && (pinned || state.targetChatId) && (
            <IconButton
              icon={pinned ? PinOff : Pin}
              label={pinned ? tr('unpinVoiceTarget') : tr('pinVoiceTarget')}
              aria-label={tr('pinVoiceTargetName')}
              aria-pressed={pinned}
              tipSide="top"
              onClick={() => void window.api.conversation.setPin(pinned ? null : state.targetChatId)}
            />
          )}
        </span>
        <span className="flex-1" />
        <Tip label={state.handsFreeNeed ? tw(state.handsFreeNeed) : tr('handsFreeTip')} side="top">
          <span className="inline-flex items-center">
            <Switch size="sm" checked={state.handsFree} onCheckedChange={(v) => void window.api.conversation.setHandsFree(v)} label={<span className={state.handsFree ? 'text-warning' : 'text-fg-muted'}>{tr('handsFree')}</span>} />
          </span>
        </Tip>
        <IconButton icon={open ? ChevronDown : ChevronUp} label={open ? tr('collapseLog') : tr('expandLog')} tipSide="top" onClick={() => setOpen((v) => !v)} />
        <IconButton icon={Square} label={tr('turnOffVoiceChatSession')} tipSide="top" onClick={onStop} />
      </div>
      {list}
    </div>
  )
}
