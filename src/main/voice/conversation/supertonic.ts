/**
 * 음성 대화 TTS: Supertonic 3 (sherpa-onnx-node). Python 서버를 쓰던 supertonic.ts를 대신한다.
 *
 * - SupertonicTts: 상주 합성 프로세스(supertonic-worker.ts)의 손잡이. 겉모습(start·synth·warm·cancel·stop·alive·info·'exit')은 예전과 같다.
 * - TtsRouter: 엔진의 speak/stopSpeaking을 받아 합성 → 재생(play)한다. 다른 목소리로 바꾸지 않는다.
 *   조각 하나가 합성 오류면 그 조각만 소리 없이 넘어간다(글은 화면에 보인다).
 *   프로세스 종료·시간 초과·연속 오류면 대화마다 한 번 합성기를 다시 띄워 남은 조각부터 읽고, 또 실패하면 소리 없이 글로만 이어 가며 onSilent를 한 번 부른다.
 *   소리 없이 넘긴 조각도 PlayerPort.skip으로 끝을 알려야 엔진이 다음 말로 넘어간다.
 *   합성은 순서대로 끝나지만 미리 만든 소리(문구 캐시·미리 합성)가 섞이므로, 대기열 앞에서부터 준비된 것만 순서대로 재생한다.
 * - 첫 소리 줄이기(문구 캐시 preload, 미리 합성 prefetch, 예열 warm)와 읽기용 변환(reading.ts)은 예전과 같다.
 */
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toReading, type Pronunciations } from './reading'
import type { FromWorker, ToWorker } from './supertonic-worker'
import type { SynthFork, SynthProc } from './synth-host'
import { tagProc, untagProc } from '../../proc-tags'

export interface SupertonicOptions {
  /** 묶은 supertonic-worker.js 경로 */
  entry: string
  /** 모델 폴더 (voice-model.ts가 내려받아 확인한 곳) */
  model: string
  fork: SynthFork
  sid?: number
  steps?: number
  threads?: number
  lang?: string
  /** 모델 올리기 + 예열 한도 */
  startTimeoutMs?: number
  /** 대답 첫 조각만 다른 steps (작을수록 빠르고 거칠다). 없으면 steps */
  firstSteps?: number
}

/** 벤치에서 정한 값: sid 5(공식 이름 M1), steps 5, 스레드 2 */
export const SUPERTONIC_DEFAULTS = { sid: 5, steps: 5, threads: 2, lang: 'ko', startTimeoutMs: 25_000, synthTimeoutMs: 6_000 }

type Waiter = { resolve(r: { path: string; ms: number }): void; reject(e: Error): void }

/** 상주 합성 프로세스 */
export class SupertonicTts extends EventEmitter {
  private p: SynthProc | null = null
  private dir = ''
  private seq = 0
  private waiters = new Map<string, Waiter>()
  private stderrTail = ''
  info: { voice: string; rate: number; readyMs: number } | null = null

  constructor(private o: SupertonicOptions) {
    super()
  }

  get pid(): number | undefined {
    return this.p?.pid
  }

