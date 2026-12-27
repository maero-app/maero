/** 폰에서 저장할 수 있는 절대 규칙의 길이 (한 통신 묶음 512KB 안에 들어가는 크기) */
export const RULES_MAX = 100_000

/** 폰이 보고 고치는 규칙 하나. target은 null(글로벌)이나 등록된 프로젝트 id이고, 경로는 폰에 보내지 않는다 */
export type RulesTarget = string | null
export interface RulesDoc {
  text: string
  /** 파일 내용의 sha256. 저장할 때 돌려보내 그사이 바뀌었는지 본다 */
  version: string
  /** 메시지마다 규칙 붙이기가 켜져 있는가 (열린 대화에도 다음 메시지부터 전해진다) */
  everyMessage: boolean
  /** 맥 설정 화면이 지금 보이는 프로젝트의 id. 등록되지 않은 폴더면 null */
  project: string | null
}
/** ok가 false면 읽은 뒤 다른 쪽에서 바뀌어 저장하지 않았다. 어느 쪽이든 지금 저장돼 있는 글을 함께 준다 */
export type RulesSaved<T> = { ok: boolean } & T

export const isRulesVersion = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)

/** 폰이 보낸 글: 제어 문자(줄바꿈·탭 제외)를 지우고 줄바꿈을 \n으로 통일한다. 글이 아니거나 너무 길면 null */
export function parseRulesText(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > RULES_MAX) return null
  return v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
}
