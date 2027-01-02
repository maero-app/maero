import { CircleUserRound, Folder, CircleDashed, LoaderCircle, Lock, Mic, ShieldCheck, ShieldOff } from 'lucide-react'
import type { ReactNode } from 'react'
import type { ProfilesState, RulesInfo } from '@shared/types'
import { DICTATION_NAME, isDictationEngine } from '@shared/dictation'
import { cn, tildify } from '../lib/cn'
import type { DictationState } from '../lib/dictation'
import { setPermCardHidden, usePendingPerms } from '../lib/pendingPerms'
import { macPerms, useMacs } from '../lib/useMacs'
import { Switch } from '../ui/form'
import { ShortcutKeys } from '../ui/kbd'
import { Tip } from '../ui/tooltip'
import ResourceStatus from './ResourceStatus'
import UsageStatus from './UsageStatus'
import { profileLabel } from '@shared/projects'
import { tr, tw } from '../lib/i18n'

interface Props {
  rules: RulesInfo
  cwd: string
  prependRules: boolean
  agentComputer: boolean
  profiles: ProfilesState
  running: number
  /** 답은 끝났고 띄워 둔 서브에이전트·명령만 도는 대화 수 */
  background: number
  dictation: DictationState
  onDictation(): void
  onRules(): void
  onPickDir(): void
  onPrepend(v: boolean): void
  onComputer(v: boolean): void
  onProfiles(): void
  onGeminiLogin(): void
  /** 자원 보기에서 고른 대화를 연다 */
  onOpenChat(id: string): void
}

function Item({ tip, onClick, shrink, children }: { tip: string; onClick(): void; shrink?: boolean; children: ReactNode }) {
  return (
    <Tip label={tip} side="top">
      <button onClick={onClick} className={cn('inline-flex h-full items-center gap-1.5 px-2 text-fg-muted transition-colors hover:bg-hover hover:text-fg', shrink ? 'min-w-0 shrink' : 'shrink-0')}>
        {children}
      </button>
    </Tip>
  )
}

const lines = (t: string) => t.split('\n').filter((l) => l.trim()).length

/** 하단 상태 표시줄 (24px): 활성 규칙 · 기본 폴더 · 메시지마다 규칙 | 받아쓰기 · 실행 중 세션 · 계정 프로필 */
export default function StatusBar({ rules, cwd, prependRules, agentComputer, profiles, running, background, dictation, onDictation, onRules, onPickDir, onPrepend, onComputer, onProfiles, onGeminiLogin, onOpenChat }: Props) {
  const on = !!rules.combined
  const g = lines(rules.globalText)
  const p = lines(rules.projectText)
  const perms = usePendingPerms().reqs.length + macPerms(useMacs()).length
  return (
    <footer className="flex h-6 min-w-0 shrink-0 items-center overflow-hidden whitespace-nowrap border-t border-line-subtle bg-panel text-xs">
      <div className="flex h-full min-w-0 flex-1 items-center overflow-hidden">
      <Item tip={tr('editAbsoluteRules')} onClick={onRules}>
        {on ? <ShieldCheck size={12} strokeWidth={1.75} className="text-success" /> : <ShieldOff size={12} strokeWidth={1.75} className="text-warning" />}
        <span>{on ? <>{tr('rules')}<span className="max-lg:hidden">{tr('globalProject', { v: g, v2: p })}</span></> : tr('noRules2')}</span>
      </Item>
      <Item tip={tr('changeDefaultFolderUsedFor')} onClick={onPickDir} shrink>
        <Folder size={12} strokeWidth={1.75} className="shrink-0" />
        <span className="min-w-0 max-w-96 truncate font-mono">{tildify(cwd)}</span>
      </Item>
      <Tip label={tr('addsTheAbsoluteRulesBefore')} side="top">
        <span className="inline-flex h-full shrink-0 items-center px-2">
          <Switch size="sm" checked={prependRules} onCheckedChange={onPrepend} label={<span className={cn('text-fg-muted max-lg:hidden', perms > 0 && 'max-xl:hidden')}>{tr('rulesInEveryMessage')}</span>} />
        </span>
      </Tip>
      <Tip label={tr('letAgentsControlNativeMac')} side="top">
        <span className="inline-flex h-full shrink-0 items-center px-2">
          <Switch size="sm" checked={agentComputer} onCheckedChange={onComputer} label={<span className={cn('text-fg-muted max-lg:hidden', perms > 0 && 'max-xl:hidden')}>{tr('macControl')}</span>} />
        </span>
      </Tip>
      <ResourceStatus onOpenChat={onOpenChat} />
      </div>
      <div className="flex h-full min-w-0 shrink items-center">
      {perms > 0 && (
        <Tip label={tr('viewWaitingApprovalRequestsReopen')} side="top">
          <button onClick={() => setPermCardHidden(false)} className="inline-flex h-full shrink-0 items-center gap-1.5 bg-warning px-2.5 font-semibold text-app transition-colors hover:brightness-110" aria-label={tr('waitingClickToView', { perms })}>
            <Lock size={12} strokeWidth={1.75} className="animate-blink" />
            {tr('waiting4', { perms })}
          </button>
        </Tip>
      )}
      {dictation.phase !== 'idle' && (
        <Tip label={tr('stopDictationCmdOption')} shortcut={<ShortcutKeys id="dictation" />} side="top">
          <button onClick={onDictation} className="inline-flex h-full shrink-0 items-center gap-1.5 px-2 text-danger transition-colors hover:bg-hover">
            <Mic size={12} strokeWidth={1.75} className={dictation.phase === 'listening' ? 'animate-blink' : undefined} />
            {dictation.phase === 'starting'
              ? (dictation.status ?? tr('preparingDictation'))
              : dictation.phase === 'stopping'
                ? tr('finishingDictation')
                : <>{tr('dictating2')}<span className="max-md:hidden"> · {isDictationEngine(dictation.engine) ? DICTATION_NAME[dictation.engine] : dictation.engine === 'analyzer' ? 'SpeechAnalyzer' : tr('onDevice')}</span></>}
            {isDictationEngine(dictation.engine) && (dictation.speaking || dictation.pending > 0) && (
              <span className="text-fg-muted max-lg:hidden">{dictation.speaking ? tr('listening2') : tr('recognizing', { pending: dictation.pending })}</span>
            )}
          </button>
        </Tip>
      )}
      {running > 0 && (
        <span className="inline-flex h-full shrink-0 items-center gap-1.5 px-2 text-accent">
          <LoaderCircle size={12} strokeWidth={1.75} className="animate-spin" />
          {tr('running', { running })}
        </span>
      )}
      {background > 0 && (
        <span className="inline-flex h-full shrink-0 items-center gap-1.5 px-2 text-accent">
          <CircleDashed size={12} strokeWidth={1.75} />
          {tr('backgroundN', { n: background })}
        </span>
      )}
      <UsageStatus onGeminiLogin={onGeminiLogin} />
      <Item tip={tr('switchAccountProfile')} onClick={onProfiles} shrink>
        <CircleUserRound size={12} strokeWidth={1.75} className="shrink-0" />
        <span className="min-w-0 truncate">
          Claude {tw(profileLabel(profiles.active.claude))} · GPT {tw(profileLabel(profiles.active.codex))} · Gemini {tw(profileLabel(profiles.active.gemini))}
        </span>
      </Item>
      </div>
    </footer>
  )
}
