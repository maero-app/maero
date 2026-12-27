import type { ChatAccount } from './account'

// 같은 대화에서 AI를 바꿔 이어 가는 상태 (ChatManager.switchAgent). 바꾸는 것은 사용자뿐이고, 저장하는 것은 자리표뿐이다:
// 인계 글은 보낼 때마다 저장된 대화에서 다시 만들므로 여기에 대화 내용은 없다.

/** 서로 바꿔 이어 갈 수 있는 AI. 화면의 순서도 이 순서다 */
export const PROVIDERS = ['claude', 'codex', 'gemini'] as const
export type Provider = (typeof PROVIDERS)[number]
export const isProvider = (v: unknown): v is Provider => (PROVIDERS as readonly unknown[]).includes(v)
/** 화면에 보이는 이름과, 대화 내용이 가는 회사 */
export const PROVIDER_NAME: Record<Provider, string> = { claude: 'Claude', codex: 'GPT', gemini: 'Gemini' }
export const PROVIDER_COMPANY: Record<Provider, string> = { claude: 'Anthropic', codex: 'OpenAI', gemini: 'Google' }

/** 떠난 AI(와 계정)의 자리: 돌아오면 여기서 이어 간다 */
export interface AiSeat {
  agent: Provider
  profile: string
  sessionId?: string
  model?: string
  effort?: string
  account?: ChatAccount
  /** 떠난 시각. 이 AI는 그 뒤의 대화를 모른다 */
  at: number
}

/** 같은 자리인가. Claude는 AI마다 하나(계정 전환이 기록을 옮겨 준다), GPT·Gemini는 계정마다 하나다: 세션이 그 계정에만 있다 */
export const sameSeat = (a: { agent: string; profile: string }, b: { agent: string; profile: string }): boolean => a.agent === b.agent && (a.agent === 'claude' || a.profile === b.profile)

export interface AiPick {
  agent: Provider
  /** 없으면 그 AI에서 쓰던 모델(처음이면 기본), 빈 글이면 기본 */
  model?: string
  effort?: string
}

export interface AiState {
  /** 한 번이라도 바꾼 대화다 */
  switched?: true
  /** AI를 따로 지정해 만든 작업자: 지휘자를 바꿔도 따라가지 않는다 */
  fixed?: true
  /** 이 AI로는 이어 가지 못했다: 사용자가 다시 고르기 전에는 따라가지 않는다 (작업자) */
  stay?: Provider
  /** 고른 AI. 하던 턴이나 백그라운드 명령이 끝나면 바뀐다 */
  next?: AiPick
  /** 계정을 바꿔 새 세션으로 이어 간 적이 있다: 지금 CLI 세션에는 옛 대화가 없다 (GPT·Gemini) */
  moved?: true
  /** 옮기지 못한 계정 고르기(AccountPick.id): 같은 고르기에서는 다시 시도하지 않는다 (GPT·Gemini) */
  tried?: string
  /** 거쳐 온 자리마다 마지막 하나 (sameSeat) */
  seats?: AiSeat[]
  /** 지금 AI가 아직 받지 못한 대화가 있다: 이 시각 뒤의 것 (0이면 처음부터) */
  handoff?: { since: number }
  /** 바꾼 AI가 아직 답한 적이 없다: 이어 가지 못하면 back으로 되돌린다. resumed: 예전 세션을 이어 가는 중 */
  trial?: { back: AiSeat; resumed?: true }
  /** 바뀐 자리 (다시 열었을 때 대화에 "Claude → GPT" 줄을 되살린다) */
  log?: { at: number; from: Provider; to: Provider }[]
}
/** 남기는 바뀐 자리 수 */
const MAX_LOG = 50

/** 바뀐 자리에 보이는 한 줄 */
export const switchNotice = (from: Provider, to: Provider): string => `AI 변경됨: ${PROVIDER_NAME[from]} → ${PROVIDER_NAME[to]}`
export const withSwitch = (log: AiState['log'], from: Provider, to: Provider, at: number): NonNullable<AiState['log']> => [...(log ?? []), { at, from, to }].slice(-MAX_LOG)

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const match = (v: unknown, re: RegExp): string | undefined => (typeof v === 'string' && re.test(v) ? v : undefined)
const time = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)
const MODEL = /^[\w][\w.:[\]-]{0,79}$/

