/**
 * 기본 프롬프트: 새 세션을 만들 때 그 세션의 세션 규칙(shared/session-rules.ts) 초기값으로 한 번 복사되는 글.
 * 복사한 뒤에는 세션 규칙과 같고, 기본 프롬프트를 나중에 바꿔도 이미 있는 세션은 바뀌지 않는다.
 * 공통 글 하나가 기본이고, 에이전트별 글이 있으면 그 에이전트에서는 공통 대신 그 글을 쓴다.
 */
export const DEFAULT_PROMPT_MAX = 8000

export type DefaultPromptAgent = 'claude' | 'codex' | 'gemini'
export const DEFAULT_PROMPT_AGENTS: readonly DefaultPromptAgent[] = ['claude', 'codex', 'gemini']

export interface DefaultPromptSettings {
  /** 모든 에이전트 공통 (빈 글이면 없음) */
  text: string
  /** 에이전트별 덮어쓰기. 비어 있지 않은 값만 둔다 */
  agents: Partial<Record<DefaultPromptAgent, string>>
  /** 오케스트레이터(지휘자) 세션에도 넣는다. 기본 꺼짐: 지휘자는 이미 긴 역할 지시가 있다 */
  applyToOrchestrator: boolean
}

export const DEFAULT_DEFAULT_PROMPT: DefaultPromptSettings = { text: '', agents: {}, applyToOrchestrator: false }

export type DefaultPromptParse = { ok: true; value: DefaultPromptSettings } | { ok: false; reason: string }

function clean(v: string): string {
  return v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim()
}

function parseText(v: unknown, label: string): { ok: true; value: string } | { ok: false; reason: string } {
  if (typeof v !== 'string') return { ok: false, reason: `${label}: 글이어야 합니다` }
  const value = clean(v)
  if (value.length > DEFAULT_PROMPT_MAX) return { ok: false, reason: `${label}: ${DEFAULT_PROMPT_MAX}자까지입니다 (지금 ${value.length}자)` }
  return { ok: true, value }
}

const AGENT_LABEL: Record<DefaultPromptAgent, string> = { claude: 'Claude 기본 프롬프트', codex: 'GPT 기본 프롬프트', gemini: 'Gemini 기본 프롬프트' }

/**
 * 입력 검사 (데스크톱 IPC·폰 RPC 공통): 알려진 필드만, 글은 상한(8000자) 초과면 거부한다.
 * 빠진 필드는 prev 값을 그대로 둔다. agents는 주면 통째로 바꾸고, 빈 글인 에이전트는 덮어쓰기를 지운다.
 */
export function parseDefaultPrompt(v: unknown, prev: DefaultPromptSettings = DEFAULT_DEFAULT_PROMPT): DefaultPromptParse {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, reason: '기본 프롬프트 형식이 맞지 않습니다' }
  const o = v as Record<string, unknown>
  for (const k of Object.keys(o)) if (k !== 'text' && k !== 'agents' && k !== 'applyToOrchestrator') return { ok: false, reason: `모르는 항목: ${k}` }
  const out: DefaultPromptSettings = { text: prev.text, agents: { ...prev.agents }, applyToOrchestrator: prev.applyToOrchestrator }
  if (o.text !== undefined) {
    const t = parseText(o.text, '기본 프롬프트')
    if (!t.ok) return t
    out.text = t.value
  }
  if (o.agents !== undefined) {
    if (!o.agents || typeof o.agents !== 'object' || Array.isArray(o.agents)) return { ok: false, reason: '에이전트별 기본 프롬프트 형식이 맞지 않습니다' }
    const a = o.agents as Record<string, unknown>
    const agents: DefaultPromptSettings['agents'] = {}
    for (const k of Object.keys(a)) {
      if (!(DEFAULT_PROMPT_AGENTS as readonly string[]).includes(k)) return { ok: false, reason: `모르는 에이전트: ${k}` }
      const t = parseText(a[k], AGENT_LABEL[k as DefaultPromptAgent])
      if (!t.ok) return t
      if (t.value) agents[k as DefaultPromptAgent] = t.value
    }
    out.agents = agents
  }
  if (o.applyToOrchestrator !== undefined) {
    if (typeof o.applyToOrchestrator !== 'boolean') return { ok: false, reason: '오케스트레이터 적용 여부는 참/거짓이어야 합니다' }
    out.applyToOrchestrator = o.applyToOrchestrator
  }
  return { ok: true, value: out }
}

/**
 * 화면이 읽은 글(base)에서 고친 글(mine)을 지금 저장된 글(now)에 얹는다. 고치지 않은 칸은 now를 따른다.
 * 같은 칸이 그사이 다른 글로 바뀌었으면 null: 덮어쓰지 않고 고르게 한다.
 */
export function mergeDefaultPrompt(base: DefaultPromptSettings, mine: DefaultPromptSettings, now: DefaultPromptSettings): DefaultPromptSettings | null {
  const pick = (b = '', m = '', n = ''): string | null => (m === b ? n : n === b || n === m ? m : null)
  const text = pick(base.text, mine.text, now.text)
  if (text === null) return null
  const agents: DefaultPromptSettings['agents'] = {}
  for (const k of DEFAULT_PROMPT_AGENTS) {
    const t = pick(base.agents[k], mine.agents[k], now.agents[k])
    if (t === null) return null
    if (t) agents[k] = t
  }
  return { text, agents, applyToOrchestrator: mine.applyToOrchestrator }
}

/** 저장 파일을 읽을 때: 깨진 값은 기본값으로, 상한을 넘는 글은 상한까지 자른다 */
export function loadDefaultPrompt(v: unknown): DefaultPromptSettings {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return structuredClone(DEFAULT_DEFAULT_PROMPT)
  const o = v as Record<string, unknown>
  const cut = (x: unknown) => (typeof x === 'string' ? clean(x.slice(0, DEFAULT_PROMPT_MAX * 2)).slice(0, DEFAULT_PROMPT_MAX).trim() : '')
  const agents: DefaultPromptSettings['agents'] = {}
  if (o.agents && typeof o.agents === 'object' && !Array.isArray(o.agents)) {
    for (const k of DEFAULT_PROMPT_AGENTS) {
      const t = cut((o.agents as Record<string, unknown>)[k])
      if (t) agents[k] = t
    }
  }
  return { text: cut(o.text), agents, applyToOrchestrator: o.applyToOrchestrator === true }
}

/** 이 에이전트·역할의 새 세션에 넣을 글 (없으면 빈 문자열). 에이전트별 글이 공통 글보다 우선한다. ACP 에이전트는 공통 글만 쓴다 */
export function resolveDefaultPrompt(s: DefaultPromptSettings | undefined, agent: string, role: 'chat' | 'orchestrator' | 'worker'): string {
  if (!s) return ''
  if (role === 'orchestrator' && !s.applyToOrchestrator) return ''
  return s.agents[agent as DefaultPromptAgent] || s.text || ''
}
