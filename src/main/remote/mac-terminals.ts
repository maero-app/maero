// 연결한 다른 맥에 이 맥의 터미널을 보여 준다. 연결마다 붙은 터미널을 기억하고, 끊기면 구독만 지운다 (터미널은 계속 돈다).
// 권한 검사는 mac-scope.ts와 server.ts가 부를 때마다 하고, 권한을 끄면 server.ts가 drop을 부른다. 친 글과 화면은 어디에도 남기지 않는다.
import type { MacTermInfo, MacTermScreen } from '@shared/mac-remote'
import type { SpawnResult, TermShare } from '@shared/types'

/** 화면이 그렸다고 알리기 전에 보내 두는 글자 수. 넘으면 쌓지 않고 건너뛴 뒤 최근 화면으로 맞춘다 */
export const WINDOW = 256 * 1024
/** 건너뛴 뒤 다시 보내는 최근 화면 */
const CATCH_UP = 100 * 1024
const CATCH_UP_MS = 50
/** 조각을 모으는 시간 */
const FLUSH_MS = 12
/** 이보다 늦게 도착한 입력은 버린다: 끊겼던 사이의 글자가 뒤늦게 실행되지 않게 */
export const STALE_MS = 3000
const MAX_INPUT = 64 * 1024

export interface TermClient {
  send(data: string): void
}
/** 붙은 맥 (기기 id와 이름) */
export interface TermPeer {
  device: string
  name: string
}
export interface PtyApi {
  list(): SpawnResult[]
  screen(id: string): { tail: string; seq: number } | null
  size(id: string): { cols: number; rows: number } | null
  write(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  kill(id: string): void
  spawn(cwd: string, size: { cols: number; rows: number }): SpawnResult
}
export interface TerminalsDeps {
  pty: PtyApi
  projects(): { id: string; name: string; path: string }[]
  /** 이 맥 화면에도 알린다 */
  opened(s: SpawnResult): void
  shared(l: TermShare[]): void
  log(device: string, what: 'open' | 'attach' | 'end'): void
  now?: () => number
}

interface Sub {
  client: TermClient
  peer: TermPeer
  term: string
  /** 보냈지만 아직 그렸다는 답이 없는 글자 수 */
  sent: number
  pending: string
  timer: NodeJS.Timeout | null
  behind: boolean
  /** 보낸 시각과 도착한 시각의 차이 중 가장 작은 것 (두 맥의 시계는 다르다) */
  lag: number
}
interface Owner {
  client: TermClient
  name: string
  cols: number
  rows: number
}

const dim = (v: unknown, max: number): number => {
  if (!Number.isInteger(v) || (v as number) < 2 || (v as number) > max) throw new Error('bad size')
  return v as number
}
const sizeOf = (c: unknown, r: unknown) => ({ cols: dim(c, 1000), rows: dim(r, 500) })
const gone = () => new Error('이미 끝난 터미널이에요')
/** 잘린 자리의 반쪽 제어 문자를 그리지 않게 줄 처음부터 */
const tailOf = (s: string, max: number): string => {
  if (s.length <= max) return s
  const cut = s.slice(-max)
  const nl = cut.indexOf('\n')
  return nl >= 0 && nl < max / 2 ? cut.slice(nl + 1) : cut
}

export class MacTerminals {
  private subs = new Set<Sub>()
  /** 창 크기를 정하는 다른 맥. 없으면 이 맥 화면이 정한다 */
  private owners = new Map<string, Owner>()
  /** 이 맥 화면이 마지막으로 바란 크기 */
  private local = new Map<string, { cols: number; rows: number }>()
  private clients = new Map<TermClient, TermPeer>()
  private now: () => number

  constructor(private d: TerminalsDeps) {
    this.now = d.now ?? (() => performance.now())
  }

