/**
 * 음성 대화 모드 서비스 (main 전용). 마이크가 계속 듣고, 말이 끝나면 바로 음성으로 대답한다.
 *
 *   rvaudio(에코 제거 입력·TTS) → silero VAD → Apple SpeechAnalyzer → 응답 → 조각 TTS     (engine.ts)
 *   응답: "멈춰"·마이크 확인·핸즈프리 단순 명령은 모델 없이 즉답(route.preRoute), 나머지는 앞단(설정 voiceFrontModel, 기본 Opus 5.6 effort low 상주 세션)
 *   길: chat=앞단 S로 끝 / task=활성 세션에 ASR 원문 그대로 넘기고 답이 오면 요약 모델이 두 문장 안팎으로 요약해 읽음
 *       / act=핸즈프리(꺼져 있으면 켜는 방법만 말함, 켜져 있으면 실행 담당이 맥 앱을 조작)
 * 세션이 일하는 중: 진행 상황(progress.ts)을 앞단 메시지에 데이터로 붙여 진행만 묻는 말은 바로 답하고, 지시·승인·거절은 세션에 원문 그대로 넘긴다.
 *   길어지면 세션이 쓴 중간 글을 한 문장씩 읽는다(ProgressTalk). 결과가 오면 아직 소리 나지 않은 중간 안내는 버린다.
 * 앞단은 상주 세션 2개(FrontPool): 말하는 도중 만드는 초안(engine.ts)이 끊긴 앞 턴 뒤에 줄 서지 않게 쉬는 쪽에 보낸다.
 * TTS: Supertonic 3 상주 합성 + rvaudio 재생(supertonic.ts), 첫 조각은 약 10자. 시작할 때 여는 말·고정 안내(route.PRELOAD_PHRASES)를 미리 합성해 둔다.
 *   모델이 없거나 합성기가 고장 나면 듣기와 답은 그대로 하고 소리만 내지 않는다. 답은 글로 보이고 'notice'로 이유를 한 번 알린다. 다른 목소리로 바꾸지 않는다.
 * 세션 기록은 코드가 최근 몇 턴을 메시지 앞에 붙인다(history.ts). 모든 턴·동작은 deps.log로 남긴다.
 * 바깥(ChatManager·실행 담당·승인 카드)은 Port로 받아서, 테스트·벤치가 같은 경로를 무음 파일 주입으로 돌릴 수 있다.
 */
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import type { ConvChat, ConvSource, ConvEndReason, ConvEnded, ConvEvent, ConvPhase, ConvRoute, ConvStartResult, ConvState } from '@shared/types'
import { APP_BLOCKED_SAY, ARRIVED_SAY, EMPTY_REPLY, EMPTY_SAY, HANDS_FREE_DONE_SAY, HANDS_FREE_FAILED_SAY, HANDS_FREE_OFF_SAY, HANDS_FREE_START_FAIL_SAY, MERGED_SAY, RETRY_SAY, SIMPLE_FAILED_SAY, voiceSummaryModel } from '@shared/voice'
import { ClaudeStream, type Turn } from './claude-stream'
import { DEFAULTS, Engine, type Announcement, type CutTurn, type EngineConfig, type ReplyStream } from './engine'
import { isUiCommand, type UiCommand } from './hands-free'
import type { HandsFreeTiming, QuickResult } from './hands-free-quick'
import { runSimple } from './hands-free-simple'
import { VoiceHistory } from './history'
import { AppleAsr, AudioIO, Vad, type AudioPort, type Recognizer, type VoiceDetector, type VoicePaths } from './native'
import { askIn, progressBlock, ProgressTalk, type RunningJob, type SessionProgress, type TalkTimes } from './progress'
import { buildFrontMessage, buildHandsFreeHandoff, buildSessionHandoff, buildSummaryMessage, canJoin, FRONT_SYSTEM, FrontParser, guardRoute, isProgressQuestion, isTurnComplete, openerFor, PASS_SAY, planFor, PRELOAD_PHRASES, preRoute, SUMMARY_SYSTEM, TASK_SAY, type Plan } from './route'
import { DATA_DIR } from '../../paths'
import { loadPronunciations } from './reading'
import { SupertonicTts, TtsRouter, type SupertonicOptions } from './supertonic'

export interface SessionPort {
  /** 일을 넘길 세션. target이 살아 있으면 그것, 아니면 가장 최근 오케스트레이터. exact면 target만(없으면 null) */
  resolve(target: string | null, exact?: boolean): { id: string; title: string } | null
  /**
   * 글을 보내고(실행 중이면 지금 턴에 끼워 넣거나 대기 큐) 그 글을 받은 턴이 끝나면 답 원문을 돌려준다. 돌려준 함수로 지켜보기를 끝낸다.
   * merged: 뒤에 온 요청과 한 턴으로 합쳐져 답을 그쪽이 받는다 (뒤 요청의 done보다 먼저 불린다). stopped: 그 턴이 중지됐다
   */
  send(id: string, text: string, cb: { done(full: string): void; fail(message: string): void; merged?(): void; stopped?(): void; /** 세션 모델이 이 글을 받았다 */ delivered?(): void }): () => void
  /** 지금 일하는 중이면 그 진행 (최근 글·쓰는 도구). 쉬는 중이면 null */
  progress?(id: string): SessionProgress | null
  interrupt(id: string): void
}

export interface HandsFreePort {
  /** 실행 담당에게 넘긴다. 끝나면 사용자에게 읽어 줄 짧은 보고. interrupt 뒤에는 done을 부르지 않는다 */
  run(handoff: string, cb: { done(text: string, ok: boolean): void; progress?(tool: string): void }): { interrupt(): void; /** 단계별 시각 (기록용) */ timing?: HandsFreeTiming }
  /** 모델 없이 하는 화면 명령(스크롤·탭·누르기). fallback이면 아무것도 하지 않았으니 run으로 넘긴다. interrupt 뒤에는 done을 부르지 않는다 */
  quick?(c: UiCommand, done: (r: QuickResult & { /** 못 한 까닭 안내 */ say?: string }) => void): { interrupt(): void }
  /** 사용자가 말하기 시작했다·끝냈다: 맨 앞 앱의 화면을 미리 읽어 둔다 */
  peek?(at: 'start' | 'end'): void
  /** 조작 요청이 아니었다: 읽어 둔 화면을 버린다 */
  dropPeek?(): void
  /** 앱 조작에 필요한데 없는 것의 안내. 다 있으면 null */
  need?(): Promise<string | null>
  /** 켤 때 미리 띄워 첫 요청 지연을 줄인다 */
  prewarm?(): void
  stop?(): void
}

