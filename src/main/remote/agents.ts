import { AGENT_IMAGE_GEN, AGENT_IMAGE_INPUT } from '@shared/attachments'
import type { ImageInput } from '@shared/attachments'
import { ACP_IDS, acpAgent, acpMap, isAcpAgent } from '@shared/acp-agents'
import type { ChatAgent } from '@shared/types'

/** 폰에서 새 대화로 시작할 수 있는 에이전트 (허용 목록). 이 밖의 값은 서버가 거부한다 */
export const PHONE_AGENTS: readonly ChatAgent[] = ['claude', 'codex', 'gemini', ...ACP_IDS]
const LABEL: Record<ChatAgent, string> = { claude: 'Claude', codex: 'GPT', gemini: 'Gemini', ...acpMap((a) => a.name) }

export interface PhoneAgent {
  agent: ChatAgent
  label: string
  installed: boolean
  /** unknown: 확인할 방법이 없거나 아직 조회 전 (선택은 막지 않는다) */
  login: 'ok' | 'login-required' | 'payment-required' | 'unknown'
  image: ImageInput
  /** 이미지 생성 가능 여부 (폰 입력창의 생성 버튼) */
  gen: boolean
  /** 다른 회사 AI면 내용이 가는 회사 */
  company?: string
  /** 실제 계정으로 아직 시험하지 못한 에이전트 */
  untested?: true
}

/** 설치·로그인 확인. 값 자체(토큰 등)는 읽지 않고 상태만 돌려준다 */
export interface AgentProbe {
  /** 설정에서 켠 에이전트만 목록에 나온다 */
  enabled(agent: ChatAgent): boolean
  installed(agent: ChatAgent): boolean
  login(agent: ChatAgent): PhoneAgent['login']
}

export const isPhoneAgent = (v: unknown): v is ChatAgent => typeof v === 'string' && (PHONE_AGENTS as readonly string[]).includes(v)

export function listPhoneAgents(p: AgentProbe): PhoneAgent[] {
  return PHONE_AGENTS.filter((a) => p.enabled(a)).map((agent) => {
    const installed = p.installed(agent)
    return { agent, label: LABEL[agent], installed, login: installed ? p.login(agent) : 'unknown', image: AGENT_IMAGE_INPUT[agent], gen: AGENT_IMAGE_GEN[agent], ...(isAcpAgent(agent) ? { company: acpAgent(agent).company, ...(acpAgent(agent).tested ? {} : { untested: true as const }) } : {}) }
  })
}
