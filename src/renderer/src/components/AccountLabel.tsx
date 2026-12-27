import { ArrowRight } from 'lucide-react'
import { accountWait } from '@shared/account'
import { profileLabel } from '@shared/projects'
import type { ChatInfo } from '@shared/types'
import { tr, tw } from '../lib/i18n'
import { isProvider } from '@shared/provider-switch'
import { openSettings } from '../lib/settingsNav'
import { useProfiles } from '../lib/useProfiles'
import { AGENT_NAME } from '../ui/status'

const WAIT = { turn: 'accountAfterTurn', background: 'accountAfterBackground', message: 'accountAtNextMessage' } as const

/**
 * 이 대화가 지금 쓰는 계정. 바뀔 예정이면 두 이름을 화살표로 잇는다. 여기서는 바꾸지 않고, 누르면 설정 › 계정·AI의 그 AI 계정 목록으로 간다.
 * 계정이 하나뿐이면 그리지 않는다
 */
export default function AccountLabel({ info }: { info: ChatInfo }) {
  const agent = isProvider(info.agent) ? info.agent : null
  const profiles = useProfiles(!!agent)
  if (!agent || !profiles || profiles[agent].length < 2 || (agent === 'gemini' && profiles.geminiOne)) return null

  const wait = accountWait(info)
  const now = tw(profileLabel(info.profile))
  const to = info.nextAccount ? tw(profileLabel(info.nextAccount)) : ''
  const name = to ? tr('accountFromTo', { from: now, to }) : now
  return (
    <button
      type="button"
      onClick={() => openSettings('accounts', undefined, agent)}
      aria-label={tr('accountOpenSettings', { agent: AGENT_NAME[agent], name })}
      title={wait ? `${name} · ${tr(WAIT[wait])}` : tr('accountOpenSettings', { agent: AGENT_NAME[agent], name })}
      className="inline-flex h-6 max-w-full min-w-0 items-center gap-1 rounded-md px-1.5 text-xs text-fg-muted outline-none hover:bg-hover hover:text-fg"
    >
      <span className="truncate">{now}</span>
      {to && <ArrowRight size={12} strokeWidth={1.5} className="shrink-0" aria-hidden />}
      {to && <span className="truncate">{to}</span>}
    </button>
  )
}
