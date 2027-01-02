// 가짜 상대 맥: 진짜 RemoteServer·makeCall·DeviceStore에 메모리 속 대화를 이어 127.0.0.1의 빈 포트에 띄운다. 실제 데이터 폴더와 4777에는 닿지 않는다.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AttachStore } from '../../../src/main/remote/attach'
import { DeviceStore, PairingCodes } from '../../../src/main/remote/devices'
import { riskyForMac } from '../../../src/main/remote/mac-approval'
import { MacFiles } from '../../../src/main/remote/mac-files'
import { serverInfo } from '../../../src/main/remote/mac-scope'
import { MacTerminals } from '../../../src/main/remote/mac-terminals'
import { RemoteServer, type RemoteServerOptions } from '../../../src/main/remote/server'
import { macCall, makeCall, type RemoteBackend } from '../../../src/main/remote/service'
import { makeLink } from '../../../src/main/remote-mac/link'
import { pdfPage } from '../../../src/main/remote-mac/pdf'
import { MacHub, type HubDeps } from '../../../src/main/remote-mac/hub'
import type { MacEntry, MacSecret } from '../../../src/main/remote-mac/vault'
import type { NetRules } from '../../../src/main/remote-mac/transport'
import type { Timing } from '../../../src/main/remote-mac/connection'
import { WorkIn } from '../../../src/main/work-in'
import type { MacEvent, ServerInfo } from '../../../src/shared/mac-remote'
import type { AttachmentRef, ChatEvent, ChatInfo, MacGrant, PermissionRequest, SpawnResult, TermShare } from '../../../src/shared/types'
import { freePort, openServer } from './port'

/** 시험이 실패해도 열린 서버와 연결이 남지 않게 한다. 시험 파일이 afterEach에서 부른다 */
const open = new Set<() => unknown>()
export async function cleanUp(): Promise<void> {
  for (const f of open) await f()
  open.clear()
}

export const PROJECT = '0b0e7a52-6d0c-4a53-9b0e-1f2a3b4c5d6e'
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
export async function until<T>(f: () => T | Promise<T>, what = '', ms = 5000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(10)) {
    const v = await f()
    if (v) return v as NonNullable<T>
  }
  throw new Error(`기다리던 일이 일어나지 않았다: ${what || f}`)
}

export const chatInfo = (id: string, o: Partial<ChatInfo> = {}): ChatInfo => ({ id, thread: `t-${id}`, agent: 'claude', profile: 'default', cwd: '/Users/me/secret/work', title: id, role: 'chat', status: 'idle', commandLine: 'claude --secret-flag', rulesInjected: '규칙', ...o }) as ChatInfo

/** 메모리 속 터미널: 받은 글을 적어 두고, out으로 출력을 낸다 */
export class FakePty {
  all = new Map<string, { info: SpawnResult; tail: string; cols: number; rows: number; got: string }>()
  terminals!: MacTerminals
  private n = 0
  add(cwd: string, o: Partial<SpawnResult> = {}, size = { cols: 100, rows: 30 }): SpawnResult {
    const info = { id: `term-${++this.n}`, agent: 'shell', profile: 'default', cwd, commandLine: '/bin/zsh -l', rulesInjected: '', ...o } as SpawnResult
    this.all.set(info.id, { info, tail: '', got: '', ...size })
    return info
  }
  out(id: string, d: string): void {
    const t = this.all.get(id)!
    t.tail = (t.tail + d).slice(-256 * 1024)
    this.terminals.data(id, d)
  }
  api = {
    list: () => [...this.all.values()].map((t) => t.info),
    screen: (id: string) => (this.all.has(id) ? { tail: this.all.get(id)!.tail, seq: 0 } : null),
    size: (id: string) => this.all.get(id) ?? null,
    write: (id: string, d: string) => void (this.all.get(id)!.got += d),
    resize: (id: string, cols: number, rows: number) => void Object.assign(this.all.get(id)!, { cols, rows }),
    kill: (id: string) => {
      this.terminals.exit(id, 0)
      this.all.delete(id)
    },
    spawn: (cwd: string, size: { cols: number; rows: number }) => this.add(cwd, {}, size)
  }
}

export interface FakeMacOptions {
  name?: string
  port?: number
  /** null이면 server.info가 없는 옛 판 */
  info?: ServerInfo | null
  server?: Partial<RemoteServerOptions>
  /** 일 받기를 모르는 판 (2단계) */
  oldWork?: boolean
}

