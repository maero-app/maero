// 연결한 다른 맥 모두. 화면(ipc.ts)만 부른다: 에이전트 도구(orchestrator·mcp)와 폰 서버에는 잇지 않는다.
// 하나만 예외다: index.ts가 workMacs와 work를 work-out.ts에 넣어 준다. work는 work.* 다섯 가지만 보낸다.
import { randomBytes } from 'node:crypto'
import type { MacEvent, MacNewChat, MacNewOptions, MacPairResult, MacPast, MacsApi, MacView } from '@shared/mac-remote'
import { MAX_ATTACHMENTS, MAX_FILE_BYTES } from '@shared/attachments'
import type { SlashList } from '@shared/slash-commands'
import { sniffImage } from '../attachments'
import { WORK_METHODS, type WorkMethod, type WorkState } from '@shared/mac-work'
import { cleanOptions, cleanPast, cleanPath, cleanQueue, cleanSlash, cleanWork, cleanWorks, isId } from './clean'
import { MacConnection, type Timing } from './connection'
import type { pdfPage } from './pdf'
import { MacRefused } from './errors'
import { forgetPdf, head, listDir, openFile, openPdfPage, parts } from './files'
import { linkHost, parseLink } from './link'
import { pair } from './pair'
import type { NetRules } from './transport'
import type { MacEntry, MacList, Vault } from './vault'

const MAX_MACS = 5
const LEAVE_MS = 3000
const MAX_TEXT = 20_000
const MAX_IMAGE = 30 * 1024 * 1024
const MAX_SAVE = 200 * 1024 * 1024

export interface SaveTarget {
  write(b: Buffer): Promise<void>
  done(): Promise<void>
  undo(): Promise<void>
}

export interface HubDeps {
  list: Pick<MacList, 'read' | 'write'>
  vault: Vault
  rules: NetRules
  /** 상대의 기기 목록에 보일 이 맥의 이름 */
  myName(): string
  emit(e: MacEvent): void
  /** 위험한 허용을 사용자가 이 맥에서 한 번 더 확인한다. 에이전트가 부를 수 있는 길이 아니다 */
  confirm(mac: string, what: string): Promise<boolean>
  /** 저장할 곳을 묻고 쓴다 */
  save(name: string, body: Buffer): Promise<boolean>
  /** 저장할 곳을 묻는다. 조각째 쓰고 done이나 undo로 끝낸다. 그만두면 null */
  saveTo(name: string): Promise<SaveTarget | null>
  /** PDF 한 쪽을 그림으로. 시험만 바꿔 넣는다 */
  pdf?: typeof pdfPage
  /** 붙여 넣은 링크가 클립보드에 남아 있으면 비운다 */
  forgetLink?(link: string): void
  /** 맡긴 일을 다시 맞출 때다 */
  onWork?(mac: string): void
  log?(line: { mac: string; state: string; issue?: string }): void
  timing?: Partial<Timing>
}

export class MacHub implements Omit<MacsApi, 'onEvent' | 'work' | 'workStop'> {
  private macs: MacEntry[] = []
  private conns = new Map<string, MacConnection>()
  /** 저장해 둔 연결 정보를 읽지 못한 것 */
  private broken = new Set<string>()
  /** 확인 창이 떠 있는 승인 */
  private asking = new Set<string>()
  /** 내려받는 중인 것. 값이 true면 그만둔다 */
  private jobs = new Map<string, boolean>()

  constructor(private d: HubDeps) {}

  async start(): Promise<void> {
    this.macs = this.d.list.read()
    await Promise.all(this.macs.map((m) => this.load(m)))
    this.emitViews()
  }

  private async load(m: MacEntry): Promise<void> {
    const secret = await this.d.vault.read(m.id)
    if (!this.macs.some((x) => x.id === m.id)) return
    if (secret) this.attach(m.id, secret)
    else this.broken.add(m.id)
  }

  private attach(id: string, secret: ConstructorParameters<typeof MacConnection>[1]): void {
    const c = new MacConnection(id, secret, {
      rules: this.d.rules,
      emit: this.d.emit,
      onWork: () => this.d.onWork?.(id),
      onName: (name) => {
        this.macs = this.macs.map((m) => (m.id === id ? { ...m, name } : m))
        this.d.list.write(this.macs)
      },
      log: (state, issue) => this.d.log?.({ mac: id, state, ...(issue ? { issue } : {}) }),
      timing: this.d.timing
    })
    c.onView = () => this.emitViews()
    this.broken.delete(id)
    this.conns.set(id, c)
    c.start()
  }

