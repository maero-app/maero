// 다른 맥에 맡긴 일: 두 맥이 주고받는 모양과 한도. 받는 쪽은 main/work-in.ts, 보내는 쪽은 main/work-out.ts
import type { ChatAgent, WorkerNotifyState } from './types'

/** 보내는 쪽이 부를 수 있는 것 전부. 승인, 파일, 터미널, 설정, 다른 대화는 없다 */
export const WORK_METHODS = ['start', 'send', 'sync', 'stop', 'close'] as const
export type WorkMethod = (typeof WORK_METHODS)[number]

export const MAX_WORK_TEXT = 20_000
export const MAX_WORK_REPORT = 20_000
/** 한 맥이 맡겨 동시에 도는 일 */
export const MAX_WORK_RUNNING = 4

export type WorkResult = 'done' | 'error' | 'interrupted'

/** 받는 맥이 알리는 일 하나 */
export interface WorkState {
  id: string
  /** 들어온 지시의 열쇠 (최근 것) */
  keys: string[]
  thread: string
  /** 맡긴 지시의 턴이 도는 중인가 */
  running: boolean
  /** 끝난 지시의 수. 오를 때마다 결과가 하나 생긴다 */
  turn: number
  status: WorkResult
  report: string
  endedAt: number
}

/** 보내는 맥의 화면에 보일 일 하나 */
export interface MacWork {
  /** 지휘자가 쓰는 worker_id */
  id: string
  /** 맡긴 지휘자 대화 (열려 있는 id) */
  root: string
  mac: string
  macName: string
  /** 상대 맥 대화의 열쇠. 시작을 확인하기 전에는 없다 */
  thread?: string
  title: string
  agent: ChatAgent
  /** checking: 연결이 끊겨 들어갔는지 아직 모른다 */
  state: 'checking' | 'running' | WorkResult
  notify?: WorkerNotifyState
}
