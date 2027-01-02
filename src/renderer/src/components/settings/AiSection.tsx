import { agentModels, modelDefaultOf, modelLabel } from '@shared/models'
import { PROVIDERS, type Provider } from '@shared/provider-switch'
import type { AppSettings, ChatAgent, ChatInfo, ProfilesState } from '@shared/types'
import { tr, tw } from '../../lib/i18n'
import { ipcMessage } from '../../lib/ipcMessage'
import { toast } from '../../lib/toast'
import { useAgentModels } from '../../lib/useAgentModels'
import { useSetup } from '../../lib/firstRun'
import { OptionalList, ToolList } from '../firstRun/SetupCheck'
import { AGENT_NAME, AgentMark } from '../../ui/status'
import { AcpAgentsSection } from '../AcpAgents'
import { ModelSpecSelect } from '../ModelSpecSelect'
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

/** 새 대화의 AI별 기본 모델과 추론 수준. 바꾼 AI만 보낸다. 목록에서 사라진 값은 쓰이지 않으므로 고르지 않은 것으로 보인다 */
function NewChatModels({ settings, update }: { settings: AppSettings; update: SectionProps['update'] }) {
  useAgentModels()
  return (
    <Setting id="newChatModels" title={tr('newChatDefaults')}>
      <Hint>{tr('newChatDefaultsNote')}</Hint>
      {PROVIDERS.map((a) => {
        const builtin = agentModels()[a].defaultModel
        return (
          <div key={a} data-model-default={a} className="flex items-center gap-3 pt-1.5">
            <span className="flex w-20 shrink-0 items-center gap-2 text-base">
              <AgentMark agent={a} />
              {AGENT_NAME[a]}
            </span>
            <div className="min-w-0 flex-1">
              <ModelSpecSelect
                agent={a}
                id={`new-${a}`}
                value={modelDefaultOf(a, settings.modelDefaults)}
                none={{ model: builtin ? tr('builtinDefaultIs', { v: tw(modelLabel(a, builtin)) }) : tr('defaultWord2'), effort: tr('defaultEffort') }}
                onChange={(v) => void update({ modelDefaults: { [a]: v } }).catch((e) => toast.error(tr('couldntChangeTheModel'), { description: ipcMessage(e) }))}
              />
            </div>
          </div>
        )
      })}
    </Setting>
  )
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
      <NewChatModels settings={settings} update={update} />
      <AcpAgentsSection on={settings.acpAgents} onChange={(v) => void update({ acpAgents: v })} />
    </>
  )
}
