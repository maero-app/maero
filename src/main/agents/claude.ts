import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { BIN } from '../paths'
import { attachmentNote, attachDir } from '../attachments'
import { READONLY_TOOLS } from '../permission-policy'
import { guardDenyRules } from '../guard-files'
import { sameSpec, type ModelSpec } from '@shared/models'
import type { AttachmentRef, ChatInfo, ChatStatus, MessageSource } from '@shared/types'
import type { ApprovalMode } from '@shared/approval-mode'
import { isLimitText } from '@shared/provider-switch'
import { isLocalCommand } from '@shared/slash-commands'
import { ChatSession, contentText, stringify, type SteerMessage } from './base'

/** 승인 모드 → Claude CLI의 권한 모드 */
const CLI_MODE: Record<ApprovalMode, string> = { bypass: 'bypassPermissions', auto: 'auto', manual: 'default' }
/** 로그인되지 않은 계정으로 띄웠을 때 CLI가 내는 글 */
const LOGIN_FAILED = /not logged in|please run \/login|invalid api key|authentication_(?:error|failed)|oauth token|login (?:has )?expired|\b401\b/i
/** 이 대화를 이어갈 수 없을 때 CLI가 내는 글 */
const RESUME_REFUSED = /allow-account-switch|no conversation found|error_during_execution/i

/** 모델이 아니라 CLI가 지어낸 줄인가 (로그인·한도 오류를 답처럼 적어 보낸다) */
const isSynthetic = (m: any): boolean => !!m.error || m.message?.model === '<synthetic>'
/** 모델과 상관없이 계정 전체를 막는 한도 */
const WIDE_LIMITS = new Set(['five_hour', 'seven_day'])

/** priority 'now' + origin human이 도는 일을 백그라운드로 옮기는 첫 버전 (Agent SDK 문서) */
const NOW_SINCE = [2, 1, 286]
const atLeast = (v: unknown, min: number[]): boolean => {
  const p = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? ''))?.slice(1).map(Number)
  if (!p) return false
  const i = p.findIndex((n, k) => n !== min[k])
  return i < 0 || p[i] > min[i]
}

/** 결과가 CLI 프로세스 안에만 남는 도구: 예약(깨우기·반복)과 작업 트리로 옮긴 자리 */
const PROCESS_ONLY = new Set(['CronCreate', 'ScheduleWakeup', 'EnterWorktree'])

/**
 * Claude Code 헤드리스 세션.
 * claude -p --input-format stream-json --output-format stream-json 프로세스 하나로 여러 턴을 처리한다.
 * 중지하면 프로세스를 끝내고, 다음 메시지에서 --resume <session_id>로 다시 띄운다.
 *
 * 실행 중 끼워 넣기(steer): 턴이 도는 동안 stdin에 쓴 user 메시지를 CLI가 도구 호출 사이에 모델에 전달한다 (CLI 2.1.354 실측).
 * 모델이 받았는지는 우리가 붙인 uuid의 command_lifecycle(started)과 result.user_message_uuids로만 판단한다.
 * 턴이 먼저 끝났으면 CLI가 그 메시지로 다음 턴을 스스로 시작한다.
 *
 * 지금 보내기(sendNow): 같은 줄에 priority 'now'와 origin human을 붙이면 CLI가 도는 일(셸 명령·서브에이전트·MCP 도구)을 백그라운드로 옮기고
 * 바로 읽는다. 답을 쓰는 중이면 그 답만 끊는다. 어느 쪽이든 프로세스와 이미 백그라운드에 있던 일은 그대로다.
 */
