import type { UpdateError, UpdateOff, UpdateRestart, UpdateState } from '@shared/update'

/**
 * 앱 업데이트의 순서 (electron 비의존. 실제 확인·내려받기·설치는 update-engine.ts).
 *
 * - 자동 업데이트가 켜져 있으면 켤 때와 하루 한 번 조용히 확인하고, 새 버전을 뒤에서 내려받아 둔다. 꺼져 있으면 사용자가 누를 때만 한다.
 * - 다시 시작(설치)은 언제나 사용자가 앱 창에서 누를 때만 한다.
 * - 조용한 확인이 실패하면 화면을 바꾸지 않고 한 시간 뒤에 다시 본다. 조용한 내려받기가 실패하면 연결 문제일 때만 한 시간 뒤, 나머지는 다음 날 다시 받는다. 까닭은 사용자가 직접 눌렀을 때만 보인다.
 * - 다시 시작을 눌러야 받은 파일을 macOS 업데이트 도구에 넘긴다. 넘긴 뒤에는 앱이 꺼질 때 설치되기 때문이다.
 */
export const DAY_MS = 24 * 60 * 60_000
const TICK_MS = 60 * 60_000
const FIRST_MS = 10_000

export interface UpdateEngine {
  /** 새 버전이 있으면 그 버전, 없으면 null */
  check(): Promise<string | null>
  /** 확인한 버전을 내려받고 해시를 맞춰 본다 */
  download(onPercent: (percent: number) => void): Promise<void>
  /** 받은 앱의 서명을 확인하고 설치할 준비를 한다 */
  stage(): Promise<void>
}

export interface UpdaterDeps {
  version: string
  off(): Promise<UpdateOff | null>
  engine(): Promise<UpdateEngine>
  /** 설정 "자동 업데이트" (확인과 내려받기) */
  auto(): boolean
  /** 작업 중인 대화 수 */
  working(): number
  /** 앱을 끄고 새 버전으로 다시 연다 */
  quitAndInstall(): void
  changed(s: UpdateState): void
  log(rec: Record<string, unknown>): void
  now?(): number
}

/** 앱을 다시 시작할 때 걸리는 것. busy=설치할 준비 중, staged=준비를 마쳐 앱이 꺼지면 바뀐다, ready=내려받기만 했다 */
export type PendingUpdate = 'busy' | 'staged' | 'ready' | null

export class Updater {
  private s: UpdateState
  private offAsked?: Promise<UpdateOff | null>
  private lastOk = -Infinity
  private checking?: Promise<string | null>
  private staged = false
  private timers: NodeJS.Timeout[] = []

  constructor(private d: UpdaterDeps) {
    this.s = { version: d.version, off: null, phase: 'idle' }
  }

  /** 화면에 보일 상태. 쓸 수 없는 앱인지는 처음 물을 때 정한다 */
  async state(): Promise<UpdateState> {
    await this.usable()
    return this.s
  }

  get pending(): PendingUpdate {
    return this.s.phase === 'installing' ? 'busy' : this.s.phase !== 'ready' ? null : this.staged ? 'staged' : 'ready'
  }

