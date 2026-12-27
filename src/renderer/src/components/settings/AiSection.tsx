import type { Provider } from '@shared/provider-switch'
import type { ChatAgent, ChatInfo, ProfilesState } from '@shared/types'
import { tr } from '../../lib/i18n'
import { useSetup } from '../../lib/firstRun'
import { OptionalList, ToolList } from '../firstRun/SetupCheck'
import { AcpAgentsSection } from '../AcpAgents'
import AccountsSection from './AccountsSection'
import { Hint, Setting, type SectionProps } from './parts'

export interface AccountProps {
  profiles: ProfilesState
  /** 열린 대화: 옛 계정에 남은 것을 알린다 */
  chats: ChatInfo[]
  onProfiles(p: ProfilesState): void
  onLogin(agent: ChatAgent, name: string): void
  onGeminiLogin(): void
}

/** 설정 › 계정·AI */
export default function AiSection({ settings, update, profiles, chats, start, onProfiles, onLogin, onGeminiLogin }: SectionProps & AccountProps & { start?: { agent?: Provider; n: number } | null }) {
  const setup = useSetup()
  return (
    <>
      <Setting id="setup" title={tr('frSetup')}>
        <ToolList setup={setup} />
        <OptionalList setup={setup} />
      </Setting>
      <AccountsSection key={start?.n ?? 0} start={start?.agent} profiles={profiles} chats={chats} onChange={onProfiles} onLogin={onLogin} onGeminiLogin={onGeminiLogin} />
      <AcpAgentsSection on={settings.acpAgents} onChange={(v) => void update({ acpAgents: v })} />
    </>
  )
}
