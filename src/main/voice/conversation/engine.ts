/**
 * 음성 대화 엔진. 오디오 프레임 → VAD → 말 끝 → 인식 → 응답(Responder) → 조각 TTS.
 *
 * - 말 끝 판정(적응형 꼬리): 쉼에서 한 인식이 모든 말소리를 덮고 끝맺은 말(turnComplete, route.isTurnComplete)이면 tailMs,
 *   아니면(연결 어미·조사로 끝남, 인식이 아직 안 끝남) longTailMs만큼 침묵을 기다린다. 소리는 말 끝 확정 뒤에만 낸다.
 * - 초안(추측 실행): 말하는 도중에도 부분 인식으로 대답 초안을 미리 만든다.
 *   · 짧은 쉼(specMs 침묵)마다, 그리고 말이 이어지는 동안 draftMs마다 그때까지의 음성을 인식한다.
 *   · 인식 글이 지금 초안과 같으면(공백·문장부호 무시) 초안을 그대로 두고, 다르면 이전 초안을 끊고 새 초안을 부른다.
 *   · 말 끝에서 마지막 인식이 모든 말소리를 덮으면 그 글이 최종이고, 아니면 한 번 더 인식한다. 최종 글이 초안과 같으면 초안을 그대로 확정
 *     (이미 받은 조각·미리 합성한 소리를 바로 재생), 다르면 초안을 버리고 새로 부른다. 끊긴 초안이 있었으면 다음 메시지에 [정정]을 붙인다.
 *   · 비용 상한: 살아 있는 초안은 늘 1개(새 초안 전에 이전 것을 끊는다), 말하는 중 초안은 끝맺은 말로 보일 때만(turnComplete)·draftGapMs 간격,
 *     모든 초안은 분당 draftPerMin개까지. 말하는 중 "넷플릭스에서"처럼 끝맺지 않은 글로는 모델을 부르지 않는다.
 * - 응답은 Responder가 만든다(앞단 Haiku 또는 모델 없는 즉답). 'say' 글자 흐름을 첫 구절/문장 단위로 바로 TTS에 보낸다.
 * - 여는 말(opener): openerFor가 고른 말("네,")을 확정 순간에 바로 읽을 수 있는 조각이 없으면 먼저 읽고, 대답 첫 조각이 여는 말이면 빼고 읽는다.
 *   앞단도 S를 짧은 여는 말("아,", "음,")로 시작하므로(route.FRONT_SYSTEM) 보통은 첫 토큰과 함께 온 여는 말이 문구 캐시로 바로 소리 난다.
 * - 확정되고 응답이 끝나면 'routed'를 낸다: 이때 세션 넘기기·핸즈프리 같은 실제 일을 시작한다(추측 단계에서는 부작용 없음).
 * - announce(): 사용자 말과 상관없이 읽을 글(세션 답 요약 등). 지금 대답·말하는 중이면 끝난 뒤에 읽는다.
 * - 끼어들기: 재생 중 사용자 말이 잡히면 바로 소리를 줄이고(duck), 말이 bargeInMs만큼 쌓이면(짧은 틈은 반만 깎는다) TTS 즉시 중단 + 응답 interrupt.
 *   실제 대답 소리가 나기 전(여는 말 "네,"만 난 때 포함)에 이어 말했고 아직 일을 시작하지 않았으면, 앞말을 버리지 않고 carry에 두었다가
 *   뒷말과 합쳐 한 요청으로 보낸다(초안도 합친 글로 만든다). 취소 말(joinable=false)이면 합치지 않고, 뒤에 온 소리가 말이 아니었으면 앞말을 다시 보낸다.
 *   이미 일을 시작한 턴(routed, retakable=false)은 합치지 않는다(두 번 실행 방지). 끊긴 말은 'cut'으로 알려 기록에 남긴다.
 *   보낸 조각이 아직 합성 중이어도(Supertonic) 멈춤을 보내 늦게 나온 소리가 재생되지 않게 한다. 말이 아니었으면 줄인 소리를 되돌린다.
 * - 말하기는 tts 손잡이(TtsRouter, supertonic.ts)로 한다. 말 시작 때 합성기를 데운다(warm).
 *   재생 중에는 VAD를 strict로 바꿔 스피커 소리를 말로 잡지 않는다(마이크 모드는 voice processing 에코 제거도 켬).
 */
import { EventEmitter } from 'node:events'
import { Chunker, isInterjection, openerKey, type FirstChunk } from './chunker'
import type { AudioPort, Recognizer, VoiceDetector } from './native'
import { isEcho } from './progress'
import type { SpeechPort } from './supertonic'