  private emitViews(): void {
    this.d.emit({ k: 'views', views: this.list() })
  }

  private list(): MacView[] {
    return this.macs.map((m) => ({ ...this.view(m), ...(m.work ? { work: true as const } : {}) }))
  }

  private view(m: MacEntry): MacView {
    return this.conns.get(m.id)?.view() ?? { id: m.id, name: m.name, state: this.broken.has(m.id) ? 'offline' : 'connecting', ...(this.broken.has(m.id) ? { issue: 'vault' as const } : {}), features: [], waiting: { secret: 0, pin: 0, show: 0 } }
  }

  private get(id: string): MacConnection {
    const c = this.conns.get(id)
    if (!c) throw new Error('not connected')
    return c
  }

  /** 맥이 잠에서 깼다 */
  wake(): void {
    for (const c of this.conns.values()) c.wake()
  }

  dispose(): void {
    for (const c of this.conns.values()) c.dispose()
    this.conns.clear()
  }

  // ── 연결 ──

  views = async (): Promise<MacView[]> => this.list()
  data: MacsApi['data'] = async (id) => this.conns.get(id)?.data() ?? null

  preview: MacsApi['preview'] = async (raw) => {
    const l = parseLink(raw)
    if (!l) return { ok: false, why: 'bad-link' }
    if (!l.urls.some(this.d.rules.safe)) return { ok: false, why: 'unsafe-address' }
    return { ok: true, name: l.name, host: linkHost(l) }
  }

  connect = async (raw: string): Promise<MacPairResult> => {
    const link = parseLink(raw)
    if (!link) return { ok: false, why: 'bad-link' }
    if (this.macs.length >= MAX_MACS) return { ok: false, why: 'limit' }
    // 토큰을 안전하게 둘 곳이 없으면 1회용 코드를 쓰기 전에 그만둔다
    if (!this.d.vault.ready()) return { ok: false, why: 'no-vault' }
    const r = await pair(link, this.d.myName(), this.d.rules)
    if (!r.ok) return r
    this.d.forgetLink?.(raw.trim())
    const id = randomBytes(8).toString('hex')
    try {
      await this.d.vault.write(id, r.secret)
    } catch {
      return { ok: false, why: 'no-vault' }
    }
    this.macs = [...this.macs, { id, name: r.secret.name }]
    this.d.list.write(this.macs)
    this.attach(id, r.secret)
    this.emitViews()
    return { ok: true, id }
  }

  remove = async (id: string): Promise<'both' | 'here'> => {
    if (!this.macs.some((m) => m.id === id)) return 'here'
    const left = await this.leave(id)
    forgetPdf(id)
    this.conns.get(id)?.dispose()
    this.conns.delete(id)
    this.broken.delete(id)
    this.macs = this.macs.filter((m) => m.id !== id)
    this.d.list.write(this.macs)
    this.emitViews()
    await this.d.vault.remove(id)
    this.d.onWork?.(id)
    return left ? 'both' : 'here'
  }

  /** 상대의 기기 목록에서 이 맥을 지운다. 붙어 있지 않으면 잠깐만 기다려 본다 */
  private async leave(id: string): Promise<boolean> {
    const c = this.conns.get(id)
    if (!c) return false
    if (c.view().issue === 'revoked') return true
    c.retry()
    if (!(await c.online(LEAVE_MS))) return false
    const left = c.call('device.leave').then((r) => r === true, () => false)
    return Promise.race([left, new Promise<false>((r) => setTimeout(() => r(false), LEAVE_MS))])
  }

  retry = async (id: string): Promise<void> => {
    const c = this.conns.get(id)
    if (c) return c.retry()
    const m = this.macs.find((x) => x.id === id)
    if (m) await this.load(m)
    this.emitViews()
  }

  // ── 일 맡기기 ──

  setWork = async (id: string, on: boolean): Promise<void> => {
    this.macs = this.macs.map(({ work: _w, ...m }) => (m.id !== id ? { ...m, ...(_w ? { work: true as const } : {}) } : { ...m, ...(on ? { work: true as const } : {}) }))
    this.d.list.write(this.macs)
    this.emitViews()
  }

