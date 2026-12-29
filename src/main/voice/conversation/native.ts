/**
 * 음성 대화 네이티브 연결.
 *
 * - AudioIO: rvaudio 헬퍼(Swift) — 마이크(voice processing 에코 제거) 또는 파일 주입 입력, 합성기(supertonic.ts)가 만든 WAV 재생을 한 AVAudioEngine에서.
 *   32ms(16kHz 512샘플) 프레임을 'frame'으로, TTS 시작·끝을 'tts_start'·'tts_done'으로 낸다.
 * - AppleAsr: appleasr 헬퍼 상주 — 말 조각을 임시 WAV로 넘기면 Apple SpeechAnalyzer(ko-KR, 온디바이스)로 글자를 돌려준다.
 * - Vad: silero VAD(sherpa-onnx-node). 재생 중에는 strict(임계 0.8 + 최근 에코 수준 +6dB, EchoGate)로 스피커 소리를 말로 잡지 않는다.
 *   에코 수준은 말로 인정하지 않은 프레임으로만 잰다: 사용자 목소리가 기준을 끌어올려 끼어들기가 늦게 잡히던 문제를 막는다.
 * 헬퍼는 native/voice/build/Voice.app 안에 있다(scripts/build-voice.mjs). 렌더러는 이 모듈을 모른다(IPC로만).
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VOICE_POLICY } from '@shared/voice'
import { tagProc } from '../../proc-tags'

export interface VoicePaths {
  /** Voice.app/Contents/MacOS (rvaudio·appleasr가 있는 폴더) */
  helperDir: string
  /** silero_vad.onnx */
  vadModel: string
}

/** 줄 단위 JSON stdout 읽기 */
function lines(p: ChildProcess, onLine: (m: any) => void): void {
  let buf = ''
  p.stdout!.setEncoding('utf8')
  p.stdout!.on('data', (d: string) => {
    buf += d
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      if (!line.trim()) continue
      try {
        onLine(JSON.parse(line))
      } catch {
        /* 모르는 줄은 버린다 */
      }
    }
  })
}

export type AudioOpts = { mic: boolean; aec?: boolean; mute?: boolean; volume?: number }

/**
 * 엔진·서비스가 쓰는 소리 입출력. 맥은 AudioIO(rvaudio 마이크·스피커), 폰은 PhoneAudio(phone-audio.ts, 소리를 폰으로만 보낸다).
 * 사건: 'frame'(Float32 512샘플, 시작 ts) · 'tts_start'{id,ts,lat} · 'tts_done'{id,ts} · 'tts_stopped'{ts} · 'exit'(code) · 'stderr'(글)
 */
export interface AudioPort extends EventEmitter {
  start(o: AudioOpts): Promise<unknown>
  play(id: string, path: string, rm?: boolean): void
  /** 소리 없이 지나가는 조각: 'tts_start' 없이 'tts_done'만 낸다 (나중에, 부른 순서대로) */
  skip(id: string): void
  stopSpeaking(): void
  setVolume(v: number): void
  duck?(on: boolean): void
  /** 재생 중에도 입력을 살린다 (폰 수화기, phone-audio.ts). 없으면 늘 정해진 대로 */
  listenWhilePlaying?(on: boolean): void
  inject?(id: string, path: string, endMs?: number): void
  stop(): void
}

/** 끼어들기 감지 순간 재생 소리를 이 비율로 줄인다 (확정되면 멈추고, 아니면 되돌린다) */
export const DUCK_RATIO = 0.25

export class AudioIO extends EventEmitter implements AudioPort {
  private p: ChildProcess | null = null
  info: any = null
  /** 재생 볼륨 (mute면 0). duck은 이 값의 DUCK_RATIO */
  private vol = 1
  private ducked = false

  constructor(private bin: string) {
    super()
  }

