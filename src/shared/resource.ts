import type { AcpAgentId } from './acp-agents'

// types.ts가 이 파일을 쓰므로 대화 정보는 같은 뜻의 말단 타입을 쓴다
type ChatAgent = 'claude' | 'codex' | 'gemini' | AcpAgentId

/** 맥 자원 보기: 맥 창과 폰이 같은 값을 받는다. 모르는 값은 null이고 화면은 "확인 불가"로 보인다. %는 모두 전체 코어가 100이다 */
export type MemPressure = 'normal' | 'warn' | 'critical'
export type ResourceLevel = 'ok' | 'warn' | 'danger'

export interface ResourceUse {
  cpu: number | null
  /** 바이트 */
  mem: number | null
}

/** 추이 한 점: CPU %, 쓴 메모리 % */
export interface ResourcePoint {
  at: number
  cpu: number | null
  mem: number | null
}

export interface ResourceChat extends ResourceUse {
  id: string
  title: string
  agent: ChatAgent
  role: 'chat' | 'orchestrator' | 'worker'
  status: 'idle' | 'running' | 'done' | 'failed' | 'stopped'
  /** 작업자면 지휘자 대화의 제목 */
  parentTitle?: string
}

/** 마에로가 쓰는 것 가운데 대화가 아닌 것 */
export const RESOURCE_PARTS = ['app', 'browser', 'voice', 'terminal', 'computer'] as const
export type ResourcePartKind = (typeof RESOURCE_PARTS)[number]

export interface ResourceDetail {
  /** CPU는 두 번 재야 나온다: 첫 측정 뒤 잠깐 true */
  measuring: boolean
  /** 마에로 몫의 합 */
  maero: ResourceUse
  chats: ResourceChat[]
  parts: (ResourceUse & { kind: ResourcePartKind })[]
  /** 그 밖의 앱: 이름만 */
  others: (ResourceUse & { name: string })[]
}

export interface ResourceSnapshot {
  at: number
  /** 첫 CPU 측정을 기다리는 중 */
  measuring: boolean
  cpu: number | null
  mem: { used: number | null; total: number; pressure: MemPressure | null }
  swap: { used: number; total: number } | null
  disk: { free: number; total: number } | null
  level: { cpu: ResourceLevel; mem: ResourceLevel; disk: ResourceLevel }
  points: ResourcePoint[]
  /** 자세한 칸을 보는 동안만 잰다. null이면 확인 불가 */
  detail: ResourceDetail | null
}

/** 맥 창이 보는 정도: 안 보임, 상태 줄만, 자세한 칸 */
export type ResourceWatch = 'off' | 'bar' | 'open'
export const isResourceWatch = (v: unknown): v is ResourceWatch => v === 'off' || v === 'bar' || v === 'open'

const unit = (n: number, k: number): string => {
  const g = n / k ** 3
  if (g >= 1) return `${g >= 100 ? Math.round(g) : g.toFixed(1)}GB`
  return `${Math.round(n / k ** 2)}MB`
}
/** 메모리는 활성 상태 보기처럼 1024, 디스크는 Finder처럼 1000 단위 */
export const formatMem = (n: number): string => unit(n, 1024)
export const formatDisk = (n: number): string => unit(n, 1000)
export const formatCpu = (n: number): string => (n > 0 && n < 0.1 ? '<0.1%' : n < 9.95 ? `${+n.toFixed(1)}%` : `${Math.round(n)}%`)
