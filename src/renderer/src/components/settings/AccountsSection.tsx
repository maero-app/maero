import { useEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { AccountNames } from '@shared/account'
import { profileLabel } from '@shared/projects'
import { PROVIDERS, type Provider } from '@shared/provider-switch'
import type { ChatInfo } from '@shared/types'
import { accountUsage } from '@shared/usage-format'
import { tr, tw } from '../../lib/i18n'
import { useUsage } from '../../lib/useUsage'
import { AGENT_NAME, AgentMark } from '../../ui/status'
import AccountDetail, { whoText } from './AccountDetail'
import { Setting, type ProfileProps } from './parts'

/** 설정 › 계정·AI의 계정: 세 AI와 지금 쓰는 계정 한 줄씩, 누르면 그 AI의 계정 목록. 폰의 설정 › 계정과 같은 순서다 */
export default function AccountsSection({ profiles, chats, start, onChange, onLogin, onGeminiLogin }: ProfileProps & { chats: ChatInfo[]; /** 바로 펼칠 AI */ start?: Provider; onGeminiLogin(): void }) {
  const usage = useUsage()
  const [open, setOpen] = useState<Provider | null>(start ?? null)
  const [names, setNames] = useState<AccountNames | null>(null)
  const box = useRef<HTMLDivElement>(null)
  // 등록 이름이 늘면 다시 묻는다. 한도를 확인하려고 모델을 부르는 일은 없다
  const known = PROVIDERS.map((a) => profiles[a].map((p) => p.name).join()).join('/')
  useEffect(() => {
    let live = true
    window.api.profiles.names().then((n) => live && setNames(n)).catch(() => {})
    return () => {
      live = false
    }
  }, [known])

  const go = (to: Provider | null) => {
    const from = open
    setOpen(to)
    // 화면이 바뀌어도 초점을 잃지 않게: 들어가면 뒤로 단추, 나오면 눌렀던 줄
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(to ? '[data-account-back]' : `[data-account="${from}"]`)?.focus())
  }

  return (
    <Setting id="accounts" title={tr('accounts')}>
      <div ref={box}>
        {open ? (
          <AccountDetail key={open} agent={open} profiles={profiles} chats={chats} usage={usage?.[open]} names={names?.[open]} onBack={() => go(null)} onChange={onChange} onLogin={onLogin} onGeminiLogin={onGeminiLogin} />
        ) : (
          <div className="mt-1 divide-y divide-line overflow-hidden rounded-lg border border-line">
            {PROVIDERS.map((a) => {
              const active = profiles.active[a]
              const u = accountUsage(usage?.[a], active, active)
              const left = u.windows.length ? Math.round(100 - Math.max(...u.windows.map((w) => w.usedPercent!))) : null
              return (
                <button key={a} type="button" data-account={a} onClick={() => go(a)} className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left -outline-offset-2 transition-colors first:rounded-t-md last:rounded-b-md hover:bg-hover">
                  <AgentMark agent={a} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-medium">{AGENT_NAME[a]}</span>
                    <span className="flex flex-wrap gap-x-3 text-xs text-fg-muted">
                      <span className="min-w-0 break-all">{tw(profileLabel(active))}</span>
                      <span className="min-w-0 break-all">{whoText(names?.[a][active])}</span>
                      {u.limitReached ? <span className="text-danger">{tr('limitReached')}</span> : <span className="tabular-nums">{left !== null ? tr('percentLeft', { n: left }) : u.checking ? tr('checking') : u.expired.length ? tr('limitWasReset') : tr('accountNoLimit')}</span>}
                    </span>
                  </span>
                  <ChevronRight size={16} strokeWidth={1.5} className="shrink-0 text-fg-muted" aria-hidden />
                </button>
              )
            })}
          </div>
        )}
      </div>
    </Setting>
  )
}