export class ClaudeSession extends ChatSession {
  /** 턴이 끝났는데 써 둔 메시지가 시작됐다는 신호가 없을 때 기다리는 시간 (실측: 신호는 결과 직후 몇 ms 안에 온다). 테스트가 줄인다 */
  static confirmMs = 8000
  /** "지금 보내기"를 CLI가 받을 때까지 기다리는 시간. 셸 명령은 시작하고 3초쯤 지나야 옮겨진다 (실측). 넘으면 턴을 끊는다 */
  static nowMs = 6000
  /** "권한 무시"에서 낮추라는 요청의 답을 기다리는 시간 */
  static lowerMs = 8000
  /** 턴을 끊은 뒤, 또는 써 둔 말을 거둬 달라고 한 뒤 기다리는 시간. 넘으면 부른 쪽이 프로세스를 끝내는 길로 간다 */
  static cutMs = 2500
  private curMsg = ''
  /** 지금 떠 있는 프로세스를 띄울 때의 모델·effort. 바뀌었으면 다음 send()에서 --resume으로 다시 띄운다 */
  private procSpec: ModelSpec = {}
  /** 지금 떠 있는 프로세스에 넘긴 시스템 지시문 (세션 규칙이 바뀌면 다음 send()에서 다시 띄운다) */
  private procSystem = ''
  /** 그때의 승인 규칙 한 줄 (바뀌면 다음 send()에서 다시 띄운다. 메시지에는 늘 지금 것이 붙는다) */
  private procRule = ''
  /** 지금 떠 있는 프로세스의 권한 모드 */
  private procMode = ''
  /** "권한 무시"에서 낮추는 중이라 붙들어 둔 줄들: CLI가 낮췄다고 답한 뒤에 쓴다 (그 전에 읽히면 권한 무시로 돈다) */
  private held: string[] = []
  /** 지금 떠 있는 프로세스를 띄운 계정 */
  private procProfile = ''
  /** 지금 떠 있는 프로세스가 작업 폴더로 아는 신뢰 폴더. 바뀌었으면 다음 send()에서 다시 띄운다 */
  private procDirs: string[] = []
  /** 이 프로세스가 command_lifecycle을 보낸다 = 전달 확인을 할 수 있다 (아니면 끼워 넣지 않고 큐에 둔다) */
  private lifecycle = false
  /** stdin에 썼지만 모델이 받았다는 확인이 없는 메시지 (uuid → 끼워 넣은 것이면 그 메시지, 보통 전송이면 null) */
  private unconfirmed = new Map<string, { steer: SteerMessage | null; dropped?: boolean; now?: boolean }>()
  /** unconfirmed에서 무엇이 빠질 때마다 부른다 (sendNow·recall이 기다린다) */
  private confirmWaiters = new Set<() => void>()
  /** 이 프로세스가 "지금 보내기"를 안다 (init의 버전) */
  private nowOk = false
  /** 지금 백그라운드에 있는 일의 task_id */
  private bgIds = new Set<string>()
  /** "지금 보내기"를 쓴 뒤 앞에서 백그라운드로 옮겨진 일. 처음부터 백그라운드로 띄운 것은 뺀다 */
  private moved = new Set<string>()
  /** 답을 기다리는 도구 승인 수 (승인 대기 중에는 끼워 넣지 않는다) */
  private asking = 0
  /** 카드로 물어 둔 도구 승인 (CLI의 request_id → 카드를 닫는 신호) */
  private asks = new Map<string, AbortController>()
  /** 결과가 나온 뒤, 이어질 턴의 첫 출력 전 */
  private betweenTurns = false
  private confirmTimer: NodeJS.Timeout | null = null
  /** 사용자 말 없이 CLI가 스스로 도는 턴 (백그라운드 명령이 끝났다는 알림에 답하는 중) */
  private selfRunning = false
  /** CLI가 백그라운드에 있다고 알린 일의 수 (서브에이전트·명령 말고 다른 종류도 센다) */
  private bgTasks = 0
  /** 이 프로세스 안에만 사는 것을 만들었다 (PROCESS_ONLY). --resume으로 되살아난다고 볼 수 없다 */
  private pinned = false
  /** CLI가 앞 내용을 요약하고 있다. 이때 턴을 끊으면 요약이 버려진다 */
  private compacting = false
  /** 도는 턴이 CLI가 스스로 처리하는 명령이다. 끝날 때까지 다른 말을 끼워 넣지 않는다 (/clear가 그 말까지 지우지 않게) */
  private localTurn = false
  /** 같은 까닭으로 거푸 실패한 자동 압축은 한 번만 알린다 */
  private compactError = ''
  /** 압축이나 명령이 끝나기를 기다리는 쪽 */
  private settleWaiters: (() => void)[] = []
  /** 바꾼 계정의 첫 턴에 온 오류 글 (login·refused 판단용) */
  private trialErr = ''

  /** 이번 턴에 모델이 답한 적이 있다 (CLI가 지어낸 오류 줄은 세지 않는다) */
  private answered = false
  /** 이번 턴에 CLI가 한도 오류를 적어 보냈다 */
  private limitSaid = false

  /** 말하지 않았는데 CLI가 스스로 답하는 중인가. 이때 프로세스를 끝내면 그 답이 끊긴다 */
  get selfTurn(): boolean {
    return this.selfRunning
  }

  /**
   * 계정을 바꾸려고 쉬는 프로세스를 끝낸다. 입력을 닫아 스스로 기록을 다 쓰고 끝나게 하고, 안 끝나면 신호를 보낸다.
   * 끝나는 중이면 true (다 끝나면 onStopped가 불린다), 떠 있는 프로세스가 없으면 false.
   */
  finish(): boolean {
    const p = this.proc
    if (!p || p.exitCode !== null || p.signalCode !== null) return false
    if (this.stopping) return true
    this.markStopping(p)
    p.stdin?.end()
    const kills = [setTimeout(() => p.kill('SIGTERM'), 1500), setTimeout(() => p.kill('SIGKILL'), 6000)]
    p.once('close', () => kills.forEach(clearTimeout))
    return true
  }

  /** 답하는 줄이 왔다. 사용자 말 없이 온 것이면 스스로 도는 턴이다 (서브에이전트의 줄은 이 대화가 하는 일이 아니다) */
  private noteTurn(sub: boolean): void {
    this.selfRunning = this.info.status !== 'running'
    if (this.selfRunning && !sub && !this.stopping && !this.track.active) this.track.begin(Date.now())
  }

  private endSelfTurn(): void {
    this.selfRunning = false
    if (this.info.status !== 'running') this.track.end()
  }

  /** 압축이나 CLI가 처리하는 명령이 끝날 때까지 기다린다 (도는 턴이 끝나도 풀린다) */
  settled(): Promise<void> {
    return this.compacting || this.localTurn ? new Promise((done) => this.settleWaiters.push(done)) : Promise.resolve()
  }

  private wakeSettled(): void {
    if (!this.compacting && !this.localTurn) for (const f of this.settleWaiters.splice(0)) f()
  }

  protected override setStatus(status: ChatStatus, patch: Partial<ChatInfo> = {}): void {
    if (status !== 'running') this.compacting = this.localTurn = false
    super.setStatus(status, patch)
    this.wakeSettled()
  }

  private setCompacting(on: boolean): void {
    if (on) this.noteTurn(false)
    this.compacting = on
    this.track.compacting(on)
    this.wakeSettled()
  }