  start(): Promise<NonNullable<SupertonicTts['info']>> {
    const t0 = Date.now()
    const o = { ...SUPERTONIC_DEFAULTS, ...this.o }
    return new Promise((resolve, reject) => {
      let p: SynthProc
      try {
        this.dir = mkdtempSync(join(tmpdir(), 'maero-st-'))
        p = o.fork(o.entry, ['--model', o.model, '--sid', String(o.sid), '--steps', String(o.steps), '--threads', String(o.threads), '--lang', o.lang])
      } catch (e) {
        this.stop()
        return reject(new Error(`Supertonic을 띄우지 못했습니다: ${(e as Error).message}`))
      }
      this.p = p
      const t = setTimeout(() => {
        reject(new Error(`Supertonic이 ${Math.round(o.startTimeoutMs / 1000)}초 안에 준비되지 않았습니다`))
        this.stop()
      }, o.startTimeoutMs)
      p.onStderr((s) => (this.stderrTail = (this.stderrTail + s).slice(-400)))
      p.onMessage((m: FromWorker) => {
        if (m?.t === 'ready') {
          if (this.p !== p) return // 준비되는 사이 멈췄다
          clearTimeout(t)
          const pid = p.pid
          tagProc({ pid }, 'voice')
          p.onExit(() => pid && untagProc(pid))
          this.info = { voice: String(m.voice), rate: Number(m.rate), readyMs: Date.now() - t0 }
          resolve(this.info)
        } else if (m?.t === 'fatal') {
          clearTimeout(t)
          reject(new Error(`Supertonic 시작 실패: ${String(m.message).slice(0, 600)}`))
          if (this.p === p) this.stop()
        } else if (m?.t === 'synth' || m?.t === 'error') {
          const w = this.waiters.get(String(m.id))
          this.waiters.delete(String(m.id))
          if (m.t === 'error') w?.reject(new Error(`Supertonic 합성 오류: ${String(m.message).slice(0, 200)}`))
          else if (w) w.resolve({ path: String(m.path), ms: Number(m.ms) })
          else rmSync(String(m.path), { force: true }) // 취소된 조각
        }
      })
      p.onError((message) => {
        clearTimeout(t)
        reject(new Error(`Supertonic을 띄우지 못했습니다: ${message}`))
        if (this.p === p) this.stop()
      })
      p.onExit((code) => {
        clearTimeout(t)
        const why = `Supertonic 프로그램이 끝났습니다 (코드 ${code})${this.stderrTail ? `: ${this.stderrTail.trim().split('\n').pop()}` : ''}`
        reject(new Error(why))
        if (this.p !== p) return
        const wasReady = !!this.info
        this.p = null
        this.info = null
        this.failAll(why)
        if (wasReady) this.emit('exit', why)
        this.cleanDir()
      })
    })
  }

  get alive(): boolean {
    return !!this.p && !!this.info
  }

  private post(m: ToWorker): void {
    this.p?.post(m)
  }

  /** 조각 하나를 합성해 WAV 경로를 돌려준다. 순서대로 끝난다. first면 firstSteps로 */
  synth(text: string, first = false): Promise<{ path: string; ms: number }> {
    if (!this.alive) return Promise.reject(new Error('Supertonic 프로세스가 없습니다'))
    const id = String(++this.seq)
    const out = join(this.dir, `${id}.wav`)
    const steps = first ? this.o.firstSteps : undefined
    return new Promise((resolve, reject) => {
      this.waiters.set(id, { resolve, reject })
      this.post({ cmd: 'synth', id, text, out, ...(steps ? { steps } : {}) })
    })
  }

  /** 할 일이 없으면 짧은 글을 합성해 버린다 (예열) */
  warm(): void {
    if (this.alive) this.post({ cmd: 'warm' })
  }

  /** 기다리는 조각을 모두 버린다 (말 끊기) */
  cancel(): void {
    this.post({ cmd: 'cancel' })
    this.failAll('취소됨')
  }

  private failAll(why: string): void {
    const ws = [...this.waiters.values()]
    this.waiters.clear()
    for (const w of ws) w.reject(new Error(why))
  }

  stop(): void {
    const p = this.p
    this.p = null
    this.info = null
    this.failAll('멈춤')
    if (p) {
      let gone = false
      p.onExit(() => (gone = true))
      p.post({ cmd: 'quit' })
      setTimeout(() => !gone && p.kill(), 300).unref?.()
      // 네이티브 코드 안에서 멈춰 SIGTERM도 듣지 않을 때
      setTimeout(() => {
        if (gone || !p.pid) return
        try {
          process.kill(p.pid, 'SIGKILL')
        } catch {
          /* 이미 끝났다 */
        }
      }, 1_500).unref?.()
    }
    this.cleanDir()
  }

