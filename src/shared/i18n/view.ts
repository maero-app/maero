import type { AgentUsage, ChatEvent, PermHistoryEntry, PermissionRequest, UserApprovalInfo } from '../types'
import { LOCALE } from './core'
import type { Lang } from './core'
import { wire } from './wire'

/**
 * 메인이 만든 값을 화면에 보이기 직전에 고른 언어로 옮긴다 (PC 렌더러와 폰 서버가 같이 쓴다).
 *
 * 카드에는 코드가 만든 글과 남이 쓴 글(명령, 경로, 화면의 버튼 이름, 메일 본문, 에이전트의 이유)이 섞여 있다.
 * 여기서는 코드가 만든 칸만 옮긴다. 남이 쓴 글을 옮기면 사용자가 다른 내용을 보고 승인하게 된다.
 * 판정은 모두 메인이 원문으로 한다. 원문 객체는 고치지 않고 새 객체를 돌려준다.
 */

const UNKNOWN = '알 수 없음'

/** 금액: 한국어 "12,000원", 영어 "₩12,000", 그 밖의 통화 "12.5 USD" (한국어 형식은 main의 formatAmount와 같다) */
export function money(lang: Lang, a: UserApprovalInfo['amount']): string {
  if (!a) return ''
  const cur = a.currency.toUpperCase()
  const n = a.value.toLocaleString(LOCALE[lang], { maximumFractionDigits: 2 })
  return cur === 'KRW' || cur === '원' ? (lang === 'ko' ? `${n}원` : `₩${n}`) : `${n} ${cur}`
}

/** "결제 승인 요청: 쿠팡 주문 12,000원": 앞의 종류와 끝의 원화만 코드가 붙인 글이다 */
export function approvalLine(lang: Lang, s: string): string {
  if (lang === 'ko') return s
  const i = s.indexOf(': ')
  const head = i > 0 ? wire(lang, s.slice(0, i)) : ''
  if (!head || head === s.slice(0, i)) return wire(lang, s)
  const rest = s.slice(i + 2)
  const all = wire(lang, rest)
  return `${head}: ${all !== rest ? all : rest.replace(/ ([\d,.]+)원$/, ' ₩$1')}`
}

/** 승인 카드 하나. 에이전트가 적은 제목·항목은 그대로 둔다. masked: 앱 잠금 때문에 대화 제목을 '작업자' 같은 말로 바꿔 둔 요청 */
export function localizeRequest<T extends PermissionRequest>(lang: Lang, r: T, masked = false): T {
  if (lang === 'ko') return r
  return {
    ...r,
    ...(masked ? { chatTitle: wire(lang, r.chatTitle) } : {}),
    ...(r.approval ? { summary: approvalLine(lang, r.summary) } : {}),
    ...(r.headline ? { headline: wire(lang, r.headline) } : {})
  }
}

/** 승인 내역 한 건 (예전에 저장된 기록도 한국어 원문이라 그대로 읽힌다) */
export function localizeHistory(lang: Lang, e: PermHistoryEntry): PermHistoryEntry {
  if (lang === 'ko' || e.kind === 'tool') return e
  const w = (s: string) => wire(lang, s)
  const p = { app: e.app && w(e.app), pane: e.pane === UNKNOWN ? w(UNKNOWN) : e.pane, action: e.action && w(e.action) }
  const target =
    e.kind === 'approval' ? approvalLine(lang, e.target)
    : e.kind === 'auth' ? (e.targetApp ? `${e.targetApp} · ` : '') + (p.action ?? '')
    : e.kind === 'mode' || e.kind === 'rules' ? w(e.target)
    : [p.app, p.pane, p.action].filter(Boolean).join(' · ')
  return { ...e, target, ...(p.app ? { app: p.app } : {}), ...(p.pane ? { pane: p.pane } : {}), ...(p.action ? { action: p.action } : {}), ...(e.element === UNKNOWN ? { element: w(UNKNOWN) } : {}) }
}

/** 채팅 속 안내와 오류. 사용자와 에이전트의 글은 그대로 둔다 */
export function localizeEvent(lang: Lang, ev: ChatEvent): ChatEvent {
  if (lang === 'ko') return ev
  if (ev.type === 'notice') return { ...ev, text: wire(lang, ev.text) }
  if (ev.type === 'error') return { ...ev, message: wire(lang, ev.message) }
  return ev
}

const labels = (lang: Lang, l: AgentUsage['windows']) => l.map((x) => ({ ...x, label: wire(lang, x.label) }))
export const localizeUsage = <T extends AgentUsage>(lang: Lang, u: T): T =>
  lang === 'ko' ? u : { ...u, ...(u.note ? { note: wire(lang, u.note) } : {}), windows: labels(lang, u.windows), ...(u.expired ? { expired: labels(lang, u.expired) } : {}), ...(u.others ? { others: u.others.map((o) => ({ ...o, windows: labels(lang, o.windows), ...(o.expired ? { expired: labels(lang, o.expired) } : {}) })) } : {}) }

/** 값 안의 label 글자만 옮긴다 (모델 목록처럼 코드가 만든 선택지) */
export function localizeLabels<T>(lang: Lang, v: T): T {
  if (lang === 'ko' || !v || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map((x) => localizeLabels(lang, x)) as T
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, (k === 'label' || k === 'note' || k === 'hint') && typeof x === 'string' ? wire(lang, x) : localizeLabels(lang, x)])) as T
}

/** 코드가 붙인 기본 제목만 옮긴다. 사용자나 첫 메시지로 정해진 제목은 그대로 둔다 */
const DEFAULT_TITLES = new Set(['오케스트레이터', '(제목 없음)', '맡은 일'])
export const localizeTitle = (lang: Lang, t: string): string => (lang !== 'ko' && DEFAULT_TITLES.has(t) ? wire(lang, t) : t)
/** 대화·기록 하나 또는 목록의 제목 */
export function localizeTitles<T>(lang: Lang, v: T): T {
  if (lang === 'ko' || !v || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map((x) => localizeTitles(lang, x)) as T
  const o = v as { title?: unknown; info?: unknown }
  if (o.info) return { ...v, info: localizeTitles(lang, o.info) }
  return typeof o.title === 'string' && DEFAULT_TITLES.has(o.title) ? { ...v, title: wire(lang, o.title) } : v
}
