const REST_MS = 30 * 60_000
const SWEEP_MS = 30_000

export interface IdleReleaseDeps {
  now(): number
  /** 내릴 수 있는 프로세스가 떠 있는 대화 */
  live(): string[]
  /** 쓰는 중인가: 보는 화면, 도는 턴·작업자·백그라운드 작업, 승인 대기, 대기열, 음성 대화 */
  busy(id: string): boolean
  /** 지금은 아무것도 내리지 않는다 (맥에서 받아쓰는 중) */
  hold(): boolean
  /** 조건을 다시 보고 내린다. 이어 띄우기를 보장할 수 없으면 false */
  release(id: string): boolean
}

/**
 * 오래 쉬는 대화의 CLI 프로세스를 내린다. 대화는 그대로 열려 있고, 다음 메시지 때 같은 세션으로 이어 뜬다.
 * 쓰지 않는 채로 REST_MS가 이어져야 한다: 도중에 한 번이라도 쓰면 처음부터 다시 센다.
 */
export class IdleRelease {
  private since = new Map<string, number>()
  private timer: NodeJS.Timeout | null = null

  constructor(private d: IdleReleaseDeps) {}

  /** 점검 사이에 잠깐 쓰고 끝난 일도 놓치지 않게, 쓸 때마다 부른다 */
  touch(id: string): void {
    this.since.delete(id)
  }

  /** 한 번 점검해 내린 대화 id를 돌려준다 */
  sweep(): string[] {
    const live = this.d.live()
    for (const id of [...this.since.keys()]) if (!live.includes(id)) this.since.delete(id)
    const out: string[] = []
    for (const id of live) {
      if (this.d.busy(id)) {
        this.since.delete(id)
        continue
      }
      const now = this.d.now()
      const t = this.since.get(id) ?? now
      this.since.set(id, t)
      if (now - t < REST_MS || this.d.hold() || !this.d.release(id)) continue
      this.since.delete(id)
      out.push(id)
    }
    return out
  }

  start(): void {
    this.timer ??= setInterval(() => {
      try {
        this.sweep()
      } catch (e) {
        console.error('[idle-release]', (e as Error).message)
      }
    }, SWEEP_MS)
    this.timer.unref?.()
  }
}
