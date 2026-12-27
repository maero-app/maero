import { useState } from 'react'
import { ArrowLeft, Check, LogIn } from 'lucide-react'
import { accountLeft, type AccountWho } from '@shared/account'
import { profileLabel } from '@shared/projects'
import type { Provider } from '@shared/provider-switch'
import type { AgentUsage, ChatInfo } from '@shared/types'
import { accountUsage, clockTime } from '@shared/usage-format'
import { ipcMessage } from '../../lib/ipcMessage'
import { cn, tildify } from '../../lib/cn'
import { tr, tw } from '../../lib/i18n'
import { Button } from '../../ui/button'
import { AGENT_NAME, AgentMark } from '../../ui/status'
import AddProfile from './AddProfile'
import { Hint, type ProfileProps } from './parts'

/** 로그인한 사람 한 줄. CLI가 알려 주지 않으면 짐작하지 않고 확인 불가라고 쓴다. 폰(mobile-ui.ts acctWho)도 같다 */
export const whoText = (w: AccountWho | undefined): string =>
  !w ? tr('accountWhoChecking') : w.login ? w.login : w.state === 'login-required' ? tr('signInNeeded') : w.state === 'ok' ? tr('accountWhoHidden') : tr('accountWhoUnknown')

/**
 * AI 하나의 계정 목록: 그 AI의 계정을 앱 전체에서 바꾸는 하나뿐인 자리. 폰의 설정 › 계정(mobile-ui.ts fillAccounts)과 같은 말, 같은 순서다.
 * 고르는 것이 곧 동의라 안내를 늘 보이고 확인 창은 없다. 방향키로 지나가다 바뀌지 않게 라디오가 아니라 단추로 둔다
 */
export default function AccountDetail({ agent, profiles, chats, usage, names, onBack, onChange, onLogin, onGeminiLogin }: ProfileProps & {
  agent: Provider
  chats: ChatInfo[]
  usage: AgentUsage | undefined
  names: Record<string, AccountWho> | undefined
  onBack(): void
  onGeminiLogin(): void
}) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const name = AGENT_NAME[agent]
  const active = profiles.active[agent]
  const one = agent === 'gemini' && !!profiles.geminiOne
  const list = one ? profiles.gemini.filter((p) => p.name === 'default') : profiles[agent]
  const many = list.length > 1
  const left = many ? accountLeft(chats, agent, active) : []

  // 쓰던 계정을 다시 눌러도 보낸다: 옮기지 못했거나 옛 계정에 남은 대화가 다시 옮겨진다
  async function pick(to: string) {
    if (busy) return
    setErr('')
    setBusy(true)
    try {
      onChange(await window.api.profiles.setActive(agent, to))
    } catch (e) {
      setErr(`${tr('couldntChangeTheAccount')}. ${tw(ipcMessage(e))}`)
    }
    setBusy(false)
  }

  return (
    <>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="ghost" icon={ArrowLeft} data-account-back onClick={onBack}>
          {tr('back')}
        </Button>
        <h4 className="flex items-center gap-2 text-base font-semibold">
          <AgentMark agent={agent} />
          {name}
        </h4>
      </div>
      <div role="group" aria-label={tr('accountsOf', { name })} className="mt-1 divide-y divide-line overflow-hidden rounded-lg border border-line">
        {list.map((p) => {
          const on = p.name === active
          const u = accountUsage(usage, p.name, active)
          const who = names?.[p.name]
          const row = (
            <>
              {many && <Check size={16} strokeWidth={1.5} className={cn('shrink-0', on ? 'text-accent' : 'text-transparent')} aria-hidden />}
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 truncate text-base font-medium">{tw(profileLabel(p.name))}</span>
                  {on && <span className="shrink-0 rounded-sm bg-accent-soft px-1.5 text-xs text-accent">{tr('accountInUse')}</span>}
                </span>
                <span className="flex flex-wrap gap-x-3 text-xs text-fg-muted">
                  <span className="min-w-0 break-all">{whoText(who)}</span>
                  {who?.plan && <span>{tr('accountPlan', { plan: who.plan })}</span>}
                </span>
                <span className="flex flex-wrap gap-x-3 text-xs text-fg-muted">
                  {u.limitReached && <span className="text-danger">{tr('limitReached')}</span>}
                  {u.windows.map((w) => (
                    <span key={w.id} className="tabular-nums">{tw(w.label)} {tr('percentLeft', { n: Math.round(100 - w.usedPercent!) })}</span>
                  ))}
                  {/* 초기화된 창은 남은 양을 모른다. 모두 초기화됐으면 이름 없이 한 번만 */}
                  {u.expired.length > 1 && !u.windows.length ? <span>{tr('limitWasReset')}</span> : u.expired.map((w) => <span key={w.id}>{tr('windowWasReset', { label: tw(w.label) })}</span>)}
                  <span>{u.checking ? tr('checking') : u.fetchedAt ? tr('checked', { formatAge: clockTime(u.fetchedAt) }) : tr('notCheckedYet')}</span>
                </span>
                {u.note && <span className="block text-xs text-fg-muted">{tw(u.note)}</span>}
              </span>
            </>
          )
          const box = cn('flex w-full items-center gap-2.5 px-2.5 py-2 pr-32 text-left -outline-offset-2 group-first/row:rounded-t-md group-last/row:rounded-b-md', many && on && 'bg-accent-soft')
          return (
            <div key={p.name} className="group/row relative" title={p.dir ? tildify(p.dir) : tr('defaultSignInNoOverride')}>
              {many ? (
                <button type="button" aria-pressed={on} onClick={() => void pick(p.name)} className={cn(box, 'transition-colors hover:bg-hover')}>
                  {row}
                </button>
              ) : (
                <div className={box}>{row}</div>
              )}
              {!one && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={LogIn}
                  className="absolute top-1/2 right-1.5 -translate-y-1/2 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
                  onClick={() => onLogin(agent, p.name)}
                >
                  {tr('signInWindow')}
                </Button>
              )}
            </div>
          )
        })}
      </div>
      {err && <p role="alert" className="pt-1 text-sm text-danger">{err}</p>}
      {left.length > 0 && <p role="status" className="pt-1 text-sm text-warning">{tr('accountLeft', { n: left.length, names: [...new Set(left.map((c) => tw(profileLabel(c.profile))))].join(', ') })}</p>}
      {many && <p className="pt-1 text-sm text-fg-muted">{tr('accountNotice', { name })}</p>}
      {many && agent !== 'claude' && <p className="pt-1 text-sm text-fg-muted">{tr('accountHandoff', { name })}</p>}
      {one && <p className="pt-1 text-sm text-fg-muted">{tr('accountOnlyOne')}</p>}
      {agent === 'gemini' && (
        <div className="space-y-1 pt-2">
          <Button icon={LogIn} onClick={onGeminiLogin}>
            {tr('geminiSignIn')}
          </Button>
          <Hint>{tr('setGeminiHint')}</Hint>
        </div>
      )}
      {!one && <AddProfile agent={agent} onChange={onChange} onLogin={onLogin} />}
      <p className="pt-2 text-xs text-fg-faint">{tr('eachCliManagesItsOwn')}</p>
    </>
  )
}