  /** 맡길 수 있는지 정하는 데 드는 것만. 주소와 토큰은 없다 */
  workMacs(): { id: string; name: string; online: boolean; gone: boolean; allowed: boolean; granted: boolean | undefined; projects: { id: string; name: string }[] }[] {
    return this.list().map((v) => ({
      id: v.id,
      name: v.name,
      online: v.state === 'online',
      gone: v.issue === 'revoked',
      allowed: v.work === true,
      // 붙어 있는데 알려 주지 않으면 모르는 옛 판이다
      granted: v.grants?.work ?? (v.state === 'online' ? false : undefined),
      projects: (this.conns.get(v.id)?.data().projects ?? []).filter((p) => !p.missing).map((p) => ({ id: p.id, name: p.name }))
    }))
  }

  /** 새 지시는 이 맥의 사용자가 켠 상대에게만. 묻기와 멈추기는 껐어도 된다 */
  async work(id: string, m: WorkMethod, a: unknown[]): Promise<WorkState | WorkState[] | true> {
    if (!WORK_METHODS.includes(m)) throw new Error('bad argument')
    if ((m === 'start' || m === 'send') && !this.macs.some((x) => x.id === id && x.work)) throw new Error('사용자가 이 맥의 AI가 그 맥에 일을 맡기는 것을 꺼 두었습니다')
    const r = await this.get(id).call(`work.${m}`, a)
    if (m === 'sync') return cleanWorks(r)
    if (m === 'stop' || m === 'close') return true
    const one = cleanWork(r)
    if (!one) throw new MacRefused('상대 맥의 답을 읽지 못했어요')
    return one
  }

  // ── 대화 ──

  page: MacsApi['page'] = (id, chat, before) => this.get(id).page(chat, before)

  slash = async (id: string, chat: string): Promise<SlashList | null> => cleanSlash(await this.get(id).call('chat.slash', [chat]).catch(() => null))

  send: MacsApi['send'] = async (id, chat, text, files, queue) => {
    if (text.length > MAX_TEXT || files.length > MAX_ATTACHMENTS || files.some((f) => f.data.length > (MAX_FILE_BYTES * 4) / 3 + 8)) return { ok: false, why: 'error', message: '글이나 파일이 너무 커요' }
    return this.get(id).send(chat, text, files, queue)
  }

  stop = async (id: string, chat: string): Promise<void> => void (await this.get(id).call('chat.stop', [chat]))
  close = async (id: string, chat: string): Promise<void> => void (await this.get(id).call('chat.close', [chat]))
  queue: MacsApi['queue'] = async (id, chat) => cleanQueue(await this.get(id).call('chat.queue', [chat]))
  queueRemove = async (id: string, chat: string, item: string): Promise<void> => void (await this.get(id).call('chat.queueRemove', [chat, item]))

