/**
 * 상주 도우미로 WAV를 글자로 바꾸는 엔진 (koasr, tinyasr, 폰용 appleasr).
 *
 * 도우미는 별도 프로세스다: 안에서 죽어도(TinyASR은 오류를 만나면 프로세스를 끝낸다) 앱은 살고, 다음 조각에서 다시 띄운다.
 * 경로를 한 줄 보내면 JSON 한 줄로 답한다 (native/dictation-engines/engine_io.h).
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { tagProc } from '../proc-tags'
import { WhisperError } from './whisper'

/** WAV 파일을 글자로 바꾸는 것. Whisper도 같은 모양이다 */
export interface Recognizer {
  /** 모델을 올려 둔다. 이미 올라가 있으면 바로 끝난다 */
  prepare(): Promise<void>
  transcribe(wav: string): Promise<string>
  /** 다 썼다: 일정 시간 뒤 내린다 */
  idleLater(): void
  /** 지금 내린다. 다시 prepare할 수 있다 */
  dispose(): void
}

interface Reply {
  t?: unknown
  text?: unknown
  pieces?: unknown
  message?: unknown
  error?: unknown
}

/** tinyasr의 낱말 목록을 글로 잇는다. join이 있으면 앞말에 붙인다 */
export function joinPieces(pieces: unknown): string {
  let out = ''
  for (const w of Array.isArray(pieces) ? pieces.flat() : []) {
    const { text, join } = (w ?? {}) as { text?: unknown; join?: unknown }
    if (typeof text === 'string') out += (out && join !== true ? ' ' : '') + text
  }
  return out
}

const IDLE_MS = 10 * 60_000

export class HelperEngine implements Recognizer {
  private proc: ChildProcess | null = null
  private ready: Promise<void> | null = null
  private waiting: { resolve(r: Reply): void; reject(e: Error): void }[] = []
  private idle: NodeJS.Timeout | null = null

  /** startMs: 처음 한 번은 macOS가 GPU 코드를 준비하느라 몇 초 걸린다 */
  constructor(
    private name: string,
    private command: () => { bin: string; args: string[] },
    private limits = { startMs: 120_000, runMs: 60_000, idleMs: IDLE_MS }
  ) {}

  prepare(): Promise<void> {
    this.cancelIdle()
    return (this.ready ??= this.start())
  }

  private start(): Promise<void> {
    const { bin, args } = this.command()
    const p = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    this.proc = p
    tagProc(p, 'voice')
    let stderr = ''
    p.stderr?.on('data', (c: Buffer) => (stderr = (stderr + c.toString()).slice(-1000)))
    p.stdin?.on('error', () => {}) // 죽은 도우미에 쓴 것. exit에서 처리한다
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new WhisperError('server-not-ready', `${this.name} 도우미가 제때 준비되지 않았습니다`))
        this.drop(p)
      }, this.limits.startMs)
      let up = false
      const gone = (why: string) => {
        clearTimeout(timer)
        const e = new WhisperError('server-exited', `${this.name} 도우미가 끝났습니다: ${why}`)
        reject(e)
        if (this.proc !== p) return
        this.proc = null
        this.ready = null
        for (const w of this.waiting.splice(0)) w.reject(e)
      }
      createInterface({ input: p.stdout! }).on('line', (line) => {
        let r: Reply
        try {
          r = JSON.parse(line) as Reply
        } catch {
          return
        }
        if (r.t === 'ready') {
          up = true
          clearTimeout(timer)
          resolve()
        } else if (r.t === 'error' && !up) stderr ||= String(r.message) // 곧 스스로 끝난다
        else if ((r.t === 'result' || r.t === 'error') && this.proc === p) this.waiting.shift()?.resolve(r)
      })
      p.on('error', (e) => gone(e.message))
      p.on('exit', (code, signal) => gone(stderr.trim().split('\n').pop() || String(signal ?? code)))
    })
  }

  async transcribe(wav: string): Promise<string> {
    await this.prepare()
    const p = this.proc
    if (!p) throw new WhisperError('server-exited', `${this.name} 도우미가 떠 있지 않습니다`)
    const r = await new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new WhisperError('timeout', `${this.name} 도우미가 응답하지 않습니다`))
        this.drop(p) // 늦은 답이 다음 조각의 답으로 섞이지 않게 내린다
      }, this.limits.runMs)
      const end = <T,>(f: (v: T) => void) => (v: T) => (clearTimeout(timer), f(v))
      this.waiting.push({ resolve: end(resolve), reject: end(reject) })
      p.stdin?.write(`${wav}\n`)
    })
    const why = r.t === 'error' ? r.message : r.error
    if (why) throw new WhisperError('server-error', `${this.name} 도우미 오류: ${String(why).slice(0, 200)}`)
    return (typeof r.text === 'string' ? r.text : joinPieces(r.pieces)).replace(/\s+/g, ' ').trim()
  }

  idleLater(): void {
    this.cancelIdle()
    this.idle = setTimeout(() => this.dispose(), this.limits.idleMs)
    this.idle.unref?.()
  }

  private cancelIdle(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
  }

  /** 이 프로세스를 내린다. 기다리던 조각은 실패로 돌려준다 */
  private drop(p: ChildProcess): void {
    if (this.proc === p) {
      this.proc = null
      this.ready = null
      for (const w of this.waiting.splice(0)) w.reject(new WhisperError('server-exited', `${this.name} 도우미를 내렸습니다`))
    }
    p.stdin?.end()
    p.kill('SIGTERM')
  }

  dispose(): void {
    this.cancelIdle()
    if (this.proc) this.drop(this.proc)
  }
}