  /** 압축이 실패했다. 자동 압축의 실패는 CLI가 턴을 이어 가므로 알리기만 한다 */
  private compactFailed(why: string): void {
    if (this.info.status === 'stopped' || this.stopping || /abort/i.test(why)) return // 사용자가 멈췄다
    if (this.compactError === why && !this.localTurn) return
    this.compactError = why
    this.emit({ type: 'notice', text: /not enough messages/i.test(why) ? '아직 대화가 짧아 요약할 것이 없습니다.' : '앞 내용을 요약하지 못했습니다. 대화는 그대로 이어집니다.' })
  }

  /** 다음 프로세스부터 쓸 계정 폴더 (기본 프로필은 앱이 물려받은 값, 보통 없음) */
  useProfile(dir: string | undefined): void {
    if (dir) this.opts.env.CLAUDE_CONFIG_DIR = dir
    else delete this.opts.env.CLAUDE_CONFIG_DIR
  }

  /** CLI가 준 한도 상태. 맨 위 status가 거절이어도 추가 사용량이 덮으면 요청은 된다 (CLI의 형식 설명) */
  private noteRateLimit(i: any): void {
    if (typeof i?.status !== 'string') return
    const refused = i.status === 'rejected' && !/^allowed/.test(String(i.overageStatus ?? ''))
    if (!refused && !/^allowed|^rejected$/.test(i.status)) return
    const until = typeof i.resetsAt === 'number' ? i.resetsAt * 1000 : undefined
    this.opts.account?.limit(this.procProfile, refused ? { ...(until ? { until } : {}), ...(until && WIDE_LIMITS.has(i.rateLimitType) ? { wide: true as const } : {}) } : null)
  }

  /** 모델이 실제로 답하기 시작했다: 이 계정은 지금 된다 */
  private noteAnswer(sub: boolean): void {
    if (sub || this.answered) return
    this.answered = true
    this.opts.account?.limit(this.procProfile, null)
  }

  /** 결과가 한도 오류면 알린다. 글로 가리는 것은 CLI가 오류라고 표시한 글뿐이다: 사용자의 말이나 모델의 답에 같은 글이 있어도 걸리지 않는다 */
  private noteResult(m: any): void {
    const { answered, limitSaid } = this
    this.answered = this.limitSaid = false
    if (!m.is_error) return
    if (limitSaid || m.api_error_status === 429 || (!answered && isLimitText(String(m.result ?? '')))) this.opts.account?.limit(this.procProfile, { turn: answered ? 'answered' : 'unanswered' })
  }

  private get trial(): boolean {
    return !!this.opts.account?.trial()
  }

  /** 바꾼 계정으로 이어가지 못했다: 프로세스를 내보내고, 되돌리는 일은 ChatManager가 한다 */
  private accountFailed(why: 'login' | 'refused'): void {
    this.retire()
    if (this.opts.account!.failed(why)) return
    this.emit({ type: 'turn-done' })
    this.setStatus('failed')
  }

  private get cliMode(): string {
    return this.opts.permissionMode === 'plan' ? 'plan' : CLI_MODE[this.mode]
  }

  /** 도는 프로세스의 권한 모드를 바꾼다. CLI가 받았다고 답해야 procMode가 바뀌고, 아니면 다음 send()에서 다시 띄운다 */
  override applyMode(): void {
    if (!this.proc || this.proc.exitCode !== null || !this.proc.stdin?.writable || this.stopping || this.procMode === this.cliMode) return
    this.proc.stdin.write(JSON.stringify({ type: 'control_request', request_id: `mode-${this.cliMode}`, request: { subtype: 'set_permission_mode', mode: this.cliMode } }) + '\n')
  }