  past = async (id: string): Promise<MacPast[]> => {
    const c = this.get(id)
    const [chats, orch] = await Promise.all([c.call('chats.list').catch(() => []), c.call('history.list').catch(() => [])])
    return [...cleanPast('chat', chats), ...cleanPast('orchestrator', orch)].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  open: MacsApi['open'] = async (id, kind, record) => {
    const r = (await this.get(id).call(kind === 'chat' ? 'chats.open' : 'history.open', [record])) as { info?: { id?: unknown }; chatId?: unknown } | null
    const chat = kind === 'chat' ? r?.info?.id : r?.chatId
    if (!isId(chat)) throw new Error('bad answer')
    return chat
  }

  newOptions = async (id: string): Promise<MacNewOptions> => {
    const c = this.get(id)
    const [projects, profiles, agents] = await Promise.all([c.call('projects.list'), c.call('profiles.list'), c.call('agents.list')])
    return cleanOptions(projects, profiles, agents)
  }

  create = async (id: string, req: MacNewChat): Promise<string> => {
    const r = (await this.get(id).call('chat.new', [{ projectId: req.projectId, kind: req.kind, agent: req.agent, profile: req.profile, useDefaultPrompt: true }])) as { id?: unknown } | null
    if (!isId(r?.id)) throw new Error('bad answer')
    return r.id
  }

  // ── 승인 ──

  respond: MacsApi['respond'] = async (id, perm, decision) => {
    const c = this.get(id)
    const p = c.perm(perm)
    if (!p) return 'done' // 그사이 다른 곳에서 처리했다
    // 상대가 거부할 것을 미리 알린다. 막는 것은 상대 맥이다
    if (decision === 'once' && p.held && !c.view().grants?.approve) throw new MacRefused('위험한 승인은 그 맥이나 폰에서 허용해 주세요', 'mac-approve')
    if (decision === 'once' && p.risky) {
      const key = `${id}:${perm}`
      if (this.asking.has(key)) return 'canceled'
      this.asking.add(key)
      try {
        if (!(await this.d.confirm(c.name, p.approval?.title ?? p.headline ?? p.tool))) return 'canceled'
      } finally {
        this.asking.delete(key)
      }
    }
    await c.call('perm.respond', [perm, decision]).catch((e) => {
      if (c.perm(perm)) throw e // 카드가 사라졌으면 그사이 다른 곳에서 처리한 것이다
    })
    return 'done'
  }

  // ── 그림·파일 ──

  image = async (id: string, url: string): Promise<string | null> => {
    const path = cleanPath(url)
    if (!path || path.startsWith('/api/file/')) return null
    const b = await this.get(id).fetch(path, MAX_IMAGE).catch(() => null)
    const mime = b && sniffImage(b.subarray(0, 16))
    return b && mime ? `data:${mime};base64,${b.toString('base64')}` : null
  }

  saveFile: MacsApi['saveFile'] = async (id, url, name) => {
    const path = cleanPath(url)
    const b = path ? await this.get(id).fetch(path, MAX_SAVE).catch(() => null) : null
    return !b ? 'failed' : (await this.d.save(name, b)) ? 'saved' : 'canceled'
  }

  // ── 파일 (읽기만) ──

  files: MacsApi['files'] = (id, project, path) => listDir(this.get(id), project, path)
  fileOpen: MacsApi['fileOpen'] = (id, project, path, big) => openFile(this.get(id), id, project, path, big, this.d.pdf)
  pdfPage: MacsApi['pdfPage'] = async (id, project, path, page) => {
    const c = this.get(id)
    // 받아 둔 PDF도 권한이 꺼지면 보이지 않는다
    if (!c.view().grants?.files) forgetPdf(id)
    return openPdfPage(c, id, project, path, page, this.d.pdf)
  }

  fileSave: MacsApi['fileSave'] = async (id, project, path, job) => {
    const c = this.get(id)
    if (this.jobs.has(job)) throw new Error('bad argument')
    this.jobs.set(job, false)
    const stop = () => this.jobs.get(job) !== false
    let to: SaveTarget | null = null
    try {
      const first = await head(c, project, path)
      to = await this.d.saveTo(path.split('/').pop()!)
      if (!to || stop()) return 'canceled'
      let done = 0
      let told = 0
      for await (const b of parts(c, [project, path], first, stop)) {
        await to.write(b)
        done += b.length
        if (Date.now() - told < 100 && done < first.size) continue
        told = Date.now()
        this.d.emit({ k: 'save', job, done, total: first.size })
      }
      if (stop()) return 'canceled'
      await to.done()
      to = null
      return 'saved'
    } finally {
      this.jobs.delete(job)
      await to?.undo()
    }
  }
  fileCancel = async (job: string): Promise<void> => void (this.jobs.has(job) && this.jobs.set(job, true))

  // ── 터미널 ──

  terms: MacsApi['terms'] = (id) => this.get(id).terms.list()
  termOpen: MacsApi['termOpen'] = (id, project, cols, rows) => this.get(id).terms.open(project, cols, rows)
  termShow: MacsApi['termShow'] = async (id, term) => this.get(id).terms.show(term)
  termHide: MacsApi['termHide'] = async (id, term) => this.conns.get(id)?.terms.hide(term)
  termWrite: MacsApi['termWrite'] = async (id, term, data) => this.conns.get(id)?.terms.write(term, data) ?? false
  termDrawn: MacsApi['termDrawn'] = async (id, term, n) => this.conns.get(id)?.terms.drawn(term, n)
  termSize: MacsApi['termSize'] = async (id, term, cols, rows) => this.conns.get(id)?.terms.size(term, cols, rows)
  termEnd: MacsApi['termEnd'] = (id, term) => this.get(id).terms.end(term)
}
