import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { RestartAnswer } from '@shared/restart'
import type { PendingUpdate } from './updater'

/**
 * 사용자가 누른 "마에로 다시 시작" (electron 비의존). 부르는 곳은 맥의 명령 팔레트와 승인된 폰 둘뿐이고, 에이전트 도구와 연결한 다른 맥에는 길이 없다.
 *
 * 저장 → 감시 걸기 → 지금의 종료 정리(quit.ts) → 앱이 꺼진 뒤 다시 켜짐. 화면 프로세스의 답은 기다리지 않으므로 화면이 멈춰도 된다.
 * 정리가 멈추면 quit.ts가 8초 뒤 강제로 끝내고, 메인까지 멈추면 바깥의 감시(watchdog)가 끝내고 다시 켠다.
 */

/** 다시 켜진 뒤 이 시간 안에는 또 다시 시작하지 않는다 */
export const AGAIN_MS = 60_000
/** quit.ts의 강제 종료(8초와 1.5초)보다 넉넉히 길게 */
export const WATCHDOG_SEC = 25
/** 답이 폰에 닿을 틈 */
const LEAVE_MS = 400
/** 이보다 오래된 표식은 중간에 끊긴 것으로 본다 */
const STALE_MS = 10 * 60_000

export interface RestartDeps {
  now(): number
  /** 마지막으로 다시 켜진(아직이면 누른) 시각. 없으면 0 */
  lastAt(): number
  /** AI가 화면을 조작하는 중인가 (self-guard.ts) */
  aiActing(): boolean
  /** 이미 끄는 중인가 */
  quitting(): boolean
  update(): PendingUpdate
  /** 대화와 대기 메시지를 바로 저장한다 */
  save(): void
  /** 메인이 멈춰도 끝내고 다시 켜 줄 바깥 프로세스 */
  watchdog(): void
  mark(at: number): void
  /** 연결된 폰들에 알린다 */
  tell(boot: string): void
  leave(): void
  log(rec: Record<string, unknown>): void
  leaveMs?: number
}

export class Restarter {
  readonly boot = randomUUID()
  private going = false

  constructor(private d: RestartDeps) {}

  /** 끝낸 뒤 다시 켜야 하는가 */
  get on(): boolean {
    return this.going
  }

  request(from: 'phone' | 'desktop'): RestartAnswer {
    const { d, boot } = this
    if (this.going) return { ok: true, boot } // 잇달아 눌러도 한 번만 한다
    const no = (reason: string): RestartAnswer => (d.log({ event: 'restart-refused', from, reason }), { ok: false, reason })
    if (d.quitting()) return no('마에로가 이미 꺼지는 중이에요')
    if (d.aiActing()) return no('AI가 화면을 조작하는 중이라 다시 시작하지 않았어요. 하던 일을 멈추고 다시 눌러 주세요')
    if (d.update() === 'busy') return no('새 버전을 설치할 준비를 하는 중이에요. 잠시 뒤 다시 눌러 주세요')
    const gap = d.now() - d.lastAt()
    if (gap >= 0 && gap < AGAIN_MS) return no('방금 다시 시작했어요. 1분 뒤에 다시 눌러 주세요')
    this.going = true
    d.log({ event: 'restart', from })
    for (const [step, run] of [['save', d.save], ['mark', () => d.mark(d.now())], ['watchdog', d.watchdog], ['tell', () => d.tell(boot)]] as const) {
      try {
        run()
      } catch (e) {
        // 하나가 안 돼도 다시 시작은 한다. 저장은 종료 정리에서 한 번 더 한다
        d.log({ event: 'restart-step-failed', step, error: (e as Error).message })
      }
    }
    setTimeout(() => d.leave(), d.leaveMs ?? LEAVE_MS)
    return { ok: true, boot }
  }
}

/** 마지막 다시 시작의 시각을 적는 파일 */
export class RestartFile {
  constructor(private file: string) {}

  private read(): { at: number; back: boolean } | null {
    try {
      const r = JSON.parse(readFileSync(this.file, 'utf8')) as { at: unknown; back: unknown }
      return typeof r.at === 'number' && Number.isFinite(r.at) ? { at: r.at, back: r.back === true } : null
    } catch {
      return null
    }
  }

  lastAt(): number {
    return this.read()?.at ?? 0
  }

  mark(at: number, back = false): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    writeFileSync(this.file, JSON.stringify({ at, back }), { mode: 0o600 })
  }

  /** 앱이 켜졌다. 다시 시작으로 켜진 것이면 걸린 시간을 돌려주고, 되풀이 막기를 지금부터 잰다 */
  came(now: number): number | null {
    const r = this.read()
    if (!r || r.back || now < r.at || now - r.at > STALE_MS) return null
    this.mark(now, true)
    return now - r.at
  }
}

export interface ExitDeps {
  /** 사용자가 다시 시작을 눌렀다 */
  restarting(): boolean
  /** 설치할 준비를 마친 새 버전이 있다: 앱이 꺼지면 macOS 업데이트 도구가 바꿔 끼운다 */
  installing(): boolean
  /** 이 프로세스가 끝나면 다시 켜지게 한다 (app.relaunch) */
  relaunch(): void
  quitAndInstall(): void
  quit(): void
  closeWindows(): void
  exit(): void
  kill(): void
  later?(fn: () => void, ms: number): void
}

/**
 * 종료의 마지막 걸음. 다시 켜는 길은 하나만 고른다: 새 버전이 준비돼 있으면 업데이트 도구가 바꾼 뒤 켜고, 아니면 우리가 켠다.
 * 둘 다 하면 앱 파일을 바꾸는 도중에 옛 앱이 켜진다.
 */
export function lastStep(d: ExitDeps): { quit(): void; force(): void } {
  const later = d.later ?? ((fn, ms) => void setTimeout(fn, ms))
  let asked = false
  const again = () => {
    if (!d.restarting() || asked) return
    asked = true
    d.relaunch()
  }
  return {
    quit: () => {
      if (d.installing()) return d.quitAndInstall()
      again()
      d.quit()
    },
    force: () => {
      if (!d.installing()) {
        later(d.kill, 1500) // exit마저 멈추는 경우
        try {
          again()
        } finally {
          d.exit()
        }
        return
      }
      // 바로 끝내면 새 버전으로 바뀌기만 하고 켜지지 않는다: 다시 켜 달라고 맡긴 뒤 끝낸다
      later(d.exit, 3000)
      later(d.kill, 4500)
      try {
        d.closeWindows()
        d.quitAndInstall()
      } catch {
        d.exit()
      }
    }
  }
}

/** $1 pid, $2 기다릴 초, $3 다시 켤 앱(비면 끝내기만 한다). 앱이 먼저 꺼지면 아무것도 하지 않는다 */
const WATCH = `(
i=0
while kill -0 "$1" 2>/dev/null; do
  i=$((i+1))
  if [ "$i" -gt "$2" ]; then
    kill -9 "$1" 2>/dev/null
    sleep 1
    [ -n "$3" ] && exec /usr/bin/open "$3"
    exit 0
  fi
  sleep 1
done
) >/dev/null 2>&1 </dev/null &`

/** 부모에서 떼어 띄운다: 종료 정리가 자식 프로세스를 끝낼 때 함께 끝나지 않게 */
export function startWatchdog(pid: number, app: string, sec = WATCHDOG_SEC): void {
  spawn('/bin/sh', ['-c', WATCH, 'maero-restart', String(pid), String(sec), app], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref()
}
