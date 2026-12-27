// 쓰는 계정은 AI마다 앱 전체에 하나다 (state.json의 active). 사용자가 화면에서 고른 기록이 AccountPick이고,
// 이미 있는 대화는 다음 메시지를 보낼 때 그 계정으로 옮겨진다 (ChatManager.applyAccount). 아래 ChatAccount는 Claude 대화마다 저장하는 옮긴 상태다.
// GPT·Gemini는 계정 사이에서 기록을 옮기는 길이 없어 AI 바꾸기처럼 인계 글로 이어 가고, 그 상태는 AiState(provider-switch.ts)에 있다.

/** 사용자가 고른 계정. 고를 때마다 id가 새로 생긴다 (옮기지 못한 대화가 같은 고르기에서 다시 시도하지 않게) */
export interface AccountPick {
  id: string
  /** 고른 계정 이름. 그 계정이 없어졌거나 믿을 수 없는 설정이면 빈 글이다: 아무 대화도 옮기지 않는다 */
  profile: string
}

export interface ChatAccount {
  /** 예전 기록: 대화마다 계정을 따로 바꾸던 때 직접 바꾼 대화다. 전체 계정을 고르기 전까지 새 작업자가 이 대화의 계정을 쓴다 */
  picked?: true
  /** 마지막으로 옮기기를 시도한 고르기(AccountPick.id). 성공이든 실패든 같은 고르기에서는 다시 시도하지 않는다 */
  pick?: string
  /** 지난 대화를 다른 계정에서 가져왔다: 이어갈 때 --allow-account-switch를 붙인다 */
  moved?: true
  /** 예전 기록: 이 대화에만 골라 둔, 아직 바뀌지 않은 계정. 전체 계정을 고르기 전까지만 따른다 */
  next?: string
  /** 바꾼 계정이 아직 답한 적이 없다: 이어가지 못하면 이 상태로 되돌린다 */
  back?: { profile: string; picked?: true; moved?: true; sessionId?: string }
}

const NAME = /^[A-Za-z0-9._-]{1,40}$/
const PICK = /^[A-Za-z0-9-]{1,64}$/
const name = (v: unknown): string | undefined => (typeof v === 'string' && NAME.test(v) ? v : undefined)
const flags = (o: Record<string, unknown>) => ({ ...(o.picked === true ? { picked: true as const } : {}), ...(o.moved === true ? { moved: true as const } : {}) })

/** 저장된 고르기. 모양이 틀리면 고른 적이 없는 것으로 본다 */
export function parsePick(v: unknown): AccountPick | undefined {
  const o = v as Record<string, unknown> | null | undefined
  if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !PICK.test(o.id)) return undefined
  return { id: o.id, profile: name(o.profile) ?? '' }
}

/** 저장된 값에서 알려진 칸만 남긴다. 남는 것이 없으면 undefined (예전 기록에는 칸이 없다) */
export function parseAccount(v: unknown): ChatAccount | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const b = (o.back && typeof o.back === 'object' ? o.back : {}) as Record<string, unknown>
  const next = name(o.next)
  const from = name(b.profile)
  const sid = typeof b.sessionId === 'string' && /^[\w-]{1,200}$/.test(b.sessionId) ? b.sessionId : undefined
  const a: ChatAccount = { ...flags(o), ...(typeof o.pick === 'string' && PICK.test(o.pick) ? { pick: o.pick } : {}), ...(next ? { next } : {}), ...(from ? { back: { profile: from, ...flags(b), ...(sid ? { sessionId: sid } : {}) } } : {}) }
  return Object.keys(a).length ? a : undefined
}

/**
 * 쓰는 계정이 아닌 곳에 남아, 메시지를 보내도 옮겨 가지 않는 열린 대화 (옮기지 못했거나 전체 계정을 고르기 전부터 다른 계정이던 것).
 * 지금 쓰는 계정을 다시 고르면 옮겨진다. 폰 설정(mobile-ui.ts acctLeft)도 같은 규칙이다
 */
export const accountLeft = <T extends { agent: string; profile: string; nextAccount?: string }>(chats: T[], agent: string, active: string): T[] =>
  chats.filter((c) => c.agent === agent && c.profile !== active && !c.nextAccount)

/** 고른 계정이 아직 바뀌지 않은 까닭. 바꿀 것이 없으면 null */
export function accountWait(i: { status: string; background?: unknown[]; nextAccount?: string }): 'turn' | 'background' | 'message' | null {
  return !i.nextAccount ? null : i.status === 'running' ? 'turn' : i.background?.length ? 'background' : 'message'
}

/** 계정 하나에 로그인한 사람. CLI의 공식 명령이 알려 준 것만 담는다 (main/account-names.ts). 저장하지 않는다 */
export interface AccountWho {
  /** unknown: CLI가 알려 주지 않거나 확인하지 못했다 */
  state: 'ok' | 'login-required' | 'unknown'
  /** 로그인한 계정 이름 (메일 주소). 폰에는 가려서 보낸다 */
  login?: string
  /** 요금제 (CLI가 준 글 그대로) */
  plan?: string
}
/** AI마다, 등록 이름마다 */
export type AccountNames = Record<'claude' | 'codex' | 'gemini', Record<string, AccountWho>>

const MAIL = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}$/
export const isMail = (v: unknown): v is string => typeof v === 'string' && MAIL.test(v)

/** 메일 주소를 가린다: minsu@example.com → mi***@example.com. 두 글자 이하면 한 글자만 남긴다. 메일 모양이 아니면 모두 가린다 */
export function maskLogin(login: string): string {
  const at = login.lastIndexOf('@')
  if (at < 1) return '***'
  return `${login.slice(0, at > 2 ? 2 : 1)}***${login.slice(at)}`
}

export const maskNames = (n: AccountNames): AccountNames =>
  Object.fromEntries(Object.entries(n).map(([a, l]) => [a, Object.fromEntries(Object.entries(l).map(([k, w]) => [k, w.login ? { ...w, login: maskLogin(w.login) } : w]))])) as AccountNames
