import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { acpAgent, acpIssueOf, type AcpAgentDef, type AcpAgentId, type AcpIssue } from '@shared/acp-agents'
import { isProvider } from '@shared/provider-switch'
import { sessionRulesUpdate } from '@shared/session-rules'
import type { AttachmentRef, MessageSource } from '@shared/types'
import { attachmentNote } from '../attachments'
import { acpBin } from '../paths'
import { privatePaths, type PrivatePaths } from '../private-paths'
import { guardSpawn, type BridgeOpen } from '../shell-guard'
import { AcpError, AcpRpc } from './acp-rpc'
import { toGuardCalls, toolOutput, toolView, type AcpTool, type GuardCall } from './acp-tools'
import { ChatSession, type SessionOptions } from './base'

interface ToolState extends AcpTool {
  turn: number
  view: string
  ended: boolean
}

const HOOK = 'maero-guard'
const HOOK_TIMEOUT_S = 600
const START_MS = 60_000
const issueOf = (e: unknown): AcpIssue | undefined => (e instanceof Error ? acpIssueOf(e.message, e instanceof AcpError ? e.code : undefined) : undefined)

/** 마지막으로 써 봤을 때 막힌 이유 (메모리에만). 인증 파일을 읽지 않으므로 써 보기 전에는 모른다 */
const lastIssue = new Map<AcpAgentId, AcpIssue>()
export const acpIssue = (id: AcpAgentId): AcpIssue | undefined => (existsSync(acpBin(id)) ? lastIssue.get(id) : 'not-installed')

/**
 * ACP(Agent Client Protocol) 세션. 에이전트마다 다른 것은 shared/acp-agents.ts의 정의뿐이고 이 클래스는 하나다.
 * 프로세스 하나로 여러 턴을 처리하고, 끊기면 다음 메시지에서 session/resume(없으면 session/load)으로 잇는다.
 *
 * 승인: CLI가 스스로 물은 것(session/request_permission)만 카드로 전하고, 권한 무시면 카드 없이 이번 한 번을 허용한다. 자동 승인 옵션·모드는 쓰지 않는다.
 * 훅은 보호 파일만 묻지 않고 거부한다. 거부했는데도 실행되기 시작하면 프로세스를 바로 끝낸다.
 * 파일·터미널을 대신 해 주는 클라이언트 기능(fs/*, terminal/*)은 지원하지 않는다.
 */
export class AcpSession extends ChatSession {
  /** 중지한 턴이 끝나기를 기다리는 시간. 테스트가 줄인다 */
  static cancelMs = 3000

  protected readonly def: AcpAgentDef
  private rpc: AcpRpc | null = null
  private sid = ''
  private canImage = false
  /** 불러오기(session/load)가 다시 보내는 지난 대화는 화면에 또 그리지 않는다 */
  private replaying = false
  private seg = 0
  private segText = ''
  private tools = new Map<string, ToolState>()
  private running: Promise<void> | null = null
  private cancelling = false
  private violated = false
  private disposed = false
  private told = false
  /** 에이전트에게 이미 알린 세션 규칙 */
  private sentRules = this.opts.info.sessionRules ?? ''

  constructor(opts: SessionOptions) {
    super(opts)
    this.def = this.define()
  }

  // ── 에이전트마다 다른 것 (gemini-acp.ts가 바꿔 쓴다) ──
  protected define(): AcpAgentDef {
    return acpAgent(this.opts.info.agent as AcpAgentId)
  }
  protected bin(): string {
    return acpBin(this.def.id as AcpAgentId)
  }
  protected launchArgs(): string[] {
    return [...this.def.args]
  }
  protected privates(): PrivatePaths {
    return privatePaths({ agent: this.def.id as AcpAgentId, cwd: this.info.cwd })
  }
  /** 이 CLI가 샌드박스 안에서 띄우는 브리지에 열어 줄 것. MCP 서버를 주지 않으면 없다 */
  protected bridge(): BridgeOpen | undefined {
    return undefined
  }
  /** session/new·resume·load에 함께 보내는 것 */
  protected sessionParams(): object {
    return {
      mcpServers: [],
      ...(this.def.gate.kind === 'hooks' ? { _meta: { 'x.ai/hooks': { PreToolUse: [{ hookCallbackIds: [HOOK], timeoutS: HOOK_TIMEOUT_S }] } } } : {})
    }
  }
  /** 세션이 열린 뒤, 그리고 메시지마다 보내기 직전: 모드와 모델을 맞춘다 */
  protected async prepare(rpc: AcpRpc, sessionId: string, opened: any | null): Promise<void> {
    if (opened && this.def.gate.kind === 'mode') await this.askMode(rpc, sessionId, this.def.gate.modeId, opened.modes)
  }
  /** 도중에 바뀌어도 되는 모드인가 */
  protected modeOk(mode: string): boolean {
    return this.def.gate.kind !== 'mode' || mode === this.def.gate.modeId
  }
  /** 도구 호출을 보호 파일 검사와 승인 카드가 아는 이름으로 */
  protected calls(t: AcpTool): GuardCall[] {
    return toGuardCalls(this.def.id, t, this.info.cwd)
  }
  /** 묻지 않고 허용하는 도구 (마에로 자신의 도구) */
  /** 저장된 로그인을 CLI가 쓰게 하는 요청(authenticate)을 보내도 되는가 */
  protected canAuth(): boolean {
    return true
  }
  protected own(_toolCall: any, _t: AcpTool): boolean {
    return false
  }

