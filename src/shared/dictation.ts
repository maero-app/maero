/** 받아쓰기 엔진 목록 (설정 화면에 이 순서로 보인다). whisper가 기본이다 */
export const DICTATION_ENGINES = ['whisper', 'koasr', 'tinyasr', 'apple'] as const
export type DictationEngine = (typeof DICTATION_ENGINES)[number]
export const isDictationEngine = (v: unknown): v is DictationEngine => DICTATION_ENGINES.includes(v as DictationEngine)

/** 글 안에 쓰는 이름 (번역하지 않는 상표) */
export const DICTATION_NAME: Record<DictationEngine, string> = { whisper: 'Whisper', koasr: 'KoASR-Nano', tinyasr: 'TinyASR', apple: 'Apple' }

/** 설정 화면이 보는 엔진 하나의 상태 */
export interface DictationEngineView {
  engine: DictationEngine
  /** missing: 실행 프로그램이 없다, absent: 모델을 받아야 한다 */
  state: 'missing' | 'absent' | 'downloading' | 'checking' | 'ready'
  /** 받은 바이트와 전체 바이트. 전체가 0이면 앱이 받는 것이 없다 (Apple은 macOS가 관리한다) */
  received: number
  total: number
  /** 마지막 내려받기나 지우기가 실패한 까닭 (취소는 넣지 않는다) */
  error?: string
}