export interface ConvDeps {
  emit(ev: ConvEvent): void
  paths: VoicePaths
  /** 실행 파일 자리 (세션을 띄울 때마다 읽는다: 앱을 켜 둔 채 설치해도 된다) */
  claudeBin: string
  claudeEnv(): Record<string, string>
  models(): { front: string }
  session: SessionPort
  /** 핸즈프리 실행 담당. 없으면 앱 조작을 하지 못한다고 말한다 */
  handsFree: HandsFreePort | null
  /** 대화를 시작하지 못했을 때: Claude CLI 설치·로그인 안내. 까닭을 모르면 null */
  claudeNeed?(): Promise<string | null>
  log(rec: Record<string, unknown>): void
  /** 켜고 끄는 설정 (쓸 때마다 읽는다). 없으면 둘 다 켬 */
  talk?(): { progress: boolean; phoneBarge: boolean }
  /** 중간 안내 간격 (테스트용) */
  talkTimes?: TalkTimes & { tickMs: number }
  /** 합성기 위치와 모델 (대화 모드를 켤 때마다 읽는다). 없으면 글로만 답한다 */
  tts?(): TtsSetup
  /** 넘길 세션 고정이 바뀌었다: 재시작 뒤에도 쓰게 저장한다 */
  savePin?(pin: ConvChat | null): void
  /** 단순 명령을 실제로 실행하지 않는다 (테스트) */
  simpleDryRun?: boolean
  /** 테스트용 바꿔 끼우기 */
  makeRecognizer?: () => Recognizer
  makeDetector?: () => VoiceDetector
}

export interface TtsSetup {
  /** 합성기를 띄울 정보. 없으면 missing에 이유 */
  supertonic: SupertonicOptions | null
  missing?: string
  /** 합성 진행이 없을 때 고장으로 보는 한도 (테스트용) */
  synthTimeoutMs?: number
}

export interface ConvStartOpts {
  /** true=마이크, false=파일 주입(무음 벤치·테스트) */
  mic: boolean
  /** TTS를 합성만 하고 재생하지 않는다 */
  mute?: boolean
  target?: string | null
  engine?: Partial<EngineConfig>
  /** 소리 입출력 바꿔 끼우기 (폰: PhoneAudio). 없으면 맥 rvaudio */
  audio?: AudioPort
  /** 어디서 쓰는 대화인가 (기본 mac). phone이면 넘길 세션은 target 그대로만 쓴다(다른 세션으로 대신하지 않는다) */
  source?: ConvSource
}

type Job = RunningJob & { turnId: number; sessionId?: string; deliveredAt?: number; cancel(): void }

type FrontMeta = { plan: Plan; route: ConvRoute | null; say: string; understood: string; interrupted?: boolean }

const FRONT_ROTATE_TURNS = 24
/** 앞단 상주 세션 수: 초안 하나가 끊기는 동안 다음 초안을 다른 세션에 바로 보낸다 */
const FRONT_POOL = 2
const NO_SESSION_SAY = '넘길 세션이 없어요. 오케스트레이터를 먼저 열어 주세요.'
/** 세션이 사용자에게 물어본 뒤 이 안에 한 말은 그 답일 수 있다고 본다 */
const ASKED_MS = 10 * 60_000
const TALK_TICK_MS = 1000
/** 수화기로 들을 때 말로 끊기: 이만큼 이어서 말해야 끊는다 (맥보다 길게) */
const PHONE_BARGE: Partial<EngineConfig> = { bargeIn: true, bargeInMs: 400, prerollMs: 700, echoGuard: true }
const PHONE_BARGE_OFF: Partial<EngineConfig> = { bargeIn: false, bargeInMs: DEFAULTS.bargeInMs, prerollMs: DEFAULTS.prerollMs, echoGuard: false }
const PIN_LOST_SAY = '고정한 대화가 닫혀 있어서 넘기지 않았어요. 고정은 풀었어요. 다시 말해 주세요.'
const CLOSED_CHAT_SAY = '이 채팅이 닫혀 있어서 넘기지 못했어요.'

export class ConversationService extends EventEmitter {
  private audio: AudioPort | null = null
  private src: ConvSource = 'mac'
  private st: SupertonicTts | null = null
  private tts: TtsRouter | null = null
  private asr: Recognizer | null = null
  private engine: Engine | null = null
  private fronts: ClaudeStream[] = []
  private summarizer: ClaudeStream | null = null
  private history = new VoiceHistory()
  private jobs = new Set<Job>()
  private phase: ConvPhase = 'off'
  private enginePhase: 'idle' | 'listening' | 'thinking' | 'speaking' = 'idle'
  private handsFree = false
  private handsFreeNeed: string | null = null
  /** 맥: 켤 때 보던 대화나 그 뒤 넘기기로 고른 대화. 폰: 폰이 연 채팅 */
  private target: string | null = null
  /** 맥에서 지금 보고 있는 창의 대화 */
  private view: string | null = null
  /** 이번 대화에서 "그대로 두기"를 고른 대화 (다시 묻지 않는다) */
  private kept = new Set<string>()
  private pin: ConvChat | null = null
  private pinLost: { title: string; at: number } | undefined
  /** 마지막으로 알린 넘길 세션과 묻는 대화 (targetKey) */
  private shownTarget = ''
  private message: string | undefined
  private ended: ConvEnded | undefined
  private starting: Promise<ConvStartResult> | null = null
  private annTurn = new Map<number, number>()
  private models = { front: '' }
  private talk: ProgressTalk
  private talkTimer: ReturnType<typeof setInterval> | null = null
  /** 읽으려고 내보낸 중간 안내 */
  private interim: Announcement | null = null
  /** 마지막 세션 답이 사용자에게 물어본 시각 (다음 말을 세션에 넘기면 지운다) */
  private askedAt = 0
  /** 이번 대화에서 되울림 때문에 말로 끊기가 스스로 꺼졌다 */
  private bargeBlocked = false

  constructor(private deps: ConvDeps) {
    super()
    this.talk = new ProgressTalk(deps.talkTimes)
  }

  get active(): boolean {
    return this.phase !== 'off'
  }

  /** 마지막으로 켠 곳 (꺼진 뒤에도 남는다: 늦게 끝난 일의 로그를 가릴 때 쓴다) */
  get source(): ConvSource {
    return this.src
  }

  /** 켜는 중이면 끝날 때까지 기다린다 (끄고 바로 다른 곳에서 다시 켤 때) */
  settled(): Promise<void> {
    return this.starting ? this.starting.then(() => {}, () => {}) : Promise.resolve()
  }