export type EngineConfig = {
  /** 끝맺은 말일 때의 말 끝 꼬리 (turnComplete가 없으면 늘 이것) */
  tailMs: number
  /** 끝맺지 않은 말(또는 인식 전)의 말 끝 꼬리 */
  longTailMs: number
  /** 이만큼 침묵하면 그때까지 음성을 인식해 초안을 만든다 (0=끔) */
  specMs: number
  /** 말하는 중 이만큼 지날 때마다 부분 인식으로 초안을 갱신한다 (0=끔: 쉼에서만) */
  draftMs: number
  /** 말하는 중 초안 LLM 호출 최소 간격 */
  draftGapMs: number
  /** 분당 초안 LLM 호출 상한 (넘으면 말 끝에서만 부른다) */
  draftPerMin: number
  chunked: boolean
  bargeIn: boolean
  bargeInMs: number
  /** 재생 중 말이 이만큼 잡히면 소리를 줄인다 (0=끔) */
  duckMs: number
  minSpeechMs: number
  prerollMs: number
  /** 첫 조각 규칙. Supertonic은 첫 합성이 느려서 'short'(약 10자) */
  firstChunk: FirstChunk
  /** 여는 말 켜기 (무엇을 말할지는 openerFor) */
  opener: boolean
  /** 확정 전 초안의 첫 조각을 미리 합성 (Supertonic) */
  prefetch: boolean
  /** "네," 같은 여는 말을 첫 조각으로 따로 자르기 */
  interjection: boolean
  /** 되울림 걸러내기: 재생 중(끝난 직후 포함)에 시작한 말이 읽던 글과 같으면 버린다. 버린 일이 되풀이되면 bargeIn을 끄고 'echo-off'를 낸다 */
  echoGuard: boolean
}
export const DEFAULTS: EngineConfig = {
  tailMs: 300,
  longTailMs: 700,
  specMs: 120,
  draftMs: 500,
  draftGapMs: 300,
  draftPerMin: 40,
  chunked: true,
  bargeIn: true,
  bargeInMs: 160,
  duckMs: 64,
  minSpeechMs: 200,
  prerollMs: 400,
  firstChunk: 'normal',
  opener: true,
  prefetch: true,
  interjection: true,
  echoGuard: false
}

const FRAME_MS = 32
/** 소리를 줄인 뒤 말이 이만큼 없으면 되돌린다 */
const UNDUCK_MS = 400
/** 재생이 끝난 뒤 이 안에 시작한 말도 되울림인지 본다 */
const ECHO_TAIL_MS = 1500
/** 우리 소리(또는 말이 아닌 소리)에 연달아 이만큼 끊기면 말로 끊기를 끈다 */
const ECHO_LIMIT = 2

/** 응답 하나: 'first'(ts) → 'say'(읽을 글자 조각)… → 'done'(meta). interrupt로 끊는다 */
export interface ReplyStream extends EventEmitter {
  sentAt: number
  interrupt(): void
}
/** merged: user에 합쳐진 앞 턴 번호들 (기록에서 겹치지 않게 뺀다) */
export type Responder = (user: string, o: { correction: boolean; speculative: boolean; merged: number[] }) => ReplyStream
/** 끊긴 사용자 말. answered면 답하던 중, 아니면 답하기 전(다음 말과 합칠 수 있음) */
export type CutTurn = { id: number; user: string; merged: number[]; answered: boolean; spoken: string[] }

/** 부분 인식 한 번: voiceTs까지의 말소리를 덮는다 */
type AsrJob = { voiceTs: number; why: 'pause' | 'speech'; text: Promise<string>; ms?: number; result?: string }
type Seg = { frames: Float32Array[]; startTs: number; lastVoiceTs: number; voicedMs: number; job: AsrJob | null; lastPartialAt: number; /** 이 말이 시작될 때 읽던(방금 읽은) 글 */ over?: string; /** 재생을 끊고 시작한 말 */ cutIn?: boolean }
type Draft = { text: string; norm: string; reply: Reply; why: AsrJob['why'] }