export class FakeMac {
  dir = mkdtempSync(join(tmpdir(), 'fake-mac-'))
  port: number
  chats: ChatInfo[] = []
  events = new Map<string, ChatEvent[]>()
  perms: PermissionRequest[] = []
  secrets: unknown[] = []
  /** 실제로 실행된 보내기 */
  sent: { how: 'send' | 'enqueue'; chat: string; text: string; files: AttachmentRef[] }[] = []
  answered: [string, string][] = []
  called: string[] = []
  created: unknown[] = []
  /** 새 대화를 연 맥의 기기 id */
  openedBy: (string | undefined)[] = []
  /** 말을 보낸 기기 id */
  sentBy: (string | undefined)[] = []
  closed = new Map<string, ChatInfo>()
  queue: { id: string; text: string; attachments: [] }[] = []
  /** 다음 부름을 처리한 뒤 답을 보내기 전에 연결을 끊는다 */
  cutAfter: string | null = null
  devices = new DeviceStore(join(this.dir, 'devices.json'))
  /** 등록된 프로젝트 폴더 */
  folder = (() => {
    const d = join(realpathSync(this.dir), '논문')
    mkdirSync(d)
    return d
  })()
  projects = () => [{ id: PROJECT, name: '논문', path: this.folder }]
  files = new MacFiles({ projects: this.projects })
  pty = new FakePty()
  shares: TermShare[] = []
  termLog: string[] = []
  opened: SpawnResult[] = []
  terminals = new MacTerminals({ pty: this.pty.api, projects: this.projects, opened: (s) => void this.opened.push(s), shared: (l) => void (this.shares = l), log: (_d, what) => void this.termLog.push(what) })
  /** 앱을 껐다 켠 것처럼 다시 만들 수 있다 */
  makeWork = () =>
    new WorkIn({
      file: join(this.dir, 'work-in.json'),
      now: () => Date.now(),
      hasProject: (id) => id === PROJECT,
      agentReady: (a): a is 'claude' => a === 'claude',
      list: () => this.chats,
      full: () => this.full,
      open: (q) => {
        const n = ++this.workN
        const c = chatInfo(`w${n}`, { agent: q.agent, title: q.title, from: q.from, projectId: q.project })
        this.info(c)
        return c
      },
      reopen: (thread) => {
        const c = this.closed.get(thread)
        if (!c) throw new Error('지난 대화를 찾지 못했어요')
        this.closed.delete(thread)
        const again = { ...c, id: `${c.id}-again`, status: 'idle' as const }
        this.info(again)
        return again
      },
      send: (id, text) => {
        this.sent.push({ how: 'enqueue', chat: id, text, files: [] })
        this.event(id, { type: 'user', text, prepended: false, source: 'mac-work' } as ChatEvent)
        this.info({ ...this.chats.find((c) => c.id === id)!, status: 'running' })
      },
      stop: (id) => {
        this.called.push(`work-stop ${id}`)
        this.finish(id, 'stopped', '')
      },
      close: (id) => this.backend.chatClose(id),
      inUse: () => false,
      goingOn: () => this.goingOn,
      report: (id) => this.reports.get(id) ?? '',
      changed: (d) => this.server.tellMac(d, 'mac:work')
    })
  private workN = 0
  goingOn = false
  full: string | null = null
  reports = new Map<string, string>()
  work = this.makeWork()
  backendClose = (id: string): void => this.backend.chatClose(id)
  /** 맡은 일이든 아니든 대화의 턴을 끝낸다 */
  finish(id: string, status: ChatInfo['status'], report: string): void {
    this.reports.set(id, report)
    if (report) this.event(id, { type: 'text', msgId: `r${id}${Math.random()}`, key: `r${id}${Math.random()}`, text: report } as ChatEvent)
    const c = { ...this.chats.find((x) => x.id === id)!, status }
    this.info(c)
    this.work.observe(c)
  }
  pairing = new PairingCodes()
  attach = new AttachStore({ hasChat: (id) => this.chats.some((c) => c.id === id) })
  server!: RemoteServer

  constructor(private o: FakeMacOptions = {}) {
    this.pty.terminals = this.terminals
    this.port = o.port ?? freePort()
  }

  get name() {
    return this.o.name ?? '맥미니'
  }