  /** 말하던 소리만 멈춘다 (폰 화면 누르기). 시킨 일은 계속한다 */
  silence(): boolean {
    return this.engine?.silence() ?? false
  }

  /** 폰에서 수화기로 듣는 동안만 켜는 말로 끊기 (시험 기능). 지금 켜졌는지 돌려준다 */
  setPhoneBarge(on: boolean): boolean {
    const e = this.engine
    if (!e || this.src !== 'phone') return false
    const use = on && !this.bargeBlocked && (this.deps.talk?.().phoneBarge ?? true)
    Object.assign(e.cfg, use ? PHONE_BARGE : PHONE_BARGE_OFF)
    this.audio?.listenWhilePlaying?.(use)
    return use
  }

  state(): ConvState {
    const ask = this.switchAsk()
    return { phase: this.phase, ...(this.phase !== 'off' && this.src === 'phone' ? { source: this.src } : {}), handsFree: this.handsFree, ...(this.handsFree && this.handsFreeNeed ? { handsFreeNeed: this.handsFreeNeed } : {}), targetChatId: this.onPhone ? this.target : (this.destination()?.id ?? null), ...(this.pin ? { pin: { ...this.pin } } : {}), ...(this.pinLost ? { pinLost: this.pinLost } : {}), ...(ask ? { switchAsk: ask } : {}), running: this.jobs.size, message: this.message, ...(this.phase === 'off' && this.ended ? { ended: this.ended } : {}) }
  }

  private pushState(): void {
    const state = this.state()
    this.shownTarget = this.targetKey(state)
    this.deps.emit({ type: 'state', state })
  }

  private setPhase(p: ConvPhase, message?: string): void {
    if (p === this.phase && message === this.message) return
    this.phase = p
    this.message = message
    this.pushState()
  }

  /** 엔진 단계 + 진행 중인 일로 화면 단계를 정한다 */
  private syncPhase(): void {
    // 꺼진 뒤에도 계속 도는 세션 작업 수(running)가 바뀌면 화면에 알린다
    if (this.phase === 'off') return this.pushState()
    if (this.phase === 'starting') return
    const p: ConvPhase = this.enginePhase === 'idle' ? (this.jobs.size ? 'running' : 'listening') : this.enginePhase
    if (p !== this.phase) this.setPhase(p)
    else this.pushState()
  }

  private get onPhone(): boolean {
    return this.src === 'phone' && this.phase !== 'off'
  }

  /**
   * 지금 맡기면 갈 세션. 화면 표시(state)와 실제 넘기기가 모두 이것을 쓴다.
   * 고정한 대화가 없으면 다른 세션으로 대신하지 않는다. 고정하지 않은 대화가 닫혔으면 보고 있는 대화, 없으면 가장 최근 오케스트레이터.
   */
  private destination(): ConvChat | null {
    if (this.onPhone) return this.deps.session.resolve(this.target, true)
    if (this.pin) return this.openRoot(this.pin.id)
    return this.openRoot(this.target) ?? this.openRoot(this.view) ?? this.deps.session.resolve(null)
  }

  /** 열려 있는 최상위 대화면 그것 (작업자·닫힌 대화는 resolve가 다른 세션을 고르므로 null) */
  private openRoot(id: string | null): ConvChat | null {
    const s = id ? this.deps.session.resolve(id) : null
    return s?.id === id ? s : null
  }

  /** 넘길지 물을 대화: 맥 대화 중, 고정하지 않았고, 넘길 세션이 아닌 대화를 보고 있으며, 이번에 "그대로 두기"를 고르지 않은 것 */
  private switchAsk(): ConvChat | null {
    if (!this.active || this.onPhone || this.pin) return null
    const v = this.openRoot(this.view)
    return v && !this.kept.has(v.id) && v.id !== this.destination()?.id ? { id: v.id, title: v.title } : null
  }

  /** 맥에서 보고 있는 대화가 바뀌었다. 꺼져 있으면 바로 따라가고, 켜져 있으면 넘길 세션은 두고 묻기만 한다. 폰 대화 중에는 바꾸지 않는다 */
  setView(id: string | null): void {
    if (this.onPhone) return
    this.view = id
    if (!this.active) this.target = id
    this.syncTarget()
  }

  /** 넘기기(true)·그대로 두기(false). 지금 묻고 있는 대화에 대한 답이 아니면(늦은 누름, 잘못된 값) 아무것도 바꾸지 않는다 */
  answerSwitch(id: unknown, move: unknown): ConvState {
    const ask = this.switchAsk()
    if (!ask || ask.id !== id || typeof move !== 'boolean') return this.state()
    if (move) this.target = ask.id
    else this.kept.add(ask.id)
    this.log({ t: 'switch', session: ask.id, move })
    this.syncTarget()
    return this.state()
  }

  /** 넘길 세션이나 묻는 대화가 화면에 알린 것과 다르면 알린다 */
  private syncTarget(): void {
    if (this.active && !this.onPhone && this.targetKey(this.state()) !== this.shownTarget) this.pushState()
  }

  private targetKey(s: ConvState): string {
    return `${s.targetChatId ?? ''}|${s.switchAsk?.id ?? ''}`
  }

  /** 넘길 세션을 실제로 있는 대화로 못 박는다: 대화 중에 새 오케스트레이터가 열려도 저절로 옮겨 가지 않게 */
  private settleTarget(): void {
    if (this.active && !this.onPhone && !this.pin) this.target = this.destination()?.id ?? null
  }

  /** 넘길 세션 고정(대화 id)·풀기(null). 풀면 바로 보고 있는 대화로 간다. 그 밖의 값, 작업자, 닫힌 대화, 폰 대화 중이면 아무것도 바꾸지 않는다 */
  setPin(id: unknown): ConvState {
    if (this.onPhone) return this.state()
    const chat = typeof id === 'string' ? this.openRoot(id) : null
    if (id !== null && !chat) return this.state()
    if (chat?.id === this.pin?.id) return this.state()
    // 푼 뒤 볼 대화가 없으면(터미널) 고정했던 대화에 그대로 둔다
    if (!chat) this.target = this.openRoot(this.view)?.id ?? this.pin?.id ?? null
    this.pin = chat && { id: chat.id, title: chat.title }
    this.pinLost = undefined
    this.settleTarget()
    this.log({ t: 'pin', session: chat?.id ?? null })
    this.deps.savePin?.(this.pin)
    this.pushState()
    return this.state()
  }

  /** 앱을 켤 때 저장된 고정을 되살린다. id는 다시 열린 대화의 새 id, 다시 열리지 않았으면 null */
  restorePin(id: string | null, title: string): void {
    this.pin = { id: id ?? '', title }
    this.dropLostPin()
  }

