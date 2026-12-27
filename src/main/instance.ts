import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Server } from 'node:net'
import { join } from 'node:path'

/**
 * 데이터 폴더 하나에 IDE 인스턴스 하나 (electron 비의존).
 * run/instance.json에 주인(pid·시작 시각·토큰)을 적는다. 나중에 적은 쪽이 주인이고, 밀려난 쪽은 write-guard로 대화·상태 파일을 쓰지 못한다.
 * Electron의 requestSingleInstanceLock을 쓰지 않는 이유: userData 기준이라 MAERO_HOME만 다른 시험 인스턴스까지 막는다.
 */
export interface Owner {
  pid: number
  /** 프로세스 시작 시각 (ms) */
  startedAt: number
  token: string
}

export interface ProcInfo {
  startedAt: number
  command: string
}

/** ps로 읽은 시작 시각은 초 단위이고 시계 보정이 있을 수 있어 조금 넉넉히 본다 */
const START_TOLERANCE_MS = 10_000

export function parseProc(line: string): ProcInfo | null {
  const m = /^\s*\w{3}\s+(\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s+(.+?)\s*$/.exec(line)
  const at = m ? Date.parse(m[1]) : NaN
  return m && Number.isFinite(at) ? { startedAt: at, command: m[2] } : null
}

export function readProc(pid: number): ProcInfo | null {
  if (!Number.isInteger(pid) || pid <= 1) return null
  try {
    return parseProc(execFileSync('/bin/ps', ['-ww', '-o', 'lstart=,command=', '-p', String(pid)], { env: { LC_ALL: 'C' }, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).toString())
  } catch {
    return null // 없는 pid면 ps가 1로 끝난다
  }
}

/**
 * 같은 Electron으로 같은 앱 폴더를 연 메인 프로세스인가 (렌더러 등 --type= 자식과 bridge-server.js는 아니다).
 * roots가 비면 포장한 앱: 실행 파일만으로 앱이 정해지고 명령줄에 앱 폴더가 없다. node 모드 자식(exec 뒤에 스크립트 경로)은 아니다.
 */
export function isIdeCommand(command: string, exec: string, roots: string[]): boolean {
  if (!roots.length) return command === exec || (/^ -(-|psn_)/.test(command.slice(exec.length)) && command.startsWith(exec) && !/ --type=/.test(command))
  if (!command.startsWith(exec + ' ') || / --type=/.test(command)) return false
  const args = command.slice(exec.length) + ' '
  return roots.some((r) => r.length > 1 && args.includes(` ${r} `))
}

export const sameStart = (a: number, b: number): boolean => Math.abs(a - b) <= START_TOLERANCE_MS

/** 종료 중인 인스턴스를 기다리는 시간. 스스로 약 8초 안에 끝난다 (quit.ts) */
export const OLD_EXIT_WAIT_MS = 12_000

export async function pollUntil(cond: () => boolean, timeoutMs: number, stepMs = 200): Promise<boolean> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (cond()) return true
    await new Promise((r) => setTimeout(r, stepMs))
  }
  return cond()
}

export const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export type FocusReply = 'ok' | 'quitting'

export class InstanceFile {
  private readonly token = randomUUID()
  private server: Server | null = null
  private lost = false

  constructor(
    private dir: string,
    private pid = process.pid,
    private startedAt = Math.round(performance.timeOrigin)
  ) {}

  private get file(): string {
    return join(this.dir, 'instance.json')
  }

  private sock(pid: number): string {
    return join(this.dir, `instance-${pid}.sock`)
  }

  read(): Owner | null {
    try {
      const o = JSON.parse(readFileSync(this.file, 'utf8')) as Owner
      return Number.isInteger(o.pid) && o.pid > 1 && Number.isFinite(o.startedAt) && typeof o.token === 'string' ? { pid: o.pid, startedAt: o.startedAt, token: o.token } : null
    } catch {
      return null
    }
  }

  /** 주인이 된다. 끝날 때도 지우지 않는다: 밀려난 옛 인스턴스가 빈 파일을 보고 다시 쓰는 일이 없게 */
  claim(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.${this.pid}.tmp`
    writeFileSync(tmp, JSON.stringify({ pid: this.pid, startedAt: this.startedAt, token: this.token } satisfies Owner), { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  /** 아직 주인인가. 한 번 밀려나면 다시 true가 되지 않는다. 파일이 없거나 깨졌으면 넘겨받은 쪽이 없는 것으로 본다 */
  mine(): boolean {
    if (this.lost) return false
    const o = this.read()
    if (o && o.token !== this.token) this.lost = true
    return !this.lost
  }

  /** 나중에 뜬 인스턴스의 "앞으로 가져와" 요청을 받는다. 종료 중에도 'quitting'으로 답하도록 프로세스가 끝날 때까지 열어 둔다 */
  listen(onFocus: () => FocusReply): void {
    const path = this.sock(this.pid)
    try {
      for (const n of readdirSync(this.dir)) {
        const pid = Number(/^instance-(\d+)\.sock$/.exec(n)?.[1])
        if (pid && (pid === this.pid || !readProc(pid))) rmSync(join(this.dir, n), { force: true })
      }
    } catch {
      /* 정리 실패는 무시 */
    }
    this.server = createServer((s) => {
      s.on('error', () => {})
      s.once('data', (b) => s.end(b.toString().trim() === 'focus' ? onFocus() : ''))
    })
    this.server.on('error', (e) => console.error('[instance]', e.message))
    this.server.listen(path, () => {
      try {
        chmodSync(path, 0o600)
      } catch {
        /* 이미 닫힘 */
      }
    })
  }

  close(): void {
    this.server?.close()
    this.server = null
  }

  /** 주인에게 창을 앞으로 가져오라고 한다. 답이 없으면 null (옛 버전이거나 멈춤) */
  ask(pid: number, timeoutMs = 1500): Promise<FocusReply | null> {
    return new Promise((resolve) => {
      if (!existsSync(this.sock(pid))) return resolve(null)
      const s = connect(this.sock(pid))
      let out = ''
      const done = () => {
        clearTimeout(timer)
        s.destroy()
        resolve(out === 'ok' || out === 'quitting' ? out : null)
      }
      const timer = setTimeout(done, timeoutMs)
      s.on('connect', () => s.write('focus\n'))
      s.on('data', (b) => (out += b.toString()))
      s.on('end', done)
      s.on('error', done)
    })
  }
}

export interface StartDeps {
  /** 이 데이터 폴더를 쓰고 있는 살아 있는 인스턴스의 pid (확인된 것만) */
  holder(): number | null
  ask(pid: number): Promise<FocusReply | null>
  /** 소켓으로 답하지 않는 인스턴스를 LaunchServices로 앞으로 */
  focusFallback(pid: number): void
  waitGone(pid: number): Promise<boolean>
  claim(): void
  /** 잠깐 뒤에도 내가 주인인가 (동시에 두 번 띄운 경우 나중에 적은 하나만 남는다) */
  settled(): Promise<boolean>
}

/** 이미 떠 있으면 그 창을 앞으로 가져오고 false(=끝낸다), 아니면 자리를 잡고 true */
export async function acquire(d: StartDeps): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    const pid = d.holder()
    if (pid === null) {
      d.claim()
      if (await d.settled()) return true
      continue
    }
    const r = await d.ask(pid)
    if (r === 'ok') return false
    if (r === null) {
      d.focusFallback(pid)
      return false
    }
    await d.waitGone(pid) // 종료 중(Cmd+Q 직후 다시 연 경우): 끝나길 기다렸다가 다시 본다
  }
  return false
}
