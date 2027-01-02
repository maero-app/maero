import { execFileSync } from 'node:child_process'

/**
 * 앱 종료 순서 (electron 비의존).
 *
 * will-quit에서 preventDefault로 종료를 미루고 정리한 뒤 app.quit()을 다시 부르는데, 정리가 바로 끝나면 그 호출이
 * will-quit 콜백 직후의 마이크로태스크에서 돌아 Electron이 아직 "종료 중"으로 표시된 상태라 무시되고, 앱이 창 없이 영원히 남았다
 * (Dock·단축키로 activate가 오면 창까지 다시 생겼다). 그래서 다시 부르는 quit은 반드시 setImmediate로 미룬다.
 * 그래도 안 끝나면 limitMs 뒤에 저장을 마치고 강제로 끝낸다.
 */
export const QUIT_LIMIT_MS = 8000
const WAIT_LIMIT_MS = 3000

export interface QuitDeps {
  /** 동기 정리 (저장 포함). 하나가 예외를 던져도 나머지는 돈다 */
  steps: [name: string, run: () => unknown][]
  /** 기다릴 비동기 정리. steps보다 먼저 만들어지고, 각각 최대 3초만 기다린다 */
  waits(): Promise<unknown>[]
  /** 남은 자식 프로세스를 끝낸다 */
  reap(): Promise<void>
  /** 강제 종료 직전: 기다리지 않고 바로 */
  reapNow(): void
  quit(): void
  forceExit(): void
  log(rec: Record<string, unknown>): void
  limitMs?: number
}

export class QuitSequence {
  private began = false
  private cleaned = false
  private running = false
  private done = false

  constructor(private d: QuitDeps) {}

  get quitting(): boolean {
    return this.began
  }

  /** before-quit: 여기서부터 제한 시간을 잰다 (창 닫기에서 막히는 경우 포함) */
  begin(): void {
    if (this.began) return
    this.began = true
    setTimeout(() => this.force(), this.d.limitMs ?? QUIT_LIMIT_MS)
  }

  onWillQuit(e: { preventDefault(): void }): void {
    if (this.done) return
    e.preventDefault()
    this.begin()
    if (this.running) return
    this.running = true
    let waits: Promise<unknown>[] = []
    try {
      waits = this.d.waits()
    } catch (err) {
      this.d.log({ event: 'quit-step-failed', step: 'waits', error: (err as Error).message })
    }
    this.cleanup()
    void Promise.allSettled(waits.map((p) => Promise.race([p, new Promise((r) => setTimeout(r, WAIT_LIMIT_MS))])))
      .then(() => this.d.reap())
      .catch((err) => this.d.log({ event: 'quit-step-failed', step: 'reap', error: (err as Error).message }))
      .then(() => {
        this.done = true
        setImmediate(() => this.d.quit())
      })
  }

  private cleanup(): void {
    if (this.cleaned) return
    this.cleaned = true
    for (const [name, run] of this.d.steps) {
      try {
        run()
      } catch (e) {
        this.d.log({ event: 'quit-step-failed', step: name, error: (e as Error).message })
      }
    }
  }

  private force(): void {
    this.d.log({ event: 'quit-forced', stage: this.done ? 'quit' : this.running ? 'cleanup' : 'closing' })
    this.cleanup()
    try {
      this.d.reapNow()
    } catch {
      /* 자식 정리 실패가 종료를 막지 않는다 */
    }
    this.done = true // 강제 종료가 새 버전 설치를 거치면 will-quit이 한 번 더 온다: 막지 않는다
    this.d.forceExit()
  }
}

// ── 자식 프로세스 정리 ─────────────────────────

export interface Proc {
  pid: number
  ppid: number
  command: string
}

export function listProcs(): Proc[] {
  const out = execFileSync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,command='], { env: { LC_ALL: 'C' }, timeout: 3000, maxBuffer: 16 << 20, stdio: ['ignore', 'pipe', 'ignore'] }).toString()
  return out.split('\n').flatMap((l) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }] : []
  })
}

/** 우리가 띄운 도우미의 자식 (부모만 끝내면 남을 수 있는 것) */
const HELPER = /\/Open Computer Use\.app\/.* mcp\b|\/out\/main\/bridge-server\.js/

/**
 * 끝낼 자식: 직접 띄운 것 전부와 그 아래의 알려진 도우미. Electron 자신의 프로세스(--type=, crashpad)와 ps는 뺀다.
 * 에이전트가 그 아래에서 띄운 다른 프로세스는 에이전트가 정리할 몫이라 건드리지 않는다.
 */
export function childrenOf(root: number, all: Proc[]): Proc[] {
  const own = (p: Proc) => / --type=/.test(p.command) || /crashpad/.test(p.command) || p.command.startsWith('/bin/ps ')
  const out: Proc[] = []
  const walk = (pid: number, depth: number) => {
    for (const p of all) {
      if (p.ppid !== pid || p.pid === pid || own(p)) continue
      if (depth === 0 || HELPER.test(p.command)) out.push(p)
      if (depth < 8) walk(p.pid, depth + 1)
    }
  }
  walk(root, 0)
  return out
}

const signal = (pid: number, sig: NodeJS.Signals) => {
  try {
    process.kill(pid, sig)
  } catch {
    /* 이미 끝남 */
  }
}

export interface ReapDeps {
  list(): Proc[]
  kill(pid: number, sig: NodeJS.Signals): void
  graceMs?: number
}

/** 적어 둔 프로세스에 SIGTERM을 보내고, 유예 뒤에도 같은 명령으로 남아 있으면 SIGKILL. 강제로 끝낸 pid를 돌려준다 */
export async function reapProcs(targets: Proc[], d: ReapDeps = { list: listProcs, kill: signal }): Promise<number[]> {
  const left = () => {
    const now = new Map(d.list().map((p) => [p.pid, p.command]))
    return targets.filter((t) => now.get(t.pid) === t.command)
  }
  if (!targets.length) return []
  for (const t of left()) d.kill(t.pid, 'SIGTERM')
  const end = Date.now() + (d.graceMs ?? 1500)
  let rest = left()
  while (rest.length && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 150))
    rest = left()
  }
  for (const t of rest) d.kill(t.pid, 'SIGKILL')
  return rest.map((t) => t.pid)
}

export function killNow(targets: Proc[]): void {
  for (const t of targets) signal(t.pid, 'SIGKILL')
}
