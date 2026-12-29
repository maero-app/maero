import { createServer, Server, Socket } from 'node:net'
import { chmodSync, existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { MCP_SERVER } from '@shared/identity'
import { DATA_DIR, ensureDir } from './paths'
import { listProfiles } from './profiles'
import { acpEnabled, type ChatManager } from './chat'
import { enabledAcp, isAcpAgent } from '@shared/acp-agents'
import { isProvider } from '@shared/provider-switch'
import type { BrowserAgent } from './browser-agent'
import type { ComputerAgent } from './computer-agent'
import { mt } from './ui-lang'
import { loadState } from './state'
import { MAX_ACTIVE_WORKERS, activeWorkerCount } from './worker-janitor'
import { BridgeTokens, toolGroup, type BridgeGrant } from './bridge-tokens'
import type { ShowCards } from './show-server'
import { workerCwd } from './worker-cwd'
import type { ChatAgent, GraphPulse, ReopenWorkerResult } from '@shared/types'

/** 카드에 보이는 요청 주체 */
const asker = (info: { id: string; role?: string; title: string }) => ({ id: info.id, title: `${info.role === 'orchestrator' ? '오케스트레이터' : info.role === 'worker' ? '작업자' : '채팅'} · ${info.title}` })

/**
 * 오케스트레이터 브리지.
 * 메인 에이전트의 MCP 서버(src/mcp/bridge-server.ts)가 유닉스 소켓으로 요청하면
 * 작업자 채팅 세션을 만들고, 결과를 돌려주며, 그래프용 펄스 이벤트를 보낸다.
 */
export class Orchestrator {
  private server: Server | null = null
  private readonly tokens = new BridgeTokens(ensureDir(join(DATA_DIR, 'run')))
  readonly socketPath = join(ensureDir(join(DATA_DIR, 'run')), `bridge-${process.pid}.sock`)
  /** browser_* 도구를 처리한다 (index.ts가 설정) */
  browserAgent: BrowserAgent | null = null
  /** computer_* 도구(Mac 앱 화면 제어)를 처리한다 (index.ts가 설정) */
  computerAgent: ComputerAgent | null = null
  /** request_user_approval 도구: 폰·데스크톱 1회 승인 카드 (index.ts가 UserApprovals로 설정) */
  requestApproval: ((caller: { id: string; title: string }, args: Record<string, unknown>) => Promise<unknown>) | null = null
  /** 프로젝트와 신뢰한 폴더 안 파일을 휴지통으로 옮긴다 (trash.ts). index.ts가 연결한다 */
  trashFiles: ((caller: { id: string; title: string }, args: { paths?: unknown }) => Promise<unknown>) | null = null
  /** request_add_project 도구: 폴더를 프로젝트로 등록한다 (add-project.ts) */
  addProject: ((path: unknown) => unknown) | null = null
  /** 사용자 화면에만 보이는 카드 (show-server.ts). index.ts가 연결한다 */
  showCards: Pick<ShowCards, 'pair' | 'secret'> | null = null
  /** 맥 창에 카드의 값이 보이는 중인가 */
  showingOnMac: (() => boolean) | null = null
  /** wait_worker가 결과를 돌려줬을 때 (자동 닫기 유예를 다시 세려고 index.ts가 설정) */
  onDelivered: ((workerId: string) => void) | null = null

  constructor(
    private chats: ChatManager,
    private scriptPath: string,
    private pulse: (p: GraphPulse) => void
  ) {
    chats.bridgeLaunch = (chatId, tools, agent) => ({
      name: MCP_SERVER, // 'ide'라는 이름은 Claude Code가 자체 IDE 연동용으로 예약해 그 도구를 걸러 낸다
      command: process.execPath,
      args: [this.scriptPath],
      env: {
        ELECTRON_RUN_AS_NODE: '1',
        IDE_BRIDGE_SOCK: this.socketPath,
        IDE_BRIDGE_TOKEN_FILE: this.tokens.issue(chatId, tools),
        IDE_BRIDGE_TOOLS: tools.join(','),
        IDE_BRIDGE_AGENT: isProvider(agent) ? agent : 'claude',
        IDE_BRIDGE_ACP: enabledAcp(loadState().settings.acpAgents).join(',')
      }
    })
    chats.bridgeRevoke = (chatId) => this.revoke(chatId)
  }

  /** 세션이 끝났다: 그 세션의 토큰을 폐기한다 */
  revoke(chatId: string): void {
    this.tokens.revoke(chatId)
  }

  start(): void {
    this.tokens.sweep()
    if (existsSync(this.socketPath)) unlinkSync(this.socketPath)
    this.server = createServer((sock) => this.serve(sock))
    this.server.listen(this.socketPath, () => chmodSync(this.socketPath, 0o600))
  }

  stop(): void {
    this.server?.close()
    this.tokens.clear()
    if (existsSync(this.socketPath)) unlinkSync(this.socketPath)
  }

  private serve(sock: Socket): void {
    createInterface({ input: sock }).on('line', async (line) => {
      let id: unknown = null
      try {
        const req = JSON.parse(line)
        id = req.id
        const grant = this.tokens.verify(req.token)
        if (!grant) throw new Error('unauthorized')
        const result = await this.handle(String(req.method), this.asCaller(grant, String(req.method), req.params))
        sock.write(JSON.stringify({ id, result }) + '\n')
      } catch (e) {
        sock.write(JSON.stringify({ id, error: (e as Error).message }) + '\n')
      }
    })
    sock.on('error', () => {})
  }

  /** 누구의 요청인지는 토큰이 정한다: 요청에 적힌 parent는 버리고, 그 세션에 켜 준 도구만 받는다 */
  private asCaller(grant: BridgeGrant, method: string, params: unknown): Record<string, unknown> {
    if (!grant.tools.includes(toolGroup(method))) throw new Error(`이 세션에서 쓸 수 없는 도구: ${method}`)
    return { ...(params && typeof params === 'object' ? params : {}), parent: grant.chatId }
  }

  /** 작업자가 끝나면 그래프에 펄스를 보낸다 */
  private watch(workerId: string, parentId: string): void {
    this.chats.get(workerId)?.onInfo((i) => {
      if (i.status === 'done' || i.status === 'failed') this.pulse({ from: workerId, to: parentId, label: i.status })
    })
  }

  /** 사용자가 그래프에서 닫힌 작업자를 다시 열 때: send_to_worker 되살림과 같은 경로 (메시지는 보내지 않는다) */
  reopenClosed(parentId: string, workerId: string): ReopenWorkerResult {
    try {
      const info = this.chats.reopenWorker(parentId, workerId)
      this.watch(info.id, parentId)
      this.pulse({ from: parentId, to: info.id, label: 'spawn' })
      return { ok: true, info }
    } catch (e) {
      return { ok: false, reason: (e as Error).message }
    }
  }

  private async handle(method: string, p: any): Promise<unknown> {
    if (method === 'computer.tools' || method.startsWith('computer_')) {
      const chat = this.chats.get(p.parent)
      if (!chat) throw new Error('세션을 찾을 수 없습니다')
      const caller = { id: chat.info.id, title: chat.info.title }
      if (!loadState().settings.agentComputer) throw new Error('사용자가 에이전트의 Mac 앱 제어를 꺼 두었습니다')
      if (!this.computerAgent) throw new Error('Mac 앱 제어를 쓸 수 없습니다')
      if (method === 'computer.tools') return this.computerAgent.tools()
      // 사용자가 숫자 비밀번호를 누르는 동안에는 화면을 읽거나 조작하지 못한다
      if (this.browserAgent?.pin?.active) throw new Error('사용자가 브라우저에서 숫자 비밀번호를 직접 누르는 중이라 Mac 앱 제어를 잠시 멈췄습니다. 잠시 뒤 다시 하세요')
      if (this.showingOnMac?.()) throw new Error('마에로 창에 사용자만 보는 값이 떠 있어 Mac 앱 제어를 잠시 멈췄습니다. 사용자가 카드를 닫은 뒤 다시 하세요')
      const { parent: _omit, ...args } = p
      return this.computerAgent.call(caller, method, args)
    }
    if (method === 'request_user_approval') {
      // 지휘자 전용이 아니다: 작업자·일반 채팅도 쓴다. 카드에는 요청 주체(역할·세션 제목)가 보인다
      if (!this.requestApproval) throw new Error('승인 요청을 쓸 수 없습니다')
      const { parent: _omit, ...args } = p
      const caller = this.chats.get(p.parent)
      if (!caller) throw new Error('세션을 찾을 수 없습니다')
      // 카드를 누르면 마에로가 앞으로 나온다. 그 전에 떠 있던 맥 인증창을 기억해, 승인 뒤 computer_fill_auth가 같은 창에만 넣게 한다
      const mac = this.computerAgent && loadState().settings.agentComputer ? this.computerAgent : null
      await mac?.noteAuthDialog(caller.info.id)
      let approved = false
      try {
        const r = await this.requestApproval(asker(caller.info), args)
        approved = (r as { approved?: unknown } | null)?.approved === true
        return r
      } finally {
        if (!approved) mac?.forgetAuthDialog(caller.info.id)
      }
    }
    if (method === 'trash_files') {
      const caller = this.chats.get(p.parent)
      if (!caller) throw new Error('세션을 찾을 수 없습니다')
      if (!this.trashFiles) throw new Error('휴지통을 쓸 수 없습니다')
      return this.trashFiles({ id: caller.info.id, title: caller.info.title }, { paths: p.paths })
    }
    if (method === 'show_phone_pairing' || method === 'show_secret') {
      const caller = this.chats.get(p.parent)
      if (!caller) throw new Error('세션을 찾을 수 없습니다')
      if (!this.showCards) throw new Error('카드를 띄울 수 없습니다')
      // 사용자가 새 말을 하면 기다리기를 멈춘다. 카드는 그대로 떠 있다
      let off = () => {}
      const stop = new Promise<void>((r) => { off = this.chats.onSteering(caller.info.id, r) })
      const o = { chatId: caller.info.id, stop }
      try {
        const r = await (method === 'show_secret' ? this.showCards.secret(p.name, o) : this.showCards.pair(o))
        return { __mcp: true, isError: !r.ok, content: [{ type: 'text', text: r.text }] }
      } finally {
        off()
      }
    }
    if (method === 'request_add_project') {
      const caller = this.chats.get(p.parent)
      if (!caller) throw new Error('세션을 찾을 수 없습니다')
      // 도구 묶음에서도 빼 두었다 (chat.ts). 작업자는 지휘자를 거쳐야 한다
      if (caller.info.role === 'worker' || caller.info.parentId) throw new Error('작업자는 프로젝트를 추가할 수 없습니다. 오케스트레이터에게 보고하세요')
      if (!this.addProject) throw new Error('프로젝트 추가를 쓸 수 없습니다')
      return this.addProject(p.path)
    }
    if (method.startsWith('browser_')) {
      const caller = this.chats.get(p.parent)
      if (!caller) throw new Error('세션을 찾을 수 없습니다')
      if (!loadState().settings.agentBrowser) throw new Error('사용자가 에이전트의 브라우저 제어를 꺼 두었습니다')
      if (!this.browserAgent) throw new Error('브라우저 제어를 쓸 수 없습니다')
      const { parent: _omit, ...args } = p
      return this.browserAgent.run({ id: caller.info.id, title: caller.info.title }, method, args)
    }
    const parent = this.chats.get(p.parent)
    if (!parent || parent.info.role !== 'orchestrator') throw new Error('오케스트레이터 세션이 아닙니다')
    const workers = () => this.chats.list().filter((c) => c.parentId === parent.info.id)
    const worker = (wid: string) => {
      // 복원된 오케스트레이션에서는 메인 대화에 남은 옛 worker_id도 지금 작업자로 풀어 준다
      const w = this.chats.get(this.chats.resolveId(wid))
      if (!w || w.info.parentId !== parent.info.id) throw new Error(`작업자를 찾을 수 없습니다: ${wid}`)
      return w
    }
    const closedOf = (wid: string) => this.chats.findClosed(parent.info.id, String(wid))
    const checkLimit = () => {
      if (activeWorkerCount(workers()) >= MAX_ACTIVE_WORKERS)
        throw new Error(`실행 중인 작업자는 오케스트레이터당 ${MAX_ACTIVE_WORKERS}개까지입니다 (끝난 작업자는 세지 않습니다). 끝나길 기다리거나 wait_worker로 받아 주세요`)
    }

    switch (method) {
      case 'spawn_worker': {
        // 말하지 않으면 지휘자와 같은 AI다. 다른 AI를 지정해 만든 작업자는 지휘자의 AI를 바꿔도 그대로 둔다
        const own: ChatAgent = isProvider(parent.info.agent) ? parent.info.agent : 'claude'
        const agent: ChatAgent = isProvider(p.agent) || isAcpAgent(p.agent) ? p.agent : own
        if (!acpEnabled(agent)) throw new Error(`${agent} 에이전트는 꺼져 있습니다. 사용자가 설정에서 켜야 쓸 수 있습니다`)
        const task = String(p.task || '').trim()
        if (!task) throw new Error('task가 비어 있습니다')
        checkLimit()
        const cwd = workerCwd(p.cwd, parent.info.cwd)
        const denied = this.chats.notifier.spawnDenied(parent.info.id) // 자동 깨움 턴의 spawn 한도 (무한 루프 방지)
        if (denied) throw new Error(denied)
        const info = this.chats.open(
          {
            agent,
            profile: agent === 'claude' ? this.chats.workerProfile(parent.info.id) : listProfiles().active[agent],
            cwd,
            injectRules: true,
            role: 'worker',
            title: String(p.title || task.slice(0, 40)),
            useDefaultPrompt: true
          },
          parent.info.id,
          agent !== own ? { ai: { fixed: true } } : undefined
        )
        this.pulse({ from: parent.info.id, to: info.id, label: 'spawn' })
        this.chats.send(info.id, task)
        this.watch(info.id, parent.info.id)
        return { worker_id: info.id, agent, title: info.title, status: 'running' }
      }
      case 'wait_worker': {
        const c = this.chats.get(this.chats.resolveId(p.worker_id)) ? null : closedOf(p.worker_id)
        if (c) {
          // 닫힌 작업자는 이미 끝났다: 저장된 마지막 보고를 그대로 돌려준다 (되살리려면 send_to_worker)
          this.chats.notifier.markDelivered(c.record.ids[c.record.ids.length - 1]) // 지휘자가 직접 결과를 읽었다: 자동 전달은 생략
          return { worker_id: c.record.ids[c.record.ids.length - 1], status: 'closed', last_status: c.record.status, result: c.result }
        }
        await this.chats.accountSettled(worker(p.worker_id).info.id) // 계정이나 AI를 옮기는 사이에는 아직 지난 턴의 상태다
        const w = worker(p.worker_id)
        // 이 도구가 도는 동안에는 사용자의 새 말이 모델에 닿지 못한다(도구 호출 사이에만 들어간다): 새 말이 오면 기다리기를 멈춘다
        let stopWaiting = () => {}
        const userSpoke = new Promise<'user'>((r) => { stopWaiting = this.chats.onSteering(parent.info.id, () => r('user')) })
        const until = Date.now() + Math.min(Number(p.timeout_sec) || 900, 3600) * 1000
        let ok = await Promise.race([w.waitIdle(until - Date.now()), userSpoke])
        // 바꾼 AI로 이어 가지 못해 다시 보내는 중이면 턴이 끝난 것이 아니다. AI를 바꾸면 세션 객체가 바뀌므로 다시 찾는다
        while (ok === true && this.chats.switchingAccount(w.info.id)) {
          await this.chats.accountSettled(w.info.id)
          const now = this.chats.get(w.info.id)
          if (!now) break
          ok = await Promise.race([now.waitIdle(Math.max(0, until - Date.now())), userSpoke])
        }
        stopWaiting()
        if (ok === 'user' && w.info.status === 'running') {
          return { worker_id: w.info.id, status: 'running', note: '사용자의 새 메시지가 들어와 기다리기를 멈췄습니다. 작업자는 계속 실행 중이고 끝나면 결과가 자동으로 전달됩니다. 새 메시지에 먼저 답하세요.' }
        }
        this.pulse({ from: w.info.id, to: parent.info.id, label: 'result' })
        if (ok) {
          this.onDelivered?.(w.info.id)
          this.chats.notifier.markDelivered(w.info.id)
        }
        const report = this.chats.lastReport(w.info.id)
        return { worker_id: w.info.id, status: ok ? w.info.status : 'running (timeout)', result: report || '(보고 없음: 이 작업자는 아직 보고를 남기지 않았습니다)' }
      }
      case 'send_to_worker': {
        const closed = this.chats.get(this.chats.resolveId(p.worker_id)) ? null : closedOf(p.worker_id)
        if (closed) {
          // 저장된 폴더가 그 뒤 없어졌거나 보호된 곳으로 바뀌었으면 열지 않는다
          workerCwd(closed.record.cwd, parent.info.cwd)
          // 닫힌 작업자는 같은 CLI 세션으로 다시 열어 이어 간다
          checkLimit()
          const denied = this.chats.notifier.spawnDenied(parent.info.id)
          if (denied) throw new Error(denied)
          const info = this.chats.reopenWorker(parent.info.id, p.worker_id)
          this.watch(info.id, parent.info.id)
          this.pulse({ from: parent.info.id, to: info.id, label: 'spawn' })
          this.chats.send(info.id, String(p.message || ''))
          return { worker_id: info.id, status: 'running', reopened: true }
        }
        const w = worker(p.worker_id)
        this.pulse({ from: parent.info.id, to: w.info.id, label: 'message' })
        this.chats.send(w.info.id, String(p.message || ''))
        return { worker_id: w.info.id, status: 'running' }
      }
      case 'list_workers':
        return [
          ...workers().map((w) => ({ worker_id: w.id, agent: w.agent, title: w.title, status: this.chats.switchingAccount(w.id) ? 'running' : w.status })),
          ...this.chats.closedWorkers(parent.info.id).map((c) => ({
            worker_id: c.record.ids[c.record.ids.length - 1],
            agent: c.record.agent,
            title: c.record.title,
            status: 'closed',
            last_status: c.record.status
          }))
        ]
      case 'close_worker': {
        const w = worker(p.worker_id)
        if (w.info.status === 'running') throw new Error('실행 중인 작업자는 닫을 수 없습니다. wait_worker로 끝나길 기다리세요')
        if (!this.chats.closeWorker(w.info.id, 'manual')) throw new Error(`아직 끝나지 않은 작업자는 닫을 수 없습니다 (상태: ${w.info.status})`)
        return { worker_id: w.info.id, status: 'closed' }
      }
      case 'close_finished_workers': {
        const ids = this.chats.closeFinishedWorkers(parent.info.id, 'manual')
        return { closed: ids.length, worker_ids: ids }
      }
      default:
        throw new Error(`알 수 없는 메서드: ${method}`)
    }
  }
}

