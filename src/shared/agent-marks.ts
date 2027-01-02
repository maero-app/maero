// 에이전트 표시의 정본: 회사 로고나 글자. 폰(remote/icons.ts 스프라이트)과 PC(renderer/ui/status.tsx)가 같이 쓴다.
import { AGENT_LOGO_PATH, type LogoAgent } from './agent-logos'

export type { LogoAgent }

/** false로 바꾸면 맥과 폰이 모두 로고 대신 아래 글자를 쓴다. 로고를 아주 빼야 하면 agent-logos.ts와 그 고지도 지운다 */
export const USE_LOGOS: boolean = true

/** 로고를 쓰지 않을 때의 글자 */
export const AGENT_MARK: Record<LogoAgent, string> = { claude: 'Cl', codex: 'Cx', gemini: 'Ge' }

/** 그릴 로고의 경로 (24x24, evenodd 채움). null이면 글자로 그린다 */
export const agentLogo = (agent: LogoAgent, use = USE_LOGOS): string | null => (use ? AGENT_LOGO_PATH[agent] : null)