  start(): void {
    this.timers = [setTimeout(() => void this.tick(), FIRST_MS), setInterval(() => void this.tick(), TICK_MS)]
    for (const t of this.timers) t.unref()
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t)
  }

  /** 자동 확인: 켜져 있고 마지막으로 확인한 지 하루가 지났을 때만 */
  async tick(): Promise<void> {
    if (this.d.auto() && this.now() - this.lastOk >= DAY_MS) await this.check(false)
  }

  /** manual: 사용자가 "업데이트 확인"을 눌렀다 */
  async check(manual: boolean): Promise<void> {
    if (!(await this.usable()) || this.busy() || this.s.phase === 'ready') return
    const before = this.s
    if (manual) this.set({ phase: 'checking', error: undefined })
    try {
      const next = await (this.checking ??= this.d.engine().then((e) => e.check()).finally(() => (this.checking = undefined)))
      this.lastOk = this.now()
      if (this.moved(manual)) return
      this.set(next ? { phase: 'available', next, error: undefined } : { phase: manual || before.phase === 'latest' ? 'latest' : 'idle', next: undefined, error: undefined })
    } catch (e) {
      const error = this.failed('check', e)
      if (manual) this.set({ phase: before.phase === 'available' ? 'available' : 'idle', error })
      return
    }
    // 확인하는 사이에 껐으면 받지 않는다
    if (this.s.phase === 'available' && this.d.auto()) await this.download(manual)
  }

  /** manual이 아니면 실패해도 까닭을 화면에 보이지 않는다 */
  async download(manual = true): Promise<void> {
    if (!(await this.usable()) || this.s.phase !== 'available') return
    this.set({ phase: 'downloading', percent: 0, error: undefined })
    try {
      await (await this.d.engine()).download((p) => {
        const percent = Math.min(100, Math.max(0, Math.floor(p)))
        if (this.s.phase === 'downloading' && percent !== this.s.percent) this.set({ percent })
      })
      this.staged = false
      this.set({ phase: 'ready', percent: undefined })
    } catch (e) {
      const error = this.failed('download', e)
      if (!manual && error === 'offline') this.lastOk = -Infinity
      this.set({ phase: 'available', percent: undefined, error: manual ? error : undefined })
    }
  }

  /** confirmed: 작업 중인 대화가 멈춘다는 안내를 보고도 눌렀다 */
  async restart(confirmed: boolean): Promise<UpdateRestart> {
    if (!(await this.usable()) || this.s.phase !== 'ready') return { ok: false }
    const working = () => (confirmed ? 0 : this.d.working())
    if (working()) return { ok: false, working: working() }
    this.set({ phase: 'installing', error: undefined })
    try {
      if (!this.staged) await (await this.d.engine()).stage()
      this.staged = true
    } catch (e) {
      // 서명이 다르거나 깨진 파일은 다시 쓰지 않는다. 새로 받게 한다
      const error = this.failed('install', e)
      this.set({ phase: error === 'readonly' ? 'ready' : 'available', error })
      return { ok: false }
    }
    // 준비하는 사이에 일이 시작됐으면 다시 묻는다
    const n = working()
    if (n) {
      this.set({ phase: 'ready' })
      return { ok: false, working: n }
    }
    this.d.log({ event: 'update-install', from: this.s.version, to: this.s.next })
    this.d.quitAndInstall()
    return { ok: true }
  }

  private async usable(): Promise<boolean> {
    const off = await (this.offAsked ??= this.d.off().catch(() => 'unsigned' as const))
    if (off !== this.s.off) this.s = { ...this.s, off }
    return !off
  }

  private busy(): boolean {
    return this.s.phase === 'checking' || this.s.phase === 'downloading' || this.s.phase === 'installing'
  }

  /** 확인하는 사이에 다른 일이 시작됐는가 (조용한 확인 도중에 사용자가 내려받기를 누른 경우) */
  private moved(manual: boolean): boolean {
    return manual ? this.s.phase !== 'checking' : this.busy() || this.s.phase === 'ready'
  }

  private failed(step: string, e: unknown): UpdateError {
    const error = updateError(e)
    this.d.log({ event: 'update-failed', step, error, code: (e as { code?: unknown })?.code })
    return error
  }

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private set(p: Partial<UpdateState>): void {
    this.s = { ...this.s, ...p }
    this.d.changed(this.s)
  }
}

/** 업데이트 도구의 오류를 화면에 적을 까닭으로 바꾼다. 원문에는 주소와 파일 경로가 섞여 있어 화면에 보이지 않는다 */
export function updateError(e: unknown): UpdateError {
  const code = String((e as { code?: unknown })?.code ?? '')
  const text = `${code} ${(e as Error)?.message ?? e}`
  if (code === 'ERR_CHECKSUM_MISMATCH' || code === 'ERR_UPDATER_NO_CHECKSUM') return 'tampered'
  if (/net::ERR_|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|Request timed out/.test(text)) return 'offline'
  if (/read-only volume/i.test(text)) return 'readonly'
  if (/code signature|code requirement|code object|SQRLCodeSignature/i.test(text)) return 'signature'
  if (code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' || /No published versions/.test(text) || /\b404\b/.test(text)) return 'none'
  return 'failed'
}

/** `codesign -d --verbose=2` 출력에서 서명한 팀. 임시 서명이면 null */
export function signedTeam(out: string): string | null {
  return /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(out)?.[1] ?? null
}