  /** 대화가 열리거나 닫히거나 이름이 바뀌었다 */
  sessionsChanged(): void {
    if (this.dropLostPin()) return
    this.settleTarget()
    this.syncTarget()
  }

  /** 고정한 대화가 없어졌으면 고정을 풀고 알린 뒤 보고 있는 대화로 간다. 풀었으면 true */
  private dropLostPin(): boolean {
    if (!this.pin) return false
    const chat = this.openRoot(this.pin.id)
    if (chat) {
      this.pin.title = chat.title
      return false
    }
    this.pinLost = { title: this.pin.title, at: Date.now() }
    this.pin = null
    if (!this.onPhone) this.target = this.view
    this.settleTarget()
    this.log({ t: 'pin_lost' })
    this.deps.savePin?.(null)
    this.pushState()
    return true
  }

  /** 핸즈프리 켜기·끄기. 끄면 하던 앱 조작도 멈춘다 */
  setHandsFree(on: boolean): ConvState {
    if (on !== this.handsFree) {
      this.handsFree = on
      this.handsFreeNeed = null
      this.log({ t: 'hands_free', on })
      if (on) void this.readyHandsFree(true)
      else {
        this.cancelJobs('hands_free_off', [...this.jobs].filter((j) => j.kind === 'hands-free'))
        this.deps.handsFree?.stop?.()
      }
    }
    this.pushState()
    return this.state()
  }

  /** 필요한 것이 있는지 보고, 없으면 무엇이 필요한지 알린다. 다 있고 대화 중이면 실행 담당을 미리 띄운다 */
  private async readyHandsFree(tell: boolean): Promise<void> {
    const port = this.deps.handsFree
    const need = (await port?.need?.().catch((e: Error) => (this.log({ t: 'hands_free_need_failed', message: e.message }), null))) ?? null
    if (!this.handsFree) return
    if (need !== this.handsFreeNeed) {
      this.handsFreeNeed = need
      this.pushState()
    }
    if (need && tell && this.active) {
      this.deps.emit({ type: 'notice', message: need })
      this.say(need)
    } else if (!need && this.engine) port?.prewarm?.()
  }

  private log(m: Record<string, unknown>): void {
    this.deps.log({ ts: Date.now(), ...m })
  }

  start(o: ConvStartOpts): Promise<ConvStartResult> {
    if (this.engine) return Promise.resolve({ ok: true })
    if (this.starting) return this.starting
    if (o.target !== undefined) this.target = o.target
    this.ended = undefined
    this.src = o.source ?? 'mac'
    if (this.src === 'mac') {
      this.pinLost = undefined
      this.kept.clear()
      if (o.target !== undefined) this.view = o.target
      // 준비 단계로 바뀌기 전이라 아직 꺼진 상태다: 여기서 못 박아야 대화 중에 저절로 옮겨 가지 않는다
      if (!this.pin) this.target = this.destination()?.id ?? null
    }
    this.starting = this.doStart(o).finally(() => (this.starting = null))
    return this.starting
  }

  private newStream(model: string, system: string): ClaudeStream {
    return new ClaudeStream({ bin: this.deps.claudeBin, model, system, env: this.deps.claudeEnv(), log: (m) => this.log(m) })
  }

  private async doStart(o: ConvStartOpts): Promise<ConvStartResult> {
    if (process.platform !== 'darwin') return { ok: false, message: '음성 대화는 macOS에서만 됩니다' }
    this.setPhase('starting', '음성 대화 준비 중')
    this.models = this.deps.models()
    const { helperDir, vadModel } = this.deps.paths
    const setup: TtsSetup = this.deps.tts?.() ?? { supertonic: null }
    this.bargeBlocked = false
    try {
      const audio: AudioPort = o.audio ?? new AudioIO(join(helperDir, 'rvaudio'))
      const asr = this.deps.makeRecognizer?.() ?? new AppleAsr(join(helperDir, 'appleasr'))
      const vad = this.deps.makeDetector?.() ?? new Vad(vadModel)
      const fronts = Array.from({ length: FRONT_POOL }, () => this.newStream(this.models.front, FRONT_SYSTEM))
      const summarizer = this.newStream(voiceSummaryModel(this.models.front), SUMMARY_SYSTEM)
      this.audio = audio
      this.asr = asr
      this.fronts = fronts
      this.summarizer = summarizer
      audio.on('stderr', (s: string) => this.log({ t: 'audio_stderr', s: s.slice(0, 300) }))
      audio.on('exit', (code: number) => {
        if (this.engine) {
          this.log({ t: 'audio_exit', code })
          this.deps.emit({ type: 'error', message: `소리 도우미가 끝났습니다 (코드 ${code}). 음성 대화를 껐습니다` })
          this.stop('audio', `마이크·오디오 연결이 끊겼어요 (코드 ${code})`)
        }
      })
      // 합성기는 실패해도 대화 모드를 막지 않는다 (글로만 답한다)
      const startSynth = async (): Promise<SupertonicTts> => {
        const st = new SupertonicTts(setup.supertonic!)
        this.st = st
        const info = await st.start()
        this.log({ t: 'st_ready', ...info })
        return st
      }
      let ttsFail = setup.supertonic ? '' : (setup.missing ?? '음성 모델이 없습니다')
      const stReady = setup.supertonic ? startSynth().catch((e: Error) => ((ttsFail = e.message), null)) : Promise.resolve(null)
      const [, , , , st] = await Promise.all([asr.start(), Promise.all(fronts.map((f) => f.start())), summarizer.start(), audio.start({ mic: o.mic, mute: o.mute }), stReady])
      if (this.phase === 'off') return { ok: false, message: '시작 중에 꺼졌습니다' }
      // 사용자 발음 사전: 대화를 켤 때마다 읽는다 (없거나 틀리면 무시)
      const dict = loadPronunciations(join(DATA_DIR, 'voice-pronunciation.txt'))
      if (dict.size || dict.ignored) this.log({ t: 'pronunciation', entries: dict.size, ignored: dict.ignored })
      const tts = new TtsRouter(audio, st, { synthTimeoutMs: setup.synthTimeoutMs, restart: startSynth, onSilent: (why) => this.ttsSilent(why), log: (m) => this.log(m), dict })
      this.tts = tts
      if (st) void tts.preload(PRELOAD_PHRASES)
      const engine = new Engine(audio, asr, vad, (u, x) => this.respond(u, x), { firstChunk: st ? 'short' : 'normal', ...o.engine }, tts)
      engine.openerFor = openerFor
      engine.turnComplete = isTurnComplete
      engine.joinable = canJoin
      // 말로만 답한 턴은 다시 보내도 두 번 실행되는 일이 없다. 세션·핸즈프리·단순 명령은 합치지 않는다
      engine.retakable = (m) => ['speak', 'blocked'].includes((m as FrontMeta | null)?.plan.kind ?? '')
      this.engine = engine
      if (ttsFail) this.ttsSilent(ttsFail)
      engine.on('log', (m: Record<string, unknown>) => this.deps.log(m))
      engine.on('state', (s: 'idle' | 'listening' | 'thinking' | 'speaking') => {
        this.enginePhase = s
        this.syncPhase()
      })
      engine.on('user', (u: { id: number; text: string; part: string }) => {
        // 합친 요청이면 화면에는 새로 한 말만 더한다 (앞말은 이미 보인다)
        if (u.part) this.deps.emit({ type: 'user', id: u.id, text: u.part })
        this.emit('user', u)
      })
      engine.on('cut', (c: CutTurn) => this.recordCut(c))
      engine.on('speech', (on: boolean) => {
        if (this.handsFree && !this.handsFreeNeed) this.deps.handsFree?.peek?.(on ? 'start' : 'end')
      })
      engine.on('routed', (r: { id: number; user: string; merged: number[]; meta: FrontMeta; t: Record<string, number> }) => void this.execute(r))
      engine.on('echo-drop', () => this.deps.emit({ type: 'notice', message: '읽던 소리가 되울린 것 같아 방금 들린 말은 넘기지 않았어요. 하신 말이면 다시 말해 주세요.' }))
      engine.on('echo-off', () => {
        this.bargeBlocked = true
        this.setPhoneBarge(false)
        this.deps.emit({ type: 'notice', message: '읽는 소리에 자꾸 끊겨서 이번 대화에서는 말로 끊기를 껐어요. 화면을 눌러 멈춰 주세요.' })
      })
      engine.on('turn', (rec: Record<string, unknown>) => this.emit('turn', rec))
      engine.on('barge', (id: number) => this.emit('barge', id))
      engine.on('announce-start', (a: { id: number; tag: string; ts: number }) => this.emit('announce-start', { ...a, turnId: this.annTurn.get(a.id) }))
      if (this.handsFree) void this.readyHandsFree(true)
      this.talkTimer = setInterval(() => this.talkTick(), this.deps.talkTimes?.tickMs ?? TALK_TICK_MS)
      this.setPhase('listening')
      this.log({ t: 'conv_start', source: this.src, mic: o.mic, mute: !!o.mute, models: this.models, tts: tts.engine })
      return { ok: true }
    } catch (e) {
      this.log({ t: 'conv_start_failed', message: (e as Error).message })
      this.teardown()
      const message = (await this.deps.claudeNeed?.().catch(() => null)) ?? (e as Error).message
      this.ended = { reason: /준비되지 않았습니다|시간 초과|timed? ?out/i.test(message) ? 'timeout' : 'error', at: Date.now(), message, continuing: this.jobs.size }
      this.setPhase('off', message)
      return { ok: false, message }
    }
  }