  /** 재생 쪽이 아직 읽는 중일 수 있어 조금 뒤에 지운다 */
  private cleanDir(): void {
    const dir = this.dir
    this.dir = ''
    if (dir) setTimeout(() => rmSync(dir, { recursive: true, force: true }), 2_000).unref?.()
  }
}

/** 엔진이 쓰는 말하기 손잡이. first: 대답의 첫 조각 */
export interface SpeechPort {
  /** before: 이 대답에서 바로 앞까지 읽은 글(원문). 숫자 읽는 법을 정하는 문맥으로만 쓴다 */
  speak(id: string, text: string, first?: boolean, before?: string): void
  stopSpeaking(): void
  /** 확정 전 추측 대답의 조각을 미리 합성해 둔다 */
  prefetch?(text: string, first?: boolean): void
  /** 사용자가 말을 시작했다: 합성기를 데운다 */
  warm?(): void
  /** 이 글을 지금 바로(합성 기다림 없이) 읽을 수 있나 */
  ready?(text: string): boolean
}

/** 소리 내는 쪽 (AudioIO, PhoneAudio) */
export interface PlayerPort {
  play(id: string, path: string, rm?: boolean): void
  /** 이 조각은 소리 없이 지나간다: 'tts_start' 없이 'tts_done'만 낸다 */
  skip(id: string): void
  stopSpeaking(): void
}

/** 합성 프로세스 쪽 최소 기능 (시험에서 바꿔 끼운다) */
export interface SynthPort {
  synth(text: string, first?: boolean): Promise<{ path: string; ms: number }>
  cancel(): void
  stop(): void
  warm?(): void
  on(ev: 'exit', fn: (why: string) => void): unknown
}

export interface RouterOptions {
  synthTimeoutMs?: number
  /** 합성기를 새로 띄운다 (준비까지 끝난 것을 돌려준다). 없으면 다시 띄우지 않는다 */
  restart?(): Promise<SynthPort>
  /** 더는 소리로 읽을 수 없다. 한 번만 부른다 */
  onSilent(reason: string): void
  log?(m: Record<string, unknown>): void
  unlink?(path: string): void
  dict?: Pronunciations
}

type Item = { id: string; text: string; gen: number; first: boolean; path?: string; keep?: boolean; skip?: boolean; ms?: number; src?: 'cache' | 'prefetch' | 'synth' }
type Pre = { text: string; path?: string; failed?: boolean; dropped?: boolean; wait: Promise<{ path: string; ms: number }> }

/** 미리 합성해 둘 조각 수 (추측 대답의 첫 조각 몇 개) */
const PREFETCH_MAX = 3
/** 마지막 합성 뒤 이만큼 쉬었으면 말 시작 때 예열한다 */
const WARM_IDLE_MS = 4_000
/** 조각 오류가 이만큼 이어지면 합성기가 고장 난 것으로 본다 */
const ERRORS_MAX = 2

export class TtsRouter implements SpeechPort {
  private queue: Item[] = []
  private gen = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  /** 문구 캐시: 글 → 지우지 않는 WAV (합성기가 바뀌면 비운다) */
  private phrases = new Map<string, string>()
  /** 문구 캐시에 넣기로 한 글 (다시 띄우면 다시 만든다) */
  private wanted = new Set<string>()
  private pre: Pre[] = []
  private lastSynth = 0
  private errors = 0
  private restarted = false
  private restarting = false
  private disposed = false
  silentReason: string | null = null

  constructor(
    private out: PlayerPort,
    private st: SynthPort | null,
    private o: RouterOptions
  ) {
    if (st) this.watch(st)
    else this.silentReason = '합성기가 없습니다'
  }

  /** 내려놓은 합성기가 늦게 끝나도 지금 합성기를 건드리지 않는다 */
  private watch(st: SynthPort): void {
    st.on('exit', (why) => {
      if (this.st === st) this.fail(why)
    })
  }

