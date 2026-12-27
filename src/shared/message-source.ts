// 사용자 말풍선 자리에 오는 "사용자가 직접 쓰지 않은" 메시지의 출처 판별과 화면 표시 글.
// 판별은 user 이벤트의 source 메타데이터가 기준이고, 메타데이터가 없는 옛 기록만 접두 문자열로 보조 판별한다.
// 모델 입력은 바뀌지 않는다: 여기는 화면(데스크톱·폰 채팅, 목록 제목·미리보기) 표시만 정한다.
// 폰(remote/msgsource-client.ts)은 이 파일의 ES5 거울을 쓰고, tests/unit/hide-autodelivery.test.ts가 두 구현을 비교한다.
import { stripApprovalLine } from './approval-mode'
import type { MessageSource } from './types'

/** 작업자·서브에이전트 완료 자동 전달(worker-notify.ts composeMessage)의 첫 줄 */
export const AUTO_DELIVERY_HEAD = '[마에로 자동 전달]'
/** 음성 대화 전달의 첫 줄. 지금은 음성 대화가 없어 만드는 곳이 없고, 다시 넣을 때 쓸 자리다 */
export const VOICE_HANDOFF_HEAD = '[음성 대화 전달]'
/** 자동 깨움이 꺼져 있을 때 완료 알림을 사용자 메시지 앞에 붙이는 경계 (worker-notify.ts takeForUserMessage) */
const CARRIED_MARK = '\n\n[사용자 메시지]\n'
const RULES_BLOCK = /^\[절대 규칙 — 반드시 지킬 것\]\n[\s\S]*?\n\[\/절대 규칙\]\n\n/
const VOICE_ASR = /^사용자 원문\([^)\n]*\):\s*"(.*)"\s*$/m

const isSource = (v: unknown): v is MessageSource => v === 'auto-delivery' || v === 'voice-handoff'

/** 출처. 메타데이터가 있으면 그것, 없으면(옛 기록) 접두 문자열로 판별한다. 사용자가 직접 쓴 글이면 undefined */
export function messageSource(m: { text: string; source?: unknown }): MessageSource | undefined {
  if (isSource(m.source)) return m.source
  const t = stripApprovalLine(m.text).replace(RULES_BLOCK, '').trimStart()
  // 완료 알림이 사용자 메시지 앞에 붙은 경우는 사용자 글이다 (화면 글은 userCopyText처럼 뒤쪽만 보인다)
  if (t.startsWith(AUTO_DELIVERY_HEAD)) return t.includes(CARRIED_MARK) ? undefined : 'auto-delivery'
  if (t.startsWith(VOICE_HANDOFF_HEAD)) return 'voice-handoff'
  return undefined
}

/** 음성 대화 전달 글에서 사용자 원문(ASR) 한 줄을 꺼낸다. 없으면 null */
export function voiceAsr(text: string): string | null {
  const m = VOICE_ASR.exec(text)
  return m ? m[1] : null
}

/** 사용자 말풍선에 보일 글. 자동 전달이면 null(말풍선 없음), 음성 전달이면 원문 문장만 */
export function userDisplayText(m: { text: string; source?: unknown }): string | null {
  const src = messageSource(m)
  if (src === 'auto-delivery') return null
  if (src === 'voice-handoff') return voiceAsr(m.text) ?? m.text
  return m.text
}

/** 자동 전달 글의 완료 건수 (작업자·서브에이전트별) */
export function autoDeliveryCounts(text: string): { workers: number; subagents: number; total: number } {
  const workers = (text.match(/^\[작업자 완료\]/gm) ?? []).length
  const subagents = (text.match(/^\[서브에이전트 완료\]/gm) ?? []).length
  const head = /끝난 작업 (\d+)건/.exec(text)
  return { workers, subagents, total: workers + subagents || (head ? Number(head[1]) : 0) }
}

const pad = (n: number): string => (n < 10 ? '0' : '') + n

/** 접힌 시스템 줄 글: "작업자 2건 완료 · 22:15" (at이 없으면 시각을 뺀다) */
export function autoDeliveryLabel(text: string, at?: number): string {
  const c = autoDeliveryCounts(text)
  const parts: string[] = []
  if (c.workers) parts.push(`작업자 ${c.workers}건`)
  if (c.subagents) parts.push(`서브에이전트 ${c.subagents}건`)
  const head = parts.length ? parts.join(' · ') + ' 완료' : c.total ? `작업 ${c.total}건 완료` : '작업 완료 전달'
  if (!at) return head
  const d = new Date(at)
  return `${head} · ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** CLI 기록에서 가져온 사용자 글(백필): 출처를 붙이고, 음성 전달은 원문 문장만, 앞에 붙은 완료 알림은 떼어 낸다 */
export function importedUserMessage(text: string): { text: string; source?: MessageSource } {
  const src = messageSource({ text })
  if (src === 'voice-handoff') return { text: voiceAsr(text) ?? text, source: src }
  if (src === 'auto-delivery') return { text, source: src }
  const c = text.startsWith(AUTO_DELIVERY_HEAD) ? text.indexOf(CARRIED_MARK) : -1
  return { text: c >= 0 ? text.slice(c + CARRIED_MARK.length).trim() || text : text }
}