  /** 소리로 읽을 수 없다: 듣기와 답은 이어 가고, 첫 조각 규칙을 되돌리고, 대화마다 한 번만 알린다 */
  private ttsSilent(reason: string): void {
    this.log({ t: 'tts_silent', reason })
    if (this.engine) this.engine.cfg.firstChunk = 'normal'
    this.deps.emit({ type: 'notice', message: `소리로 읽을 수 없어 답을 글로만 보여 드려요. 이유: ${reason}` })
  }

  /** 지금 소리로 읽는 합성기. null이면 글로만 답한다 */
  get ttsEngine(): 'supertonic' | null {
    return this.tts?.engine ?? null
  }

  /** 파일 모드: WAV를 입력 흐름에 섞는다 (무음 테스트·벤치) */
  inject(id: string, path: string, endMs?: number): void {
    this.audio?.inject?.(id, path, endMs)
  }

  /** 재생 볼륨 (0이면 합성만) */
  setVolume(v: number): void {
    this.audio?.setVolume(v)
  }

  /**
   * 대화 모드를 끈다. 말하던 소리·앞단·핸즈프리(맥 조작)는 바로 멈추지만, 세션에 넘긴 작업은 끊지 않는다:
   * 세션 턴은 계속 돌고 답은 채팅 화면과 대화 기록(result)에 남는다(요약해 읽지만 않는다). 작업까지 멈추려면 "멈춰".
   */
  stop(reason: ConvEndReason = 'user', message?: string): void {
    if (this.phase === 'off' && !this.engine) return
    this.stopWork('conv_stop', true)
    this.teardown()
    const continuing = this.jobs.size
    this.ended = { reason, at: Date.now(), ...(message ? { message } : {}), continuing }
    this.setPhase('off')
    this.log({ t: 'conv_stop', reason, continuing })
  }

  private teardown(): void {
    if (this.talkTimer) clearInterval(this.talkTimer)
    this.talkTimer = null
    this.interim = null
    if (this.engine) this.engine.enabled = false
    this.engine?.removeAllListeners()
    this.engine = null
    this.tts?.dispose()
    this.tts = null
    this.st?.stop()
    this.st = null
    this.audio?.stop()
    this.audio = null
    this.asr?.stop()
    this.asr = null
    for (const f of this.fronts) f.stop()
    this.fronts = []
    this.summarizer?.stop()
    this.summarizer = null
    this.deps.handsFree?.stop?.()
    this.enginePhase = 'idle'
  }

  // ── 응답 ─────────────────────────────────────────────

  /** 쉬는 앞단 세션 (모두 바쁘면 대기 턴이 적은 첫 세션) */
  private pickFront(): ClaudeStream | null {
    return this.fronts.find((f) => f.alive && !f.busy) ?? this.fronts.find((f) => f.alive) ?? this.fronts[0] ?? null
  }

