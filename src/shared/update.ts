import { REPO } from './identity'

/** 업데이트를 쓸 수 없는 까닭. dev=소스로 실행, unsigned=서명 없는 시험용 앱 */
export type UpdateOff = 'dev' | 'unsigned'
/**
 * 사용자가 직접 누른 일이 실패한 까닭 (조용한 확인의 실패는 보이지 않는다).
 * none=올라온 버전 없음, offline=연결 안 됨, tampered=받은 파일이 다름, signature=서명이 다름, readonly=옮길 수 없는 자리에서 실행 중
 */
export type UpdateError = 'offline' | 'none' | 'tampered' | 'signature' | 'readonly' | 'failed'
export type UpdatePhase = 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'installing'

export interface UpdateState {
  /** 지금 버전 */
  version: string
  off: UpdateOff | null
  phase: UpdatePhase
  /** 새 버전 */
  next?: string
  /** 내려받은 비율 (0~100) */
  percent?: number
  error?: UpdateError
}

/** 다시 시작을 누른 결과. working은 작업 중인 대화 수이고, 이때는 아무것도 하지 않았으니 사용자에게 다시 묻는다 */
export type UpdateRestart = { ok: true } | { ok: false; working?: number }

/** 버전마다 바뀐 내용을 적는 곳 */
export const releaseUrl = (version: string): string => `https://github.com/${REPO}/releases/tag/v${encodeURIComponent(version)}`
