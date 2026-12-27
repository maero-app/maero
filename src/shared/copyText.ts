// 채팅 메시지 "복사" 버튼이 클립보드에 넣을 글. 렌더러(ChatPane)와 폰(remote/copy-client.ts의 ES5 거울)이 같은 기준을 쓴다.
// 사용자 메시지는 화면에 보인 글만 남긴다: 앞에 붙는 승인 규칙 한 줄·완료 알림·절대 규칙 블록, 뒤에 붙는 이미지 생성 지시문은 뺀다.
// (지금 화면의 user 이벤트는 이미 사용자가 쓴 글이지만, 예전 기록이나 다른 경로로 원문이 섞여도 같은 결과가 나오게 한다)

import { stripApprovalLine } from './approval-mode'

const RULES_BLOCK = /^\[절대 규칙 — 반드시 지킬 것\]\n[\s\S]*?\n\[\/절대 규칙\]\n\n/
const CARRIED_MARK = '\n\n[사용자 메시지]\n'
const IMAGE_GEN_TAIL = /\n\n\[이미지 생성 요청\]\n[\s\S]*?\n\[\/이미지 생성 요청\]$/

/** 사용자 메시지 원문에서 내부 접두어·접미어를 걷어 낸다 */
export function userCopyText(text: string): string {
  let t = stripApprovalLine(text)
  const carried = t.indexOf(CARRIED_MARK)
  if (carried >= 0) t = t.slice(carried + CARRIED_MARK.length)
  t = t.replace(RULES_BLOCK, '').replace(IMAGE_GEN_TAIL, '')
  return t.replace(/\s+$/, '')
}

/** 메시지 항목 하나의 복사 글. 사용자는 보인 글, 에이전트는 마크다운 원문 그대로(끝 공백만 정리) */
export function messageCopyText(item: { kind: string; text?: string }): string {
  const text = item.text ?? ''
  if (item.kind === 'user') return userCopyText(text)
  if (item.kind === 'assistant') return text.replace(/\s+$/, '')
  return ''
}