  /** 소리로 읽는 중인가 (다시 띄우는 중도 포함). null이면 글로만 보인다 */
  get engine(): 'supertonic' | null {
    return this.st || this.restarting ? 'supertonic' : null
  }

  private unlink(path: string): void {
    ;(this.o.unlink ?? ((p) => rmSync(p, { force: true })))(path)
  }

  private reading(text: string, before?: string): string {
    return toReading(text, { before, dict: this.o.dict })
  }

  speak(id: string, raw: string, first = false, before = ''): void {
    if (this.disposed || !this.engine) return this.out.skip(id)
    const it: Item = { id, text: this.reading(raw, before), gen: this.gen, first }
    this.queue.push(it)
    if (this.st) this.submit(it, this.st)
  }

  private submit(it: Item, st: SynthPort): void {
    // 읽을 글자가 없는 조각(문장부호·이모지만)은 합성기가 오류를 내므로 보내지 않는다
    if (!/[\p{L}\p{N}]/u.test(it.text)) {
      it.skip = true
      return this.flush()
    }
    const cached = this.phrases.get(it.text)
    if (cached) {
      it.path = cached
      it.keep = true
      it.src = 'cache'
      return this.flush()
    }
    const k = this.pre.findIndex((p) => p.text === it.text && !p.failed)
    const pre = k >= 0 ? this.pre.splice(k, 1)[0] : null
    this.arm()
    const wait = pre ? (pre.path ? Promise.resolve({ path: pre.path, ms: 0 }) : pre.wait) : st.synth(it.text, it.first)
    if (pre) it.src = 'prefetch'
    else this.lastSynth = Date.now()
    const live = (): boolean => this.st === st && it.gen === this.gen && this.queue.includes(it)
    wait.then(
      (r) => {
        if (!live()) return this.unlink(r.path)
        this.errors = 0
        it.path = r.path
        it.ms = r.ms
        it.src ??= 'synth'
        this.flush()
        this.rearm()
      },
      (e: Error) => {
        if (!live()) return
        if (++this.errors >= ERRORS_MAX) return this.fail(e.message)
        this.o.log?.({ t: 'st_error', id: it.id, message: e.message })
        it.skip = true
        this.flush()
        this.rearm()
      }
    )
  }

  /** 대기열 앞에서부터 준비된 조각만 순서대로 재생한다 */
  private flush(): void {
    while (this.queue[0]?.path || this.queue[0]?.skip) {
      const it = this.queue.shift()!
      if (it.skip) {
        this.out.skip(it.id)
        continue
      }
      this.out.play(it.id, it.path!, !it.keep)
      this.o.log?.({ t: 'st_synth', id: it.id, ms: it.ms ?? 0, chars: it.text.length, src: it.src })
    }
    if (!this.queue.length) this.disarm()
  }

  /** 지금 바로 읽을 수 있는 글인가 (문구 캐시·미리 합성 끝남). 소리가 없으면 기다릴 것도 없다 */
  ready(raw: string): boolean {
    if (!this.engine) return true
    const text = this.reading(raw)
    return this.phrases.has(text) || this.pre.some((p) => p.text === text && !!p.path)
  }

  /** 고정 문구를 한 번 합성해 둔다 (여는 말·안내). 실패해도 조용히 넘어간다 */
  preload(texts: string[]): Promise<void> {
    for (const t of texts) this.wanted.add(this.reading(t))
    return this.fillPhrases()
  }

  private async fillPhrases(): Promise<void> {
    const st = this.st
    if (!st) return
    await Promise.all(
      [...this.wanted]
        .filter((t) => !this.phrases.has(t))
        .map((t) =>
          st.synth(t).then(
            (r) => {
              if (this.st === st) this.phrases.set(t, r.path)
              else this.unlink(r.path)
            },
            () => {}
          )
        )
    )
  }