/** 초안 비교용: 소문자, 공백·문장부호 제거 */
export function draftNorm(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

export class Reply {
  stream: ReplyStream | null = null
  confirmed = false
  cancelled = false
  /** 소리만 멈춤 (silence). 응답과 실제 일은 끝까지 간다 */
  muted = false
  llmDone = false
  routed = false
  meta: unknown = null
  queue: string[] = []
  chunks: string[] = []
  /** 실제로 읽은 글 (여는 말 포함, 뺀 조각 제외) */
  said: string[] = []
  pendingTts = new Set<string>()
  n = 0
  /** 먼저 읽은 여는 말 (대답 첫 조각에서 뺀다) */
  opener: string | null = null
  contentStarted = false
  /** 초안을 만든 인식 (pause면 미리 합성한다) */
  draftWhy: AsrJob['why'] | null = null
  /** user에 합쳐진 앞 턴 번호들 */
  merged: number[] = []
  t: Record<string, number> = {}
  constructor(
    readonly id: number,
    readonly user: string,
    readonly announce: string | null = null
  ) {}
}

/** 읽을 글을 흘려 넣는 손잡이 (announce) */
export interface Announcement {
  id: number
  push(delta: string): void
  end(): void
  cancel(): void
  /** 첫 소리가 났다 */
  started(): boolean
}

function concat(fs: Float32Array[]): Float32Array {
  const out = new Float32Array(fs.reduce((a, f) => a + f.length, 0))
  let o = 0
  for (const f of fs) {
    out.set(f, o)
    o += f.length
  }
  return out
}

/** 오디오 쪽 소리 줄이기 (rvaudio). 테스트 가짜에는 없을 수 있다 */
type DuckPort = { duck?(on: boolean): void }

export class Engine extends EventEmitter {
  cfg: EngineConfig
  /** 확정된 사용자 말에 먼저 읽을 여는 말. null이면 없음 (service가 route.openerFor로 정한다) */
  openerFor: (user: string) => string | null = () => null
  /** 인식 글이 끝맺은 말인가 (짧은 꼬리를 쓸지). null이면 늘 tailMs */
  turnComplete: ((text: string) => boolean) | null = null
  /** 앞말에 뒷말을 이어 붙여 한 요청으로 볼까 (취소 말이면 false). next가 ''이면 앞말을 미뤄 두어도 되는지만 묻는다 */
  joinable: (prior: string, next: string) => boolean = () => true
  /** 이미 routed된 턴이지만 바깥에서 한 일이 없어 다시 보내도 되는가 (잡담 답 등) */
  retakable: (meta: unknown) => boolean = () => false
  /** 답하기 전에 끊긴 앞말: 다음 말과 합친다 */
  private carry: { text: string; ids: number[] } | null = null
  /** 아직 처리가 끝나지 않은 말 조각 (듣는 중 + 마지막 인식을 기다리는 중) */
  private open = new Set<Seg>()
  private pre: Float32Array[] = []
  private run = 0
  private seg: Seg | null = null
  private draft: Draft | null = null
  private draftTimes: number[] = []
  private lastSpeechDraft = 0
  private reply: Reply | null = null
  private replyId = 0
  private needCorrection = false
  private asrChain: Promise<unknown> = Promise.resolve()
  private asrBusy = false
  private playing = false
  private ducked = false
  private lastBargeVoice = 0
  private lastSpeechEnd = 0
  private bargeAt = 0
  /** 되울림 비교용: 마지막으로 읽은 글과 끝난 시각 (프레임 시계) */
  private lastSaid = { text: '', end: 0 }
  private frameEnd = 0
  private echoes = 0
  private announcements: Reply[] = []
  private chunkers = new Map<number, Chunker>()
  enabled = true

  constructor(
    private audio: AudioPort,
    private asr: Recognizer,
    private vad: VoiceDetector,
    private responder: Responder,
    cfg: Partial<EngineConfig> = {},
    /** 말하기 손잡이 (TtsRouter) */
    private tts: SpeechPort
  ) {
    super()
    this.cfg = { ...DEFAULTS, ...cfg }
    audio.on('frame', (f: Float32Array, ts: number) => this.onFrame(f, ts))
    audio.on('speech_end', (m: any) => (this.lastSpeechEnd = m.ts))
    audio.on('tts_start', (m: any) => this.onTtsStart(m))
    audio.on('tts_done', (m: any) => this.onTtsDone(m))
    audio.on('tts_stopped', (m: any) => {
      this.playing = false
      this.unduck()
      if (this.bargeAt) {
        this.log({ t: 'barge_in_stop', ms: Math.round(m.ts - this.bargeAt) })
        this.bargeAt = 0
      }
    })
  }

  log(m: Record<string, unknown>): void {
    this.emit('log', { ts: Date.now(), ...m })
  }

  /** 재생 중이거나, 보낸 조각이 아직 합성 중(Supertonic은 첫 소리까지 약 0.3초)이면 멈춰야 한다 */
  private ttsBusy(r: Reply): boolean {
    return this.playing || r.pendingTts.size > 0
  }

  get busy(): boolean {
    return !!this.seg || (!!this.reply && !this.reply.cancelled)
  }

  private recognize(pcm: Float32Array): Promise<{ text: string; ms: number }> {
    const p = this.asrChain.then(async () => {
      const t0 = performance.now()
      const text = await this.asr.transcribe(pcm)
      return { text, ms: Math.round(performance.now() - t0) }
    })
    this.asrChain = p.catch(() => {})
    return p
  }

  private duck(on: boolean): void {
    if (this.ducked === on) return
    this.ducked = on
    ;(this.audio as unknown as DuckPort).duck?.(on)
    this.log({ t: 'duck', on })
  }

  private unduck(): void {
    if (this.ducked) this.duck(false)
  }

  private onFrame(f: Float32Array, ts: number): void {
    if (!this.enabled) return
    const end = ts + FRAME_MS
    this.frameEnd = end
    const busy = !!this.reply && !this.reply.cancelled
    const { voiced } = this.vad.feed(f, this.playing)
    this.pre.push(f)
    const maxPre = Math.ceil(this.cfg.prerollMs / FRAME_MS)
    if (this.pre.length > maxPre) this.pre.shift()

    if (!this.seg) {
      // 재생 중에는 짧은 틈(에코 제거·VAD 흔들림)을 반만 깎아 말이 이어진 것으로 본다
      this.run = voiced ? this.run + FRAME_MS : this.playing ? Math.max(0, this.run - FRAME_MS / 2) : 0
      if (this.playing && voiced) {
        this.lastBargeVoice = end
        if (this.cfg.duckMs && this.cfg.bargeIn && this.run >= this.cfg.duckMs) this.duck(true)
      } else if (this.ducked && end - this.lastBargeVoice >= UNDUCK_MS) this.duck(false)
      const need = this.playing ? this.cfg.bargeInMs : 64
      if (this.run >= need) {
        const over = this.cfg.echoGuard ? this.sayingNow(end) : ''
        const cutIn = busy && this.playing
        if (busy) {
          if (!this.cfg.bargeIn && this.playing) return
          this.bargeIn(end)
        }
        this.seg = { frames: [...this.pre], startTs: end - this.pre.length * FRAME_MS, lastVoiceTs: end, voicedMs: this.run, job: null, lastPartialAt: end, ...(over ? { over, cutIn } : {}) }
        this.open.add(this.seg)
        this.run = 0
        this.tts.warm?.()
        this.emit('state', 'listening')
        this.emit('speech', true)
        this.log({ t: 'speech_start' })
      } else if (!busy) this.pumpAnnouncement()
      return
    }

    const s = this.seg
    s.frames.push(f)
    if (voiced) {
      s.lastVoiceTs = end
      s.voicedMs += FRAME_MS
    }
    const silence = end - s.lastVoiceTs
    if (s.voicedMs >= this.cfg.minSpeechMs) {
      if (this.cfg.specMs && silence >= this.cfg.specMs && (!s.job || s.job.voiceTs < s.lastVoiceTs)) this.partial(s, end, 'pause')
      else if (this.cfg.draftMs && voiced && !this.asrBusy && end - s.lastPartialAt >= this.cfg.draftMs) this.partial(s, end, 'speech')
    }
    if (silence >= this.tailFor(s) || s.frames.length * FRAME_MS > 30_000) void this.endOfTurn(s, end)
  }

  /** 지금 읽고 있거나 방금 읽은 글 */
  private sayingNow(end: number): string {
    const r = this.reply
    if (r && !r.cancelled && r.said.length && this.ttsBusy(r)) return r.said.join(' ')
    return end - this.lastSaid.end < ECHO_TAIL_MS ? this.lastSaid.text : ''
  }

  /** 재생을 끊은 소리가 사용자 말이었는지 센다. 우리 소리·잡음에 연달아 끊기면 말로 끊기를 끈다 */
  private countEcho(s: Seg, real: boolean): void {
    if (!s.cutIn) return
    this.echoes = real ? 0 : this.echoes + 1
    if (this.echoes < ECHO_LIMIT || !this.cfg.bargeIn) return
    this.cfg.bargeIn = false
    this.log({ t: 'echo_off', count: this.echoes })
    this.emit('echo-off')
  }

  /** 이번 쉼에 쓸 꼬리: 모든 말소리를 덮은 인식이 끝맺은 말이면 짧게 */
  private tailFor(s: Seg): number {
    const { tailMs, longTailMs } = this.cfg
    if (!this.turnComplete || longTailMs <= tailMs) return tailMs
    const j = s.job
    return j && j.voiceTs >= s.lastVoiceTs && j.result !== undefined && this.turnComplete(j.result) ? tailMs : longTailMs
  }

  /** 지금까지의 말을 인식한다. 말이 이어지는 중이면 결과로 초안을 갱신한다 */
  private partial(s: Seg, end: number, why: AsrJob['why']): void {
    const job: AsrJob = { voiceTs: s.lastVoiceTs, why, text: Promise.resolve('') }
    s.job = job
    s.lastPartialAt = end
    this.asrBusy = true
    job.text = this.recognize(concat(s.frames)).then(
      (r) => {
        job.ms = r.ms
        job.result = r.text
        this.asrBusy = false
        return r.text
      },
      () => {
        this.asrBusy = false
        return ''
      }
    )
    void job.text.then((text) => {
      // 말 끝이 이미 났으면 endOfTurn이 이 결과를 쓴다. 더 새 인식이 있으면 그것을 기다린다
      if (this.seg !== s || s.job !== job || !text) return
      // 읽던 글이 되울린 것으로 초안을 만들지 않는다
      if (s.over && isEcho(text, s.over)) return
      this.updateDraft(text, why)
    })
  }

  /** 부분 인식 글로 초안을 갱신한다: 같으면 그대로, 다르면 이전 초안을 끊고 새로 */
  private updateDraft(text: string, why: AsrJob['why']): void {
    const full = this.combine(text)
    const norm = draftNorm(full.text)
    const d = this.draft
    if (d && !d.reply.cancelled && d.norm === norm) {
      // 쉼에서 같은 글이 다시 나오면 그 초안은 최종일 가능성이 크다: 첫 조각을 미리 합성한다
      if (why === 'pause' && d.why !== 'pause') {
        d.why = 'pause'
        d.reply.draftWhy = 'pause'
        if (d.reply.chunks.length) this.prefetchFirst(d.reply)
      }
      return
    }
    if (why === 'speech' && this.turnComplete && !this.turnComplete(text)) {
      // 말이 이어질 글: 모델은 부르지 않고, 낡은 초안만 끊는다
      if (d) this.cancelDraft('changed')
      return
    }
    const now = Date.now()
    this.draftTimes = this.draftTimes.filter((t) => now - t < 60_000)
    const gapOk = why === 'pause' || now - this.lastSpeechDraft >= this.cfg.draftGapMs
    if (!gapOk || this.draftTimes.length >= this.cfg.draftPerMin) {
      this.log({ t: 'draft_limited', why, gap: !gapOk, perMin: this.draftTimes.length })
      if (d) this.cancelDraft('limited')
      return
    }
    if (d) this.cancelDraft('changed')
    this.draftTimes.push(now)
    if (why === 'speech') this.lastSpeechDraft = now
    const reply = this.startReply(full.text, true, full.merged)
    reply.draftWhy = why
    this.draft = { text: full.text, norm, reply, why }
    this.log({ t: 'draft_llm', why, text: full.text })
  }

  private cancelDraft(why: string): void {
    const d = this.draft
    if (!d) return
    this.draft = null
    if (d.reply.cancelled) return
    d.reply.cancelled = true
    if (!d.reply.llmDone) d.reply.stream?.interrupt()
    this.needCorrection = true
    if (this.reply === d.reply) this.reply = null
    this.log({ t: 'draft_cancel', why, text: d.text })
  }

  /** 미뤄 둔 앞말이 있으면 이번 말 앞에 붙인다 */
  private combine(text: string): { text: string; merged: number[] } {
    const c = this.carry
    return c && this.joinable(c.text, text) ? { text: `${c.text} ${text}`, merged: c.ids } : { text, merged: [] }
  }

  private bargeIn(ts: number): void {
    const r = this.reply!
    // 앞말의 마지막 인식을 기다리는 중에 새 말이 시작됐다: 초안만 버린다. 앞말은 endOfTurn이 carry로 넘긴다
    if (!r.confirmed && this.draft?.reply === r) return this.cancelDraft('barge')
    // 실제 대답 소리가 나기 전이고 시작한 일이 없으면 앞말을 버리지 않는다
    const carried = !r.announce && !r.t.answerStart && (!r.routed || this.retakable(r.meta))
    r.cancelled = true
    this.bargeAt = ts
    if (this.ttsBusy(r)) this.tts.stopSpeaking()
    else this.unduck()
    if (!r.llmDone) r.stream?.interrupt()
    this.log({ t: 'barge_in', reply: r.id, playing: this.playing, announce: r.announce })
    this.emit('barge', r.id)
    if (!r.announce) this.emit('cut', { id: r.id, user: r.user, merged: r.merged, answered: !carried, spoken: r.said } satisfies CutTurn)
    if (carried) this.hold(r.user, [...r.merged, r.id], 'before_answer')
    this.finishReply(r, carried ? 'carried' : 'barged')
  }

  /** 앞말을 다음 말과 합치려고 미뤄 둔다. 앞단에는 앞 메시지를 무시하라고 [정정]을 붙인다 */
  private hold(text: string, ids: number[], why: string): void {
    this.carry = { text, ids }
    this.needCorrection = true
    this.log({ t: 'carry', why, reply: ids[ids.length - 1], parts: ids.length })
  }

  /** 뒤에 온 소리가 말이 아니었다(기침·소음): 미뤄 둔 앞말을 그대로 다시 보낸다 */
  private resumeCarry(s: Seg, eotTs: number, speechEnd: number): boolean {
    const c = this.carry
    if (!c || this.open.size) return false // 다른 말이 남아 있으면 그 말과 합친다
    this.carry = null
    this.log({ t: 'carry_resume', reply: c.ids[c.ids.length - 1], parts: c.ids.length })
    const r = this.startReply(c.text, false, c.ids)
    r.t.speechEnd = speechEnd
    r.t.eot = eotTs
    r.t.voicedMs = s.voicedMs
    this.emit('user', { id: r.id, text: r.user, part: '' })
    this.confirm(r)
    return true
  }

  private async endOfTurn(s: Seg, eotTs: number): Promise<void> {
    this.seg = null
    this.emit('speech', false)
    const speechEnd = this.lastSpeechEnd && this.lastSpeechEnd <= eotTs && this.lastSpeechEnd > s.startTs ? this.lastSpeechEnd : s.lastVoiceTs
    if (s.voicedMs < this.cfg.minSpeechMs) {
      this.open.delete(s)
      this.countEcho(s, false)
      this.cancelDraft('too_short')
      if (!this.resumeCarry(s, eotTs, speechEnd)) this.idleIfNothing()
      return
    }
    // 마지막 인식이 모든 말소리를 덮으면 그 글이 최종이다. 아니면 한 번 더 인식한다
    let text: string
    let asrMs: number
    const job = s.job
    if (job && job.voiceTs >= s.lastVoiceTs) {
      text = await job.text
      asrMs = job.ms ?? 0
    } else {
      this.emit('state', 'thinking')
      const res = await this.recognize(concat(s.frames)).catch(() => ({ text: '', ms: 0 }))
      text = res.text
      asrMs = res.ms
    }
    this.open.delete(s)
    const echo = !!text && !!s.over && isEcho(text, s.over)
    this.countEcho(s, !!text && !echo)
    if (echo) {
      this.log({ t: 'echo_drop', heard: text })
      this.emit('echo-drop')
      text = ''
    }
    if (!text) {
      this.cancelDraft('empty')
      this.log({ t: 'empty_asr' })
      if (!this.resumeCarry(s, eotTs, speechEnd)) this.idleIfNothing()
      return
    }
    const full = this.combine(text)
    this.carry = null
    // 인식을 기다리는 사이 다음 말이 이미 시작됐다: 지금 보내면 다음 초안에 밀려 사라지므로 미뤄 두고 합친다 ("멈춰"는 바로 보낸다)
    if (this.open.size && this.joinable(full.text, '')) {
      this.cancelDraft('next_speech')
      const id = ++this.replyId
      this.emit('user', { id, text: full.text, part: text })
      this.emit('cut', { id, user: full.text, merged: full.merged, answered: false, spoken: [] } satisfies CutTurn)
      this.hold(full.text, [...full.merged, id], 'next_speech')
      return
    }
    const d = this.draft
    let r: Reply
    if (d && !d.reply.cancelled && d.norm === draftNorm(full.text)) {
      this.draft = null
      r = d.reply
    } else {
      this.cancelDraft('final_differs')
      r = this.startReply(full.text, false, full.merged)
    }
    r.t.speechEnd = speechEnd
    r.t.eot = eotTs
    r.t.asrMs = asrMs
    r.t.voicedMs = s.voicedMs
    // part: 이번에 새로 한 말 (화면에는 앞말이 이미 보인다)
    this.emit('user', { id: r.id, text: r.user, part: r.merged.length ? text : r.user })
    this.confirm(r)
  }

  private idleIfNothing(): void {
    if (!this.seg && !this.reply) this.emit('state', 'idle')
  }

  private startReply(text: string, speculative: boolean, merged: number[] = []): Reply {
    if (this.reply && !this.reply.cancelled && !this.reply.announce) {
      this.reply.cancelled = true
      if (!this.reply.llmDone) this.reply.stream?.interrupt()
    }
    const r = new Reply(++this.replyId, text)
    r.merged = merged
    // 읽던 안내(announce)가 있으면 그 위에 새 대답이 온다: 안내는 대기열 맨 앞으로 되돌리지 않고 끊는다(사용자가 말했으므로)
    if (this.reply?.announce && !this.reply.cancelled) {
      this.reply.cancelled = true
      if (this.ttsBusy(this.reply)) this.tts.stopSpeaking()
    }
    this.reply = r
    const correction = this.needCorrection
    this.needCorrection = false
    r.t.speculative = speculative ? 1 : 0
    const stream = this.responder(text, { correction, speculative, merged })
    r.stream = stream
    r.t.llmSent = stream.sentAt
    const chunker = new Chunker((c) => this.onChunk(r, c), this.cfg.firstChunk, this.cfg.interjection)
    stream.on('first', (ts: number) => (r.t.firstToken = ts))
    stream.on('say', (d: string) => {
      if (r.cancelled) return
      if (!r.t.firstSay) r.t.firstSay = Date.now()
      if (this.cfg.chunked) chunker.push(d)
      else this.onChunk(r, d)
    })
    stream.on('done', (meta: unknown) => {
      r.llmDone = true
      r.meta = meta
      r.t.llmDone = Date.now()
      if (r.cancelled) return
      chunker.end()
      this.maybeRoute(r)
      this.maybeFinish(r)
    })
    return r
  }

  private confirm(r: Reply): void {
    if (r.cancelled) return
    r.confirmed = true
    r.t.confirmed = Date.now()
    if (!r.announce) this.emit('state', 'thinking')
    // 바로 읽을 조각이 없으면 여는 말을 먼저 (모델 첫 토큰을 기다리는 동안)
    const head = r.queue[0]
    const opener = !r.announce && this.cfg.opener ? this.openerFor(r.user) : null
    if (opener && !(head && (this.tts.ready?.(head) ?? true))) {
      r.opener = opener
      r.t.opener = Date.now()
      this.speak(r, opener, false)
    }
    for (const c of r.queue.splice(0)) this.speakContent(r, c)
    this.maybeRoute(r)
    this.maybeFinish(r)
  }

  /** 확정 + 응답 끝: 실제 일을 시작할 때 (한 번만) */
  private maybeRoute(r: Reply): void {
    if (r.announce || r.routed || r.cancelled || !r.confirmed || !r.llmDone) return
    r.routed = true
    this.emit('routed', { id: r.id, user: r.user, merged: r.merged, meta: r.meta, t: { ...r.t } })
  }

  private onChunk(r: Reply, c: string): void {
    if (r.cancelled) return
    r.chunks.push(c)
    if (!r.t.firstChunk) r.t.firstChunk = Date.now()
    if (r.confirmed) return this.speakContent(r, c)
    r.queue.push(c)
    if (r.chunks.length === 1 && r.draftWhy === 'pause') this.prefetchFirst(r)
  }

  /** 확정 전 초안의 첫 조각을 미리 합성한다 (Supertonic만 의미가 있다) */
  private prefetchFirst(r: Reply): void {
    if (!this.cfg.prefetch || !this.tts.prefetch || r.confirmed || r.cancelled) return
    const c = r.chunks[0]
    if (!c) return
    this.tts.prefetch(c, true)
    r.t.prefetch = Date.now()
  }

  /** 대답 조각을 읽는다. 여는 말을 먼저 읽었으면 첫 조각의 여는 말("네,", "아," 등)은 뺀다 ("네, 아, …"가 되지 않게) */
  private speakContent(r: Reply, c: string): void {
    let text = c
    if (r.opener && !r.contentStarted) {
      const k = openerKey(r.opener)
      if (openerKey(text) === k || isInterjection(text)) return
      if (text.startsWith(k)) text = text.slice(k.length).replace(/^[,.!\s]+/, '')
      if (!text) return
    }
    if (!r.contentStarted) {
      r.contentStarted = true
      r.t.contentCmd = Date.now()
    }
    this.speak(r, text, !r.opener && r.n === 0)
  }

  private speak(r: Reply, text: string, first: boolean): void {
    if (r.muted) return
    const id = `${r.id}-${r.n++}`
    r.pendingTts.add(id)
    if (!r.t.ttsCmd) r.t.ttsCmd = Date.now()
    if (r.contentStarted && !r.t.contentId) r.t.contentId = r.n
    const before = r.said.slice(-2).join(' ')
    r.said.push(text)
    this.tts.speak(id, text, first, before)
  }

  private onTtsStart(m: any): void {
    const r = this.reply
    this.playing = true
    if (!r || !String(m.id).startsWith(`${r.id}-`)) return
    if (!r.t.ttsStart) {
      r.t.ttsStart = m.ts
      r.t.outLatMs = m.lat
      this.emit('state', 'speaking')
      if (r.announce) this.emit('announce-start', { id: r.id, tag: r.announce, ts: m.ts })
    }
    // 여는 말 다음 실제 대답의 첫 소리
    if (!r.t.answerStart && r.t.contentId && String(m.id) === `${r.id}-${r.t.contentId - 1}`) r.t.answerStart = m.ts
  }

  private onTtsDone(m: any): void {
    const r = this.reply
    if (!r) {
      this.playing = false
      return
    }
    r.pendingTts.delete(m.id)
    if (!r.pendingTts.size) this.playing = false
    this.maybeFinish(r)
  }

  private maybeFinish(r: Reply): void {
    if (r.confirmed && r.llmDone && !r.pendingTts.size && !r.cancelled) this.finishReply(r, 'done')
  }

  private finishReply(r: Reply, how: string): void {
    if (r.t.finished) return
    r.t.finished = Date.now()
    if (r.said.length && r.t.ttsStart) this.lastSaid = { text: r.said.join(' '), end: this.frameEnd }
    this.chunkers.delete(r.id)
    const t = r.t
    const rel = (k: string) => (t[k] && t.speechEnd ? Math.round(t[k] - t.speechEnd) : null)
    const rec = {
      t: r.announce ? 'announce' : 'turn',
      id: r.id,
      how,
      user: r.user,
      tag: r.announce,
      spoken: r.said,
      opener: r.opener,
      speculative: !!t.speculative,
      /** 합쳐진 앞말 수 */
      merged: r.merged.length,
      latency_ms: t.ttsStart && t.speechEnd ? Math.round(t.ttsStart - t.speechEnd) : null,
      stages: {
        eot_after_speech_end: rel('eot'),
        asr_ms: t.asrMs ?? null,
        llm_sent: rel('llmSent'),
        first_token: rel('firstToken'),
        first_say: rel('firstSay'),
        first_chunk: rel('firstChunk'),
        tts_cmd: rel('ttsCmd'),
        tts_start: rel('ttsStart'),
        /** 여는 말을 뺀 실제 대답의 첫 소리 (여는 말이 없으면 tts_start와 같다) */
        answer_start: r.opener ? rel('answerStart') : rel('ttsStart'),
        llm_ttft_ms: t.firstToken && t.llmSent ? Math.round(t.firstToken - t.llmSent) : null,
        out_latency_ms: t.outLatMs ?? null
      },
      times: { ...t }
    }
    this.log(rec)
    this.emit('turn', rec)
    if (this.reply === r) {
      this.reply = null
      if (!this.pumpAnnouncement() && !this.seg) this.emit('state', 'idle')
    }
  }

  /** 기다리는 안내가 있고 지금 아무것도 안 하면 읽기 시작한다 */
  private pumpAnnouncement(): boolean {
    if (this.seg || (this.reply && !this.reply.cancelled)) return false
    const next = this.announcements.shift()
    if (!next) return false
    if (next.cancelled) return this.pumpAnnouncement()
    this.reply = next
    this.confirm(next)
    return true
  }

  /** 사용자 말과 상관없이 읽을 글 (세션 답 요약 등). 글자를 흘려 넣고 end()로 마친다 */
  announce(tag: string): Announcement {
    const r = new Reply(++this.replyId, '', tag)
    r.t.announceAt = Date.now()
    const chunker = new Chunker((c) => this.onChunk(r, c), this.cfg.firstChunk, this.cfg.interjection)
    this.chunkers.set(r.id, chunker)
    this.announcements.push(r)
    this.pumpAnnouncement()
    return {
      id: r.id,
      push: (d) => {
        if (r.cancelled) return
        if (!r.t.firstSay) r.t.firstSay = Date.now()
        chunker.push(d)
      },
      end: () => {
        if (r.cancelled || r.llmDone) return
        chunker.end()
        r.llmDone = true
        r.t.llmDone = Date.now()
        this.maybeFinish(r)
      },
      cancel: () => this.cancelReply(r),
      started: () => !!r.t.ttsStart
    }
  }

  private cancelReply(r: Reply): void {
    if (r.cancelled) return
    r.cancelled = true
    this.announcements = this.announcements.filter((x) => x !== r)
    if (this.reply === r) {
      if (this.ttsBusy(r)) this.tts.stopSpeaking()
      this.finishReply(r, 'cancelled')
    }
  }

  /**
   * 말하던 소리만 멈춘다 (폰에서 화면을 누름). 끼어들기와 달리 응답은 끝까지 받아서, 이미 시킨 일(세션 넘기기·핸즈프리)은 그대로 진행한다.
   * 멈춘 것이 있으면 true
   */
  silence(): boolean {
    const r = this.reply
    if (!r || r.cancelled || !r.confirmed || r.muted) return false
    r.muted = true
    if (this.ttsBusy(r)) this.tts.stopSpeaking()
    r.pendingTts.clear()
    this.playing = false
    this.log({ t: 'silence', reply: r.id, announce: r.announce })
    if (!r.llmDone) this.emit('state', 'thinking')
    this.maybeFinish(r)
    return true
  }

  /** 읽던 안내와 기다리는 안내를 모두 멈춘다 ("멈춰"). "네, 멈출게요" 같은 지금 대답은 그대로 읽는다 */
  hush(): void {
    for (const a of this.announcements) a.cancelled = true
    this.announcements = []
    const r = this.reply
    if (r && r.announce) this.cancelReply(r)
  }
}