  private backend = {
    projectOf: (c: ChatInfo) => c.projectId,
    chatList: () => this.chats,
    chatHistory: (id: string) => this.events.get(id) ?? [],
    chatPage: async (id: string) => (this.chats.some((c) => c.id === id) ? { events: this.events.get(id) ?? [], cursor: null, seq: 0 } : null),
    chatSlash: () => ({ cli: true, known: true, commands: [{ name: 'review', description: '검토' }] }),
    chatSend: (chat: string, text: string, files: AttachmentRef[] = [], _mode?: unknown, mac?: string) => (this.sentBy.push(mac), this.take('send', chat, text, files)),
    chatEnqueue: (chat: string, text: string, files: AttachmentRef[] = [], _mode?: unknown, mac?: string) => (this.sentBy.push(mac), this.take('enqueue', chat, text, files)),
    chatStop: (id: string) => void this.called.push(`stop ${id}`),
    chatClose: (id: string) => {
      const c = this.chats.find((x) => x.id === id)
      if (c) this.closed.set(c.thread!, c)
      this.chats = this.chats.filter((x) => x.id !== id)
      this.server.broadcast('chat:closed', [id])
    },
    chatQueue: () => this.queue,
    chatNew: (q: unknown, mac?: string) => {
      this.created.push(q)
      this.openedBy.push(mac)
      const c = chatInfo(`new-${this.created.length}`, { title: '새 대화' })
      this.info(c)
      return c
    },
    profiles: () => Object.fromEntries(['claude', 'codex', 'gemini'].map((a) => [a, { active: 'default', items: [{ id: 'default', name: '기본 계정' }] }])),
    projects: { list: () => ({ projects: [{ id: PROJECT, name: '논문', pinned: false, missing: false, lastUsedAt: 1 }], last: {} }) }
  }

  private take(how: 'send' | 'enqueue', chat: string, text: string, files: AttachmentRef[]) {
    this.sent.push({ how, chat, text, files })
    this.event(chat, { type: 'user', text, prepended: false, ...(files.length ? { attachments: files } : {}) } as ChatEvent)
  }

  private call = (() => {
    let real: ReturnType<typeof makeCall> | null = null
    return async (m: string, a: unknown[], open?: () => boolean, from?: string): Promise<unknown> => {
      this.called.push(m)
      real ??= makeCall(this.backend as unknown as RemoteBackend, this.attach)
      let r: unknown = null
      if (m === 'perm.pending') r = this.perms
      else if (m === 'perm.respond') {
        this.answered.push([a[0] as string, a[1] as string])
        this.perms = this.perms.filter((p) => p.id !== a[0])
        this.server.broadcast('perm:resolved', [a[0]])
      } else if (m === 'secret.pending') r = this.secrets
      else if (m === 'pin.pending' || m === 'show.pending') r = []
      else if (m === 'agents.list') r = [{ agent: 'claude', label: 'Claude', installed: true }, { agent: 'codex', label: 'GPT', installed: false }]
      else if (m === 'chats.list') r = [...this.closed.entries()].map(([id, c]) => ({ id, title: c.title, agent: c.agent, updatedAt: 1, restorable: true }))
      else if (m === 'history.list') r = []
      else if (m === 'chats.open') {
        const c = this.closed.get(a[0] as string)
        if (!c) throw new Error('없는 대화')
        this.closed.delete(a[0] as string)
        this.openedBy.push(from)
        const again = { ...c, id: `${c.id}-again` }
        this.events.set(again.id, this.events.get(c.id) ?? [])
        this.info(again)
        r = { info: again }
      } else r = await real(m, a, open, from)
      if (this.cutAfter === m) {
        this.cutAfter = null
        this.cut()
      }
      return r
    }
  })()

  /** 있으면 맡은 일의 답을 이것이 끝난 뒤에 보낸다 (느린 연결) */
  hold: Promise<unknown> | null = null
  /** 진짜 처리 뒤, cutAfter면 답이 나가기 전에 끊는다. cutBefore면 처리하기 전에 끊는다 */
  cutBefore: string | null = null
  private workCall(p: { device: string; name: string }, m: string, a: unknown[]): unknown {
    this.called.push(m)
    if (this.cutBefore === m) {
      this.cutBefore = null
      this.late = () => this.work.handle(p, m, a)
      this.cut()
      throw new Error('끊김')
    }
    const r = this.work.handle(p, m, a)
    if (this.cutAfter === m) {
      this.cutAfter = null
      this.cut()
    }
    return this.hold ? this.hold.then(() => r) : r
  }
  /** 길에서 늦어진 요청이 나중에 닿은 것처럼 부른다 */
  late: (() => unknown) | null = null

  /** 연결을 거칠게 끊는다 */
  cut(): void {
    for (const c of (this.server as unknown as { wss: { clients: Set<{ terminate(): void }> } }).wss.clients) c.terminate()
  }

  info(c: ChatInfo): void {
    this.chats = [...this.chats.filter((x) => x.id !== c.id), c]
    this.server?.broadcast('chat:info', [c])
  }
  event(chat: string, ev: ChatEvent): void {
    this.events.set(chat, [...(this.events.get(chat) ?? []), ev])
    this.server?.broadcast('chat:event', [chat, ev])
  }
  ask(p: PermissionRequest): void {
    this.perms.push(p)
    this.server.broadcast('perm:request', [p])
  }

  /** 설정 화면에서 켜고 끈 것처럼 */
  grant(what: MacGrant, on = true): void {
    for (const d of this.devices.list())
      if (this.devices.grant(d.id, what, on)) {
        if (what === 'work' && !on) this.work.revoke(d.id)
        this.server.grantsChanged(d.id)
      }
  }

