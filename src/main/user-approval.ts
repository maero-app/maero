import type { UserApprovalInfo, UserApprovalKind } from '@shared/types'

/**
 * 에이전트가 되돌릴 수 없는 일을 하기 직전에 부르는 승인 (request_user_approval 도구).
 * 무엇을 물을지는 지침 한 줄(shared/approval-mode.ts)이 정하고, 코드는 부른 것만 카드로 띄워 답을 돌려준다.
 * 요청·승인·거부 기록은 비밀값 없이 approvals.jsonl에 남긴다.
 */

export const APPROVAL_KINDS: readonly UserApprovalKind[] = ['payment', 'send', 'delete', 'publish', 'other']
export const DEFAULT_APPROVAL_TIMEOUT_MS = 5 * 60_000
const MAX_ITEMS = 10

/** 잠금화면 알림·카드 제목 앞말 */
export const KIND_HEADLINE: Record<UserApprovalKind, string> = {
  payment: '결제 승인 요청',
  send: '전송 승인 요청',
  delete: '삭제 승인 요청',
  publish: '게시 승인 요청',
  other: '승인 요청'
}

/** 비밀값처럼 보이는 항목 이름: 값을 통째로 가린다 */
const SECRET_LABEL = /비밀\s*번호|암호|password|passcode|\bpin\b|cvc|cvv|보안\s*코드|인증\s*번호|otp|token|토큰/i

/** 숫자 9자리 이상(공백·하이픈 포함) 덩어리는 카드·계좌 번호로 보고 끝 4자리만 남긴다. 금액(쉼표 구분)은 건드리지 않는다 */
export function maskDigits(s: string): string {
  return s.replace(/\d[\d -]{7,}\d/g, (m) => {
    const d = m.replace(/\D/g, '')
    return d.length >= 9 ? `****${d.slice(-4)}` : m
  })
}

function clean(v: unknown, max: number): string {
  const t = maskDigits(String(v ?? '').replace(/\s+/g, ' ').trim())
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

/** 금액 표시: KRW는 "12,000원", 나머지는 "12.5 USD" */
export function formatAmount(a: { value: number; currency: string } | undefined): string {
  if (!a) return ''
  const cur = a.currency.toUpperCase()
  const n = a.value.toLocaleString('ko-KR', { maximumFractionDigits: 2 })
  return cur === 'KRW' || cur === '원' ? `${n}원` : `${n} ${cur}`
}

/** 도구 인자를 검사해 카드에 실을 내용으로 바꾼다. 잘못된 인자는 오류 */
export function parseApprovalArgs(p: Record<string, unknown>): UserApprovalInfo {
  const kind = APPROVAL_KINDS.includes(p.kind as UserApprovalKind) ? (p.kind as UserApprovalKind) : null
  if (!kind) throw new Error(`kind는 ${APPROVAL_KINDS.join('|')} 중 하나여야 합니다`)
  const title = clean(p.title, 80)
  if (!title) throw new Error('title이 비어 있습니다')
  const raw = Array.isArray(p.items) ? p.items : []
  if (raw.length > MAX_ITEMS) throw new Error(`items는 ${MAX_ITEMS}개까지입니다`)
  const items = raw
    .map((it) => {
      const o = (it ?? {}) as Record<string, unknown>
      const label = clean(o.label, 40)
      return { label, value: SECRET_LABEL.test(label) ? '[숨김]' : clean(o.value, 120) }
    })
    .filter((it) => it.label || it.value)
  let amount: UserApprovalInfo['amount']
  if (p.amount != null) {
    const a = p.amount as Record<string, unknown>
    const value = typeof a.value === 'number' ? a.value : Number(String(a.value ?? '').replace(/,/g, ''))
    const currency = clean(a.currency, 8).toUpperCase()
    if (!Number.isFinite(value) || value < 0 || !currency) throw new Error('amount는 { value: 숫자, currency: "KRW" 같은 통화 } 형식이어야 합니다')
    amount = { value, currency }
  }
  const detail = p.detail != null ? clean(p.detail, 300) : ''
  return { kind, title, items, ...(amount ? { amount } : {}), ...(detail ? { detail } : {}) }
}

/** 잠금화면 알림 문구 ("결제 승인 요청: 쿠팡 주문 12,000원"). 카드 번호 등은 parseApprovalArgs가 이미 가렸다 */
export function approvalHeadline(a: UserApprovalInfo): string {
  const amt = formatAmount(a.amount)
  return `${KIND_HEADLINE[a.kind]}: ${a.title}${amt ? ' ' + amt : ''}`
}

export interface ApprovalDeps {
  now?: () => number
  /** 승인 카드를 띄우고 응답을 기다린다 (PermissionBroker.askUser) */
  ask(caller: { id: string; title: string }, req: { summary: string; approval: UserApprovalInfo }, timeoutMs: number): Promise<{ allow: boolean; message?: string; channel?: 'desktop' | 'phone'; timedOut?: boolean }>
  log?(rec: Record<string, unknown>): void
}

export class UserApprovals {
  constructor(private d: ApprovalDeps) {}

  private log(rec: Record<string, unknown>): void {
    try {
      this.d.log?.({ ts: new Date((this.d.now ?? Date.now)()).toISOString(), ...rec })
    } catch {
      /* 기록 실패가 승인 흐름을 막지 않는다 */
    }
  }

  /** 승인 카드를 띄우고 사용자의 답(또는 시간 초과 = 거부)을 돌려준다 */
  async request(caller: { id: string; title: string }, p: Record<string, unknown>): Promise<{ approved: boolean; message: string }> {
    const a = parseApprovalArgs(p)
    const timeoutMs = typeof p.timeout_sec === 'number' && p.timeout_sec > 0 ? Math.min(Math.max(p.timeout_sec, 30), 600) * 1000 : DEFAULT_APPROVAL_TIMEOUT_MS
    const base = { chat: caller.id, actor: caller.title, kind: a.kind, title: a.title, amount: formatAmount(a.amount) || undefined, items: a.items.length }
    this.log({ event: 'request', ...base })
    const r = await this.d.ask(caller, { summary: approvalHeadline(a), approval: a }, timeoutMs)
    this.log({ event: r.allow ? 'approve' : r.timedOut ? 'timeout' : 'deny', ...base, channel: r.channel })
    return r.allow
      ? { approved: true, message: '승인됨. 카드에 적은 그 동작만 한 번 하세요' }
      : { approved: false, message: `${r.message ?? '사용자가 거부했습니다'}. 그 동작을 하지 말고 사용자에게 알리세요. 같은 요청을 반복하지 않습니다` }
  }
}
