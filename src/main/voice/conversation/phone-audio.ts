/**
 * 폰 음성 대화의 소리 입출력 (AudioPort 구현). 맥 대화의 AudioIO(rvaudio) 자리에 끼운다: 엔진·앞단·목소리·승인 규칙은 그대로다.
 *
 * - 입력: 폰이 WebSocket으로 보내는 16kHz 16비트 모노 조각(push)을 512샘플(32ms) 프레임으로 잘라 'frame'으로 낸다. 디스크에 쓰지 않는다.
 *   시각은 도착 시각이 아니라 소리 길이로 센다(네트워크가 흔들려도 침묵 길이가 흔들리지 않게). 가장 빨리 온 조각을 기준으로 맞춘다.
 * - 출력: 합성기가 만든 WAV(play)를 PCM으로 읽어 폰으로만 보낸다. 맥 스피커를 여는 프로그램은 띄우지 않는다.
 *   'tts_start'·'tts_done'은 폰이 실제로 재생을 시작·끝냈다고 알려 올 때 낸다. 알림이 끊기면 길이 + 여유 뒤에 끝난 것으로 본다.
 * - 되돌아온 소리: 폰이 재생하는 동안과 끝난 직후(TAIL_MS)의 입력은 무음으로 바꾼다. 폰 알림과 마이크 조각은 같은 연결로 순서대로 오므로
 *   시각을 맞추지 않아도 된다. 그래서 스피커로 들을 때는 말로 끼어들 수 없고 화면을 눌러 멈춘다.
 *   수화기로 들을 때만(listenWhilePlaying, 시험 기능) 되울림보다 뚜렷하게 큰 소리를 남긴다(EchoGate).
 */
import { EventEmitter } from 'node:events'
import { readFile, rm } from 'node:fs/promises'
import type { AudioPort } from './native'

const FRAME = 512
const FRAME_MS = 32
/** 재생이 끝난 뒤 이만큼(입력 소리 길이 기준) 더 무음으로 본다: 스피커 잔향·폰 출력 지연 */
const TAIL_MS = 300
/** 예상보다 이만큼 늦게 오면 그사이 소리가 빠진 것으로 보고 시각을 다시 맞춘다 */
const REANCHOR_MS = 1000
/** 재생 끝 알림을 기다리는 여유 */
const DONE_GRACE_MS = 4000

export interface Pcm {
  rate: number
  /** 16비트 리틀엔디언 모노 */
  data: Buffer
}

/** 폰으로 보내는 쪽 */
export interface PhoneLink {
  audio(id: string, pcm: Pcm): void
  stop(): void
}

/** 16비트 PCM WAV를 읽는다 (여러 채널이면 첫 채널) */
export function readWav(b: Buffer): Pcm {
  if (b.length < 12 || b.toString('ascii', 0, 4) !== 'RIFF') throw new Error('WAV가 아닙니다')
  let off = 12
  let rate = 0
  let ch = 1
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4)
    const size = b.readUInt32LE(off + 4)
    const at = off + 8
    if (id === 'fmt ') {
      ch = b.readUInt16LE(at + 2)
      rate = b.readUInt32LE(at + 4)
      if (b.readUInt16LE(at + 14) !== 16) throw new Error('16비트 WAV만 읽습니다')
    } else if (id === 'data') {
      const raw = b.subarray(at, Math.min(b.length, at + size))
      const n = Math.floor(raw.length / 2 / ch)
      if (!rate || !n) throw new Error('소리가 비어 있습니다')
      if (ch === 1) return { rate, data: raw.subarray(0, n * 2) }
      const data = Buffer.alloc(n * 2)
      for (let i = 0; i < n; i++) data.writeInt16LE(raw.readInt16LE(i * 2 * ch), i * 2)
      return { rate, data }
    }
    off = at + size + (size & 1)
  }
  throw new Error('WAV에 소리가 없습니다')
}