  async start(): Promise<this> {
    const old = this.o.info
    const can = (id: string) => ({ files: this.devices.can(id, 'files'), terminal: this.devices.can(id, 'terminal'), ...(this.o.oldWork ? {} : { work: this.devices.can(id, 'work'), approve: this.devices.can(id, 'approve') }) })
    this.server = new RemoteServer({
      port: this.port,
      token: () => 'ab'.repeat(32),
      call: this.call,
      attach: this.attach,
      devices: this.devices,
      pairing: this.pairing,
      ...(old === null ? {} : { info: (d) => old ?? serverInfo(this.name, '1.2.3', d ? can(d) : undefined) }),
      macRisk: (r) => {
        const p = typeof r === 'string' ? this.perms.find((x) => x.id === r) : r
        return !p || riskyForMac(p, this.chats.find((c) => c.id === p.chatId)?.cwd)
      },
      mac: macCall(this.files, this.terminals, this.o.oldWork || old === null ? undefined : { handle: (p, m, a) => this.workCall(p, m, a), revoke: (d) => this.work.revoke(d) }),
      leave: (d) => {
        this.work.revoke(d)
        this.devices.revoke(d)
        this.server.disconnectDevice(d)
      },
      onPaired: () => this.pairing.cancel(),
      listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }],
      listNames: () => [],
      isPeerAllowed: () => true,
      ...this.o.server
    })
    open.add(() => this.end())
    await openServer(this.server)
    return this
  }
  stop = (): Promise<void> => this.server.stop()
  async end(): Promise<void> {
    await this.server?.stop()
    rmSync(this.dir, { recursive: true, force: true })
  }
  get url() {
    return `http://127.0.0.1:${this.port}`
  }
  link(code = this.pairing.create('mac').code): string {
    return makeLink({ name: this.name, urls: [this.url], code })
  }
}

/** 시험은 테일스케일 없이 127.0.0.1로 붙는다 */
export const loopRules = (up = () => true): NetRules => ({ tailscaleUp: up, safe: (u) => new URL(u).hostname === '127.0.0.1', viaTailscale: () => true })

export interface Client {
  hub: MacHub
  events: MacEvent[]
  secrets: Map<string, MacSecret>
  list: { macs: MacEntry[] }
  logs: unknown[]
  asked: string[]
  saved: { name: string; body: Buffer }[]
  /** 내려받는 중 한 조각을 쓸 때마다 */
  onPart?: (done: number) => void | Promise<void>
  undone: number
}
export function client(o: { rules?: NetRules; confirm?: () => Promise<boolean>; timing?: Partial<Timing>; ready?: boolean; emit?: HubDeps['emit']; onWork?: HubDeps['onWork'] } = {}): Client {
  const c = { events: [], secrets: new Map(), list: { macs: [] }, logs: [], asked: [], saved: [], undone: 0 } as unknown as Client
  c.hub = new MacHub({
    list: { read: () => c.list.macs, write: (m) => void (c.list.macs = m) },
    vault: {
      ready: () => o.ready !== false,
      read: async (id) => c.secrets.get(id) ?? null,
      write: async (id, s) => void c.secrets.set(id, s),
      remove: async (id) => void c.secrets.delete(id)
    },
    rules: o.rules ?? loopRules(),
    myName: () => '맥북',
    emit: (e) => (c.events.push(e), o.emit?.(e)),
    onWork: (id) => o.onWork?.(id),
    confirm: async (mac, what) => (c.asked.push(`${mac}: ${what}`), o.confirm ? o.confirm() : false),
    save: async (name, body) => (c.saved.push({ name, body }), true),
    saveTo: async (name) => {
      const all: Buffer[] = []
      return {
        write: async (b) => {
          all.push(b)
          await c.onPart?.(all.length)
        },
        done: async () => void c.saved.push({ name, body: Buffer.concat(all) }),
        undo: async () => void c.undone++
      }
    },
    // 샌드박스 안에서는 sandbox-exec를 또 만들 수 없다: 막는 규칙은 mac-share 시험이 따로 본다
    pdf: (b, page) => pdfPage(b, page, []),
    log: (l) => void c.logs.push(l),
    timing: { rpcMs: 1500, pingMs: 300, handshakeMs: 1500, sendMs: 4000, backoff: [30, 60, 120], ...o.timing }
  })
  open.add(() => c.hub.dispose())
  return c
}

/** 짝을 맺고 붙을 때까지 */
export async function join2(mac: FakeMac, c: Client): Promise<string> {
  const r = await c.hub.connect(mac.link())
  if (!r.ok) throw new Error(`붙지 못했다: ${r.why}`)
  await until(async () => (await c.hub.views()).find((v) => v.id === r.id)?.state === 'online', '연결')
  return r.id
}
