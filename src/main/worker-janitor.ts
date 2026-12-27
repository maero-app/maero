import type { ChatInfo, ChatStatus } from '@shared/types'

/** 오케스트레이터당 동시에 일하는(실행 중) 작업자 한도 */
export const MAX_ACTIVE_WORKERS = 8
export const DEFAULT_GRACE_SEC = 120
const MIN_GRACE_SEC = 5
const SWEEP_MS = 10_000

/** 끝난 상태: 이 상태의 작업자만 닫을 수 있다. running은 닫지 않고, idle은 복원 직후처럼 이어갈 대화가 있을 때만(isFinished) 닫는다 */
export const isTerminal = (s: ChatStatus): boolean => s === 'done' || s === 'failed' || s === 'stopped'

/** 작업자 한도에 세는 작업자: 지금 실행 중인 것만 (끝난 작업자와 닫힌 작업자는 세지 않는다) */
export function activeWorkerCount(workers: { status: ChatStatus }[]): number {
  return workers.filter((w) => w.status === 'running').length
}

export function graceMs(sec: unknown): number {
  const n = typeof sec === 'number' && isFinite(sec) ? sec : DEFAULT_GRACE_SEC
  return Math.max(MIN_GRACE_SEC, n) * 1000
}

export interface JanitorDeps {
  now(): number
  settings(): { autoCloseWorkers: boolean; autoCloseGraceSec: number }
  /** 살아 있는 세션 전체 */
  list(): ChatInfo[]
  /** 도구 권한 요청이 사용자 응답을 기다리는 중인가 */
  hasPendingPermission(id: string): boolean
  /** 대기 큐에 쌓인 메시지 수 */
  queueLength(id: string): number
  /** 사용자가 지금 이 대화를 보고 있거나 입력창에 쓰던 글이 있는가 */
  inUse(id: string): boolean
  /** 끝난 작업자로 보는가 (생략하면 종료 상태만). 복원된 idle 등을 포함하려고 chat.ts의 isFinished를 넘긴다 */
  isFinished?(info: ChatInfo): boolean
  /** 닫는다 (기록은 세션 이력에 남긴다) */
  close(id: string): boolean
  /** 완료가 아직 지휘자에게 전달되지 않아 닫으면 안 되는가 (전달 전에 닫히면 보고가 탭에서 사라진다) */
  holdsClose?(id: string): boolean
  /** 점검 주기마다 부른다 (작업자 완료 전달의 안전장치 점검기가 이 타이머를 쓴다) */
  recheck?(): void
}

/**
 * 끝난 작업자 탭을 유예 시간 뒤 자동으로 닫는다.
 * 유예는 작업자가 끝난 시각(또는 wait_worker가 결과를 돌려준 시각 중 늦은 쪽)부터 센다.
 * 실행 중·대기·권한 요청 대기 작업자, 사용자가 보고 있거나 쓰던 글이 있는 탭은 닫지 않고 다음 점검으로 미룬다.
 */
export class WorkerJanitor {
  /** 작업자 chatId → 유예 시작 시각 (끝난 상태일 때만 있다) */
  private since = new Map<string, number>()
  private timer: NodeJS.Timeout | null = null

  constructor(private deps: JanitorDeps) {}

  /** 상태가 바뀔 때마다 부른다 */
  observe(info: ChatInfo): void {
    if (info.role !== 'worker') return
    if (!this.finished(info)) this.since.delete(info.id)
    else if (!this.since.has(info.id)) this.since.set(info.id, this.deps.now())
  }

  /** wait_worker가 결과를 지휘자에게 돌려줬다: 유예를 이 시점부터 다시 센다 */
  markDelivered(id: string): void {
    if (this.since.has(id)) this.since.set(id, this.deps.now())
  }

  private finished(w: ChatInfo): boolean {
    return this.deps.isFinished ? this.deps.isFinished(w) : isTerminal(w.status)
  }

  forget(id: string): void {
    this.since.delete(id)
  }

  /** 지금 닫아도 되는 작업자인가 (유예·사용 중 여부는 보지 않는다) */
  private closable(w: ChatInfo): boolean {
    return w.role === 'worker' && !!w.parentId && this.finished(w) && !this.deps.hasPendingPermission(w.id) && this.deps.queueLength(w.id) === 0 && !this.deps.holdsClose?.(w.id)
  }

  /** 한 번 점검해 닫은 작업자 id를 돌려준다 */
  sweep(): string[] {
    const set = this.deps.settings()
    const live = this.deps.list().filter((c) => c.role === 'worker')
    for (const w of live) this.observe(w) // 이미 끝나 있던 작업자도 이때부터 유예를 센다
    const alive = new Set(live.map((w) => w.id))
    for (const id of [...this.since.keys()]) if (!alive.has(id)) this.since.delete(id)
    if (!set.autoCloseWorkers) return []
    const wait = graceMs(set.autoCloseGraceSec)
    const closed: string[] = []
    for (const w of live) {
      const t = this.since.get(w.id)
      if (t === undefined || this.deps.now() - t < wait) continue
      if (!this.closable(w) || this.deps.inUse(w.id)) continue
      if (this.deps.close(w.id)) {
        this.since.delete(w.id)
        closed.push(w.id)
      }
    }
    return closed
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      this.sweep()
      try {
        this.deps.recheck?.()
      } catch (e) {
        console.error('[worker-notify]', (e as Error).message)
      }
    }, SWEEP_MS)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