  private start(): void {
    const o = this.opts
    this.procMode = this.cliMode
    this.held = []
    this.procProfile = o.info.profile
    const args = [
      '-p',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-mode', this.procMode,
      // 도는 중에 "권한 무시"로 바꿀 수 있게만 한다. 이 플래그만으로는 권한 모드가 바뀌지 않는다 (CLI 2.1.354 실측)
      '--allow-dangerously-skip-permissions'
    ]
    this.procSystem = this.systemText
    this.procRule = this.rule
    args.push('--append-system-prompt', this.systemPrompt)
    this.procSpec = this.spec
    if (this.procSpec.model) args.push('--model', this.procSpec.model)
    if (this.procSpec.effort) args.push('--effort', this.procSpec.effort)
    // 첨부 폴더는 작업 폴더 밖이므로 읽기를 허용한다
    args.push('--add-dir', attachDir(o.info.id))
    // 사용자가 신뢰한 폴더는 CLI에도 작업 폴더로 알린다 (안 그러면 CLI가 폴더 밖이라며 또 묻는다)
    this.procDirs = o.trustedDirs?.() ?? []
    for (const d of this.procDirs) args.push('--add-dir', d)
    if (o.info.sessionId) {
      args.push('--resume', o.info.sessionId)
      // 사용자가 직접 계정을 바꿔 다른 계정의 기록을 가져온 대화에만 붙인다 (CLI 2.1.354: 없으면 거부한다)
      if (o.info.account?.moved) args.push('--allow-account-switch')
    }
    // 읽기 전용 도구와 IDE 도구는 CLI가 묻지 않게 미리 허용하고, CLI가 묻는 나머지는 IDE(PermissionBroker)가 stdio로 받아 카드로 전한다
    const allowed = [...READONLY_TOOLS]
    if (o.mcp) {
      args.push('--mcp-config', JSON.stringify({ mcpServers: { [o.mcp.name]: { type: 'stdio', command: o.mcp.command, args: o.mcp.args, env: o.mcp.env } } }))
      allowed.push(`mcp__${o.mcp.name}`)
    }
    args.push('--allowedTools', allowed.join(','))
    // 승인·원격 접속 파일과 방문 기록은 CLI의 권한 모드(auto 등)와 상관없이 막는다 (아래 훅이 없어도 걸리는 두 번째 겹)
    args.push('--disallowedTools', guardDenyRules().join(','))
    if (o.askPermission) args.push('--permission-prompt-tool', 'stdio')
    const proc = spawn(BIN.claude, args, { cwd: o.info.cwd, env: o.env, stdio: ['pipe', 'pipe', 'pipe'] })
    proc.stdin.on('error', () => {}) // 읽기 전에 죽은 CLI에 쓰면 EPIPE가 난다. 까닭은 종료 처리(close)가 알린다
    this.proc = proc
    this.lifecycle = false
    this.asking = 0
    this.betweenTurns = false
    this.selfRunning = false
    this.bgTasks = 0
    this.nowOk = false
    this.bgIds.clear()
    this.moved.clear()
    this.pinned = false
    this.trialErr = ''
    this.answered = this.limitSaid = false
    this.compacting = false
    this.compactError = ''
    // 모든 도구 호출이 실행 전에 지나는 훅: 보호 파일만 거부한다. 권한 무시에서도 불린다 (실측)
    if (o.guardTool) proc.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize', hooks: { PreToolUse: [{ hookCallbackIds: ['guard'], timeout: 86400 }] } } }) + '\n')
    // 내보낸 옛 프로세스가 뒤늦게 뱉는 줄은 지금 턴의 것이 아니다
    this.readLines(proc, (m) => proc === this.proc && this.handle(m), (err) => {
      if (proc !== this.proc || this.info.status !== 'running') return
      if (this.trial) this.trialErr += `\n${err}`
      else this.emit({ type: 'error', message: err.slice(-1500) })
    })
    proc.on('error', (e) => {
      this.emit({ type: 'error', message: `claude 실행 실패: ${e.message}` })
      this.setStatus('failed')
    })
    proc.on('close', (code) => {
      // 모델 교체로 내보낸 옛 프로세스의 종료는 오류가 아니다
      if (this.proc !== proc) return
      // 현재 프로세스가 끝나면 백그라운드 서브에이전트도 함께 끝난다 (이미 새 프로세스로 바뀌었으면 건드리지 않는다)
      if (this.proc === proc) {
        this.proc = null
        this.opts.subagents?.endAll()
        this.returnUnconfirmed()
      }
      this.endSelfTurn()
      if (this.info.status === 'running' && this.trial) return this.accountFailed(LOGIN_FAILED.test(this.trialErr) ? 'login' : 'refused')
      if (this.info.status === 'running') {
        this.emit({ type: 'error', message: `Claude Code가 갑자기 끝났습니다 (코드 ${code})` })
        this.setStatus('failed')
      }
    })
  }

  send(text: string, displayText = text, prepended = false, attachments: AttachmentRef[] = [], source?: MessageSource, sendId?: string): void {
    // 중지 신호를 받고 끝나는 중인 프로세스에 쓰면 글이 사라진다: 떼어 내고 새로 띄운다
    if (this.stopping) this.retire()
    // 모델·effort·규칙·모드가 바뀌었고 진행 중인 턴이 없으면, 옛 프로세스를 내보내고 같은 세션 id로 새 플래그를 붙여 다시 띄운다.
    // 모드만 바뀌었고 백그라운드 일이 돌고 있으면 그 일이 끊기지 않게 도는 프로세스의 모드를 바꾼다 (applyMode, 낮출 때는 line이 답을 기다린다)
    if (this.proc && this.proc.exitCode === null && this.info.status !== 'running' && (!sameSpec(this.procSpec, this.spec) || this.procSystem !== this.systemText || this.procRule !== this.rule || (this.procMode !== this.cliMode && !this.hasTasks) || this.dirsChanged())) this.retire()
    if (!this.proc || this.proc.exitCode !== null) this.start()
    this.localTurn = isLocalCommand(text)
    this.emit({ type: 'user', text: displayText, prepended, attachments: attachments.length ? attachments : undefined, ...(source ? { source } : {}), ...(sendId ? { sendId } : {}), ...(this.localTurn ? { command: true as const } : {}) })
    this.setStatus('running')
    this.unconfirmed.set(this.write(text, attachments), { steer: null })
  }

  private dirsChanged(): boolean {
    return [...(this.opts.trustedDirs?.() ?? [])].sort().join('\0') !== [...this.procDirs].sort().join('\0')
  }

  /** user 메시지 한 줄을 stdin에 쓰고 붙인 uuid를 돌려준다 */
  private write(text: string, attachments: AttachmentRef[], extra: Record<string, unknown> = {}): string {
    // 이미지는 stream-json 이미지 블록으로, 모든 첨부는 경로도 함께 알린다
    const content: unknown[] = []
    for (const a of attachments) {
      if (a.kind !== 'image') continue
      try {
        content.push({ type: 'image', source: { type: 'base64', media_type: a.mime, data: readFileSync(a.path).toString('base64') } })
      } catch {
        /* 읽지 못하면 경로 안내만 간다 */
      }
    }
    content.push({ type: 'text', text: this.outgoing(text + attachmentNote(attachments)) })
    const uuid = randomUUID()
    this.line(JSON.stringify({ type: 'user', uuid, message: { role: 'user', content }, ...extra }) + '\n')
    return uuid
  }

  /** 말과 그 취소를 stdin에 쓴다. 도는 프로세스가 아직 "권한 무시"인데 낮춰야 하면 CLI가 낮췄다고 답할 때까지 붙들어 둔다 */
  private line(l: string): void {
    if (this.procMode !== CLI_MODE.bypass || this.cliMode === CLI_MODE.bypass) return void this.proc!.stdin!.write(l)
    this.held.push(l)
    if (this.held.length > 1) return
    this.applyMode()
    const proc = this.proc
    setTimeout(() => proc === this.proc && this.held.length && this.cannotLower(), ClaudeSession.lowerMs).unref()
  }

