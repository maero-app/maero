import { ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { sameSpec, specLabel, type ModelSpec } from '@shared/models'
import { composeSystemText, loadSessionRules } from '@shared/session-rules'
import { approvalLine, withApprovalLine, type ApprovalMode } from '@shared/approval-mode'
import { addWorkspaceRoot, checkImage, imageName, imagePathsInText, mentionsImage, newImagesSince } from '../gen-images'
import { TurnTracker } from '../turn-activity'
import type { AttachmentRef, ChatEvent, ChatInfo, ChatStatus, ChatUsage, MessageSource } from '@shared/types'

export interface McpLaunch {
  /** MCP 서버 이름 (도구 이름 앞에 붙는다) */
  name: string
  command: string
  args: string[]
  env: Record<string, string>
}

/** 대화 중 CLI가 흘려 주는 한도 신호를 한도 서비스로 넘기는 통로 */
export interface UsageSink {
  /** Claude stream-json의 rate_limit_event.rate_limit_info. profile은 그 프로세스를 띄운 계정이다 */
  claudeRateLimit(info: unknown, profile: string): void
  /** Gemini 쿼터 소진 오류문과, 오류문에 적힌 초기화까지 남은 ms, 그 프로세스를 띄운 계정 */
  geminiQuota(message: string, resetInMs: number | null, profile: string): void
}

export interface SessionOptions {
  info: ChatInfo
  env: Record<string, string>
  /** 시스템 지시문에 넣을 텍스트 (절대 규칙 + 역할 지시). 비면 넣지 않음 */
  systemText: string
  /** 'plan'이면 읽기만 하는 세션이다. 나머지 값은 쓰지 않고 approvalMode를 따른다 */
  permissionMode: string
  /** 사용자가 앱에서 고른 승인 모드. 부를 때마다 지금 값이다 (없으면 자동) */
  approvalMode?: () => ApprovalMode
  /** 모든 메시지에 붙이는 승인 규칙 한 줄. 부를 때마다 지금 값이다 (없으면 모두 켜짐) */
  approvalRule?: () => string
  sandbox: string
  /** 원격 접속 포트: 샌드박스로 감싼 CLI가 붙지 못하게 한다 */
  remotePort?: number
  mcp?: McpLaunch
  /** CLI가 스스로 물은 도구 권한을 사용자에게 카드로 전한다. gone이 울리면 CLI가 물음을 거둔 것이라 카드를 닫는다. Claude와 ACP만 쓴다 */
  askPermission?: (tool: string, input: unknown, gone?: AbortSignal) => Promise<{ allow: boolean; message?: string }>
  /** 도구 실행 전 훅: 보호 파일만 묻지 않고 거부한다. Claude와 ACP만 쓴다 */
  guardTool?: (tool: string, input: unknown) => { kind: 'pass' } | { kind: 'deny'; message: string }
  /** 사용자가 신뢰해 작업 폴더처럼 쓰는 폴더 (permissions.ts). 부를 때마다 지금 목록이다 */
  trustedDirs?: () => string[]
  /** 대화가 멈추거나 닫혀 대기 중 권한 요청을 취소해야 할 때 */
  cancelPermissions?: () => void
  usage?: UsageSink
  /** 서브에이전트(Claude Agent 도구) 이벤트를 받는 통로. Claude만 쓴다 */
  subagents?: SubagentSink
  /** 실행 중인 턴에 끼워 넣은 메시지의 결과와, 끼워 넣을 수 있게 된 순간을 받는 통로. Claude만 쓴다 */
  steer?: SteerSink
  /** CLI가 알려 준 명령 목록 (가리지 않은 원본). Claude만 쓴다 */
  commands?: (list: unknown) => void
  /** 바꾼 계정이 처음 답할 때까지 지켜보는 통로. Claude만 쓴다 */
  account?: AccountSink
  /** 예전 세션을 꼭 이어 가야 한다: 못 찾으면 조용히 새 대화로 시작하지 않고 실패로 알린다 (AI를 되돌린 첫 턴). ACP만 쓴다 */
  mustResume?: () => boolean
}

export interface AccountSink {
  /** 바꾼 계정이 아직 답한 적이 없다 */
  trial(): boolean
  /** 답했다: 이 계정으로 이어졌다 */
  ok(): void
  /** 답하지 못했다. login: 로그인되지 않음, refused: 이어가기를 거부함. true면 원래 계정으로 곧 다시 보낸다: 턴을 끝내지 않고 기다린다 */
  failed(why: 'login' | 'refused'): boolean
  /** 이 프로세스를 띄운 계정(profile)이 한도에 걸렸다. null이면 지금은 된다 */
  limit(profile: string, l: AccountLimit | null): void
}

export interface AccountLimit {
  /** 풀리는 시각(ms). 모르면 없다 */
  until?: number
  /** 모델과 상관없이 계정 전체에 걸린 한도다 (5시간·주간) */
  wide?: true
  /** 이 한도로 턴이 끝났다. unanswered: 모델이 아무 답도 하지 못했다 */
  turn?: 'answered' | 'unanswered'
}

export interface SteerSink {
  /**
   * delivered: 모델이 받았다 (바로 뒤에 user 이벤트가 나간다)
   * returned: 받지 못한 채 프로세스가 끝났다 (다음 턴에 다시 보내야 한다)
   * cancelled: 사용자가 취소했다
   */
  settled(id: string, r: 'delivered' | 'returned' | 'cancelled'): void
  /** 지금 끼워 넣을 수 있다 (턴이 시작됐거나 승인 대기가 풀렸다) */
  ready(): void
}

/** 실행 중인 턴에 끼워 넣을 메시지 하나 */
export interface SteerMessage {
  /** 대기 큐 항목 id */
  id: string
  text: string
  displayText: string
  prepended: boolean
  attachments: AttachmentRef[]
  source?: MessageSource
}

export interface SubagentSink {
  /** stream-json 메시지 하나를 넘긴다 */
  feed(m: unknown): void
  /** 프로세스가 끝나 더 이어지지 않는 실행 중 서브에이전트·백그라운드 명령을 중지로 마무리 */
  endAll(): void
}

type Listener = (ev: ChatEvent) => void

/** AI와 CLI 세션마다 마지막으로 받은 합계 (AI를 바꿨다 돌아와 세션 객체가 바뀌어도 이어진다) */
const totals = new Map<string, { inputTokens: number; outputTokens: number; cacheReadTokens: number }>()

/** 채팅 세션 공통부: 기록 보관, 상태 관리, 이벤트 전달, 줄 단위 JSON 파싱 */
export abstract class ChatSession {
  readonly transcript: ChatEvent[] = []
  protected proc: ChildProcess | null = null
  private listeners: Listener[] = []
  private infoListeners: ((i: ChatInfo) => void)[] = []
  private turnWaiters: (() => void)[] = []

  /** 살아 있는 CLI 프로세스 번호 (맥 자원 보기) */
  get pid(): number | undefined {
    const p = this.proc
    return p && p.exitCode === null && p.signalCode === null ? p.pid : undefined
  }

  /** 지금 하는 일이 바뀐 뒤 (chat.ts가 설정) */
  onActivity: (() => void) | null = null
  /** 도는 턴이 지금 하는 일 */
  readonly track = new TurnTracker(() => this.onActivity?.())

  constructor(protected opts: SessionOptions) {}

  /** 턴 번호. 도구·글의 id에 들어가므로 AI를 바꿔도 이어서 센다 */
  protected turn = 0

  /** 같은 대화를 다른 AI로 이어 간다: 앞 세션의 기록과 듣는 쪽을 모두 넘겨받는다. 앞 세션은 이 뒤로 아무것도 알리지 못한다 */
  adopt(prev: ChatSession): void {
    this.transcript.push(...prev.transcript)
    this.turn = prev.turn
    this.shownImages = prev.shownImages
    this.listeners = prev.listeners
    this.infoListeners = prev.infoListeners
    this.turnWaiters = prev.turnWaiters
    this.onActivity = prev.onActivity
    this.onStopped = prev.onStopped
    prev.listeners = []
    prev.infoListeners = []
    prev.turnWaiters = []
    prev.onActivity = null
    prev.onStopped = null
  }

  /** 이번 턴이 시작된 시각(ms): 이 뒤에 생긴 이미지 파일만 새 이미지로 본다 */
  protected turnStartedAt = 0
  private shownImages = new Set<string>()

  /** 허용된 폴더 안의 실제 이미지만 'image' 이벤트로 내보낸다 (같은 파일은 대화 안에서 한 번) */
  protected emitImages(paths: string[], idPrefix: string, prompt?: string): void {
    for (const p of paths) {
      const real = checkImage(p)
      if (!real || this.shownImages.has(real)) continue
      this.shownImages.add(real)
      this.emit({ type: 'image', id: `${idPrefix}:${imageName(real)}`, name: imageName(real), path: real, prompt })
    }
  }

  /** 답·도구 출력 글에 적힌 이미지 경로를 image 이벤트로 (작업 폴더도 허용 폴더로 넣고, 상대 경로는 작업 폴더 기준) */
  protected emitTextImages(text: string, idPrefix: string): void {
    if (!text || !mentionsImage(text)) return
    addWorkspaceRoot(this.info.cwd)
    this.emitImages(imagePathsInText(text, this.info.cwd), idPrefix)
  }

  /** 턴 중간·끝에 호출: 턴 시작 이후 이미지 폴더에 새로 생긴 파일을 그림으로 내보낸다 (스트림에 경로가 없어도 보이게) */
  protected scanNewImages(dirs: string[], idPrefix: string): void {
    this.emitImages(newImagesSince(dirs, this.turnStartedAt - 1000), idPrefix)
  }

  get info(): ChatInfo {
    return this.opts.info
  }

  /** 이벤트를 구독한다. 돌려준 함수를 부르면 구독을 끝낸다 */
  onEvent(l: Listener): () => void {
    this.listeners.push(l)
    return () => {
      this.listeners = this.listeners.filter((x) => x !== l)
    }
  }
  onInfo(l: (i: ChatInfo) => void): () => void {
    this.infoListeners.push(l)
    return () => {
      this.infoListeners = this.infoListeners.filter((x) => x !== l)
    }
  }

  /** 아직 running인 도구를 failed로 마무리해 내보낸다 (규약: 시작한 도구는 반드시 완료/실패로 끝난다) */
  protected finalizeTools(): void {
    for (const e of [...this.transcript]) {
      if (e.type === 'tool' && e.status === 'running') {
        this.emit({ type: 'tool', toolId: e.toolId, name: '', input: '', status: 'failed', output: e.output ?? '(결과 없이 턴이 끝나 중단 처리됨)' })
      }
    }
  }

  /** 복원한 대화의 지난 메시지를 기록 앞에 넣는다 (프로세스를 띄우기 전, 기록이 비어 있을 때만) */
  seed(events: ChatEvent[]): void {
    if (this.transcript.length) return
    this.transcript.push(...events)
  }

  /** 세션 밖(계정 바꾸기)에서 대화에 한 줄을 남긴다 */
  announce(ev: Extract<ChatEvent, { type: 'notice' | 'error' }>): void {
    this.emit(ev)
  }

  protected emit(ev: ChatEvent): void {
    // 사용자 글과 최종 답에는 시각을 찍는다 (폰 채팅 화면의 시분초, 일반 채팅 기록)
    if ((ev.type === 'user' || ev.type === 'text' || (ev.type === 'notice' && ev.mark)) && ev.at === undefined) ev = { ...ev, at: Date.now() }
    if (ev.type === 'turn-done') this.finalizeTools()
    this.track.event(ev)
    // 스트리밍 조각은 기록에 그대로 쌓지 않고 마지막 텍스트로 합친다
    if (ev.type === 'text-delta') {
      const last = [...this.transcript].reverse().find((e) => (e.type === 'text-delta' || e.type === 'text') && e.key === ev.key)
      if (last && last.type === 'text-delta') last.text += ev.text
      else this.transcript.push({ ...ev })
    } else if (ev.type === 'text') {
      const i = this.transcript.findIndex((e) => e.type === 'text-delta' && e.msgId === ev.msgId)
      if (i >= 0) this.transcript[i] = ev
      else this.transcript.push(ev)
    } else if (ev.type === 'tool') {
      const i = this.transcript.findIndex((e) => e.type === 'tool' && e.toolId === ev.toolId)
      if (i >= 0) {
        // 결과 이벤트는 name/input이 비어 있으니 시작 때 받은 값을 지킨다
        const prev = this.transcript[i] as Extract<ChatEvent, { type: 'tool' }>
        this.transcript[i] = { ...prev, ...ev, name: ev.name || prev.name, input: ev.input || prev.input, output: ev.output ?? prev.output }
      }
      else this.transcript.push(ev)
    } else {
      this.transcript.push(ev)
    }
    for (const l of this.listeners) l(ev)
  }

  protected setStatus(status: ChatStatus, patch: Partial<ChatInfo> = {}): void {
    if (status !== 'running') this.finalizeTools()
    if (status !== 'running') delete this.opts.info.runningSince
    else if (this.opts.info.status !== 'running') this.opts.info.runningSince = Date.now()
    Object.assign(this.opts.info, patch, { status })
    if (status === 'running') this.track.begin(this.opts.info.runningSince!)
    else this.track.end()
    for (const l of this.infoListeners) l({ ...this.opts.info })
    if (status !== 'running') {
      const w = this.turnWaiters.splice(0)
      w.forEach((f) => f())
    }
  }

  /** 턴 하나의 사용량을 누적한다 */
  protected addUsage(u: Partial<ChatUsage>): void {
    const cur: ChatUsage = this.opts.info.usage ?? { turns: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, modelTurns: 0 }
    const n = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : 0)
    this.opts.info.usage = {
      turns: cur.turns + 1,
      inputTokens: cur.inputTokens + n(u.inputTokens),
      outputTokens: cur.outputTokens + n(u.outputTokens),
      cacheReadTokens: cur.cacheReadTokens + n(u.cacheReadTokens),
      cacheWriteTokens: cur.cacheWriteTokens + n(u.cacheWriteTokens),
      costUsd: cur.costUsd + n(u.costUsd),
      modelTurns: cur.modelTurns + n(u.modelTurns)
    }
  }

  /** CLI가 이번 턴이 아니라 세션 전체의 합계를 줄 때 (codex exec resume, agy --conversation): 지난번 합계를 뺀 것만 더한다 */
  protected addTotal(u: Record<'inputTokens' | 'outputTokens' | 'cacheReadTokens', unknown>): void {
    const key = `${this.info.agent}:${this.info.sessionId ?? ''}`
    const n = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : 0)
    const now = { inputTokens: n(u.inputTokens), outputTokens: n(u.outputTokens), cacheReadTokens: n(u.cacheReadTokens) }
    const old = totals.get(key)
    if (this.info.sessionId) totals.set(key, now)
    // 줄었으면 합계가 새로 시작한 것이다
    if (!old || now.inputTokens < old.inputTokens || now.outputTokens < old.outputTokens) return this.addUsage(now)
    this.addUsage({ inputTokens: now.inputTokens - old.inputTokens, outputTokens: now.outputTokens - old.outputTokens, cacheReadTokens: Math.max(0, now.cacheReadTokens - old.cacheReadTokens) })
  }

  /** info가 바뀌었다고 구독자에게 알린다 */
  protected notifyInfo(): void {
    for (const l of this.infoListeners) l({ ...this.opts.info })
  }

  protected setSessionId(id: string): void {
    if (this.opts.info.sessionId === id) return
    this.opts.info.sessionId = id
    for (const l of this.infoListeners) l({ ...this.opts.info })
  }

  /** 지금 이 세션이 쓰기로 한 모델·추론 수준 (다음 턴부터 CLI에 넘어간다) */
  get spec(): ModelSpec {
    const { model, effort } = this.opts.info
    return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
  }

  /**
   * 모델·추론 수준을 바꾼다. 실행 중인 턴은 건드리지 않고 다음 턴부터 적용된다
   * (Claude는 다음 send()에서 --resume + 새 플래그로 프로세스를 다시 띄우고, Codex·Gemini는 턴마다 새 프로세스라 그대로 반영된다).
   * 바뀐 것이 없으면 false.
   */
  setSpec(next: ModelSpec): boolean {
    const prev = this.spec
    if (sameSpec(prev, next)) return false
    this.opts.info.model = next.model
    this.opts.info.effort = next.effort
    // 대화에는 짧은 시스템 줄 하나만 남긴다 (진행 중인 턴이면 다음 턴부터라고 알린다)
    const a = this.opts.info.agent
    this.emit({ type: 'notice', text: `모델 변경: ${specLabel(a, prev, this.opts.info.cliModel)} → ${specLabel(a, next, this.opts.info.cliModel)}${this.opts.info.status === 'running' ? ' (다음 턴부터)' : ''}` })
    for (const l of this.infoListeners) l({ ...this.opts.info })
    return true
  }

  /** CLI에 넘길 시스템 지시문: 절대 규칙 + 역할 지시 뒤에 이 세션의 세션 규칙을 덧붙인다 */
  get systemText(): string {
    return composeSystemText(this.opts.systemText, this.opts.info.sessionRules ?? '')
  }

  // ── 승인 모드와 규칙 한 줄 (shared/approval-mode.ts) ──
  protected get mode(): ApprovalMode {
    return this.opts.approvalMode?.() ?? 'auto'
  }
  protected get rule(): string {
    return this.opts.approvalRule?.() ?? approvalLine()
  }
  /** 시스템 지시문 자리가 따로 있는 CLI(Claude, Codex)에 넘길 글: 지시문 끝에 승인 규칙 한 줄을 넣는다 */
  protected get systemPrompt(): string {
    return [this.systemText, this.rule].filter(Boolean).join('\n\n')
  }
  /** 묻는 기능이 없는 CLI(Codex, Gemini)의 샌드박스: 권한 무시면 모두 푼다 (바깥 샌드박스 guardSpawn은 남는다) */
  protected get sandbox(): string {
    return this.mode === 'bypass' && this.opts.sandbox === 'workspace-write' ? 'danger-full-access' : this.opts.sandbox
  }
  /** 에이전트에게 가는 글은 모두 마지막에 여기를 한 번 지난다: 승인 규칙 한 줄을 붙인다. 화면에 보이는 글(displayText)에는 없다 */
  protected outgoing(text: string): string {
    return withApprovalLine(text, this.rule)
  }
  /** 승인 모드가 바뀌었다. 도는 중에 바꿀 수 있는 CLI만 바로 적용하고 나머지는 다음 메시지부터다 */
  applyMode(): void {}

  /**
   * 세션 규칙을 바꾼다 (값 검사는 호출자가 이미 했다). 실행 중인 턴은 건드리지 않고 다음 턴부터 적용된다
   * (Claude는 다음 send()에서 --resume으로 다시 띄우고, Codex는 턴마다 새 프로세스, Gemini는 다음 메시지 앞에 갱신 블록을 붙인다).
   * 대화에는 규칙 내용 없이 짧은 시스템 줄 하나만 남긴다. 바뀐 것이 없으면 false.
   */
  setSessionRules(next: string): boolean {
    const rules = loadSessionRules(next)
    if (rules === (this.opts.info.sessionRules ?? '')) return false
    if (rules) this.opts.info.sessionRules = rules
    else delete this.opts.info.sessionRules
    this.emit({ type: 'notice', text: `세션 규칙 변경${this.opts.info.status === 'running' ? ' (다음 턴부터)' : ''}` })
    for (const l of this.infoListeners) l({ ...this.opts.info })
    return true
  }

  /** 현재 턴이 끝날 때까지 기다린다 (오케스트레이터 wait_worker용) */
  waitIdle(timeoutMs: number): Promise<boolean> {
    if (this.opts.info.status !== 'running') return Promise.resolve(true)
    return new Promise((res) => {
      const t = setTimeout(() => res(false), timeoutMs)
      t.unref?.() // 부른 쪽이 먼저 그만뒀을 때(wait_worker 중 사용자 말) 남은 타이머가 종료를 막지 않게
      this.turnWaiters.push(() => {
        clearTimeout(t)
        res(true)
      })
    })
  }

  /** 마지막 어시스턴트 텍스트. CLI가 스스로 처리한 명령(/context 등)이 낸 글은 답이 아니므로 그 앞의 답을 본다 */
  lastText(): string {
    let said = ''
    for (let i = this.transcript.length - 1; i >= 0; i--) {
      const e = this.transcript[i]
      if (e.type === 'text' || e.type === 'text-delta') said ||= e.text
      if (e.type !== 'user') continue
      if (!e.command) break
      said = ''
    }
    return said
  }

  protected readLines(proc: ChildProcess, onJson: (o: any) => void, onStderr?: (s: string) => void): void {
    createInterface({ input: proc.stdout! }).on('line', (line) => {
      const t = line.trim()
      if (!t) return
      this.track.signal()
      try {
        onJson(JSON.parse(t))
      } catch {
        this.emit({ type: 'notice', text: t })
      }
    })
    let errBuf = ''
    proc.stderr?.on('data', (d) => {
      errBuf += d.toString()
      if (errBuf.length > 8000) errBuf = errBuf.slice(-8000)
    })
    proc.on('close', () => {
      if (errBuf.trim() && onStderr) onStderr(errBuf.trim())
    })
  }

  /** source: 사용자가 직접 쓰지 않은 메시지의 출처 (user 이벤트에 그대로 붙어 화면이 숨기거나 접는다. 모델 입력과는 무관) */
  abstract send(text: string, displayText?: string, prepended?: boolean, attachments?: AttachmentRef[], source?: MessageSource, sendId?: string): void

  /** 중지 신호를 받았지만 아직 끝나지 않은 프로세스 */
  private stoppingProc: ChildProcess | null = null
  /** 중지한 프로세스가 완전히 끝난 뒤 (종료 중에 들어온 메시지를 이때 보낸다) */
  onStopped: (() => void) | null = null

  /** 중지했지만 프로세스가 아직 끝나는 중인가. 이때 보낸 글은 죽어 가는 프로세스와 함께 사라지므로 기다려야 한다 */
  get stopping(): boolean {
    return !!this.stoppingProc && this.stoppingProc === this.proc && this.stoppingProc.exitCode === null
  }

  protected markStopping(p: ChildProcess): void {
    if (this.stoppingProc === p) return
    this.stoppingProc = p
    p.once('close', () => {
      if (this.stoppingProc === p) this.stoppingProc = null
      this.onStopped?.()
    })
  }

  stop(): void {
    const p = this.proc
    if (!p || p.exitCode !== null) return
    this.opts.cancelPermissions?.()
    this.markStopping(p)
    p.kill('SIGINT')
    setTimeout(() => {
      if (p.exitCode === null) p.kill('SIGTERM')
    }, 2500)
    this.emit({ type: 'notice', text: '사용자가 중지했습니다.' })
    this.setStatus('stopped')
  }

  /** 실행 중인 턴을 중단하고 프로세스가 끝날 때까지 기다린다 (대기 큐의 "지금 보내기"에서 프로세스를 살려 둘 수 없을 때). 큐는 건드리지 않는다 */
  async interrupt(): Promise<void> {
    const p = this.proc
    this.stop()
    if (!p || p.exitCode !== null) return
    await new Promise<void>((res) => {
      const t = setTimeout(res, 4000)
      p.once('close', () => (clearTimeout(t), res()))
    })
  }

  dispose(): void {
    this.track.end()
    this.opts.cancelPermissions?.()
    const p = this.proc
    if (p && p.exitCode === null) p.kill('SIGTERM')
    this.proc = null
  }
}

/** MCP/도구 결과 content 블록 하나를 읽을 수 있는 글로 (이미지는 표시만) */
export function contentText(c: any): string {
  if (c?.type === 'text') return String(c.text ?? '')
  if (c?.type === 'image') return `[이미지 ${c.mimeType || c.source?.media_type || ''}]`
  return stringify(c)
}

export function stringify(v: unknown): string {
  if (typeof v === 'string') return v
  try {
    return JSON.stringify(v, null, 2)
  } catch {
    return String(v)
  }
}
