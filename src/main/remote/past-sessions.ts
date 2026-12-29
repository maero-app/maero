import { basename } from 'node:path'
import type { ChatAgent, HistoryRestoreResult, SessionSummary } from '@shared/types'

/** 폰 세션 탭 "지난 오케스트레이션" 한 줄. 표시에 필요한 값만 담는다 (폴더·CLI 세션 id·규칙 없음) */
export interface PhonePastSession {
  id: string
  title: string
  agent: ChatAgent
  /** 계정 프로필 이름 */
  profile: string
  projectId?: string
  /** 직접 정한 소속이다 */
  placed?: true
  favorite?: true
  updatedAt: number
  workerCount: number
  lastMessage: string
  lastMessageRole: 'assistant' | 'user'
  restorable: boolean
  /** 다시 열 수 없는 이유 (경로는 마지막 폴더 이름만) */
  problem?: string
}

/** 이유·안내 문구 속 절대 경로를 마지막 이름만 남긴다 (맥의 전체 경로를 폰에 보내지 않는다) */
export function hidePaths(text: string): string {
  return text
    .replace(/(작업 폴더가 없습니다: )([~/][^\n]*)/g, (_m, head: string, p: string) => head + (basename(p) || '(알 수 없음)'))
    .replace(/(^|[\s"'`(:=])(~?\/[^\s"'`)]+)/g, (_m, pre: string, p: string) => pre + (basename(p) || '(경로)'))
}

/** 이력 요약 → 폰 목록: 지금 열려 있는 기록은 빼고 최근 활동 순으로 */
export function pastSessions(list: SessionSummary[]): PhonePastSession[] {
  return list
    .filter((s) => !s.openChatId)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((s) => ({
      id: s.id,
      title: s.title,
      agent: s.agent,
      profile: s.profile,
      ...(s.projectId ? { projectId: s.projectId } : {}),
      ...(s.placed ? { placed: true as const } : {}),
      ...(s.pinned ? { favorite: true as const } : {}),
      updatedAt: s.updatedAt,
      workerCount: s.workerCount,
      lastMessage: s.lastMessage,
      lastMessageRole: s.lastMessageRole,
      restorable: s.restorable,
      ...(s.problem ? { problem: hidePaths(s.problem) } : {})
    }))
}

/** 다시 열기 결과 → 폰 응답: 열린 대화 id만 준다 (세션 정보는 chat:info 이벤트로 이미 간다) */
export function pastOpened(r: Extract<HistoryRestoreResult, { ok: true }>): { chatId: string; alreadyOpen: boolean; warnings: string[] } {
  return { chatId: r.main.id, alreadyOpen: r.alreadyOpen, warnings: r.warnings.map(hidePaths) }
}
