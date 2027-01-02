/**
 * 폰 음성 대화의 서버 쪽 (로그인된 /ws 안에서 conv.* 메시지와 마이크 조각만 받는다).
 * 대화 엔진은 맥과 같은 ConversationService 하나를 쓰고, 소리 입출력만 PhoneAudio로 바꿔 끼운다. 그래서 맥과 폰 중 한 곳만 쓸 수 있다.
 *
 * - 시작: conv.start [채팅 id, 넘겨받기]. 다른 곳에서 대화 중이면 {ok:false, code:'busy', where}를 돌려주고, 폰이 넘겨받기를 고르면 그쪽을 끄고 시작한다.
 * - 끝: 폰의 conv.stop, 연결 끊김(drop), 응답·마이크 소리 없음, 오래 말 없음, 최대 시간, 맥에서 끄기. 끝나면 폰에 'end'를 보낸다.
 * - 핸즈프리: 폰 대화는 늘 꺼진 채로 시작하고, 켤 때 확인 표시가 있어야 한다. 끝나면 맥에서 정해 둔 상태로 되돌린다.
 *   조작 금지 앱 검사는 엔진 바깥(ide-ports.ts makeHandsFreeGuard)에 있어 폰에서도 그대로 거친다.
 * - 제한: 대화 1개, 조각 크기, 초당 받는 양, 분당 시작 횟수. 녹음은 저장하지 않고 로그에는 길이·시간·글자 수만 남긴다.
 */
import type { ConvEndReason, ConvEvent, ConvStartResult, ConvState } from '@shared/types'
import type { EngineConfig } from '../voice/conversation/engine'
import type { AudioPort } from '../voice/conversation/native'
import { PhoneAudio, type Pcm } from '../voice/conversation/phone-audio'

/** 연결 하나(폰 WebSocket). server.ts의 ScreenClient와 같은 모양 */
export interface ConvClient {
  send(data: Buffer | string): void
  buffered(): number
}

/** ConversationService에서 쓰는 부분 */
export interface ConvService {
  state(): ConvState
  start(o: { mic: boolean; target: string | null; audio: AudioPort; source: 'phone'; engine: Partial<EngineConfig> }): Promise<ConvStartResult>
  stop(reason?: ConvEndReason, message?: string): void
  settled(): Promise<void>
  setHandsFree(on: boolean): ConvState
  silence(): boolean
  /** 재생 중 말로 끊기 (수화기로 듣는 동안만). 설정이 꺼져 있거나 되울림으로 스스로 꺼졌으면 켜지지 않는다. 지금 켜졌는지 돌려준다 */
  setPhoneBarge(on: boolean): boolean
}

export interface ConversationHubOptions {
  service: ConvService
  /** 이 Mac에서 음성 대화를 켜 두었나. 꺼져 있으면 폰에서 시작할 수 없다 */
  ready(): boolean
  /** 열린 채팅 (폰이 보낸 id 확인과 화면에 보일 이름) */
  chat(id: string): { title: string } | null
  log(rec: Record<string, unknown>): void
  now?: () => number
  tickMs?: number
  maxMs?: number
  idleMs?: number
}

export type PhoneEndReason = 'user' | 'hidden' | 'interrupted' | 'lost' | 'mac' | 'taken' | 'idle' | 'limit' | 'error'

const END_TEXT: Record<PhoneEndReason, string> = {
  user: '',
  hidden: '화면을 벗어나 대화를 끝냈어요.',
  interrupted: '폰의 마이크나 소리가 끊긴 뒤 돌아오지 않아 대화를 끝냈어요.',
  lost: '연결이 끊겨 대화를 끝냈어요.',
  mac: '맥에서 대화를 껐어요.',
  taken: '다른 폰에서 대화를 넘겨받았어요.',
  idle: '한동안 말이 없어 대화를 끝냈어요.',
  limit: '한 번에 쓸 수 있는 시간이 지나 대화를 끝냈어요.',
  error: '문제가 생겨 대화를 끝냈어요.'
}