  // ── 턴 ──
  send(text: string, displayText = text, prepended = false, attachments: AttachmentRef[] = [], source?: MessageSource, sendId?: string): void {
    if (this.running) {
      this.emit({ type: 'notice', text: '이전 턴이 아직 실행 중입니다. 끝난 뒤 다시 보내세요.' })
      return
    }
    this.turn++
    this.seg = 0
    this.segText = ''
    this.violated = false
    this.turnStartedAt = Date.now()
    this.emit({ type: 'user', text: displayText, prepended, attachments: attachments.length ? attachments : undefined, ...(source ? { source } : {}), ...(sendId ? { sendId } : {}) })
    if (!this.told && !isProvider(this.info.agent)) {
      this.told = true
      this.emit({ type: 'notice', text: `이 대화의 내용은 ${this.def.company}(${this.def.name})로 전송됩니다. 비밀값은 보내지 마세요.` })
    }
    this.setStatus('running')
    this.running = this.runTurn(text, attachments).finally(() => {
      this.running = null
      if (this.cancelling) {
        this.cancelling = false
        this.onStopped?.()
      }
    })
  }

  private async runTurn(text: string, attachments: AttachmentRef[]): Promise<void> {
    let failed = ''
    try {
      const fresh = await this.connect()
      if (!fresh) await this.prepare(this.rpc!, this.sid, null)
      if (this.cancelling || this.disposed) return
      const cur = this.info.sessionRules ?? ''
      // CLI에 시스템 지시문 자리가 규격으로는 없다: 첫 메시지 앞에 한 번 붙이고, 그 뒤에는 바뀐 세션 규칙만 알린다
      const head = fresh ? (this.systemText ? `[절대 규칙 — 반드시 지킬 것]\n${this.systemText}\n[/절대 규칙]\n\n` : '') : cur !== this.sentRules ? sessionRulesUpdate(cur) : ''
      this.sentRules = cur
      const r = await this.rpc!.request('session/prompt', { sessionId: this.sid, prompt: [...this.images(attachments), { type: 'text', text: this.outgoing(head + text + attachmentNote(attachments)) }] })
      lastIssue.delete(this.def.id as AcpAgentId)
      const u = r._meta?.usage ?? r.usage
      this.addUsage({ inputTokens: u?.inputTokens, outputTokens: u?.outputTokens, cacheReadTokens: u?.cachedReadTokens, cacheWriteTokens: u?.cacheCreationTokens ?? u?.cachedWriteTokens })
      if (r.stopReason === 'refusal') failed = `${this.def.name} 에이전트가 답하기를 거부했습니다.`
      else if (r.stopReason === 'max_tokens' || r.stopReason === 'max_turn_requests') this.emit({ type: 'notice', text: `${this.def.name} 에이전트가 한도에 닿아 여기서 멈췄습니다. 이어서 하라고 말하면 계속합니다.` })
      else if (r.stopReason === 'cancelled' && !this.cancelling) this.emit({ type: 'notice', text: `${this.def.name} 에이전트가 작업을 멈췄습니다 (거부한 도구가 있으면 그 자리에서 끝낼 수 있습니다).` })
    } catch (e) {
      failed = this.explain(e as Error)
      // 로그인·시작 오류 뒤에는 새 프로세스로 다시 시도한다
      if (issueOf(e) || !this.sid) this.kill()
    }
    if (this.disposed) return
    this.endText()
    if (this.info.status !== 'running') return // 사용자가 중지했다
    if (failed && !this.violated) this.emit({ type: 'error', message: failed })
    this.emit({ type: 'turn-done' })
    this.setStatus(failed || this.violated ? 'failed' : 'done')
  }

