import { useEffect, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { toast } from '../lib/toast'
import { specLabel } from '@shared/models'
import { PROVIDER_NAME, aiWait, isProvider, usageLeft, type AiChoice, type Provider } from '@shared/provider-switch'
import type { ChatInfo } from '@shared/types'
import { cn } from '../lib/cn'
import { useAgentModels } from '../lib/useAgentModels'
import { useUsage } from '../lib/useUsage'
import { AGENT_LOGO } from '../ui/status'
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '../ui/menu'
import { tr, tw } from '../lib/i18n'

const WAIT = { turn: 'accountAfterTurn', background: 'accountAfterBackground', soon: 'aiSoon' } as const
const PROBLEM = { 'not-installed': 'aiNotInstalled', 'login-required': 'aiNeedsSignIn' } as const

/**
 * 입력창 곁의 AI·모델·추론 수준 선택. AI를 고르면 그 AI의 모델이 나오고, 모델을 고르면 이 대화를 그 AI로 이어 간다 (폰 모델 시트와 같은 순서와 말).
 * 열고 닫는 것은 ChatPane이 쥔다: 한도로 답하지 못한 자리의 단추도 이 메뉴를 연다. 모델만 바꾸면 다음 턴부터 적용된다 (목록은 main이 정해 새 세션·폰과 같이 쓴다. Gemini는 백엔드별) */
export default function ModelPicker({ info, open, onOpenChange }: { info: ChatInfo; open: boolean; onOpenChange(open: boolean): void }) {
  const cats = useAgentModels()
  const usage = useUsage()
  const [choices, setChoices] = useState<AiChoice[]>([])
  const [view, setView] = useState(info.nextAgent ?? info.agent)
  useEffect(() => {
    if (!open) return
    setView(info.nextAgent ?? info.agent)
    void window.api.chat.aiChoices().then(setChoices).catch(() => {})
    // 열 때 한 번만: 고르는 동안 상태가 바뀌어도 보던 AI를 유지한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const other = view !== info.agent && isProvider(view) ? view : null
  const cat = cats[view]
  const wait = aiWait(info)
  const next = isProvider(info.nextAgent) ? info.nextAgent : null
  const model = other ? null : (info.model ?? '')
  const effort = info.effort ?? ''
  const apply = async (m: string, e: string) => {
    // 다른 AI를 골랐거나, 바뀌기를 기다리다 지금 AI로 되돌린다
    if (isProvider(view) && (other || info.nextAgent)) {
      const r = await window.api.chat.switchAgent(info.id, view, m, other ? '' : e)
      if (!r.ok) toast.error(tr('couldntSwitchAi'), { description: r.reason })
      else {
        // 바로 바뀌는 것은 대화에 줄이 남는다. 기다려야 할 때만 언제인지 알린다
        const w = r.pending ? aiWait({ ...info, nextAgent: view }) : null
        if (w && w !== 'soon') toast.info(tr(WAIT[w]))
      }
      return
    }
    if (m === model && e === effort) return
    const r = await window.api.chat.setModel(info.id, m, e)
    if (!r.ok) toast.error(tr('couldntChangeTheModel'), { description: r.reason })
    else if (r.pending) toast.info(tr('appliesAfterTheCurrentTurn'))
  }

  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      <MenuTrigger
        aria-label={tr('chooseAModel')}
        title={wait ? tr(WAIT[wait]) : undefined}
        className="inline-flex h-6 min-w-0 items-center gap-1 rounded-md px-1.5 text-xs text-fg-muted outline-none hover:bg-hover hover:text-fg data-[state=open]:bg-hover"
      >
        <span className="max-w-16 min-w-0 truncate @min-[420px]:max-w-40">{next && isProvider(info.agent) ? tr('aiFromTo', { from: PROVIDER_NAME[info.agent], to: PROVIDER_NAME[next] }) : tw(specLabel(info.agent, { model: info.model ?? '', effort }, info.cliModel))}</span>
        <ChevronDown size={12} strokeWidth={1.5} className="shrink-0" aria-hidden />
      </MenuTrigger>
      <MenuContent align="end">
        {isProvider(info.agent) && (
          <>
            <MenuLabel>{tr('aiPick')}</MenuLabel>
            {(['claude', 'codex', 'gemini'] satisfies Provider[]).map((a) => {
              const problem = a === info.agent ? undefined : choices.find((c) => c.agent === a)?.problem
              const left = usageLeft(usage?.[a])
              const hint = [a === info.agent ? tr('aiUsing') : '', problem ? tr(PROBLEM[problem]) : left === null ? '' : left ? tr('percentLeft', { n: left }) : tr('limitReached')].filter(Boolean).join(' · ')
              return (
                <MenuItem
                  key={a}
                  icon={AGENT_LOGO[a]}
                  iconClass={a === view ? 'text-accent' : 'text-fg-muted'}
                  hint={hint}
                  disabled={!!problem}
                  onSelect={(e) => {
                    e.preventDefault()
                    setView(a)
                  }}
                >
                  <span className={cn(a === view && 'text-accent')}>{PROVIDER_NAME[a]}</span>
                </MenuItem>
              )
            })}
            <p className="max-w-72 px-2 pt-1 pb-1.5 text-xs text-fg-muted">
              {tr('aiDataNotice')}
              {info.role === 'orchestrator' && ` ${tr('aiWorkersFollow')}`}
            </p>
            <MenuSeparator />
          </>
        )}
        <MenuLabel>{other ? tr('aiPickModel', { name: PROVIDER_NAME[other] }) : tr('modelFromTheNextTurn')}</MenuLabel>
        {/* 목록에 없는 현재 값(옛 별칭, 모델 미지정)도 항목으로 보여 지금 쓰는 모델이 드러나게 한다 */}
        {model !== null && !cat.models.some((o) => o.value === model) && (
          <MenuItem key="current" icon={Check} iconClass="text-accent" onSelect={() => {}}>
            {tw(specLabel(info.agent, { model }, info.cliModel))}
          </MenuItem>
        )}
        {cat.models.map((o) => (
          <MenuItem key={o.value || 'default'} icon={Check} iconClass={cn(o.value === model ? 'text-accent' : 'text-transparent')} onSelect={() => void apply(o.value, effort)}>
            {tw(o.label)}
          </MenuItem>
        ))}
        {model !== null && cat.efforts.length > 0 && (
          <>
            <MenuSeparator />
            <MenuLabel>{tr('reasoningEffort')}</MenuLabel>
            {cat.efforts.map((o) => (
              <MenuItem key={o.value || 'default'} icon={Check} iconClass={cn(o.value === effort ? 'text-accent' : 'text-transparent')} onSelect={() => void apply(model, o.value)}>
                {tw(o.label)}
              </MenuItem>
            ))}
          </>
        )}
      </MenuContent>
    </Menu>
  )
}
