import { acpMap } from './acp-agents'
import { PROVIDERS, isProvider } from './provider-switch'
import type { AgentModelCatalog, AgentModels, ChatAgent, ModelDefaults, ModelOption } from './types'

export type { ModelOption, AgentModels, AgentModelCatalog }

const DEFAULT: ModelOption = { value: '', label: '기본' }
const EFFORT_BASE: ModelOption[] = [
  { value: 'low', label: 'low' },
  { value: 'medium', label: 'medium' },
  { value: 'high', label: 'high' },
  { value: 'xhigh', label: 'xhigh' }
]

/** 옛 Gemini CLI(`gemini --list-models`) id. agy 백엔드에서는 쓸 수 없다 */
export const GEMINI_CLI_MODELS: ModelOption[] = [
  DEFAULT,
  { value: 'auto', label: 'auto' },
  { value: 'gemini-2.5-pro', label: 'gemini-2.5-pro' },
  { value: 'gemini-3.5-flash', label: 'gemini-3.5-flash' },
  { value: 'gemini-3.1-flash-lite', label: 'gemini-3.1-flash-lite' }
]

/** `agy models`를 읽지 못할 때 쓰는 정적 기본값 (2026-12-20 실제 출력) */
export const AGY_STATIC_MODELS: ModelOption[] = parseAgyModels(
  [
    'gemini-4-neon-high\tGemini Neon (High)',
    'gemini-4-neon-xhigh\tGemini Neon (XHigh)',
    'gemini-4-neon-medium\tGemini Neon (Medium)',
    'gemini-4-neon-low\tGemini Neon (Low)',
    'gemini-4-carbon-medium\tGemini Carbon (Medium)',
    'gemini-4-carbon-high\tGemini Carbon (High)',
    'gemini-4-carbon-low\tGemini Carbon (Low)',
    'gemini-helium-high\tGemini Helium (High)',
    'gemini-helium-xhigh\tGemini Helium (XHigh)',
    'gemini-helium-medium\tGemini Helium (Medium)',
    'gemini-helium-low\tGemini Helium (Low)',
    'gemini-4-hydrogen-high\tGemini Hydrogen (High)',
    'gemini-4-hydrogen-xhigh\tGemini Hydrogen (XHigh)',
    'gemini-4-hydrogen-medium\tGemini Hydrogen (Medium)',
    'gemini-4-hydrogen-low\tGemini Hydrogen (Low)',
    'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
    'gemini-pro-orchestrator\tOrchestrator (Carbon)',
    'claude-opus-5-5-low\tClaude Opus 5.5 (Low)',
    'claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)',
    'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
    'claude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)',
    'claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)',
    'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)',
  ].join('\n')
)

/** agy 새 세션 기본: `agy models`가 맨 앞에 두는 최상위 Gemini 계열(Neon)의 기본 수준(High). 목록에 없으면 첫 항목 */
export const AGY_DEFAULT_MODEL = 'gemini-4-neon-high'

/**
 * `agy models` 출력(한 줄에 `id<TAB>이름`)을 선택지로. "Fetching ..." 같은 안내 줄·빈 줄·id 모양이 아닌 줄은 버린다.
 * 탭이 없으면 id를 이름으로 쓴다. 같은 id는 처음 것만.
 */
export function parseAgyModels(text: string): ModelOption[] {
  const out: ModelOption[] = []
  for (const raw of text.split(/\r?\n/)) {
    const [id, ...rest] = raw.trim().split('\t')
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(id ?? '') || out.some((o) => o.value === id)) continue
    out.push({ value: id, label: rest.join(' ').trim() || id })
  }
  return out
}

export type GeminiBackendKind = 'agy' | 'gemini'

/**
 * 에이전트별 모델·effort 선택지 (데스크톱·폰 공통). 새 세션 생성 화면에는 모델 선택이 없어 이 목록이 정본이다. IPC 입력 검증도 이 목록으로 한다.
 * Claude는 버전이 박힌 고정 id (새 세션 기본은 Opus 5.6, 2026-12-22 CLI 2.1.354에서 확인), 이전 버전 id와 옛 별칭(opus 등)은 legacy로만 읽힌다.
 * Codex는 CLI가 알려 준 id (`codex` models_cache). Gemini는 백엔드별로 하나만: agy면 `agy models` 목록(main이 읽어 캐시), 옛 CLI면 GEMINI_CLI_MODELS.
 * 다른 백엔드의 id는 목록 밖이라 저장돼 있어도 읽히지 않고 기본값으로 처리된다.
 */