  private modeSet(mode: string): void {
    this.procMode = mode
    if (mode === CLI_MODE.bypass) return
    for (const l of this.held.splice(0)) this.proc?.stdin?.write(l)
  }

  /** CLI가 낮추지 못했다: 붙들어 둔 말을 "권한 무시"로 돌리지 않고 프로세스를 끝낸다. 끼운 말은 큐로 돌아가고 다음 말은 낮은 모드로 새로 뜬다 */
  private cannotLower(): void {
    this.held = []
    this.retire()
    this.emit({ type: 'error', message: '승인 모드를 낮추지 못해 하던 일을 멈췄습니다. 다시 보내 주세요.' })
    this.emit({ type: 'turn-done' })
    this.setStatus('failed')
  }

  // ── 실행 중 끼워 넣기 ──
  /** 지금 도는 턴에 끼워 넣을 수 있는가. 모델·세션 규칙이 바뀌었으면 다음 턴(새 프로세스)부터 적용돼야 하므로 넣지 않는다 */
  get canSteer(): boolean {
    return this.reachable && this.asking === 0
  }

  /** "지금 보내기"를 이 프로세스에 바로 쓸 수 있는가. 아니면 부른 쪽이 프로세스를 끝내고 보낸다 */
  get canSendNow(): boolean {
    return this.reachable && this.nowOk
  }

  private get reachable(): boolean {
    return (
      this.info.status === 'running' && !!this.proc && this.proc.exitCode === null && !!this.proc.stdin?.writable && !this.stopping && !this.info.nextAccount && !this.info.nextAgent &&
      this.lifecycle && !this.localTurn && sameSpec(this.procSpec, this.spec) && this.procSystem === this.systemText
    )
  }

  /** 하던 일을 끊지 않고 메시지를 넣는다. 화면의 user 이벤트는 모델이 받았다고 확인된 때 나간다. 넣을 수 없으면 false */
  steer(m: SteerMessage): boolean {
    if (!this.canSteer) return false
    this.unconfirmed.set(this.write(m.text, m.attachments), { steer: m })
    return true
  }

  /**
   * 하던 일을 비키게 하고 메시지를 바로 읽힌다. 전달되거나 큐로 돌아가면 true (어느 쪽인지는 SteerSink.settled가 알린다).
   * 제때 확인이 없으면 턴만 끊는다: 메시지는 CLI 대기열에 있어 다시 쓰지 않아도 이어서 읽는다. 그래도 확인이 없으면 false.
   * cut: 처음부터 턴을 끊는다 (request_user_approval 카드가 떠 있을 때. 그 도구가 백그라운드로 옮겨져 카드와 새 글이 함께 살아 있지 않게)
   */
  async sendNow(m: SteerMessage, cut = false): Promise<boolean> {
    if (!this.canSendNow) return false
    const proc = this.proc
    if (cut) {
      this.interruptTurn()
      this.opts.cancelPermissions?.()
    }
    this.moved.clear()
    const uuid = this.write(m.text, m.attachments, { priority: 'now', origin: { kind: 'human' } })
    this.unconfirmed.set(uuid, { steer: m, now: true })
    if (await this.gone([uuid], ClaudeSession.nowMs)) return true
    if (this.proc !== proc || this.stopping || !proc?.stdin?.writable) return false
    this.interruptTurn()
    return this.gone([uuid], ClaudeSession.cutMs)
  }

  /** 써 두었지만 아직 모델이 받지 않은 끼워 넣기를 모두 거둔다 (큐로 returned). 이미 받은 것은 delivered로 온다. 제때 정리되지 않으면 false */
  recall(): Promise<boolean> {
    const ids = [...this.unconfirmed].filter(([, u]) => u.steer).map(([uuid]) => uuid)
    for (const uuid of ids) this.cancelMessage(uuid)
    return this.gone(ids, ClaudeSession.cutMs)
  }

  private cancelMessage(uuid: string): void {
    if (this.proc?.stdin?.writable && !this.stopping) this.line(JSON.stringify({ type: 'control_request', request_id: `cancel-${uuid}`, request: { subtype: 'cancel_async_message', message_uuid: uuid } }) + '\n')
  }

  /** 프로세스는 두고 도는 턴만 끊는다. 백그라운드 셸 명령은 살지만 백그라운드 서브에이전트는 CLI가 함께 끝낸다 (2.1.354 실측) */
  private interruptTurn(): void {
    this.proc?.stdin?.write(JSON.stringify({ type: 'control_request', request_id: `cut-${randomUUID()}`, request: { subtype: 'interrupt' } }) + '\n')
  }

  /** 이 메시지들의 결과(받음·거둠·돌아옴)가 모두 정해지면 true, ms 안에 안 되면 false */
  private gone(ids: string[], ms: number): Promise<boolean> {
    const ok = () => !ids.some((id) => this.unconfirmed.has(id))
    if (ok()) return Promise.resolve(true)
    return new Promise((res) => {
      const end = (r: boolean) => {
        clearTimeout(t)
        this.confirmWaiters.delete(check)
        res(r)
      }
      const check = () => void (ok() && end(true))
      const t = setTimeout(() => end(false), ms)
      this.confirmWaiters.add(check)
    })
  }

  private wakeConfirm(): void {
    for (const f of [...this.confirmWaiters]) f()
  }

