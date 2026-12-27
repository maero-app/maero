/** 첫 실행 화면(언어 → 준비 확인 → 사용법)의 값. 화면과 main이 같이 쓴다 */
export const FIRST_RUN_STEPS = ['language', 'check', 'guide'] as const
export type FirstRunStep = (typeof FIRST_RUN_STEPS)[number]
export const isFirstRunStep = (v: unknown): v is FirstRunStep => FIRST_RUN_STEPS.includes(v as FirstRunStep)

/** 저장하는 값. doneAt이 있으면 끝났다(건너뛰기도 끝). 값이 아예 없으면 이 화면이 생기기 전부터 쓰던 사용자다 */
export interface FirstRunState {
  step: FirstRunStep
  doneAt?: string
}
export function parseFirstRun(v: unknown): FirstRunState | undefined {
  const f = v as Partial<FirstRunState> | null | undefined
  if (!f || typeof f !== 'object' || !isFirstRunStep(f.step)) return undefined
  return typeof f.doneAt === 'string' ? { step: f.step, doneAt: f.doneAt } : { step: f.step }
}

/** 사용법 카드의 판. 카드가 바뀌면 올린다. 본 판을 저장만 하고, 바뀌었다고 저절로 다시 띄우지 않는다 */
export const GUIDE_VERSION = 2

export const SETUP_TOOLS = ['claude', 'codex', 'gemini'] as const
export type SetupTool = (typeof SETUP_TOOLS)[number]
export const isSetupTool = (v: unknown): v is SetupTool => SETUP_TOOLS.includes(v as SetupTool)
/** 없어도 되는 도구와 설치 여부 */
export const OPTIONAL_TOOLS = ['ego', 'whisper', 'ffmpeg'] as const
export type OptionalTool = (typeof OPTIONAL_TOOLS)[number]
export type OptionalState = Record<OptionalTool, boolean>
/** none 설치 안 됨, ok 로그인됨, login 로그인 필요, unknown 설치됐지만 로그인 확인 못 함 */
export type SetupState = 'none' | 'ok' | 'login' | 'unknown'

/** 화면의 줄 상태: 확인 중과 로그인 기다리는 중은 화면만 안다 */
export type SetupRow = SetupState | 'checking' | 'waiting'
export type SetupSummary = 'checking' | 'ready' | 'some' | 'unknown' | 'login' | 'none'
export function summarize(rows: SetupRow[]): SetupSummary {
  const ok = rows.filter((r) => r === 'ok').length
  if (ok === rows.length) return 'ready'
  if (ok) return 'some'
  if (rows.includes('checking')) return 'checking'
  if (rows.includes('unknown')) return 'unknown'
  return rows.includes('login') || rows.includes('waiting') ? 'login' : 'none'
}
/** 지금 바로 채팅을 시작할 수 있나. 아니어도 넘어갈 수는 있다([나중에 하기]) */
export const canStart = (s: SetupSummary): boolean => s === 'ready' || s === 'some' || s === 'unknown'