  start(o: AudioOpts): Promise<any> {
    const args = [o.mic ? '--mic' : '--file']
    if (o.mic && o.aec === false) args.push('--no-aec')
    if (o.mute) args.push('--mute')
    else if (o.volume != null) args.push('--volume', String(o.volume))
    this.vol = o.mute ? 0 : (o.volume ?? 1)
    const p = spawn(this.bin, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    this.p = p
    tagProc(p, 'voice')
    p.stderr!.on('data', (d) => this.emit('stderr', String(d)))
    p.on('exit', (code) => {
      if (this.p === p) this.p = null
      this.emit('exit', code)
    })
    p.on('error', (e) => this.emit('error', { message: e.message }))
    lines(p, (m) => {
      if (m.t === 'pcm') {
        const b = Buffer.from(m.d, 'base64')
        const f = new Float32Array(b.length / 2)
        for (let k = 0; k < f.length; k++) f[k] = b.readInt16LE(k * 2) / 32768
        this.emit('frame', f, m.ts)
      } else {
        if (m.t === 'ready') this.info = m
        this.emit(m.t, m)
      }
    })
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('소리 도우미가 20초 안에 준비되지 않았습니다')), 20_000)
      this.once('ready', (m) => {
        clearTimeout(t)
        resolve(m)
      })
      this.once('error', (m) => {
        clearTimeout(t)
        reject(new Error(m.message))
      })
      this.once('exit', (code) => {
        clearTimeout(t)
        reject(new Error(`소리 도우미가 끝났습니다 (코드 ${code})`))
      })
    })
  }

  private cmd(o: unknown): void {
    if (this.p?.stdin?.writable) this.p.stdin.write(JSON.stringify(o) + '\n')
  }
  /** 합성기가 만든 WAV를 순서대로 재생한다. rm이면 헬퍼가 읽은 뒤 지운다 */
  play(id: string, path: string, rm = true): void {
    this.cmd({ cmd: 'play', id, path, rm })
  }
  skip(id: string): void {
    this.cmd({ cmd: 'skip', id })
  }
  stopSpeaking(): void {
    this.cmd({ cmd: 'stop' })
  }
  setVolume(v: number): void {
    this.vol = v
    this.cmd({ cmd: 'volume', v: this.ducked ? v * DUCK_RATIO : v })
  }
  /** 끼어들기 감지: 재생 소리를 바로 줄인다(on) / 되돌린다 */
  duck(on: boolean): void {
    if (this.ducked === on) return
    this.ducked = on
    if (this.vol > 0) this.cmd({ cmd: 'volume', v: on ? this.vol * DUCK_RATIO : this.vol })
  }
  /** 파일 모드: WAV를 입력 흐름에 실시간 속도로 섞는다. endMs를 주면 그 위치를 말 끝(정답)으로 기록한다 */
  inject(id: string, path: string, endMs?: number): void {
    this.cmd({ cmd: 'inject', id, path, endMs })
  }
  stop(): void {
    const p = this.p
    this.cmd({ cmd: 'quit' })
    setTimeout(() => p?.kill('SIGTERM'), 300)
  }
}

export function wavBytes(pcm: Float32Array, rate = 16000): Buffer {
  const buf = Buffer.alloc(44 + pcm.length * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + pcm.length * 2, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(pcm.length * 2, 40)
  for (let i = 0; i < pcm.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), 44 + i * 2)
  return buf
}

export interface Recognizer {
  start(): Promise<void>
  transcribe(pcm: Float32Array): Promise<string>
  stop(): void
}

/** Apple SpeechAnalyzer 상주 인식기 (appleasr --stdin). 조각을 임시 WAV로 넘긴다 */
export class AppleAsr implements Recognizer {
  private p: ChildProcess | null = null
  private dir = ''
  private n = 0
  private waiters = new Map<string, (text: string) => void>()
  private ready: Promise<void> | null = null

  constructor(
    private bin: string,
    private locale: string = VOICE_POLICY.asrLocale
  ) {}

  start(): Promise<void> {
    if (this.ready) return this.ready
    this.dir = mkdtempSync(join(tmpdir(), 'maero-voice-'))
    const p = spawn(this.bin, ['--locale', this.locale, '--stdin'], { stdio: ['pipe', 'pipe', 'pipe'] })
    this.p = p
    tagProc(p, 'voice')
    this.ready = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('음성 인식기가 60초 안에 준비되지 않았습니다')), 60_000)
      lines(p, (m) => {
        if (m.t === 'ready') {
          clearTimeout(t)
          resolve()
        } else if (m.t === 'error') {
          clearTimeout(t)
          reject(new Error(String(m.message)))
        } else if (m.t === 'result') {
          const w = this.waiters.get(m.path)
          if (w) {
            this.waiters.delete(m.path)
            w(cleanText(String(m.text ?? '')))
          }
          rmSync(m.path, { force: true })
        }
      })
      p.on('exit', (code) => {
        clearTimeout(t)
        reject(new Error(`음성 인식기가 끝났습니다 (코드 ${code})`))
        for (const w of this.waiters.values()) w('')
        this.waiters.clear()
        if (this.p === p) {
          this.p = null
          this.ready = null
        }
      })
    })
    return this.ready
  }

  async transcribe(pcm: Float32Array): Promise<string> {
    await this.start()
    const path = join(this.dir, `seg-${++this.n}.wav`)
    writeFileSync(path, wavBytes(pcm))
    return new Promise((resolve) => {
      this.waiters.set(path, resolve)
      this.p?.stdin?.write(path + '\n')
    })
  }

  stop(): void {
    this.p?.stdin?.end()
    this.p?.kill('SIGTERM')
    this.p = null
    this.ready = null
    if (this.dir) rmSync(this.dir, { recursive: true, force: true })
  }
}