  /** 끼워 넣는 중인 메시지를 거둬 달라고 CLI에 요청한다. 결과는 SteerSink.settled로 온다 (이미 받았으면 delivered) */
  cancelSteer(id: string): void {
    for (const [uuid, u] of this.unconfirmed) {
      if (u.steer?.id !== id) continue
      u.dropped = true
      this.cancelMessage(uuid)
    }
  }

  /** 모델이 받았다 */
  private confirm(uuid: string): void {
    const u = this.unconfirmed.get(uuid)
    if (!u) return
    this.unconfirmed.delete(uuid)
    this.clearConfirmTimer()
    const m = u.steer
    this.wakeConfirm()
    if (!m) return this.opts.steer?.ready()
    this.opts.steer?.settled(m.id, 'delivered')
    if (u.now && this.moved.size) this.emit({ type: 'notice', text: '하던 일을 백그라운드로 옮겨 계속 돌리고 메시지를 전달했습니다.' })
    this.emit({
      type: 'user', text: m.displayText, prepended: m.prepended, attachments: m.attachments.length ? m.attachments : undefined,
      ...(m.source ? { source: m.source } : {}), sendId: m.id, ...(this.betweenTurns ? {} : { steered: true as const })
    })
  }

  /** 프로세스가 끝났다: 받지 못한 메시지를 주인(대기 큐)에게 돌려준다 */
  private returnUnconfirmed(): void {
    this.clearConfirmTimer()
    const list = [...this.unconfirmed.values()]
    this.unconfirmed.clear()
    for (const u of list) if (u.steer) this.opts.steer?.settled(u.steer.id, u.dropped ? 'cancelled' : 'returned')
    this.wakeConfirm()
  }

  private clearConfirmTimer(): void {
    if (this.confirmTimer) clearTimeout(this.confirmTimer)
    this.confirmTimer = null
  }

  /** 턴은 끝났는데 써 둔 메시지가 남았다: CLI가 이어서 시작하기를 기다린다. 신호가 없으면 프로세스를 내보내 두 번 처리될 길을 없앤 뒤 큐로 돌린다 */
  private awaitNextTurn(final: ChatStatus): void {
    this.clearConfirmTimer()
    this.confirmTimer = setTimeout(() => {
      this.confirmTimer = null
      if (this.info.status !== 'running' || !this.unconfirmed.size) return
      if (this.compacting) return this.awaitNextTurn(final)
      const lost = [...this.unconfirmed.values()].some((u) => !u.steer)
      this.retire()
      if (lost) this.emit({ type: 'error', message: '메시지가 전달됐는지 확인하지 못했습니다. 다시 보내 주세요.' })
      this.setStatus(lost ? 'failed' : final)
    }, ClaudeSession.confirmMs)
    this.confirmTimer.unref?.()
  }

  override dispose(): void {
    this.clearConfirmTimer()
    this.unconfirmed.clear()
    this.wakeConfirm()
    super.dispose()
  }

  /** 모델·세션 규칙 교체용: 유휴 프로세스를 내보낸다 (대화는 세션 파일에 있어 --resume으로 이어진다) */
  private retire(): void {
    const p = this.proc
    this.proc = null
    this.opts.cancelPermissions?.()
    this.opts.subagents?.endAll()
    p?.kill('SIGTERM')
    this.returnUnconfirmed()
  }

  /** 떠 있는 프로세스가 있는가 (끝나는 중인 것은 뺀다) */
  get alive(): boolean {
    return !!this.proc && this.proc.exitCode === null && this.proc.signalCode === null && !this.stopping
  }

  /** CLI가 백그라운드에서 돌리는 일이 있는가 */
  get hasTasks(): boolean {
    return this.bgTasks > 0
  }

  /** 쉬는 동안 프로세스를 내보낸다 (다음 메시지 때 --resume). 이어 갈 세션 id가 없거나 내리면 잃는 것이 있으면 그대로 두고 false */
  releaseIdle(): boolean {
    if (!this.alive || this.info.status === 'running' || this.selfTurn || this.hasTasks || this.pinned || this.unconfirmed.size || !this.info.sessionId) return false
    this.retire()
    return true
  }