/** 폰→맥 마이크 조각 머리글 'RM' + 예약 2바이트 */
export const MIC_HEADER = 4
export const MAX_MIC_BYTES = 4096
/** 16kHz 16비트 = 초당 32000바이트. 끊겼다 몰려오는 것을 받아 주되 계속 넘치면 끝낸다 */
const RATE_BYTES = 32_000 * 1.5
const BURST_BYTES = 32_000 * 10
const START_PER_MIN = 10
const LOST_MS = 10_000
const MIC_WAIT_MS = 60_000
/** 폰이 못 받아 쌓인 소리가 이만큼이면 연결이 죽은 것으로 본다 */
const MAX_BUFFERED = 16 * 1024 * 1024
const MAX_FULL = 2000
/** 출력 장치 진단 (conv.out): 대화 하나에 남기는 줄 수와 받는 칸 */
const MAX_OUT_LOGS = 20
const OUT_COUNTS = ['outputs', 'speaker', 'receiver', 'bluetooth', 'other']
const OUT_WHY = new Set(['ok', 'denied', 'timeout', 'sink', 'mic', 'gone', 'cut', 'error'])
/** 소리 끊김 기록 (conv.out의 cut·cut-end): 대화 하나에 남기는 줄 수와 받는 값 */
const MAX_CUT_LOGS = 40
const CUT_KIND = new Set(['ctx', 'mute', 'ended', 'audio'])
const CUT_HOW = new Set(['back', 'speaker', 'fail', 'user', 'hidden', 'lost', 'error'])
const CUT_TO = new Set(['speaker', 'receiver'])
const MAX_CUT_MS = 24 * 3600_000
const isMs = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_CUT_MS
/**
 * 폰 스피커로 들을 때는 소리가 마이크로 되돌아오는 것을 믿고 걸러낼 수 없어 말로 끼어들기를 끈다 (화면을 눌러 멈춘다).
 * 수화기로 바뀌었다고 폰이 확인해 준 동안만 켠다 (output → service.setPhoneBarge, 시험 기능). 이어폰은 실제 출력을 확실히 알 수 없어 켜지 않는다.
 */
const PHONE_ENGINE: Partial<EngineConfig> = { bargeIn: false, duckMs: 0 }

/** 맥→폰 소리: 'RA', id 길이, 0, 샘플레이트(u32), id, (짝수 맞춤), PCM16LE */
export function audioMessage(id: string, pcm: Pcm): Buffer {
  const name = Buffer.from(id, 'ascii')
  const h = Buffer.alloc(8 + name.length + (name.length & 1))
  h.write('RA', 0, 'ascii')
  h[2] = name.length
  h.writeUInt32BE(pcm.rate, 4)
  name.copy(h, 8)
  return Buffer.concat([h, pcm.data])
}

type Sess = {
  client: ConvClient
  chatId: string
  title: string
  audio: PhoneAudio
  /** service.start를 부른 뒤 (그 전의 'off' 상태 알림은 이 대화 것이 아니다) */
  live: boolean
  /** 끝나면 되돌릴 맥 쪽 핸즈프리 상태 */
  macHandsFree: boolean
  startedAt: number
  lastRx: number
  lastMic: number
  lastTalk: number
  budget: number
  budgetAt: number
  micBytes: number
  rtt: number
  turns: number
  outLogs: number
  cutLogs: number
  /** 수화기로 듣는 중 (폰이 전환을 확인함) */
  near: boolean
  timer: ReturnType<typeof setInterval>
}

export class ConversationHub {
  private s: Sess | null = null
  private starts: number[] = []

  constructor(private o: ConversationHubOptions) {}

  private now(): number {
    return (this.o.now ?? Date.now)()
  }

  get active(): boolean {
    return !!this.s
  }

  /** server.ts가 conv.* 메시지를 넘긴다. 반환값은 RPC 응답이 된다 */
  handle(client: ConvClient, method: string, args: unknown[]): unknown {
    if (method === 'conv.info') return { ready: this.o.ready() }
    if (method === 'conv.start') return this.o.ready() ? this.start(client, args) : { ok: false, code: 'off' }
    const s = this.s
    // 이 연결의 대화가 아니면 아무것도 바꾸지 못한다
    if (!s || s.client !== client) return { ok: false, code: 'not-active' }
    s.lastRx = this.now()
    switch (method) {
      case 'conv.stop':
        this.end(args[0] === 'hidden' || args[0] === 'interrupted' || args[0] === 'lost' || args[0] === 'error' ? args[0] : 'user')
        return { ok: true }
      case 'conv.hush':
        return { ok: this.o.service.silence() }
      case 'conv.handsFree': {
        if (args[0] !== true && args[0] !== false) throw new Error('bad argument')
        if (args[0] && args[1] !== true) return { ok: false, code: 'confirm' }
        this.o.log({ t: 'phone_hands_free', on: args[0] })
        return { ok: true, handsFree: this.o.service.setHandsFree(args[0]).handsFree }
      }
      case 'conv.play': {
        const id = typeof args[1] === 'string' ? args[1] : ''
        const lat = Number(args[2])
        if (args[0] === 'start') s.audio.onStart(id, Number.isFinite(lat) ? Math.min(1000, Math.max(0, lat)) : 0)
        else if (args[0] === 'done') s.audio.onDone(id)
        else if (args[0] === 'stopped') s.audio.onStopped()
        else throw new Error('bad argument')
        return null
      }
      case 'conv.near':
        // 폰이 수화기에서 스피커로 바꾸기 시작했다: 소리가 옮겨 가기 전에 끈다 (켜는 것은 전환 확인으로만)
        if (args[0] !== false) throw new Error('bad argument')
        this.near(s, false)
        return null
      case 'conv.out':
        this.output(s, args)
        return null
      case 'conv.pong': {
        const rtt = this.now() - Number(args[0])
        // 잠깐 튄 값이 시각 추정을 흔들지 않게 천천히 따라간다
        if (rtt >= 0 && rtt < LOST_MS) s.rtt = s.rtt ? Math.min(s.rtt * 1.1 + 1, rtt) : rtt
        return null
      }
      default:
        throw new Error('unknown method')
    }
  }