  handle(client: TermClient, peer: TermPeer, m: string, a: unknown[]): unknown {
    this.clients.set(client, peer)
    switch (m) {
      case 'term.list':
        return this.list()
      case 'term.open':
        return this.open(client, peer, a)
      case 'term.attach':
        return this.attach(client, peer, a)
    }
    const s = this.sub(client, a[0])
    if (!s) throw gone()
    switch (m) {
      case 'term.write':
        return this.write(s, a[1], a[2])
      case 'term.ack':
        return this.ack(s, a[1])
      case 'term.size':
        this.own(s, sizeOf(a[1], a[2]))
        return null
      case 'term.detach':
        this.remove(s)
        return null
      case 'term.end':
        this.d.log(peer.device, 'end')
        this.d.pty.kill(s.term)
        return null
    }
    throw new Error('unknown method')
  }

  private sub = (client: TermClient, term: unknown): Sub | undefined => [...this.subs].find((s) => s.client === client && s.term === term)

  private list(): MacTermInfo[] {
    const projects = this.d.projects()
    return this.d.pty.list().map((s) => {
      const p = projects.filter((x) => s.cwd === x.path || s.cwd.startsWith(x.path + '/')).sort((x, y) => y.path.length - x.path.length)[0]
      // 전체 경로는 보내지 않는다
      return { id: s.id, agent: s.agent, folder: p ? p.name + s.cwd.slice(p.path.length) : (s.cwd.split('/').pop() ?? ''), ...(p ? { projectId: p.id } : {}) }
    })
  }

  private open(client: TermClient, peer: TermPeer, a: unknown[]): MacTermScreen & { id: string } {
    const p = this.d.projects().find((x) => x.id === a[0])
    if (!p) throw new Error('프로젝트 폴더를 찾지 못했어요')
    const size = sizeOf(a[1], a[2])
    const s = this.d.pty.spawn(p.path, size)
    this.d.log(peer.device, 'open')
    this.d.opened(s)
    this.changed()
    return { id: s.id, ...this.join(client, peer, s.id, size, a[3]) }
  }

  /** [터미널, 내 칸의 크기, 크기를 내가 정하는가, 보낸 시각] */
  private attach(client: TermClient, peer: TermPeer, a: unknown[]): MacTermScreen {
    const id = a[0]
    if (typeof id !== 'string' || !this.d.pty.list().some((s) => s.id === id)) throw gone()
    const had = this.sub(client, id)
    if (had) this.remove(had, false)
    else this.d.log(peer.device, 'attach')
    return this.join(client, peer, id, a[3] === true ? sizeOf(a[1], a[2]) : null, a[4])
  }

  private join(client: TermClient, peer: TermPeer, term: string, own: { cols: number; rows: number } | null, at: unknown): MacTermScreen {
    const s: Sub = { client, peer, term, sent: 0, pending: '', timer: null, behind: false, lag: typeof at === 'number' ? this.now() - at : Infinity }
    this.subs.add(s)
    if (own) this.own(s, own)
    else this.share()
    return this.screen(s, WINDOW)
  }

  private screen(s: Sub, max: number): MacTermScreen {
    const tail = tailOf(this.d.pty.screen(s.term)?.tail ?? '', max)
    s.pending = ''
    s.behind = false
    s.sent = tail.length
    return { tail, ...this.sizeFor(s) }
  }

  private sizeFor(s: Sub): { cols: number; rows: number; mine: boolean } {
    const o = this.owners.get(s.term)
    const at = o ?? this.d.pty.size(s.term) ?? { cols: 100, rows: 30 }
    return { cols: at.cols, rows: at.rows, mine: o?.client === s.client }
  }

  // ── 입력 ──

  /** 늦게 온 것은 쓰지 않고 'late'를 준다 */
  private write(s: Sub, data: unknown, at: unknown): 'ok' | 'late' {
    if (typeof data !== 'string' || data.length > MAX_INPUT || typeof at !== 'number' || !Number.isFinite(at)) throw new Error('bad input')
    const lag = this.now() - at
    s.lag = Math.min(s.lag, lag)
    if (lag - s.lag > STALE_MS) return 'late'
    this.d.pty.write(s.term, data)
    return 'ok'
  }

  // ── 출력 ──