  private respond(user: string, o: { correction: boolean; speculative: boolean; merged: number[] }): ReplyStream {
    const correction = o.correction
    const out = Object.assign(new EventEmitter(), { sentAt: Date.now(), interrupt: () => {} }) as ReplyStream
    const pre = preRoute(user, this.handsFree, this.src === 'phone')
    if (pre) {
      setImmediate(() => {
        out.emit('first', Date.now())
        out.emit('say', pre.say)
        out.emit('done', { plan: pre.plan, route: null, say: pre.say, understood: '' } satisfies FrontMeta)
      })
      return out
    }
    const front = this.pickFront()
    if (!front) {
      setImmediate(() => out.emit('done', { plan: { kind: 'speak' }, route: null, say: '', understood: '', interrupted: true } satisfies FrontMeta))
      return out
    }
    const queued = front.busy
    const work = this.liveWork()
    const live = { running: !!(this.jobs.size || work), asked: this.askedAt > 0 && Date.now() - this.askedAt < ASKED_MS }
    const turn = front.send(buildFrontMessage(user, this.history.lines(3, o.merged), correction, progressBlock([...this.jobs], work, Date.now())))
    this.log({ t: 'front_send', speculative: o.speculative, front: this.fronts.indexOf(front), queued })
    out.sentAt = turn.sentAt
    out.interrupt = () => front.interrupt(turn)
    let override: string | null = null
    let plan: Plan | null = null
    const parser = new FrontParser(
      (raw) => {
        // 앞단이 chat으로 잘못 고른 작업 이야기와 조작을 분명히 시키지 않은 act는 task로 돌리고, 앞단 S를 세션 접수 말로 바꾼다
        const route = guardRoute(raw, user, live)
        plan = planFor(route, this.handsFree)
        if (route !== raw && !override) {
          override = live.running || live.asked ? PASS_SAY : TASK_SAY
          out.emit('say', override)
        }
        if (plan.kind === 'blocked' && !override) {
          override = HANDS_FREE_OFF_SAY
          out.emit('say', override)
        }
      },
      (d) => {
        if (!override) out.emit('say', d)
      }
    )
    turn.on('first', (ts: number) => out.emit('first', ts))
    turn.on('text', (d: string) => parser.push(d))
    turn.on('done', (d: { interrupted: boolean; isError: boolean }) => {
      if (d.interrupted) {
        out.emit('done', { plan: { kind: 'speak' }, route: null, say: '', understood: '', interrupted: true } satisfies FrontMeta)
        return
      }
      const route = guardRoute(parser.end(), user, live)
      plan ??= planFor(route, this.handsFree)
      let say = override ?? parser.say
      if (d.isError && !say) {
        say = RETRY_SAY
        out.emit('say', say)
        plan = { kind: 'speak' }
      }
      out.emit('done', { plan, route, say, understood: parser.understood } satisfies FrontMeta)
    })
    return out
  }

  // ── 실행 ─────────────────────────────────────────────

  /** 끊긴 사용자 말을 기록에 남긴다. 이미 넘긴 턴은 execute가 남겼으니 그대로 둔다 */
  private recordCut(c: CutTurn): void {
    if (c.answered && this.history.has(c.id)) return
    this.history.remove([...c.merged, c.id])
    this.history.add({ id: c.id, at: Date.now(), asr: c.user, route: c.answered ? '답하던 중 끊김(실행 안 함)' : '답하기 전에 끊김(실행 안 함)', said: c.spoken.join(' '), cut: true })
  }

  private async execute(r: { id: number; user: string; merged: number[]; meta: FrontMeta; t: Record<string, number> }): Promise<void> {
    const m = r.meta
    if (!m || m.interrupted) return
    const plan = m.plan
    const routeLabel: ConvEvent & { type: 'reply' } = {
      type: 'reply',
      id: r.id,
      text: m.say,
      route: plan.kind === 'stop' ? 'stop' : plan.kind === 'simple' || plan.kind === 'mode' ? 'simple' : plan.kind === 'blocked' ? 'blocked' : (m.route ?? 'chat')
    }
    this.deps.emit(routeLabel)
    this.history.remove(r.merged)
    this.history.add({ id: r.id, at: Date.now(), asr: r.user, route: routeLabel.route, said: m.say })
    this.log({ t: 'route', id: r.id, asr: r.user, route: m.route, plan: plan.kind, say: m.say, understood: m.understood, speechEnd: r.t.speechEnd ?? null })
    this.emit('routed', { id: r.id, user: r.user, plan, t: r.t })
    this.maybeRotateFront()
    if (plan.kind !== 'hands-free') this.deps.handsFree?.dropPeek?.()
    switch (plan.kind) {
      case 'stop':
        this.stopWork('voice_stop')
        return
      case 'session':
        return this.toSession(r.id, r.user, m)
      case 'hands-free':
        return this.toHandsFree(r.id, r.user, m, r.t.speechEnd)
      case 'simple': {
        if (isUiCommand(plan.cmd) && !this.deps.simpleDryRun) return this.toQuick(r.id, r.user, m, plan.cmd, r.t.speechEnd)
        const t0 = Date.now()
        const res = await runSimple(plan.cmd, { dryRun: this.deps.simpleDryRun })
        this.log({ t: 'simple', id: r.id, cmd: plan.cmd, ok: res.ok, ms: res.ms, argv: res.argv, detail: res.detail })
        this.logTiming(r.id, res.ok ? 'done' : 'failed', r.t.speechEnd, t0, { reads: 0, acts: 1, peek: 'none', peekChars: 0, waitMs: 0, firstAct: t0, firstActDone: Date.now(), end: Date.now() }, true)
        this.emit('simple-done', { id: r.id, res })
        this.history.setResult(r.id, res.ok ? '실행함' : '실패')
        if (res.ok) return
        this.deps.emit({ type: 'result', id: r.id, source: 'simple', ok: false, full: res.detail || SIMPLE_FAILED_SAY, summary: SIMPLE_FAILED_SAY })
        this.say(SIMPLE_FAILED_SAY, r.id)
        return
      }
      case 'mode':
        // 폰은 켤 때 화면 확인을 받는다. 확인하면 폰이 conv.handsFree를 보낸다
        if (plan.ask) this.deps.emit({ type: 'hands-free-ask' })
        else this.setHandsFree(plan.on)
        this.history.setResult(r.id, plan.ask ? '핸즈프리 켜기 확인 요청' : plan.on ? '핸즈프리 켬' : '핸즈프리 끔')
        return
      default:
        // 진행을 물어 답했으면 같은 내용을 중간 안내로 곧바로 되풀이하지 않는다
        if (this.jobs.size && isProgressQuestion(r.user)) this.talk.told(Date.now(), this.liveWork()?.mid)
        return
    }
  }

  /** 넘길 세션이 지금 하는 일 (음성으로 맡기지 않은 일도 포함). 쉬는 중이면 null */
  private liveWork(): SessionProgress | null {
    const s = this.deps.session
    const id = [...this.jobs].reverse().find((j) => j.sessionId)?.sessionId ?? this.destination()?.id
    return (id && s.progress?.(id)) || null
  }