/** 이보다 작은 소리(RMS)는 재생 중에 듣지 않는다 (약 -40dBFS) */
const GATE_MIN = 0.01
/** 지금까지 들린 되울림 크기보다 이만큼(약 8dB) 커야 사용자 말로 본다 */
const GATE_MARGIN = 2.5
/** 재생이 시작된 직후에는 되울림 크기를 재기만 한다 */
const GATE_LEARN_MS = 300
/** 큰 소리 뒤 이만큼은 음절 사이로 보고 이어 듣는다 */
const GATE_HOLD_MS = 160

/** 재생 중 입력 거르기: 되울림 크기를 따라가며 그보다 뚜렷하게 큰 소리만 남긴다 */
export class EchoGate {
  private floor = 0
  private age = 0
  private hold = 0

  /** 새 재생이 시작됐다 */
  begin(): void {
    this.age = 0
    this.hold = 0
  }

  pass(f: Float32Array): boolean {
    let sum = 0
    for (const v of f) sum += v * v
    const rms = Math.sqrt(sum / f.length)
    this.age += FRAME_MS
    const learning = this.age <= GATE_LEARN_MS
    const loud = !learning && rms >= Math.max(GATE_MIN, this.floor * GATE_MARGIN)
    // 큰 소리에는 천천히 따라간다: 사용자 말은 지나가고, 계속 큰 되울림은 약 2초 안에 막힌다
    const k = learning ? 0.4 : loud ? 0.02 : 0.1
    this.floor = learning ? Math.max(rms, this.floor * 0.9) : this.floor + (rms - this.floor) * k
    if (loud) this.hold = GATE_HOLD_MS
    else this.hold = Math.max(0, this.hold - FRAME_MS)
    return loud || this.hold > 0
  }
}

type Out = { ms: number; started: boolean; timer?: ReturnType<typeof setTimeout> }

export class PhoneAudio extends EventEmitter implements AudioPort {
  private rest = Buffer.alloc(0)
  /** 지금까지 받은 소리 길이 */
  private inMs = 0
  private anchor: number | null = null
  private gen = 0
  private chain: Promise<void> = Promise.resolve()
  private out = new Map<string, Out>()
  private playEnd = 0
  private echo = false
  private gateUntil = 0
  private listening = false
  private gate = new EchoGate()
  private closed = false
  /** 폰으로 보낸 시각 (지연 기록용, 최근 것만) */
  private sent = new Map<string, number>()

  constructor(
    private link: PhoneLink,
    private o: { now?: () => number; oneWayMs?: () => number } = {}
  ) {
    super()
  }

  private now(): number {
    return (this.o.now ?? Date.now)()
  }

  /** 폰→맥 편도 추정: 도착 시각에서 빼면 폰에서 일어난 시각에 가깝다 */
  private phoneNow(): number {
    return this.now() - (this.o.oneWayMs?.() ?? 0)
  }

  start(): Promise<unknown> {
    return Promise.resolve({ rate: 16000 })
  }

  // ── 입력 ──

  /** 폰 마이크 조각 (16kHz 16비트 모노) */
  push(pcm: Buffer): void {
    if (this.closed || pcm.length < 2) return
    const all = this.rest.length ? Buffer.concat([this.rest, pcm]) : pcm
    const est = this.phoneNow() - (this.inMs + all.length / 32)
    if (this.anchor === null || est < this.anchor || est > this.anchor + REANCHOR_MS) this.anchor = est
    let off = 0
    for (; off + FRAME * 2 <= all.length; off += FRAME * 2) {
      const f = new Float32Array(FRAME)
      const covered = this.echo || this.inMs < this.gateUntil
      if (!covered || this.listening) for (let i = 0; i < FRAME; i++) f[i] = all.readInt16LE(off + i * 2) / 32768
      if (covered && this.listening && !this.gate.pass(f)) f.fill(0)
      const ts = this.anchor + this.inMs
      this.inMs += FRAME_MS
      this.emit('frame', f, ts)
      if (this.closed) return
    }
    this.rest = Buffer.from(all.subarray(off))
  }