  /** pty.ts가 부른다 */
  data(term: string, d: string): void {
    for (const s of this.subs) {
      if (s.term !== term || s.behind) continue
      s.pending += d
      if (s.sent + s.pending.length > WINDOW) {
        s.behind = true
        s.pending = ''
        this.stopTimer(s)
        // 보내 둔 것이 없으면 그렸다는 답도 오지 않는다: 스스로 따라잡는다
        s.timer = setTimeout(() => this.catchUp(s), CATCH_UP_MS)
        continue
      }
      s.timer ??= setTimeout(() => this.flush(s), FLUSH_MS)
    }
  }

  private flush(s: Sub): void {
    s.timer = null
    if (!s.pending) return
    const d = s.pending
    s.pending = ''
    s.sent += d.length
    this.tell(s.client, 'term:data', [s.term, d])
  }

  private ack(s: Sub, n: unknown): null {
    if (typeof n !== 'number' || !(n > 0)) throw new Error('bad ack')
    s.sent = Math.max(0, s.sent - n)
    this.catchUp(s)
    return null
  }

  /** 건너뛰던 화면이 다시 받을 만하면 최근 화면으로 맞춘다 */
  private catchUp(s: Sub, force = false): void {
    if (!s.behind || (!force && s.sent >= WINDOW / 4)) return
    this.stopTimer(s)
    this.tell(s.client, 'term:screen', [s.term, this.screen(s, CATCH_UP)])
  }

  exit(term: string, code: number): void {
    for (const s of [...this.subs]) {
      if (s.term !== term) continue
      this.stopTimer(s)
      if (!s.behind) this.flush(s)
      else if (this.d.pty.screen(term)) this.catchUp(s, true)
      this.tell(s.client, 'term:exit', [term, code])
      this.subs.delete(s)
    }
    this.owners.delete(term)
    this.local.delete(term)
    this.share()
    this.changed()
  }

  // ── 창 크기 ──

  private own(s: Sub, size: { cols: number; rows: number }): void {
    this.owners.set(s.term, { client: s.client, name: s.peer.name, ...size })
    this.apply(s.term)
  }

  /** 이 맥 화면이 크기를 바꾸려 한다. 다른 맥이 정하는 동안은 바란 크기만 기억한다 */
  localResize(term: string, cols: number, rows: number): void {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) return
    this.local.set(term, { cols, rows })
    if (!this.owners.has(term)) this.apply(term)
  }

  /** 이 맥 화면에서 "이 창 크기로 맞추기"를 눌렀다 */
  takeLocal(term: string): void {
    if (this.owners.delete(term)) this.apply(term)
  }

  private apply(term: string): void {
    const at = this.owners.get(term) ?? this.local.get(term)
    const now = this.d.pty.size(term)
    if (at && (now?.cols !== at.cols || now.rows !== at.rows)) this.d.pty.resize(term, at.cols, at.rows)
    for (const s of this.subs) if (s.term === term) this.tell(s.client, 'term:size', [term, this.sizeFor(s)])
    this.share()
  }

  // ── 붙고 떨어지기 ──

  private remove(s: Sub, free = true): void {
    this.stopTimer(s)
    this.subs.delete(s)
    if (!free) return
    if (this.owners.get(s.term)?.client === s.client) this.takeLocal(s.term)
    else this.share()
  }

  /** 연결이 끊겼거나 권한을 껐다 */
  drop(client: TermClient): void {
    this.clients.delete(client)
    for (const s of [...this.subs]) if (s.client === client) this.remove(s)
  }

  /** 터미널이 생기거나 사라졌다 */
  changed(): void {
    for (const c of this.clients.keys()) this.tell(c, 'term:changed', [])
  }

  shares(): TermShare[] {
    return [...new Set([...this.subs].map((s) => s.term))].map((id) => {
      const o = this.owners.get(id)
      return { id, macs: [...new Set([...this.subs].filter((s) => s.term === id).map((s) => s.peer.name))], ...(o ? { size: { mac: o.name, cols: o.cols, rows: o.rows } } : {}) }
    })
  }
  private share = (): void => this.d.shared(this.shares())

  private stopTimer(s: Sub): void {
    if (s.timer) clearTimeout(s.timer)
    s.timer = null
  }
  private tell(c: TermClient, e: string, a: unknown[]): void {
    c.send(JSON.stringify({ e, a }))
  }
}