  private explain(e: Error): string {
    const { def } = this
    const issue = issueOf(e)
    if (issue) lastIssue.set(def.id as AcpAgentId, issue)
    if (issue === 'payment-required') return `${def.name} 에이전트를 쓰려면 ${def.company} 계정에 구독이나 결제 수단이 필요합니다. ${def.company}에서 직접 등록한 뒤 터미널에서 ${def.login} 명령으로 다시 로그인하세요. 마에로는 결제를 대신 진행하지 않습니다.`
    // 뮤즈는 결제 수단이 없으면 로그인 직후 로그인이 풀린다: 로그인을 되풀이하지 않게 함께 알린다
    if (issue === 'login-required') return `${def.name} 로그인이 필요합니다. 터미널에서 ${def.login} 명령으로 로그인한 뒤 다시 보내세요. 로그인해도 바로 풀리면 ${def.company} 계정에 구독이나 결제 수단이 필요한지 확인하세요.`
    return `${def.name} 에이전트 오류: ${e.message.slice(0, 1500)}`
  }

  private images(attachments: AttachmentRef[]): unknown[] {
    if (!this.canImage) return []
    return attachments.filter((a) => a.kind === 'image').flatMap((a) => {
      try {
        return [{ type: 'image', mimeType: a.mime, data: readFileSync(a.path).toString('base64') }]
      } catch {
        return [] // 읽지 못하면 경로 안내만 간다
      }
    })
  }