// 방송 자막 학습 흔적 환각만 버린다
const HALLUCINATION = [/^(시청해\s*주셔서\s*(감사|고맙)합니다|구독과\s*좋아요.*|(mbc|kbs|sbs|ytn|jtbc)\s*뉴스.{0,10}(입니다|였습니다))[.!\s]*$/i, /^자막\s*(제공|제작|by).{0,20}$/i]
export function cleanText(raw: string): string {
  const t = raw.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()
  if (HALLUCINATION.some((r) => r.test(t))) return ''
  return t
}

// sherpa-onnx-node는 네이티브 모듈이라 번들에 넣지 않고 실행할 때 읽는다 (main 번들은 CJS라 require가 있다)
const nodeRequire: NodeJS.Require = typeof require === 'function' ? require : createRequire(join(process.cwd(), 'noop.js'))

function makeVad(model: string, threshold: number): any {
  const sherpa = nodeRequire('sherpa-onnx-node')
  return new sherpa.Vad(
    { sileroVad: { model, threshold, minSilenceDuration: 0.05, minSpeechDuration: 0.064, windowSize: 512, maxSpeechDuration: 60 }, sampleRate: 16000, debug: 0, numThreads: 1 },
    60
  )
}

export function rmsDb(f: Float32Array): number {
  let a = 0
  for (let i = 0; i < f.length; i++) a += f[i] * f[i]
  return 10 * Math.log10(a / f.length + 1e-12)
}

export interface VoiceDetector {
  feed(frame: Float32Array, strict: boolean): { voiced: boolean; db: number }
}

/**
 * 재생 중 말 판정의 에너지 문턱. 최근 1.5초 "말로 인정하지 않은" 프레임 수준(80번째 백분위)을 에코 수준으로 보고,
 * 그보다 marginDb 이상 커야 말로 인정한다. 말로 인정한 프레임은 기준에 넣지 않는다(사용자 목소리가 문턱을 올려 자기 말을 가리지 않게).
 */
export class EchoGate {
  /** 재생 중 말로 인정할 최소 에너지(dBFS) */
  strictMinDb = -38
  marginDb = 6
  private recent: number[] = []

  reset(): void {
    this.recent.length = 0
  }

  check(db: number, detected: boolean): boolean {
    const sorted = [...this.recent].sort((a, b) => a - b)
    const echoDb = sorted.length >= 8 ? sorted[Math.floor(sorted.length * 0.8)] : -30
    const voiced = detected && db > Math.max(this.strictMinDb, echoDb + this.marginDb)
    if (!voiced) {
      this.recent.push(db)
      if (this.recent.length > 47) this.recent.shift()
    }
    return voiced
  }
}

export class Vad implements VoiceDetector {
  private normal: any
  private strict: any
  readonly gate = new EchoGate()

  constructor(model: string) {
    this.normal = makeVad(model, 0.5)
    this.strict = makeVad(model, 0.8)
  }

  feed(frame: Float32Array, strict: boolean): { voiced: boolean; db: number } {
    this.normal.acceptWaveform(frame)
    this.strict.acceptWaveform(frame)
    while (!this.normal.isEmpty()) this.normal.pop()
    while (!this.strict.isEmpty()) this.strict.pop()
    const db = rmsDb(frame)
    if (!strict) {
      this.gate.reset()
      return { voiced: this.normal.isDetected(), db }
    }
    return { voiced: this.gate.check(db, this.strict.isDetected()), db }
  }
}