  /** CLI가 도구 권한을 물으면 결정을 받아 control_response로 답한다 */
  private async answerPermission(m: any): Promise<void> {
    const req = m.request || {}
    const proc = this.proc
    this.asking++
    const gone = new AbortController()
    this.asks.set(String(m.request_id), gone)
    let out: { behavior: 'allow' | 'deny'; updatedInput?: unknown; message?: string }
    try {
      const r = await this.opts.askPermission!(String(req.tool_name || ''), req.input, gone.signal)
      if (r.allow) this.track.allowed(String(req.tool_use_id ?? ''))
      out = r.allow ? { behavior: 'allow', updatedInput: req.input } : { behavior: 'deny', message: r.message || '사용자가 거부했습니다' }
    } catch (e) {
      out = { behavior: 'deny', message: `권한 확인 실패: ${(e as Error).message}` }
    }
    this.asks.delete(String(m.request_id))
    if (proc && proc === this.proc && proc.stdin?.writable) {
      // CLI가 스스로 거둔 물음에는 답하지 않는다
      if (!gone.signal.aborted) proc.stdin.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: out } }) + '\n')
      this.asking = Math.max(0, this.asking - 1)
      if (!this.asking) this.opts.steer?.ready()
    }
  }

  /** PreToolUse 훅: 막을 것만 막고 나머지는 CLI의 권한 모드에 맡긴다. 오류면 막는다 */
  private answerHook(m: any): void {
    const { tool_name, tool_input } = m.request?.input ?? {}
    let out: { permissionDecision: 'deny'; permissionDecisionReason: string } | null = null
    try {
      const v = this.opts.guardTool!(String(tool_name ?? ''), tool_input)
      if (v.kind === 'deny') out = { permissionDecision: 'deny', permissionDecisionReason: v.message }
    } catch (e) {
      out = { permissionDecision: 'deny', permissionDecisionReason: `도구 검사 실패: ${(e as Error).message}` }
    }
    const response = out ? { hookSpecificOutput: { hookEventName: 'PreToolUse', ...out } } : {}
    if (this.proc?.stdin?.writable) this.proc.stdin.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } }) + '\n')
  }

  /** 백그라운드에 있는 일을 세고, "지금 보내기" 때문에 옮겨진 것을 알아본다 */
  private noteTasks(m: any): void {
    if (m.subtype === 'background_tasks_changed' && Array.isArray(m.tasks)) {
      const ids = new Set<string>(m.tasks.map((t: any) => String(t?.task_id)))
      if ([...this.unconfirmed.values()].some((u) => u.now)) for (const id of ids) if (!this.bgIds.has(id)) this.moved.add(id)
      this.bgIds = ids
      this.bgTasks = m.tasks.length
    }
    if (m.subtype === 'task_started' && m.is_backgrounded === true) this.moved.delete(String(m.task_id))
  }

  private handle(m: any): void {
    // 서브에이전트(Agent 도구) 추적: 같은 메시지를 아래 기존 처리도 그대로 거친다
    this.opts.subagents?.feed(m)
    this.track.muted = !!m.parent_tool_use_id
    if (m.type === 'system') this.noteTasks(m)
    switch (m.type) {
      case 'control_request':
        if (m.request?.subtype === 'hook_callback') this.answerHook(m)
        if (m.request?.subtype === 'can_use_tool' && this.opts.askPermission) void this.answerPermission(m)
        break
      case 'control_cancel_request':
        this.asks.get(String(m.request_id))?.abort()
        break
      case 'control_response':
        if (m.response?.subtype === 'success' && m.response.request_id === 'init') this.opts.commands?.(m.response.response?.commands)
        if (String(m.response?.request_id).startsWith('mode-')) {
          if (m.response.subtype === 'success') this.modeSet(String(m.response.request_id).slice(5))
          else if (this.held.length) this.cannotLower()
        }
        break
      case 'command_lifecycle': {
        const first = !this.lifecycle
        this.lifecycle = true
        const u = this.unconfirmed.get(m.command_uuid)
        if (m.state === 'started' || m.state === 'completed') this.confirm(m.command_uuid)
        else if (m.state === 'cancelled' && u) {
          this.unconfirmed.delete(m.command_uuid)
          if (u.steer) this.opts.steer?.settled(u.steer.id, u.dropped ? 'cancelled' : 'returned')
          this.wakeConfirm()
          // 턴 사이에 마지막 메시지가 취소됐으면 이어질 턴이 없다
          if (this.betweenTurns && !this.unconfirmed.size && this.info.status === 'running') {
            this.clearConfirmTimer()
            this.setStatus('done')
          }
        }
        if (first) this.opts.steer?.ready()
        break
      }
      case 'system':
        if (m.subtype === 'init' && m.session_id) this.setSessionId(m.session_id)
        if (m.subtype === 'init') this.nowOk = atLeast(m.claude_code_version, NOW_SINCE)
        if (m.parent_tool_use_id) break // 서브에이전트가 제 대화를 압축하는 것은 이 대화의 일이 아니다
        if (m.subtype === 'status' && m.status === 'compacting') this.setCompacting(true)
        else if (m.subtype === 'status' && (m.compact_result || (this.compacting && !m.status))) {
          this.setCompacting(false)
          if (m.compact_result === 'failed') this.compactFailed(String(m.compact_error ?? ''))
        } else if (m.subtype === 'compact_boundary') {
          this.setCompacting(false)
          this.compactError = ''
          const { pre_tokens: a, post_tokens: b } = m.compact_metadata ?? {}
          const n = (v: unknown): v is number => typeof v === 'number' && v > 0
          this.emit({ type: 'notice', mark: 'compact', text: n(a) && n(b) ? `앞 내용을 요약했습니다 · ${a.toLocaleString('en-US')} → ${b.toLocaleString('en-US')} 토큰` : '앞 내용을 요약했습니다' })
        }
        break
      case 'conversation_reset':
        if (m.trigger && m.trigger !== 'clear') break
        this.compactError = ''
        // 이 뒤에 오는 init이 새 세션 id를 알려 준다. 옛 대화는 CLI의 기록에 그대로 남는다
        this.emit({ type: 'notice', mark: 'clear', text: '여기서부터 새로 시작합니다. AI는 앞 내용을 기억하지 않습니다.' })
        break
      case 'stream_event': {
        const ev = m.event || {}
        if (ev.type === 'message_start') {
          this.curMsg = ev.message?.id || String(Date.now())
          this.betweenTurns = false
          this.noteTurn(!!m.parent_tool_use_id)
          this.noteAnswer(!!m.parent_tool_use_id)
          if (this.trial) this.opts.account!.ok()
        }
        // 생각하는 중인지는 블록의 시작과 끝으로만 안다. 내용은 보이지 않는다
        if (ev.type === 'content_block_start') this.track.setPhase(/thinking$/.test(ev.content_block?.type) ? 'thinking' : 'working')
        if (ev.type === 'content_block_stop') this.track.setPhase('working')
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
          this.emit({ type: 'text-delta', msgId: this.curMsg, key: `${this.curMsg}:${ev.index}`, text: ev.delta.text })
        }
        break
      }
      case 'assistant': {
        const msg = m.message || {}
        this.betweenTurns = false
        this.noteTurn(!!m.parent_tool_use_id)
        if (!isSynthetic(m)) this.noteAnswer(!!m.parent_tool_use_id)
        else if (!m.parent_tool_use_id && (m.error === 'rate_limit' || (msg.content || []).some((b: any) => isLimitText(contentText(b))))) this.limitSaid = true
        if (this.trial) {
          // 오류를 CLI가 답처럼 적어 보낸 것은 답이 아니다
          if (isSynthetic(m)) {
            const said = (msg.content || []).map(contentText).join('\n')
            this.trialErr += `\n${m.error ?? ''}\n${said}`
            if (LOGIN_FAILED.test(this.trialErr)) break
          } else this.opts.account!.ok()
        }
        for (const [i, b] of (msg.content || []).entries()) {
          if (b.type === 'text' && b.text) {
            this.emit({ type: 'text', msgId: msg.id || this.curMsg, key: `${msg.id}:${i}`, text: b.text })
            this.emitTextImages(b.text, `c${msg.id || this.curMsg}`)
          }
          if (b.type === 'tool_use' && PROCESS_ONLY.has(b.name)) this.pinned = true
          if (b.type === 'tool_use') this.emit({ type: 'tool', toolId: b.id, name: b.name, input: stringify(b.input), status: 'running' })
        }
        break
      }
      case 'user': {
        for (const b of Array.isArray(m.message?.content) ? m.message.content : []) {
          if (b.type === 'tool_result') {
            const out = Array.isArray(b.content) ? b.content.map(contentText).join('\n') : stringify(b.content)
            this.emit({ type: 'tool', toolId: b.tool_use_id, name: '', input: '', status: b.is_error ? 'failed' : 'done', output: out })
          }
        }
        break
      }
      case 'rate_limit_event':
        this.opts.usage?.claudeRateLimit(m.rate_limit_info, this.procProfile)
        this.noteRateLimit(m.rate_limit_info)
        break
      case 'result': {
        // "지금 보내기"에 비켜 준 턴: 쓰다 만 글은 답이 아니고, 끊겼다는 결과(error_during_execution)도 오류가 아니다
        const cut = /^aborted/.test(String(m.terminal_reason ?? '')) && [...this.unconfirmed.values()].some((u) => u.now)
        if (cut) this.answered = this.limitSaid = false
        else this.noteResult(m)
        this.endSelfTurn()
        if (this.trial && !cut && this.info.status === 'running' && m.origin?.kind !== 'task-notification') {
          const said = [this.trialErr, m.result, ...(Array.isArray(m.errors) ? m.errors : []), m.subtype].join('\n')
          if (m.is_error && LOGIN_FAILED.test(said)) return this.accountFailed('login')
          if (m.is_error && RESUME_REFUSED.test(said)) return this.accountFailed('refused')
          this.opts.account!.ok() // 한도 초과 같은 다른 오류는 계정이 이어진 뒤의 일이다
        }
        if (m.session_id) this.setSessionId(m.session_id)
        this.addUsage({
          inputTokens: m.usage?.input_tokens,
          outputTokens: m.usage?.output_tokens,
          cacheReadTokens: m.usage?.cache_read_input_tokens,
          cacheWriteTokens: m.usage?.cache_creation_input_tokens,
          costUsd: m.total_cost_usd,
          modelTurns: m.num_turns
        })
        // 이 턴에 들어간 메시지 목록: started를 놓쳤어도 여기 있으면 받은 것이다
        for (const u of Array.isArray(m.user_message_uuids) ? m.user_message_uuids : []) this.confirm(String(u))
        // 백그라운드 작업이 끝났다는 알림으로 CLI가 스스로 돈 턴: 전달 확인 신호를 아직 못 받았어도 방금 보낸 메시지의 답이 아니다.
        // (--resume 직후 옛 프로세스와 함께 죽은 작업의 알림으로 빈 턴이 먼저 돌아 음성 요청이 빈 답으로 끝난 적이 있다)
        const auto = m.origin?.kind === 'task-notification'
        if (!this.lifecycle && !auto) this.unconfirmed.clear()
        // 남은 것이 있으면 CLI가 곧바로 다음 턴으로 이어 간다: 끝난 것으로 알리지 않는다 (큐가 같은 글을 또 보내지 않게)
        const more = this.unconfirmed.size > 0 && this.info.status === 'running'
        if (more && [...this.unconfirmed.values()].some((u) => !u.steer)) {
          // 백그라운드 작업 때문에 CLI가 스스로 돌던 턴이 끝났다: 방금 보낸 메시지의 답이 아니므로 턴 끝으로 알리지 않는다
          this.finalizeTools()
          this.betweenTurns = true
          this.awaitNextTurn(m.is_error ? 'failed' : 'done')
          break
        }
        if (this.info.status === 'stopped') {
          // 중지(SIGINT) 뒤에 오는 error_during_execution 결과는 오류가 아니다
          this.emit({ type: 'turn-done' })
        } else if (cut && more) {
          this.emit({ type: 'turn-done', cut: true })
        } else if (m.is_error) {
          const msg = String(m.result || m.subtype || '오류')
          // 같은 오류 문구가 어시스턴트 메시지로 이미 왔으면 한 번만 보여 준다
          if (this.lastText().trim() !== msg.trim()) this.emit({ type: 'error', message: msg })
          this.emit({ type: 'turn-done' })
          if (!more) this.setStatus('failed')
        } else {
          this.emit({ type: 'turn-done' })
          if (!more) this.setStatus('done')
        }
        if (more) {
          this.betweenTurns = true
          this.awaitNextTurn(m.is_error ? 'failed' : 'done')
        }
        break
      }
    }
  }
}
