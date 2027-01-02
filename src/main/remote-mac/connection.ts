// 상대 맥 하나와의 연결: 붙기, 끊기면 다시 붙기, RPC, 놓친 것 다시 맞추기, 한 번만 보내기.
import { randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { WebSocket } from 'ws'
import type { MacEvent, MacIssue, MacPage, MacPerm, MacSendResult, MacSnapshot, MacView, ServerInfo } from '@shared/mac-remote'
import type { AttachmentUpload, ChatInfo } from '@shared/types'
import type { PhoneProject } from '@shared/projects'
import { PROTO } from '../remote/mac-scope'
import { cleanActivity, cleanChat, cleanEvent, cleanEvents, cleanGrants, cleanInfo, cleanPerm, cleanPerms, cleanProjects, cleanQueue, cleanText, isId } from './clean'
import { MacLost, MacRefused } from './errors'
import { MacTerms } from './terms'
import { authHeaders, issueOf, issueOfStatus, request, usable, worst, type NetRules } from './transport'
import type { MacSecret } from './vault'

/** 다시 붙는 간격 */
const BACKOFF = [500, 1000, 2000, 4000, 8000, 15_000, 30_000]
/** 기다려도 저절로 나아지지 않는 이유: 드물게만 다시 본다 */
const SLOW = new Set<MacIssue>(['cert', 'refused', 'same-mac', 'update-here'])
const MAX_FRAME = 32 * 1024 * 1024
/** server.info가 없는 옛 판에서 되는 것 */
export const BASE_FEATURES = ['chat', 'new', 'open', 'attach', 'approve', 'slash', 'queue', 'orchestrator']

export interface Timing {
  rpcMs: number
  pingMs: number
  handshakeMs: number
  /** 보내기를 다시 해 보는 시간 */
  sendMs: number
  backoff: number[]
}
const TIMING: Timing = { rpcMs: 30_000, pingMs: 20_000, handshakeMs: 8000, sendMs: 45_000, backoff: BACKOFF }

export interface ConnectionDeps {
  rules: NetRules
  emit(e: MacEvent): void
  /** 맡긴 일을 다시 맞출 때: 붙었다, 권한이 바뀌었다, 상대가 바뀌었다고 알렸다, 연결이 해제됐다 */
  onWork?(): void
  /** 상대가 알려 준 이름이 바뀌었다 */
  onName(name: string): void
  /** 상태 이름만 적는다 (주소·토큰·글은 적지 않는다) */
  log(state: string, issue?: MacIssue): void
  timing?: Partial<Timing>
}

interface Wait {
  resolve(v: unknown): void
  reject(e: Error): void
  timer: NodeJS.Timeout
  take?: (v: unknown) => void
}

export class MacConnection {
  private ws: WebSocket | null = null
  private url = ''
  private nextId = 1
  private waits = new Map<number, Wait>()
  private timer: NodeJS.Timeout | null = null
  private ping: NodeJS.Timeout | null = null
  private alive = true
  private tries = 0
  /** 붙는 시도의 번호. 늦게 끝난 옛 시도를 버린다 */
  private turn = 0
  private closed = false
  private state: MacView['state'] = 'connecting'
  private issue: MacIssue | undefined
  private retryAt: number | undefined
  private info: ServerInfo | null = null
  private chats = new Map<string, ChatInfo>()
  private projects: PhoneProject[] = []
  private perms: MacPerm[] = []
  private waiting = { secret: 0, pin: 0, show: 0 }
  /** 받은 대화 이벤트의 차례. WebSocket은 순서를 지키므로, 쪽을 받은 순간의 번호보다 큰 것만 이어 붙이면 빠지거나 겹치지 않는다 */
  private n = 0
  private dirty: NodeJS.Timeout | null = null
  private onlineWaiters = new Set<(ok: boolean) => void>()
  private t: Timing
  readonly terms = new MacTerms({ call: (m, a, take) => this.call(m, a, take), emit: (term, ev) => this.d.emit({ k: 'term', id: this.id, term, ev }) })

  constructor(readonly id: string, private secret: MacSecret, private d: ConnectionDeps) {
    this.t = { ...TIMING, ...d.timing }
  }

  // ── 상태 ──

  view(): MacView {
    return {
      id: this.id,
      name: this.secret.name,
      state: this.state,
      ...(this.issue ? { issue: this.issue } : {}),
      ...(this.retryAt ? { retryAt: this.retryAt } : {}),
      ...(this.info?.version ? { version: this.info.version } : {}),
      features: this.info?.features ?? BASE_FEATURES,
      ...(this.info?.grants ? { grants: this.info.grants } : {}),
      waiting: { ...this.waiting }
    }
  }

  data(): MacSnapshot {
    return { chats: [...this.chats.values()], projects: this.projects, perms: this.perms }
  }

  perm(id: string): MacPerm | undefined {
    return this.perms.find((p) => p.id === id)
  }

  get name(): string {
    return this.secret.name
  }

  private set(state: MacView['state'], issue?: MacIssue, retryAt?: number): void {
    if (state !== this.state || issue !== this.issue) this.d.log(state, issue)
    this.state = state
    this.issue = issue
    this.retryAt = retryAt
    this.changed()
    this.terms.set(state === 'online' && !!this.info?.grants?.terminal, 'lost')
    if (state === 'online') {
      for (const w of this.onlineWaiters) w(true)
      this.onlineWaiters.clear()
    }
    if (state === 'online' || issue === 'revoked') this.d.onWork?.()
  }

  /** views 이벤트는 hub가 모든 연결을 모아 보낸다 */
  onView: () => void = () => {}
  private changed(): void {
    if (!this.closed) this.onView()
  }

  /** 대화 상태는 자주 바뀌므로 모아서 보낸다 */
  private touch(): void {
    this.dirty ??= setTimeout(() => {
      this.dirty = null
      if (!this.closed) this.d.emit({ k: 'data', id: this.id, data: this.data() })
    }, 40)
  }

  // ── 붙기 ──

  start(): void {
    void this.connect()
  }

  /** 지금 바로 다시 붙어 본다 (사용자가 눌렀거나 맥이 잠에서 깼다) */
  retry(): void {
    if (this.closed || (this.state === 'online' && this.ws?.readyState === WebSocket.OPEN)) return
    this.tries = 0
    void this.connect()
  }

  /** 잠에서 깼다: 붙어 있다고 여기던 연결이 죽었는지 바로 본다 */
  wake(): void {
    if (this.state !== 'online') return this.retry()
    this.check(Math.min(this.t.pingMs, 5000))
  }

  dispose(): void {
    this.closed = true
    this.turn++
    if (this.timer) clearTimeout(this.timer)
    if (this.dirty) clearTimeout(this.dirty)
    this.drop()
    for (const w of this.onlineWaiters) w(false)
    this.onlineWaiters.clear()
  }

  private async connect(): Promise<void> {
    const turn = ++this.turn
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.drop()
    this.set('connecting', this.issue)
    const u = usable(this.secret.urls, this.d.rules)
    if ('issue' in u) return this.later(u.issue)
    const issues: MacIssue[] = []
    // 지난번에 된 주소부터
    const urls = [...u.urls].sort((a, b) => Number(b === this.url) - Number(a === this.url))
    for (const url of urls) {
      const r = await this.dial(url, turn)
      if (turn !== this.turn || this.closed) return
      if (r === 'ok') return
      issues.push(r)
      if (r === 'revoked' || r === 'same-mac' || r === 'update-here') break
    }
    this.later(worst(issues))
  }

  private later(issue: MacIssue): void {
    if (this.closed) return
    // 끊긴 토큰으로 되풀이해 두드리면 상대의 실패 제한에 걸려 새로 짝 맺기까지 막힌다
    if (issue === 'revoked') {
      this.forget()
      return this.set('offline', issue)
    }
    const wait = SLOW.has(issue) ? this.t.backoff[this.t.backoff.length - 1] : this.t.backoff[Math.min(this.tries, this.t.backoff.length - 1)]
    this.tries++
    this.set('offline', issue, Date.now() + wait)
    this.timer = setTimeout(() => void this.connect(), wait)
  }

  /** 해제된 맥의 내용은 화면에도 남기지 않는다 */
  private forget(): void {
    this.chats.clear()
    this.projects = []
    this.perms = []
    this.waiting = { secret: 0, pin: 0, show: 0 }
    this.touch()
  }

  private dial(url: string, turn: number): Promise<'ok' | MacIssue> {
    return new Promise((resolve) => {
      const u = new URL(url)
      const host = u.hostname.replace(/^\[|\]$/g, '')
      let done = false
      const end = (r: 'ok' | MacIssue) => {
        if (done) return
        done = true
        resolve(r)
      }
      const ws = new WebSocket(`${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}/ws`, {
        headers: authHeaders(this.secret.token),
        handshakeTimeout: this.t.handshakeMs,
        maxPayload: MAX_FRAME,
        perMessageDeflate: false,
        followRedirects: false,
        ...(this.secret.ca && u.protocol === 'https:' ? { ca: this.secret.ca } : {}),
        ...(this.d.rules.lookup && !isIP(host) ? { lookup: this.d.rules.lookup } : {})
      })
      ws.on('unexpected-response', (_q, res) => {
        res.resume()
        end(issueOfStatus(res.statusCode ?? 0))
        ws.terminate()
      })
      ws.on('error', (e) => end(issueOf(e)))
      ws.on('message', (d, bin) => {
        this.alive = true
        if (!bin && this.ws === ws) this.receive(String(d))
      })
      ws.on('pong', () => (this.alive = true))
      ws.on('close', () => {
        end('app-off')
        if (this.ws !== ws) return
        this.ws = null
        this.stopPing()
        this.lost()
        // 처음 맞추는 중에 끊긴 것은 connect가 이어서 다룬다
        if (turn === this.turn && this.state === 'online' && !this.closed) void this.connect()
      })
      ws.on('open', () => {
        if (turn !== this.turn || this.closed) return ws.terminate()
        this.ws = ws
        this.url = url
        this.alive = true
        this.hello().then(
          (issue) => {
            if (this.ws !== ws) return end('app-off')
            if (issue) {
              end(issue)
              return this.drop()
            }
            this.tries = 0
            this.startPing()
            this.set('online')
            this.touch()
            end('ok')
          },
          (e) => {
            end(!(e instanceof MacRefused) ? 'app-off' : e.code === 'same-mac' ? 'same-mac' : 'refused')
            if (this.ws === ws) this.drop()
          }
        )
      })
    })
  }

  /** 붙은 직후: 판을 확인하고 목록을 통째로 다시 받는다 (끊긴 동안 바뀐 것을 여기서 맞춘다) */
  private async hello(): Promise<MacIssue | null> {
    this.info = await this.call('server.info').then(cleanInfo, (e) => {
      if (e instanceof MacLost || e.code === 'same-mac') throw e
      return null // 옛 판에는 없다
    })
    if (this.info && this.info.min > PROTO) return 'update-here'
    if (this.info?.name && this.info.name !== this.secret.name) {
      this.secret = { ...this.secret, name: this.info.name }
      this.d.onName(this.info.name)
    }
    const quiet = (m: string, take?: (v: unknown) => void) => this.call(m, [], take).catch((e) => {
      if (e instanceof MacLost) throw e
      return null
    })
    const takeChats = (l: unknown) => (this.chats = new Map((Array.isArray(l) ? l : []).map(cleanChat).filter((c): c is ChatInfo => !!c).map((c) => [c.id, c])))
    const [, projects, , secret, pin, show] = await Promise.all([this.call('chat.list', [], takeChats), quiet('projects.list'), quiet('perm.pending', (l) => (this.perms = cleanPerms(l))), quiet('secret.pending'), quiet('pin.pending'), quiet('show.pending')])
    this.projects = cleanProjects(projects)
    const count = (v: unknown) => (Array.isArray(v) ? v.length : 0)
    this.waiting = { secret: count(secret), pin: count(pin), show: count(show) }
    return null
  }

  private drop(): void {
    const ws = this.ws
    this.ws = null
    this.stopPing()
    this.lost()
    ws?.terminate()
  }

  private lost(): void {
    for (const w of this.waits.values()) {
      clearTimeout(w.timer)
      w.reject(new MacLost('lost'))
    }
    this.waits.clear()
  }

  private startPing(): void {
    this.stopPing()
    this.ping = setInterval(() => this.check(this.t.pingMs), this.t.pingMs)
  }
  private stopPing(): void {
    if (this.ping) clearInterval(this.ping)
    this.ping = null
  }
  /** 핑을 보내고, 그 안에 아무 말도 없으면 죽은 연결로 본다 */
  private check(ms: number): void {
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    this.alive = false
    ws.ping()
    setTimeout(() => this.ws === ws && !this.alive && ws.terminate(), Math.max(50, ms - 50)).unref()
  }

  // ── RPC ──

  /** take: 답을 받은 그 자리에서 부른다. 한꺼번에 온 뒤 이벤트보다 먼저 적용해야 하는 것에 쓴다 */
  call(m: string, a: unknown[] = [], take?: (v: unknown) => void): Promise<unknown> {
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new MacLost('offline'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waits.delete(id)
        reject(new MacLost('timeout'))
      }, this.t.rpcMs)
      this.waits.set(id, { resolve, reject, timer, take })
      ws.send(JSON.stringify({ id, m, a }))
    })
  }

  private receive(text: string): void {
    let j: { id?: unknown; r?: unknown; err?: unknown; code?: unknown; e?: unknown; a?: unknown }
    try {
      j = JSON.parse(text)
    } catch {
      return
    }
    if (!j || typeof j !== 'object') return
    if (typeof j.e === 'string') return this.event(j.e, Array.isArray(j.a) ? j.a : [])
    const w = typeof j.id === 'number' ? this.waits.get(j.id) : undefined
    if (!w) return
    this.waits.delete(j.id as number)
    clearTimeout(w.timer)
    if (j.err !== undefined) w.reject(new MacRefused(cleanText(j.err, 500), typeof j.code === 'string' ? j.code.slice(0, 40) : undefined))
    else {
      w.take?.(j.r)
      w.resolve(j.r)
    }
  }

  private event(ch: string, a: unknown[]): void {
    if (ch === 'term:changed') return this.d.emit({ k: 'terms', id: this.id })
    if (ch.startsWith('term:')) return this.terms.event(ch, a)
    const chat = isId(a[0]) ? a[0] : null
    switch (ch) {
      case 'chat:event': {
        const ev = cleanEvent(a[1])
        if (chat && ev) this.d.emit({ k: 'chat', id: this.id, chat, ev, n: ++this.n })
        return
      }
      case 'chat:info': {
        const c = cleanChat(a[0])
        if (!c) return
        this.chats.set(c.id, c)
        return this.touch()
      }
      case 'chat:activity': {
        const c = chat && this.chats.get(chat)
        if (!c) return
        this.chats.set(c.id, { ...c, activity: cleanActivity(a[1]) })
        return this.touch()
      }
      case 'chat:closed':
        if (chat && this.chats.delete(chat)) this.touch()
        return
      case 'chat:queue':
        if (chat) this.d.emit({ k: 'queue', id: this.id, chat, items: cleanQueue(a[1]) })
        return
      case 'perm:request': {
        const p = cleanPerm(a[0])
        if (!p || this.perms.some((x) => x.id === p.id)) return
        this.perms = [...this.perms, p]
        return this.touch()
      }
      case 'perm:resolved':
        this.perms = this.perms.filter((p) => p.id !== a[0])
        return this.touch()
      case 'projects:changed':
        return void this.call('projects.list').then((r) => {
          this.projects = cleanProjects(r)
          this.touch()
        }, () => {})
      case 'mac:grants': {
        const grants = cleanGrants(a[0])
        if (!this.info || !grants) return
        this.info = { ...this.info, grants }
        this.terms.set(this.state === 'online' && grants.terminal, 'grant')
        this.d.onWork?.()
        return this.changed()
      }
      case 'mac:work':
        return this.d.onWork?.()
      case 'chats:changed':
      case 'history:changed':
        return this.d.emit({ k: 'past', id: this.id })
      // 내용은 보지 않는다 (옛 판은 이름까지 보내지만 버린다). 몇 개인지만 다시 센다
      case 'secret:request':
      case 'secret:resolved':
      case 'pin:request':
      case 'pin:resolved':
      case 'show:request':
      case 'show:resolved': {
        const k = ch.split(':')[0] as keyof MacView['waiting']
        return void this.call(`${k}.pending`).then((r) => {
          this.waiting = { ...this.waiting, [k]: Array.isArray(r) ? r.length : 0 }
          this.changed()
        }, () => {})
      }
    }
  }

  async page(chat: string, before?: number): Promise<MacPage | null> {
    let seq = 0
    const r = (await this.call('chat.page', before === undefined ? [chat] : [chat, before], () => (seq = this.n))) as { events?: unknown; cursor?: unknown } | null
    if (!r) return null
    return { events: cleanEvents(r.events), cursor: Number.isInteger(r.cursor) && (r.cursor as number) > 0 ? (r.cursor as number) : null, seq }
  }

  // ── 보내기 ──

  /** 붙어 있거나, 그 시간 안에 다시 붙으면 true */
  online(ms: number): Promise<boolean> {
    if (this.state === 'online') return Promise.resolve(true)
    if (this.closed || ms <= 0) return Promise.resolve(false)
    return new Promise((resolve) => {
      const done = (ok: boolean) => {
        clearTimeout(t)
        this.onlineWaiters.delete(done)
        resolve(ok)
      }
      const t = setTimeout(() => done(false), ms)
      this.onlineWaiters.add(done)
    })
  }

  /** 글마다 열쇠 하나. 답을 받기 전에 끊기면 같은 열쇠로 다시 보내고, 상대는 이미 받은 열쇠면 다시 실행하지 않는다 (remote/send-once.ts) */
  async send(chat: string, text: string, files: AttachmentUpload[], queue: boolean): Promise<MacSendResult> {
    if (this.state !== 'online') return { ok: false, why: 'offline' }
    const ids: string[] = []
    const undo = () => {
      for (const id of ids) void this.http('DELETE', `/api/attach?chat=${encodeURIComponent(chat)}&id=${encodeURIComponent(id)}`, 10_000).catch(() => {})
    }
    try {
      for (const f of files) ids.push(await this.upload(chat, f))
    } catch (e) {
      undo()
      return e instanceof MacRefused ? { ok: false, why: 'error', message: e.message } : { ok: false, why: 'offline' }
    }
    const key = randomBytes(16).toString('hex')
    const first = Date.now()
    let sent = false
    while (Date.now() - first < this.t.sendMs) {
      if (!(await this.online(this.t.sendMs - (Date.now() - first)))) break
      try {
        const age = sent ? Math.max(1, Date.now() - first) : 0
        sent = true
        await this.call(queue ? 'chat.enqueue' : 'chat.send', [chat, text, ids, null, key, age])
        return { ok: true }
      } catch (e) {
        if (e instanceof MacRefused) {
          if (e.code === 'unsure') return { ok: false, why: 'unsure' }
          undo()
          return { ok: false, why: 'error', message: e.message }
        }
        // 답이 늦은 것뿐일 수 있다: 연결을 새로 해서 같은 열쇠로 묻는다
        if ((e as Error).message === 'timeout' && this.ws) this.ws.terminate()
        await new Promise((r) => setTimeout(r, 20))
      }
    }
    if (sent) return { ok: false, why: 'unsure' }
    undo()
    return { ok: false, why: 'offline' }
  }

  private http(method: string, path: string, max: number, body?: Buffer, type?: string) {
    // 요청할 때마다 주소를 다시 본다: 그사이 테일스케일이 꺼졌을 수 있다
    const u = usable([this.url], this.d.rules)
    if ('issue' in u) return Promise.reject(new MacLost(u.issue))
    return request({ url: this.url, ca: this.secret.ca, token: this.secret.token }, this.d.rules, { method, path, max, body, type, timeoutMs: body || max > 1_000_000 ? 120_000 : 15_000 })
  }

  private async upload(chat: string, f: AttachmentUpload): Promise<string> {
    const r = await this.http('POST', `/api/attach?chat=${encodeURIComponent(chat)}&name=${encodeURIComponent(f.name)}`, 200_000, Buffer.from(f.data, 'base64'), f.mime || 'application/octet-stream')
    let j: { attachment?: { id?: unknown }; message?: unknown } = {}
    try {
      j = JSON.parse(r.body.toString('utf8'))
    } catch {
      /* 아래에서 실패로 본다 */
    }
    const id = j?.attachment?.id
    if (r.status !== 200 || typeof id !== 'string') throw new MacRefused(cleanText(j?.message, 300) || '파일을 올리지 못했어요')
    return id
  }

  /** 그림·파일 하나. path는 cleanPath를 지난 것 */
  async fetch(path: string, max: number): Promise<Buffer | null> {
    const r = await this.http('GET', path, max)
    return r.status === 200 ? r.body : null
  }
}