  /** 일이 길어지면 세션이 쓴 중간 글을 한 문장 읽는다. 사용자가 말하는 중이거나 다른 답을 읽는 중이면 건너뛴다 */
  private talkTick(): void {
    const engine = this.engine
    const jobs = [...this.jobs].filter((j) => j.kind === 'session' && j.deliveredAt)
    if (!engine || !jobs.length || this.deps.talk?.().progress === false) return
    const quiet = !engine.busy && !this.summarizer?.busy
    if (!quiet) return
    const line = this.talk.next(Date.now(), Math.min(...jobs.map((j) => j.deliveredAt!)), this.liveWork()?.mid, quiet)
    if (!line) return
    this.log({ t: 'progress_say', id: jobs[jobs.length - 1].turnId, say: line })
    const a = (this.interim = engine.announce('progress'))
    a.push(line)
    a.end()
  }

  /** 결과가 왔다: 아직 소리 나지 않은 중간 안내는 버린다 (읽는 중인 한 문장은 마저 읽는다) */
  private dropInterim(): void {
    if (this.interim && !this.interim.started()) this.interim.cancel()
    this.interim = null
  }

  /** 짧은 글을 바로 읽는다 (안내) */
  private say(text: string, turnId?: number): void {
    const a = this.engine?.announce(`say-${turnId ?? 0}`)
    if (!a) return
    if (turnId !== undefined) this.annTurn.set(a.id, turnId)
    a.push(text)
    a.end()
  }

  /** 같은 턴에 합쳐진 앞 요청들의 원문 (바로 뒤에 오는 마지막 요청의 요약에 쓴다) */
  private mergedAsr: string[] = []

  private addJob(j: Job): void {
    this.jobs.add(j)
    this.syncPhase()
  }

  private endJob(j: Job): boolean {
    const had = this.jobs.delete(j)
    this.dropInterim()
    if (!this.jobs.size) this.talk.reset()
    this.syncPhase()
    return had
  }

  private toSession(id: number, asr: string, m: FrontMeta): void {
    const phone = this.src === 'phone'
    const target = this.destination()
    if (!target) {
      const why = phone ? CLOSED_CHAT_SAY : this.dropLostPin() ? PIN_LOST_SAY : NO_SESSION_SAY
      this.say(why, id)
      this.deps.emit({ type: 'result', id, source: 'session', ok: false, full: why, summary: why })
      return
    }
    const handoff = buildSessionHandoff({ asr, understood: m.understood, said: m.say, history: this.history.lines(3, id) })
    const job: Job = { turnId: id, kind: 'session', asr, startedAt: Date.now(), sessionId: target.id, cancel: () => {} }
    this.askedAt = 0
    this.log({ t: 'session_send', id, session: target.id, title: target.title, handoff })
    this.emit('session-send', { id, session: target.id, handoff })
    this.addJob(job)
    job.cancel = this.deps.session.send(target.id, handoff, {
      delivered: () => {
        job.delivered = true
        job.deliveredAt = Date.now()
      },
      done: (full) => {
        const before = this.mergedAsr.splice(0)
        if (!this.endJob(job)) return
        this.log({ t: 'session_done', id, chars: full.length })
        this.emit('session-done', { id, at: Date.now() })
        // 한 턴에 합쳐진 앞 요청이 있으면 요약이 그 답도 빠뜨리지 않게 함께 알려 준다
        const asked = [...before, asr].join(' / ')
        this.summarize(id, asked, full, 'session')
      },
      merged: () => {
        if (!this.endJob(job)) return
        this.mergedAsr.push(asr)
        this.log({ t: 'session_done', id, merged: true })
        this.emit('session-done', { id, at: Date.now() })
        this.history.setResult(id, '다음 요청과 한 번에 답함')
        this.deps.emit({ type: 'result', id, source: 'session', ok: true, full: MERGED_SAY, summary: '' })
      },
      stopped: () => {
        this.mergedAsr.length = 0
        if (!this.endJob(job)) return
        this.log({ t: 'session_stopped', id })
        this.history.setResult(id, '작업을 중지함')
        this.deps.emit({ type: 'result', id, source: 'session', ok: false, full: '세션 작업을 중지했어요.', summary: '세션 작업을 중지했어요.' })
      },
      fail: (message) => {
        this.mergedAsr.length = 0
        if (!this.endJob(job)) return
        this.log({ t: 'session_fail', id, message })
        this.deps.emit({ type: 'result', id, source: 'session', ok: false, full: message, summary: '세션에서 답을 받지 못했어요.' })
        this.say('세션에서 답을 받지 못했어요.', id)
      }
    })
  }

  /** 결과 원문을 요약 모델로 짧게 요약해 읽는다 (화면에는 원문 전체). 빈 답이면 요약을 만들지 않고 고정 문장만 읽는다 */
  private summarize(id: number, asr: string, full: string, source: 'session' | 'hands-free'): void {
    const text = full.trim() || EMPTY_REPLY
    const ask = askIn(full)
    if (source === 'session') this.askedAt = ask ? Date.now() : 0
    const engine = this.engine
    const summarizer = this.summarizer
    if (!engine || !summarizer) {
      // 대화 모드가 꺼진 뒤 끝난 세션 작업: 읽지 않고 화면 기록에만 원문을 남긴다
      this.history.setResult(id, '대화 모드가 꺼진 뒤 끝남')
      this.deps.emit({ type: 'result', id, source, ok: true, full: text, summary: '' })
      this.log({ t: 'result_after_off', id, source, chars: text.length })
      return
    }
    if (!full.trim()) {
      this.log({ t: 'result_empty', id, source })
      this.history.setResult(id, '답 글 없이 끝남')
      this.deps.emit({ type: 'result', id, source, ok: true, full: text, summary: EMPTY_SAY })
      this.say(EMPTY_SAY, id)
      return
    }
    const ann = engine.announce(`result-${id}`)
    this.annTurn.set(ann.id, id)
    const t: Turn = summarizer.send(buildSummaryMessage(asr, text, ask))
    t.on('text', (d: string) => ann.push(d))
    t.on('done', (d: { text: string; isError: boolean; interrupted: boolean }) => {
      let summary = d.text.trim()
      if (d.isError && !summary) {
        summary = ARRIVED_SAY
        ann.push(summary)
      } else if (ask && !d.interrupted && !/[?？]|까요|주세요|승인|필요해요/.test(summary)) {
        // 요약이 사용자에게 묻는 말을 빠뜨렸다: 원문의 묻는 문장을 붙인다
        const more = ` 그리고 물어볼 게 있어요. ${ask.slice(-120)}`
        summary += more
        ann.push(more)
      }
      ann.end()
      this.history.setResult(id, summary)
      this.deps.emit({ type: 'result', id, source, ok: true, full: text, summary })
      this.log({ t: 'summary', id, source, summary })
    })
  }