  /** 폰의 출력 장치 진단: 개수·종류 분류·지원 여부·전환 결과만 받는다. 장치 이름과 id는 폰에서 보내지 않고, 와도 버린다 */
  private output(s: Sess, args: unknown[]): void {
    if (args[0] === 'cut' || args[0] === 'cut-end') return this.cut(s, args[0], (args[1] ?? {}) as Record<string, unknown>)
    let rec: Record<string, unknown>
    if (args[0] === 'list') {
      const d = (args[1] ?? {}) as Record<string, unknown>
      rec = { t: 'phone_output' }
      for (const k of OUT_COUNTS) {
        const v = d[k]
        if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 99) throw new Error('bad argument')
        rec[k] = v
      }
      rec.mediaSink = d.mediaSink === true
      rec.ctxSink = d.ctxSink === true
    } else if (args[0] === 'switch' && (args[1] === 'receiver' || args[1] === 'speaker') && typeof args[2] === 'boolean' && OUT_WHY.has(args[3] as string)) {
      rec = { t: 'phone_output_switch', to: args[1], ok: args[2], why: args[3] }
      this.near(s, args[1] === 'receiver' && args[2])
    } else throw new Error('bad argument')
    if (s.outLogs++ < MAX_OUT_LOGS) this.o.log(rec)
  }

  /** 폰의 소리 끊김과 되살리기 결과: 정해진 값과 숫자만 옮겨 적는다 */
  private cut(s: Sess, what: 'cut' | 'cut-end', d: Record<string, unknown>): void {
    const flags = what === 'cut' ? ['switching', 'playing'] : ['ctx', 'mute', 'ended', 'audio', 'asked']
    const ok = what === 'cut' ? CUT_KIND.has(d.kind as string) && (d.sinceSwitch === null || isMs(d.sinceSwitch)) : CUT_HOW.has(d.how as string) && isMs(d.ms)
    if (!ok || !CUT_TO.has(d.to as string) || flags.some((k) => typeof d[k] !== 'boolean')) throw new Error('bad argument')
    const rec: Record<string, unknown> = what === 'cut' ? { t: 'phone_cut', kind: d.kind, to: d.to, sinceSwitch: d.sinceSwitch } : { t: 'phone_cut_end', how: d.how, ms: d.ms, to: d.to }
    for (const k of flags) rec[k] = d[k]
    if (s.cutLogs++ < MAX_CUT_LOGS) this.o.log(rec)
  }

  /** 수화기로 듣는 중이라고 확인된 동안만 말로 끊기를 켠다 */
  private near(s: Sess, on: boolean): void {
    if (s.near === on) return
    s.near = on
    this.o.log({ t: 'phone_barge', on: this.o.service.setPhoneBarge(on) })
  }

  private start(client: ConvClient, args: unknown[]): unknown {
    const id = args[0]
    const chat = typeof id === 'string' ? this.o.chat(id) : null
    if (args.length > 2 || typeof id !== 'string' || !chat) throw new Error('채팅을 찾을 수 없어요')
    const now = this.now()
    this.starts = this.starts.filter((t) => now - t < 60_000)
    if (this.starts.length >= START_PER_MIN) throw new Error('너무 자주 시작했어요. 잠시 뒤 다시 시도해 주세요')
    this.starts.push(now)
    const prev = this.s
    if (prev || this.o.service.state().phase !== 'off') {
      if (args[1] !== true) return { ok: false, code: 'busy', where: prev ? 'phone' : 'mac' }
      if (prev) this.end(prev.client === client ? 'user' : 'taken')
      else this.o.service.stop('user', '폰에서 넘겨받았어요')
    }
    const audio = new PhoneAudio(
      {
        audio: (aid, pcm) => {
          if (client.buffered() > MAX_BUFFERED) return this.endOf(s, 'lost')
          client.send(audioMessage(aid, pcm))
        },
        stop: () => this.tell(client, { k: 'stop' })
      },
      { oneWayMs: () => s.rtt / 2, now: this.o.now }
    )
    const s: Sess = {
      client, chatId: id, title: chat.title, audio, live: false,
      macHandsFree: this.o.service.state().handsFree,
      startedAt: now, lastRx: now, lastMic: 0, lastTalk: now, budget: BURST_BYTES, budgetAt: now, micBytes: 0, rtt: 0, turns: 0, outLogs: 0, cutLogs: 0, near: false,
      timer: setInterval(() => this.tick(s), this.o.tickMs ?? 2000)
    }
    this.s = s
    if (s.macHandsFree) this.o.service.setHandsFree(false)
    this.ping(s)
    void this.run(s)
    return { ok: true, title: chat.title }
  }

  private async run(s: Sess): Promise<void> {
    // 방금 끈 대화가 시작 중이었으면 정리가 끝난 뒤에 켠다
    await this.o.service.settled()
    if (this.s !== s) return
    if (this.o.service.state().phase !== 'off') return this.end('mac')
    s.live = true
    this.o.log({ t: 'phone_start' })
    const r = await this.o.service.start({ mic: false, target: s.chatId, audio: s.audio, source: 'phone', engine: PHONE_ENGINE }).catch((e: Error): ConvStartResult => ({ ok: false, message: e.message }))
    if (this.s === s && !r.ok) this.end('error', r.message)
  }

  /** server.ts가 바이너리 메시지를 넘긴다 */
  audio(client: ConvClient, b: Buffer): void {
    const s = this.s
    if (!s || s.client !== client) return
    if (b.length <= MIC_HEADER || b[0] !== 0x52 || b[1] !== 0x4d) return
    const pcm = b.subarray(MIC_HEADER)
    if (pcm.length > MAX_MIC_BYTES || pcm.length & 1) return this.end('error', '알 수 없는 소리 형식이에요.')
    const now = this.now()
    s.budget = Math.min(BURST_BYTES, s.budget + ((now - s.budgetAt) / 1000) * RATE_BYTES) - pcm.length
    s.budgetAt = now
    if (s.budget < 0) return this.end('error', '소리가 너무 많이 들어와 멈췄어요.')
    s.lastRx = s.lastMic = now
    s.micBytes += pcm.length
    s.audio.push(pcm)
  }

  /** 연결이 끊기면 그 폰의 대화를 바로 끝낸다 */
  drop(client: ConvClient): void {
    if (this.s?.client === client) this.end('lost')
  }

  /** 맥 화면에서 핸즈프리를 바꿨다: 폰 대화가 끝나도 그 선택을 따른다 */
  macHandsFree(on: boolean): void {
    if (this.s) this.s.macHandsFree = on
  }

  /** 대화 엔진 사건 (맥 화면에 가는 것과 같은 것) */
  onEvent(ev: ConvEvent): void {
    const s = this.s
    if (!s?.live) return
    switch (ev.type) {
      case 'state': {
        const st = ev.state
        if (st.phase === 'off') {
          const r = st.ended?.reason
          return r === undefined || r === 'user' ? this.end('mac') : this.end('error', st.ended?.message)
        }
        if (st.phase !== 'listening') s.lastTalk = this.now()
        return this.tell(s.client, { k: 'state', phase: st.phase, handsFree: st.handsFree, running: st.running, title: s.title })
      }
      case 'user':
        s.lastTalk = this.now()
        s.turns++
        return this.tell(s.client, { k: 'user', id: ev.id, text: ev.text })
      case 'reply':
        return this.tell(s.client, { k: 'reply', id: ev.id, text: ev.text, route: ev.route })
      case 'result':
        s.lastTalk = this.now()
        return this.tell(s.client, { k: 'result', id: ev.id, source: ev.source, ok: ev.ok, text: (ev.summary || ev.full).slice(0, MAX_FULL) })
      case 'hands-free-ask':
        return this.tell(s.client, { k: 'ask-hands-free' })
      case 'notice':
      case 'error':
        return this.tell(s.client, { k: 'notice', text: ev.message })
    }
  }

  /** 엔진의 턴 기록 → 구간별 지연 (말 끝을 0으로, 숫자만) */
  onTurn(rec: Record<string, unknown>): void {
    const s = this.s
    if (!s?.live || rec.t !== 'turn') return
    const t = (rec.times ?? {}) as Record<string, number>
    if (!t.speechEnd) return
    const rel = (v: number | null | undefined) => (v ? Math.round(v - t.speechEnd) : null)
    const sent = s.audio.sentAt(`${String(rec.id)}-0`)
    this.o.log({
      t: 'phone_turn',
      id: rec.id,
      how: rec.how,
      voicedMs: Math.round(t.voicedMs ?? 0),
      chars: String(rec.user ?? '').length,
      saidChars: ((rec.spoken as string[] | undefined) ?? []).join('').length,
      /** 말 끝 → 인식 완료(말 끝 확정 포함) → 첫 답 글자 → 첫 소리 보냄 → 폰에서 첫 소리 */
      asr_done: rel(t.confirmed),
      first_reply: rel(t.firstSay && t.confirmed ? Math.max(t.firstSay, t.confirmed) : null),
      audio_sent: rel(sent),
      phone_sound: rel(t.ttsStart),
      rtt: Math.round(s.rtt)
    })
  }

  private ping(s: Sess): void {
    this.tell(s.client, { k: 'ping', at: this.now() })
  }

  private tick(s: Sess): void {
    if (this.s !== s) return
    const now = this.now()
    if (now - s.lastRx > LOST_MS) return this.end('lost', '맥과 폰 사이가 10초 넘게 막혀 대화를 끝냈어요. Wi-Fi를 확인해 주세요.')
    if (s.lastMic ? now - s.lastMic > LOST_MS : now - s.startedAt > MIC_WAIT_MS) return this.end('lost', '폰의 마이크 소리가 들어오지 않아 대화를 끝냈어요.')
    if (now - s.startedAt > (this.o.maxMs ?? 60 * 60_000)) return this.end('limit')
    const st = this.o.service.state()
    if (st.phase === 'listening' && !st.running && now - s.lastTalk > (this.o.idleMs ?? 5 * 60_000)) return this.end('idle')
    this.ping(s)
  }

  private endOf(s: Sess, reason: PhoneEndReason): void {
    if (this.s === s) this.end(reason)
  }

  private end(reason: PhoneEndReason, message?: string): void {
    const s = this.s
    if (!s) return
    this.s = null // 아래 stop이 내는 'off' 상태로 다시 들어오지 않게 먼저 비운다
    clearInterval(s.timer)
    s.audio.stop()
    if (s.live) this.o.service.stop('user', END_TEXT[reason] || undefined)
    if (this.o.service.state().handsFree !== s.macHandsFree) this.o.service.setHandsFree(s.macHandsFree)
    this.o.log({ t: 'phone_end', reason, seconds: Math.round((this.now() - s.startedAt) / 1000), micSeconds: Math.round(s.micBytes / 32_000), turns: s.turns, silentMs: this.now() - s.lastRx })
    this.tell(s.client, { k: 'end', reason, text: message ?? END_TEXT[reason] })
  }

  private tell(client: ConvClient, m: Record<string, unknown>): void {
    try {
      client.send(JSON.stringify({ e: 'conv', a: [m] }))
    } catch {
      /* 끊긴 연결 */
    }
  }
}

/** 로그에 그대로 남겨도 되는 글자 칸 (정해진 값만 들어간다) */
const LOG_KEYS = new Set(['t', 'id', 'why', 'how', 'kind', 'route', 'plan', 'tts', 'model', 'front', 'exec', 'from', 'to', 'source', 'src', 'tool', 'decision', 'session', 'app', 'voice', 'signal'])

/** 폰 대화의 로그: 말·답·넘긴 글은 글자 수로 바꾼다 */
export function redactVoiceLog(rec: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rec)) {
    if (typeof v === 'string') {
      if (LOG_KEYS.has(k) || (k === 'reason' && (rec.t === 'conv_stop' || rec.t === 'phone_end'))) out[k] = v
      else out[`${k}Chars`] = v.length
    } else if (Array.isArray(v)) out[`${k}Chars`] = JSON.stringify(v).length
    else if (v && typeof v === 'object') out[k] = redactVoiceLog(v as Record<string, unknown>)
    else out[k] = v
  }
  return out
}