  // ── 연결 ──
  /** 프로세스와 세션을 준비한다. 새 대화를 만들었으면 true */
  private async connect(): Promise<boolean> {
    if (this.rpc && this.sid) return false
    const { def } = this
    const rpc = this.start()
    const init = await rpc.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'maero', version: '1' } }, START_MS)
    if (init.protocolVersion !== 1) throw new Error(`지원하지 않는 ACP 버전입니다 (${init.protocolVersion})`)
    const caps = init.agentCapabilities ?? {}
    this.canImage = caps.promptCapabilities?.image === true
    const params = {
      cwd: this.info.cwd,
      ...this.sessionParams()
    }
    const open = async (method: string, extra: object = {}): Promise<any> => {
      try {
        return await rpc.request(method, { ...extra, ...params }, START_MS)
      } catch (e) {
        // 저장된 로그인을 쓰는 방식만 대신 고른다. 브라우저를 여는 로그인은 사용자가 터미널에서 한다
        if (!this.canAuth() || issueOf(e) !== 'login-required' || !(init.authMethods ?? []).some((m: any) => m?.id === 'cached_token')) throw e
        await rpc.request('authenticate', { methodId: 'cached_token' }, START_MS)
        return rpc.request(method, { ...extra, ...params }, START_MS)
      }
    }
    const old = this.info.sessionId
    const how = !old ? '' : caps.sessionCapabilities?.resume ? 'session/resume' : caps.loadSession ? 'session/load' : ''
    let r: any = null
    if (old && how) {
      this.replaying = true
      try {
        r = await open(how, { sessionId: old })
        this.sid = old
      } catch (e) {
        if (issueOf(e) || this.rpc !== rpc) throw e
      } finally {
        this.replaying = false
      }
    }
    if (old && !r && this.opts.mustResume?.()) throw new Error('이전 대화를 찾지 못했습니다')
    if (old && !r) this.emit({ type: 'notice', text: `${def.name}에서 이전 대화를 찾지 못해 새 대화로 이어 갑니다 (이전 맥락은 넘어가지 않습니다).` })
    const fresh = !r
    if (!r) r = await open('session/new')
    const sid = fresh ? String(r.sessionId ?? '') : old!
    if (!sid) throw new Error('세션 id를 받지 못했습니다')
    await this.prepare(rpc, sid, r)
    const model = r.models?.currentModelId
    if (typeof model === 'string' && model) this.opts.info.cliModel = model
    this.sid = sid
    this.setSessionId(sid)
    this.notifyInfo()
    return fresh
  }

  /** 규칙에 없는 동작은 모두 묻는 모드로. 바꾸지 못하면 시작하지 않는다 */
  protected async askMode(rpc: AcpRpc, sessionId: string, modeId: string, modes: any): Promise<void> {
    if (modes?.currentModeId === modeId) return
    try {
      await rpc.request('session/set_mode', { sessionId, modeId }, START_MS)
    } catch (e) {
      throw new Error(`승인을 묻는 모드를 켜지 못해 시작하지 않았습니다 (${(e as Error).message})`)
    }
  }

  private start(): AcpRpc {
    this.kill()
    const { def, info } = this
    const bin = this.bin()
    const base = this.launchArgs()
    if (!existsSync(bin)) throw new Error(`이 맥에 설치되어 있지 않습니다 (${bin}). 설치한 뒤 다시 보내세요`)
    const wrapped = guardSpawn(bin, [...base, ...(def.guardedArgs ?? [])], this.opts.remotePort, this.privates(), this.bridge())
    const guarded = wrapped[0] !== bin
    if (!guarded) this.emit({ type: 'notice', text: `이 맥에서는 샌드박스를 걸지 못해 ${def.name} 에이전트가 민감 폴더를 읽는 것을 막지 못합니다.` })
    const [cmd, args] = guarded ? wrapped : [bin, base]
    const proc = spawn(cmd, args, { cwd: info.cwd, env: this.opts.env, stdio: ['pipe', 'pipe', 'pipe'] })
    const rpc = new AcpRpc(proc, {
      request: (m, p) => {
        if (this.proc !== proc) return null
        this.track.signal()
        return this.onRequest(m, p)
      },
      notify: (m, p) => {
        if (this.proc !== proc) return
        this.track.signal()
        if (m === 'session/update') this.onUpdate(p)
      }
    })
    let err = ''
    proc.stderr?.on('data', (d) => (err = (err + d).slice(-4000)))
    const gone = (e: Error) => {
      rpc.close(e)
      if (this.proc !== proc) return
      this.proc = null
      this.rpc = null
      this.sid = ''
      this.opts.cancelPermissions?.()
    }
    proc.on('error', (e) => gone(new Error(`실행 실패: ${e.message}`)))
    proc.on('close', (code) => gone(new Error(`프로그램이 갑자기 끝났습니다 (코드 ${code})${err.trim() ? `\n${err.trim().slice(-1000)}` : ''}`)))
    this.proc = proc
    this.rpc = rpc
    this.sid = ''
    return rpc
  }

  private kill(signal: NodeJS.Signals = 'SIGTERM'): void {
    const p: ChildProcess | null = this.proc
    const rpc = this.rpc
    this.proc = null
    this.rpc = null
    this.sid = ''
    if (p && p.exitCode === null && p.signalCode === null) {
      p.kill(signal)
      setTimeout(() => p.exitCode === null && p.signalCode === null && p.kill('SIGKILL'), 2500).unref?.()
    }
    rpc?.close(new Error('프로세스를 끝냈습니다'))
  }

  // ── 승인 ──
  private onRequest(method: string, p: any): Promise<unknown> | null {
    if (method === 'session/request_permission') return this.onPermission(p)
    if (this.def.gate.kind === 'hooks' && method === '_x.ai/hooks/run') {
      // 훅이 오류로 답하면 CLI는 도구를 그냥 실행한다: 어떤 실패든 거부로 답한다
      return this.onHook(p).catch((e: Error) => ({ decision: 'deny', reason: `도구 검사 실패: ${e.message}` }))
    }
    return null
  }

  /** 보호 파일을 건드리는 호출이면 거부하는 이유 */
  private blocked(calls: GuardCall[]): string | null {
    for (const c of calls) {
      const g = this.opts.guardTool?.(c.tool, c.input)
      if (g?.kind === 'deny') return g.message
    }
    return null
  }

  private async onHook(p: any): Promise<unknown> {
    const reason = this.blocked(this.calls({ name: String(p.toolName ?? ''), rawInput: p.toolInput }))
    return reason ? { decision: 'deny', reason } : {}
  }

  private async onPermission(p: any): Promise<unknown> {
    const t = this.merge(this.id(p?.sessionId, p?.toolCall?.toolCallId), p?.toolCall ?? {})
    const allow = (this.own(p?.toolCall, t) && !this.cancelling && !this.disposed) || (await this.decide(this.calls(t)).catch(() => false))
    if (allow) this.track.allowed(`t${t.turn}:${p?.toolCall?.toolCallId}`)
    // 계속 허용(allow_always)은 고르지 않는다
    const pick = (Array.isArray(p?.options) ? p.options : []).find((o: any) => o?.kind === (allow ? 'allow_once' : 'reject_once'))
    return { outcome: pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' } }
  }

  private async decide(calls: GuardCall[]): Promise<boolean> {
    const { askPermission } = this.opts
    if (!askPermission || this.cancelling || this.disposed || this.blocked(calls)) return false
    if (this.mode === 'bypass') return true
    for (const c of calls) if (!(await askPermission(c.tool, c.input)).allow) return false
    return true
  }

  /** 거부한 일이 실행되기 시작했거나 묻는 모드가 도중에 풀렸다: 더 하지 못하게 바로 끝낸다 */
  private violate(what: string): void {
    if (this.violated) return
    this.violated = true
    this.emit({ type: 'error', message: `${this.def.name} 에이전트가 막힌 일을 실행하려 해 바로 중지했습니다: ${what.slice(0, 300)}` })
    this.opts.cancelPermissions?.()
    this.kill('SIGKILL')
  }

  // ── 진행 상황 ──
  private id(sessionId: unknown, callId: unknown): string {
    return `${String(sessionId ?? '')}:${String(callId ?? '')}`
  }

  private merge(id: string, u: any): ToolState {
    let t = this.tools.get(id)
    if (!t || (t.ended && t.turn !== this.turn)) this.tools.set(id, (t = { turn: this.turn, view: '', ended: false }))
    const name = u.name ?? u._meta?.['x.ai/tool']?.name ?? (!t.name && /^[\w.-]+$/.test(u.title ?? '') ? u.title : undefined)
    if (name) t.name = String(name)
    for (const k of ['title', 'kind', 'rawInput', 'content', 'locations'] as const) if (u[k] !== undefined && u[k] !== null) (t as any)[k] = u[k]
    return t
  }

  private onUpdate(p: any): void {
    const u = p?.update
    if (!u || this.replaying) return
    const kind = u.sessionUpdate
    if (kind === 'tool_call' || kind === 'tool_call_update') return this.onTool(p.sessionId, u)
    // 묻는 모드가 도중에 풀리면 더 진행하지 않는다 (사용자가 권한 무시를 골랐으면 괜찮다)
    const mode = kind === 'current_mode_update' ? u.currentModeId : undefined
    if (mode && this.mode !== 'bypass' && !this.modeOk(mode)) return this.violate(`mode=${mode}`)
    if (kind === 'agent_thought_chunk' && this.running && p.sessionId === this.sid) this.track.setPhase('thinking') // 생각의 내용은 보이지 않는다
    if (kind !== 'agent_message_chunk' || !this.running || this.info.status !== 'running' || p.sessionId !== this.sid) return
    const text = u.content?.type === 'text' ? String(u.content.text ?? '') : ''
    if (!text) return
    this.segText += text
    this.emit({ type: 'text-delta', msgId: this.segId, key: this.segId, text })
  }

  private get segId(): string {
    return `t${this.turn}:s${this.seg}`
  }

  private endText(): void {
    if (!this.segText) return
    const text = this.segText
    this.segText = ''
    this.emit({ type: 'text', msgId: this.segId, key: this.segId, text })
    this.emitTextImages(text, `t${this.turn}`)
    this.seg++
  }

  private onTool(sessionId: unknown, u: any): void {
    const id = this.id(sessionId, u.toolCallId)
    const t = this.merge(id, u)
    const calls = this.calls(t)
    const view = toolView(t, calls)
    const started = u.status === 'in_progress' || u.status === 'completed'
    if (started && this.blocked(calls)) return this.violate(`${view.name} ${view.input}`)
    const end = u.status === 'completed' || u.status === 'failed'
    if (end) t.ended = true
    if (sessionId !== this.sid || this.info.status !== 'running') return
    const shown = JSON.stringify(view)
    if (!end && shown === t.view) return
    t.view = shown
    this.endText()
    this.emit({ type: 'tool', toolId: `t${t.turn}:${u.toolCallId}`, ...view, status: u.status === 'completed' ? 'done' : u.status === 'failed' ? 'failed' : 'running', output: end ? toolOutput(u.content ?? t.content, u.rawOutput) || undefined : undefined })
  }

  // ── 중지 ──
  override get stopping(): boolean {
    return this.cancelling
  }

  /** session/cancel로 이번 턴만 멈춘다. 프로세스와 대화는 남고, 제때 끝나지 않으면 프로세스를 끝낸다 */
  override stop(): void {
    if (!this.running || this.cancelling) return
    this.cancelling = true
    this.opts.cancelPermissions?.()
    if (this.rpc && this.sid) {
      this.rpc.notify('session/cancel', { sessionId: this.sid })
      const turn = this.turn
      setTimeout(() => this.cancelling && this.turn === turn && this.kill(), AcpSession.cancelMs).unref?.()
    } else this.kill()
    this.endText()
    this.emit({ type: 'notice', text: '사용자가 중지했습니다.' })
    this.setStatus('stopped')
  }

  override async interrupt(): Promise<void> {
    const r = this.running
    this.stop()
    if (r) await Promise.race([r, new Promise<void>((res) => setTimeout(res, AcpSession.cancelMs + 1000).unref?.())])
  }

  override dispose(): void {
    this.disposed = true
    this.track.end()
    this.opts.cancelPermissions?.()
    this.kill()
  }
}