  /** 핸즈프리 일 하나의 시간을 남긴다: 말 끝(speechEnd)부터의 ms와 횟수만. 말과 화면 글은 적지 않는다 */
  private logTiming(id: number, how: 'done' | 'failed' | 'stopped' | 'fallback', speechEnd: number | undefined, routed: number, t: HandsFreeTiming | undefined, instant: boolean): void {
    if (!t) return
    const base = speechEnd || routed
    const at = (v?: number) => (v ? Math.round(v - base) : null)
    this.log({
      t: 'hands_free_timing', id, how, instant, speechEnd: Math.round(base),
      routed: at(routed), sent: at(t.sent), firstToken: at(t.firstToken), firstTool: at(t.firstTool), firstAct: at(t.firstAct), firstActDone: at(t.firstActDone), end: at(t.end),
      reads: t.reads, acts: t.acts, peek: t.peek === 'used' || t.peek === 'reread', peekReread: t.peek === 'reread', peekLate: t.peek === 'late', peekSize: t.peekChars, waitMs: t.waitMs,
      ...(t.tokens ? { tokens: t.tokens } : {})
    })
  }

  /** 모델 없이 하는 화면 명령. 화면에서 하나로 정해지지 않으면 실행 담당에게 그대로 넘긴다 */
  private toQuick(id: number, asr: string, m: FrontMeta, cmd: UiCommand, speechEnd: number | undefined): void {
    const port = this.deps.handsFree
    if (!port?.quick) return this.toHandsFree(id, asr, m, speechEnd)
    const t0 = Date.now()
    const job: Job = { turnId: id, kind: 'hands-free', asr, startedAt: t0, cancel: () => {} }
    const time = (how: 'done' | 'failed' | 'stopped' | 'fallback'): void => this.logTiming(id, how, speechEnd, t0, { reads: 0, acts: how === 'done' ? 1 : 0, peek: 'none', peekChars: 0, waitMs: 0, firstAct: how === 'done' ? t0 : undefined, firstActDone: how === 'done' ? Date.now() : undefined, end: Date.now() }, true)
    this.addJob(job)
    const h = port.quick(cmd, (r) => {
      if (!this.endJob(job)) return
      time(r.ok ? 'done' : r.fallback ? 'fallback' : 'failed')
      this.log({ t: 'simple', id, kind: cmd.kind, ok: r.ok, ms: Date.now() - t0, ...(r.fallback ? { fallback: true } : {}) })
      if (r.fallback) return this.toHandsFree(id, asr, m, speechEnd)
      this.emit('simple-done', { id, res: r })
      this.history.setResult(id, r.ok ? '실행함' : '실패')
      if (r.ok) return
      const why = r.say ?? (r.blocked ? APP_BLOCKED_SAY : SIMPLE_FAILED_SAY)
      this.deps.emit({ type: 'result', id, source: 'simple', ok: false, full: why, summary: why })
      this.say(why, id)
    })
    job.cancel = () => {
      h.interrupt()
      time('stopped')
    }
  }

  private toHandsFree(id: number, asr: string, m: FrontMeta, speechEnd?: number): void {
    const port = this.deps.handsFree
    const report = (text: string, ok: boolean): void => {
      this.say(text, id)
      this.history.setResult(id, text)
      this.deps.emit({ type: 'result', id, source: 'hands-free', ok, full: text, summary: text })
    }
    // 앞단이 답하는 사이에 껐다
    if (!this.handsFree) return report(HANDS_FREE_OFF_SAY, false)
    if (!port) return report(HANDS_FREE_START_FAIL_SAY, false)
    const handoff = buildHandsFreeHandoff({ asr, understood: m.understood, said: m.say, history: this.history.lines(3, id) })
    const job: Job = { turnId: id, kind: 'hands-free', asr, startedAt: Date.now(), cancel: () => {} }
    this.log({ t: 'hands_free_send', id, handoff })
    this.addJob(job)
    const h = port.run(handoff, {
      progress: (tool) => {
        job.tool = tool
        this.log({ t: 'hands_free_tool', id, tool })
      },
      done: (text, ok) => {
        if (!this.endJob(job)) return
        this.logTiming(id, ok ? 'done' : 'failed', speechEnd, job.startedAt, h.timing, false)
        this.log({ t: 'hands_free_done', id, ok, text })
        const body = text.trim() || (ok ? HANDS_FREE_DONE_SAY : HANDS_FREE_FAILED_SAY)
        // 실행 담당의 보고는 이미 짧은 한국어다: 길 때만 요약한다
        if (ok && body.length > 220) return this.summarize(id, asr, body, 'hands-free')
        report(body, ok)
      }
    })
    job.cancel = () => {
      h.interrupt()
      this.logTiming(id, 'stopped', speechEnd, job.startedAt, h.timing, false)
    }
  }

  /** "멈춰": 읽던 안내를 멈추고 진행 중인 세션 턴·핸즈프리를 중단한다. keepSessions면 세션 작업은 그대로 둔다(대화 모드 끄기) */
  private stopWork(why: string, keepSessions = false): void {
    this.engine?.hush()
    this.interim = null
    this.cancelJobs(why, [...this.jobs].filter((j) => !(keepSessions && j.kind === 'session')))
    if (this.summarizer?.busy) this.summarizer.interrupt()
    this.syncPhase()
  }

  private cancelJobs(why: string, jobs: Job[]): void {
    for (const j of jobs) this.jobs.delete(j)
    if (!this.jobs.size) this.talk.reset()
    for (const j of jobs) {
      if (j.sessionId) this.deps.session.interrupt(j.sessionId)
      j.cancel()
    }
    if (jobs.length) this.log({ t: 'stop_work', why, jobs: jobs.map((j) => ({ id: j.turnId, kind: j.kind })) })
  }

  /** 앞단 세션이 길어지면 새로 띄워 바꾼다 (기록은 코드가 붙이므로 잃는 것이 없다). 초안도 턴으로 센다 */
  private maybeRotateFront(): void {
    for (const cur of this.fronts) {
      if (cur.turns < FRONT_ROTATE_TURNS || cur.busy) continue
      const next = this.newStream(this.models.front, FRONT_SYSTEM)
      cur.turns = 0 // 바꾸는 동안 다시 바꾸지 않게
      next.start().then(
        () => {
          const k = this.fronts.indexOf(cur)
          if (k < 0) return next.stop()
          this.fronts[k] = next
          cur.stop()
        },
        () => next.stop()
      )
    }
  }
}
