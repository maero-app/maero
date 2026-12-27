// 에이전트를 나타내는 글자. 폰(remote/icons.ts 스프라이트)과 PC(renderer/ui/status.tsx)가 같이 쓴다. 회사 로고는 상표라 넣지 않는다.
export type LogoAgent = 'claude' | 'codex' | 'gemini'

export const AGENT_MARK: Record<LogoAgent, string> = { claude: 'Cl', codex: 'Cx', gemini: 'Ge' }