export function buildAgentModels(backend: GeminiBackendKind, agy: ModelOption[] = AGY_STATIC_MODELS): AgentModelCatalog {
  const agyList = agy.length ? agy : AGY_STATIC_MODELS
  return {
    claude: {
      models: [
        { value: 'claude-opus-5-6', label: 'Opus 5.6' },
        { value: 'claude-sonnet-5-6', label: 'Sonnet 5.6' },
        { value: 'claude-fable-5-2', label: 'Fable 5.2' },
        { value: 'claude-haiku-5-5', label: 'Haiku 5.5' }
      ],
      legacy: [
        // 이전 버전: 저장된 세션이 쓰던 값. 선택지엔 안 보이지만 그대로 이어서 쓸 수 있다
        { value: 'claude-opus-5-5', label: 'Opus 5.5' },
        { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
        { value: 'claude-fable-5-1', label: 'Fable 5.1' },
        { value: 'claude-haiku-4-5-20251001', label: 'Haiku 4.5' },
        { value: 'fable', label: 'Fable (별칭)' },
        { value: 'opus', label: 'Opus (별칭)' },
        { value: 'sonnet', label: 'Sonnet (별칭)' },
        { value: 'haiku', label: 'Haiku (별칭)' }
      ],
      defaultModel: 'claude-opus-5-6',
      previousDefaults: ['claude-opus-5-5'],
      efforts: [DEFAULT, ...EFFORT_BASE, { value: 'max', label: 'max' }]
    },
    codex: {
      models: [
        DEFAULT,
        { value: 'gpt-6.3-astra', label: 'gpt-6.3-astra' },
        { value: 'gpt-6.2-astra', label: 'gpt-6.2-astra' },
        { value: 'gpt-6.2-sol', label: 'gpt-6.2-sol' },
        { value: 'gpt-6.1-terra', label: 'gpt-6.1-terra' },
        { value: 'gpt-6-luna', label: 'gpt-6-luna' }
      ],
      efforts: [DEFAULT, ...EFFORT_BASE, { value: 'max', label: 'max' }]
    },
    gemini:
      backend === 'agy'
        ? {
            models: [DEFAULT, ...agyList],
            defaultModel: agyList.some((o) => o.value === AGY_DEFAULT_MODEL) ? AGY_DEFAULT_MODEL : agyList[0].value,
            efforts: []
          }
        : { models: GEMINI_CLI_MODELS, efforts: [] },
    // ACP 에이전트는 CLI의 기본 모델만 쓴다 (지금 모델은 cliModel로 보인다)
    ...acpMap(() => ({ models: [DEFAULT], efforts: [] }))
  }
}

// 지금 쓰는 목록. main은 configureModels로(백엔드·`agy models` 결과), 렌더러는 IPC로 받은 목록을 setAgentModels로 넣는다
let agyIds: string[] = AGY_STATIC_MODELS.map((o) => o.value)
let catalog: AgentModelCatalog = buildAgentModels('agy')

export const agentModels = (): AgentModelCatalog => catalog

export function setAgentModels(c: AgentModelCatalog): void {
  catalog = c
}

/** main 전용: Gemini 백엔드와 agy 모델 목록을 정한다 */
export function configureModels(backend: GeminiBackendKind, agy: ModelOption[] = AGY_STATIC_MODELS): void {
  const list = agy.length ? agy : AGY_STATIC_MODELS
  agyIds = list.map((o) => o.value)
  catalog = buildAgentModels(backend, list)
}

/** agy가 받는 모델 id인지 (지금 목록 기준). 옛 Gemini CLI id와 섞어 보내면 CLI가 거부하므로 백엔드별로 걸러 쓴다 */
export const isAgyModel = (id: string): boolean => agyIds.includes(id)

export interface ModelSpec {
  model?: string
  effort?: string
}

/** 목록에 있는 값만 통과시킨다. 빈 값·undefined는 "기본". 목록 밖 값이면 null (IPC 입력 검증용) */
export function parseModelSpec(agent: ChatAgent, model: unknown, effort: unknown): ModelSpec | null {
  const cat = catalog[agent]
  if (!cat) return null
  const pick = (v: unknown, list: ModelOption[]): string | undefined | null => {
    if (v === undefined || v === null || v === '') return undefined
    if (typeof v !== 'string') return null
    return list.some((o) => o.value === v && v) ? v : null
  }
  const m = pick(model, [...cat.models, ...(cat.legacy ?? [])])
  const e = pick(effort, cat.efforts)
  if (m === null || e === null) return null
  return { ...(m ? { model: m } : {}), ...(e ? { effort: e } : {}) }
}

/** 저장된 새 대화 기본값을 읽는다. 모양만 본다: 모델 목록이 아직 안 왔거나 잠시 바뀌었다고 고른 것을 지우지 않는다 */
export function loadModelDefaults(v: unknown): ModelDefaults {
  const out: ModelDefaults = {}
  const text = (x: unknown) => (typeof x === 'string' && x && x.length <= 100 ? x : undefined)
  for (const a of PROVIDERS) {
    const s = (v as Record<string, ModelSpec | null | undefined> | null | undefined)?.[a]
    const model = text(s?.model)
    const effort = text(s?.effort)
    if (model || effort) out[a] = { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
  }
  return out
}

/** 바꾼 AI만 얹는다 (빈 값이면 그 AI의 것을 지운다). 모르는 AI나 목록에 없는 값이면 null */
export function mergeModelDefaults(now: ModelDefaults, patch: unknown): ModelDefaults | null {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return null
  const out = { ...now }
  for (const [a, v] of Object.entries(patch as Record<string, ModelSpec | null>)) {
    if (!isProvider(a) || !v || typeof v !== 'object') return null
    const spec = parseModelSpec(a, v.model, v.effort)
    if (!spec) return null
    if (spec.model || spec.effort) out[a] = spec
    else delete out[a]
  }
  return out
}

/** 지금 쓸 수 있는 새 대화 기본값. 목록에서 사라진 모델이나 받지 않는 추론 수준이면 짝을 통째로 버린다 (내장 기본값으로 간다) */
export const modelDefaultOf = (agent: ChatAgent, d: ModelDefaults | undefined): ModelSpec => {
  const s = isProvider(agent) ? d?.[agent] : undefined
  return (s && parseModelSpec(agent, s.model, s.effort)) || {}
}

/**
 * 새 대화의 모델·추론. 앞에 준 것이 먼저다: 직접 고른 값, 프로젝트 기본값, 전체 기본값. 모두 비어 있으면 내장 기본 모델.
 * 모델과 추론은 짝이라, 모델을 정한 단계보다 뒤의 추론은 섞지 않는다. 추론만 정한 단계는 모델을 뒤에서 가져온다
 */
export function newChatSpec(agent: ChatAgent, ...layers: (ModelSpec | undefined)[]): ModelSpec {
  let model: string | undefined
  let effort: string | undefined
  for (const l of layers) {
    effort ??= l?.effort
    model = l?.model
    if (model !== undefined) break
  }
  const spec = parseModelSpec(agent, model, effort) ?? {}
  const builtin = catalog[agent].defaultModel
  return !spec.model && builtin ? { ...spec, model: builtin } : spec
}

export const sameSpec = (a: ModelSpec, b: ModelSpec): boolean => (a.model ?? '') === (b.model ?? '') && (a.effort ?? '') === (b.effort ?? '')

/**
 * 복원하는 세션의 모델. 예전 기본값(previousDefaults)으로 시작한 세션은 기본값을 따르던 것으로 보고 지금 기본값으로 올린다.
 * 사용자가 직접 고른 다른 모델과 빈 값(CLI 기본)은 그대로 둔다
 */
export function upgradeDefaultModel(agent: ChatAgent, model: string | undefined): string | undefined {
  const cat = catalog[agent]
  return model && cat?.defaultModel && cat.previousDefaults?.includes(model) ? cat.defaultModel : model
}

/** 모델 값의 표시 이름 (목록·옛 별칭 모두). 모르는 값은 그대로 */
export function modelLabel(agent: ChatAgent, value: string): string {
  const cat = catalog[agent]
  return [...cat.models, ...(cat.legacy ?? [])].find((o) => o.value === value)?.label ?? value
}

/**
 * 사람이 읽는 한 줄: "Opus 5.6 · high".
 * 모델이 비어 있으면 CLI가 실제로 쓰는 모델(cliModel, 설정 파일에서 읽은 값)을 "기본 (...)"로 보인다. 모르면 "기본"
 */
export function specLabel(agent: ChatAgent, s: ModelSpec, cliModel?: string): string {
  const m = s.model ? modelLabel(agent, s.model) : cliModel ? `기본 (${modelLabel(agent, cliModel)})` : '기본'
  return s.effort ? `${m} · ${s.effort}` : m
}
