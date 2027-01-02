import { RULE_MARK } from './identity'

/**
 * 승인 모드와 승인 규칙 한 줄. 화면(맥·폰)과 main이 같이 쓴다. 저장은 src/main/approval-mode.ts.
 * 마에로 코드는 명령이나 내용을 보고 묻지 않는다: 꼭 승인받을 일은 이 한 줄로 에이전트에게 알린다.
 */
export const APPROVAL_MODES = ['bypass', 'auto', 'manual'] as const
/** bypass=권한 무시, auto=자동(기본), manual=수동. CLI의 권한 모드로 옮겨 쓴다 (src/main/agents) */
export type ApprovalMode = (typeof APPROVAL_MODES)[number]
/** 기록에 적는 이름 */
export const MODE_WORDS: Record<ApprovalMode, string> = { bypass: '권한 무시', auto: '자동', manual: '수동' }

/** 승인 규칙 한 줄에 적는 일. 처음 값은 모두 켜짐이고, 끄면 그 말이 빠질 뿐이다 */
export const ASK_WORDS = {
  pay: '결제·송금',
  password: '맥 암호 입력',
  send: '메일·메시지 발송과 게시',
  push: 'git push',
  delete: '완전 삭제'
} as const
export type AskToggle = keyof typeof ASK_WORDS
export const ASK_TOGGLES = Object.keys(ASK_WORDS) as AskToggle[]
export type AskToggles = Record<AskToggle, boolean>

export const allAsks = (): AskToggles => ({ pay: true, password: true, send: true, push: true, delete: true })
export const isApprovalMode = (v: unknown): v is ApprovalMode => APPROVAL_MODES.includes(v as ApprovalMode)
export const isAskToggle = (v: unknown): v is AskToggle => ASK_TOGGLES.includes(v as AskToggle)

export interface ApprovalModeState {
  /** 새 대화와 따로 고르지 않은 대화의 모드 */
  default: ApprovalMode
  asks: AskToggles
  /** 지금 열린 대화의 모드 (대화 id → 모드). 작업자는 지휘자의 모드다 */
  chats: Record<string, ApprovalMode>
}

const LEAD = '다음은 하기 직전에 request_user_approval로 승인받는다: '
const REST = '묻지 말고 진행한다.'
/** 맡은 일은 끝까지 한다 (2026-12-30 추가). 위 목록의 승인은 그대로 받는다. 체크를 모두 꺼도 붙는다 */
const FINISH =
  '사용자가 맡기거나 승인한 일은 끝까지 직접 한다. 그 과정에서 나오는 체크박스, 약관 동의, 로그인, 본인 인증, 저장된 정보 입력, 다음·확인 버튼은 이미 승인된 것이니 눌러도 되는지 묻거나 눌러 달라고 시키지 않는다. 멈추고 알리는 때는 금액·상대·범위가 승인한 것과 달라졌을 때, 또는 지문이나 저장되지 않은 값처럼 사용자만 할 수 있는 것이 필요할 때뿐이다.'
const OPEN = `[${RULE_MARK}] `
const CLOSE = ` [/${RULE_MARK}]`

/** 에이전트에게 알리는 승인 규칙 한 줄 */
export function approvalLine(asks: AskToggles = allAsks()): string {
  const on = ASK_TOGGLES.filter((k) => asks[k]).map((k) => ASK_WORDS[k])
  return `${on.length ? `${LEAD}${on.join(', ')}. 그 밖에는 ` : ''}${REST} ${FINISH}`
}

/** 우리가 만들 수 있는 표식과 똑같은 글만 맞는다 (폰 화면의 스크립트도 이 글자를 그대로 쓴다). FINISH가 없는 옛 대화의 표식도 알아본다 */
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const WORD = `(?:${Object.values(ASK_WORDS).map(esc).join('|')})`
const MARK = `${esc(OPEN)}(?:${esc(LEAD)}${WORD}(?:, ${WORD})*\\. 그 밖에는 )?${esc(REST)}(?: ${esc(FINISH)})?${esc(CLOSE)}`
/** 맨 앞에 붙은 표식, 또는 '/'로 시작하는 글의 맨 뒤에 붙은 표식 */
export const APPROVAL_HEAD = `^${MARK}\\n\\n`
export const APPROVAL_TAIL = `^(\\/[\\s\\S]*?)\\n\\n${MARK}$`

/** 에이전트에게 가는 글에 한 줄을 붙인다. 슬래시 명령은 맨 앞 글자로 알아보므로 뒤에 붙인다 */
export function withApprovalLine(text: string, line: string): string {
  const mark = OPEN + line + CLOSE
  return text.startsWith('/') ? `${text}\n\n${mark}` : `${mark}\n\n${text}`
}

/** 우리가 붙인 한 줄만 한 번 뗀다. 사용자가 쓴 비슷한 글은 그대로 둔다 */
export function stripApprovalLine(text: string): string {
  const head = text.replace(new RegExp(APPROVAL_HEAD), '')
  return head !== text ? head : text.replace(new RegExp(APPROVAL_TAIL), '$1')
}

/** 둘 가운데 더 조심스러운 모드 (APPROVAL_MODES의 뒤쪽) */
export const lowerMode = (a: ApprovalMode, b: ApprovalMode): ApprovalMode => (APPROVAL_MODES.indexOf(a) > APPROVAL_MODES.indexOf(b) ? a : b)
/** 마에로를 조작한 AI가 보낸 글의 표시 (ChatInfo.said). 보낸 대화의 모드를 함께 적어, 받은 대화가 그보다 높게 돌지 않게 한다 */
export const aiSaid = (mode: ApprovalMode): string => `ai:${mode}`
export const aiSaidMode = (v: unknown): ApprovalMode | null => (typeof v === 'string' && v.startsWith('ai:') && isApprovalMode(v.slice(3)) ? (v.slice(3) as ApprovalMode) : null)

/** 다른 맥이 맡기거나 연 대화는 "권한 무시"로 돌지 않는다. 기본 모드나 그 대화의 모드가 무엇이든 같다 */
export const cappedMode = (mode: ApprovalMode, capped: boolean): ApprovalMode => (capped && mode === 'bypass' ? 'auto' : mode)