  /** 추측 대답의 조각을 미리 합성한다. 오래된 것부터 버린다 */
  prefetch(raw: string, first = false): void {
    const st = this.st
    const text = this.reading(raw)
    if (!st || this.phrases.has(text) || this.pre.some((p) => p.text === text)) return
    const p: Pre = { text, wait: st.synth(text, first) }
    this.lastSynth = Date.now()
    p.wait.then(
      (r) => {
        if (p.dropped) this.unlink(r.path)
        else p.path = r.path
      },
      () => {
        p.failed = true
        this.pre = this.pre.filter((x) => x !== p)
      }
    )
    this.pre.push(p)
    while (this.pre.length > PREFETCH_MAX) this.drop(this.pre.shift()!)
    this.o.log?.({ t: 'st_prefetch', chars: text.length })
  }

  private drop(p: Pre): void {
    p.dropped = true
    if (p.path) this.unlink(p.path)
  }

  /** 사용자가 말을 시작했다: 한동안 합성이 없었으면 데운다 */
  warm(): void {
    if (!this.st?.warm || this.queue.length || Date.now() - this.lastSynth < WARM_IDLE_MS) return
    this.lastSynth = Date.now()
    this.st.warm()
  }

  private dropCaches(): void {
    for (const p of this.pre.splice(0)) this.drop(p)
    this.phrases.clear() // 파일은 합성기 임시 폴더와 함께 지워진다
  }

  /** 진행이 synthTimeoutMs 동안 없으면 시간 초과로 본다 (조각마다가 아니라 "마지막 진행 뒤" 기준) */
  private arm(): void {
    if (this.timer || !this.queue.length) return
    const ms = this.o.synthTimeoutMs ?? SUPERTONIC_DEFAULTS.synthTimeoutMs
    this.timer = setTimeout(() => {
      this.timer = null
      if (this.queue.length) this.fail(`Supertonic 합성이 ${(ms / 1000).toFixed(0)}초 안에 끝나지 않았습니다`)
    }, ms)
  }

  private disarm(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private rearm(): void {
    this.disarm()
    this.arm()
  }

  /** 합성기를 내려놓고 한 번은 다시 띄운다. 또 실패하면 소리 없이 글로만 이어 간다 */
  private fail(reason: string): void {
    const st = this.st
    if (!st) return
    this.st = null
    this.errors = 0
    this.disarm()
    st.stop()
    this.dropCaches()
    // 만들어 둔 파일은 내려놓은 합성기의 폴더와 함께 지워진다: 아직 재생하지 않은 조각은 다시 만든다
    for (const it of this.queue) {
      it.path = undefined
      it.keep = false
      it.src = undefined
    }
    if (!this.o.restart || this.restarted) return this.silence(reason)
    this.restarted = this.restarting = true
    this.o.log?.({ t: 'st_restart', reason })
    this.o.restart().then(
      (next) => {
        this.restarting = false
        if (this.disposed) return next.stop()
        this.st = next
        this.watch(next)
        for (const it of [...this.queue]) this.submit(it, next)
        void this.fillPhrases()
      },
      (e: Error) => {
        this.restarting = false
        if (!this.disposed) this.silence(`${reason}. 다시 띄우지 못했습니다: ${e.message}`)
      }
    )
  }

  private silence(reason: string): void {
    this.silentReason = reason
    for (const it of this.queue.splice(0)) this.out.skip(it.id)
    this.o.onSilent(reason)
  }

  /** 말 끊기·멈춤: 합성 대기 조각을 버리고 재생을 멈춘다 */
  stopSpeaking(): void {
    this.gen++
    this.queue = []
    this.disarm()
    // 기다리던 합성(미리 합성 포함)도 버린다: 다음 대답이 그 뒤에 줄 서지 않게
    if (this.st) {
      this.st.cancel()
      for (const p of this.pre.splice(0)) this.drop(p)
    }
    this.out.stopSpeaking()
  }

  /** 대화 모드 끄기 */
  dispose(): void {
    this.disposed = true
    this.disarm()
    this.queue = []
    this.dropCaches()
    this.st?.stop()
    this.st = null
  }
}