  /** 수화기로 듣는 동안만 켠다. 꺼지면 재생 중 입력은 다시 모두 무음 */
  listenWhilePlaying(on: boolean): void {
    this.listening = on
  }

  // ── 출력 ──

  /** 소리 없이 지나가는 조각: 앞 조각을 보낸 뒤 끝났다고만 알린다 */
  skip(id: string): void {
    const gen = this.gen
    this.chain = this.chain.then(() => {
      if (gen === this.gen && !this.closed) this.emit('tts_done', { id, ts: this.now() })
    })
  }

  play(id: string, path: string, rmFile = true): void {
    this.queue(id, async () => {
      const b = await readFile(path)
      if (rmFile) await rm(path, { force: true })
      return readWav(b)
    })
  }

  /** 준비(읽기·합성)는 바로 시작하고, 보내기는 부른 순서대로 한다 */
  private queue(id: string, load: () => Promise<Pcm>): void {
    if (this.closed) return
    const gen = this.gen
    const p = load().catch((e: Error) => e)
    this.chain = this.chain.then(async () => {
      const r = await p
      if (gen !== this.gen || this.closed) return
      if (r instanceof Error) {
        this.emit('stderr', `폰으로 보낼 소리를 만들지 못했습니다: ${r.message}`)
        this.emit('tts_done', { id, ts: this.now() })
        return
      }
      const ms = (r.data.length / 2 / r.rate) * 1000
      const it: Out = { ms, started: false }
      this.out.set(id, it)
      this.sent.set(id, this.now())
      if (this.sent.size > 40) this.sent.delete(this.sent.keys().next().value!)
      this.playEnd = Math.max(this.playEnd, this.now()) + ms
      it.timer = setTimeout(() => this.finish(id), this.playEnd - this.now() + DONE_GRACE_MS)
      this.link.audio(id, r)
    })
  }

  sentAt(id: string): number | null {
    return this.sent.get(id) ?? null
  }

  /** 폰: 이 조각의 재생을 시작했다. lat은 폰의 출력 지연(ms) */
  onStart(id: string, lat: number): void {
    const it = this.out.get(id)
    if (!it || it.started || this.closed) return
    it.started = true
    if (!this.echo) this.gate.begin()
    this.echo = true
    this.emit('tts_start', { id, ts: this.phoneNow() + lat, lat })
  }

  /** 폰: 이 조각의 재생이 끝났다 */
  onDone(id: string): void {
    this.finish(id)
  }

  /** 폰: 멈추라는 말을 받고 재생을 멈췄다 */
  onStopped(): void {
    if (![...this.out.values()].some((x) => x.started)) this.quiet()
  }

  private quiet(): void {
    if (!this.echo) return
    this.echo = false
    this.gateUntil = this.inMs + TAIL_MS
  }

  private finish(id: string): void {
    const it = this.out.get(id)
    if (!it || this.closed) return
    clearTimeout(it.timer)
    this.out.delete(id)
    this.quiet()
    this.emit('tts_done', { id, ts: this.phoneNow() })
  }

  stopSpeaking(): void {
    this.gen++
    this.clearOut()
    this.link.stop()
    // 폰이 멈췄다고 알릴 때까지는 되돌아온 소리로 본다. 알림이 없으면 잠시 뒤 푼다
    if (this.echo) setTimeout(() => this.onStopped(), 1000).unref?.()
    this.emit('tts_stopped', { ts: this.now() })
  }

  private clearOut(): void {
    for (const x of this.out.values()) clearTimeout(x.timer)
    this.out.clear()
    this.playEnd = 0
  }

  /** 크기는 폰의 음량 버튼으로 정한다 */
  setVolume(): void {}

  stop(): void {
    if (this.closed) return
    this.closed = true
    this.gen++
    this.clearOut()
    this.rest = Buffer.alloc(0)
    this.link.stop()
  }
}