/** 저장된 값에서 알려진 칸만 남긴다. account는 저장소가 아는 검사기를 넘긴다 */
export function parseAiState(v: unknown, account: (v: unknown) => ChatAccount | undefined): AiState | undefined {
  const o = obj(v)
  const spec = (s: Record<string, unknown>) => {
    const model = match(s.model, MODEL)
    const effort = match(s.effort, /^[a-z]{1,12}$/)
    return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
  }
  const seat = (x: unknown): AiSeat | undefined => {
    const s = obj(x)
    const profile = match(s.profile, /^[A-Za-z0-9._-]{1,40}$/)
    if (!isProvider(s.agent) || !profile) return undefined
    const sessionId = match(s.sessionId, /^[\w-]{1,200}$/)
    const acct = s.agent === 'claude' ? account(s.account) : undefined
    return { agent: s.agent, profile, ...(sessionId ? { sessionId } : {}), ...spec(s), ...(acct ? { account: acct } : {}), at: time(s.at) }
  }
  const next = obj(o.next)
  const tried = match(o.tried, /^[A-Za-z0-9-]{1,64}$/)
  const back = seat(obj(o.trial).back)
  const seats = (Array.isArray(o.seats) ? o.seats : []).map(seat).filter((s): s is AiSeat => !!s).filter((s, i, l) => l.findIndex((x) => sameSeat(x, s)) === i)
  const log = (Array.isArray(o.log) ? o.log : []).map(obj).flatMap((l) => (isProvider(l.from) && isProvider(l.to) && time(l.at) ? [{ at: time(l.at), from: l.from, to: l.to }] : [])).slice(-MAX_LOG)
  const st: AiState = {
    ...(o.switched === true ? { switched: true as const } : {}),
    ...(o.fixed === true ? { fixed: true as const } : {}),
    ...(isProvider(o.stay) ? { stay: o.stay } : {}),
    ...(o.moved === true ? { moved: true as const } : {}),
    ...(tried ? { tried } : {}),
    ...(isProvider(next.agent) ? { next: { agent: next.agent, ...(next.model === '' ? { model: '' } : {}), ...spec(next) } } : {}),
    ...(seats.length ? { seats } : {}),
    ...(o.handoff && typeof o.handoff === 'object' ? { handoff: { since: time(obj(o.handoff).since) } } : {}),
    ...(back ? { trial: { back, ...(obj(o.trial).resumed === true ? { resumed: true as const } : {}) } } : {}),
    ...(log.length ? { log } : {})
  }
  return Object.keys(st).length ? st : undefined
}

/** 고른 AI가 아직 바뀌지 않은 까닭. 바꿀 것이 없으면 null */
export const aiWait = (i: { status: string; background?: unknown[]; nextAgent?: string }): 'turn' | 'background' | 'soon' | null =>
  !i.nextAgent ? null : i.status === 'running' ? 'turn' : i.background?.length ? 'background' : 'soon'

/** 고를 때 옆에 보일 남은 한도(%). 모르면 null */
export function usageLeft(u: { state: string; limitReached?: boolean; windows: { usedPercent: number | null; aside?: boolean }[] } | undefined): number | null {
  if (!u || u.state !== 'ok') return null
  if (u.limitReached) return 0
  const used = u.windows.flatMap((w) => (w.aside || w.usedPercent === null ? [] : [w.usedPercent]))
  return used.length ? Math.max(0, Math.round(100 - Math.max(...used))) : null
}

/** 화면에 보일 AI 하나. problem이 있으면 고르지 못한다 */
export interface AiChoice {
  agent: Provider
  problem?: 'not-installed' | 'login-required'
}

/** 한도 때문에 답하지 못했다는 글인가 ("다른 AI로 이어가기" 단추를 보일 자리). 폰(mobile-ui.ts)도 이 식을 그대로 쓴다 */
export const LIMIT_TEXT = 'usage limit|rate.?limit|limit (?:reached|exceeded)|hit your (?:(?!(?:and|or|to|then|but) )[\\w-]+ ){0,3}limits?\\b|out of (?:extra )?(?:usage|credits)|quota|RESOURCE_EXHAUSTED|too many requests|\\b429\\b|한도(?:에|를|가)? ?(?:도달|초과|소진|다)'
const LIMIT = new RegExp(LIMIT_TEXT, 'i')
export const isLimitText = (text: string): boolean => LIMIT.test(text)

const SWITCHED = /^AI (?:변경됨|changed):/
/** "다른 AI로 이어가기" 단추를 붙일 자리: 마지막 말 뒤에 한도로 답하지 못한 줄. 그 뒤에 이미 바꿨으면 없다(-1). 폰 화면의 limitAt도 같은 규칙이다 */
export function limitAt(items: { kind: string; text?: string }[], failed: boolean): number {
  for (let i = items.length - 1; i >= 0; i--) {
    const { kind, text = '' } = items[i]
    if (kind === 'user' || (kind === 'notice' && SWITCHED.test(text))) return -1
    // 한도 안내를 답처럼 적어 보내는 CLI도 있다
    if ((kind === 'error' || (failed && kind === 'assistant' && text.length < 300)) && isLimitText(text)) return i
  }
  return -1
}

export type SwitchAgentResult = { ok: true; pending: boolean } | { ok: false; reason: string }
