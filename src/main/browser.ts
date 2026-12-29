import { BrowserWindow, WebContentsView, dialog, shell, type DownloadItem, type WebContents } from 'electron'
import { renameSync, rmSync } from 'node:fs'
import { basename } from 'node:path'
import type { BrowserShortcut } from '@shared/shortcuts'
import type { Bounds, BrowserCommand, BrowserState, BrowserTab, OutsideBrowser } from '@shared/types'
import { mt } from './ui-lang'
import { formatSize } from '@shared/attachments'
import { MAX_DOWNLOAD_BYTES, downloadDir, downloadPath, quarantine } from './browser-files'
import { followIdentity, isEmptyPopup } from './browser-identity'
import { googleLoginBlocked, isSitePage, normalizeUrl, outsideUrl, popupUrlAllowed } from './browser-url'

/**
 * 내장 브라우저. 렌더러가 자리(placeholder)의 좌표를 보내면 그 위에 WebContentsView를 겹쳐 그린다.
 * nodeIntegration 끔, contextIsolation 켬, sandbox 켬, preload 없음.
 *
 * 탭: 사용자 탭 여러 개 + 에이전트(채팅·작업자)마다 자기 탭(팝업 포함 최대 4개).
 * - 보이는 탭 하나만 창에 붙인다. 떨어진 에이전트 탭은 agent-tab.ts가 포커스 에뮬레이션으로 그리기를 유지하므로
 *   패널 숨김·창 가림·최소화에서도 똑같이 조작된다 (창을 앞으로 내거나 포커스를 뺏지 않는다).
 * - 세션(쿠키·로그인)은 모든 탭이 같은 기본 세션을 공유한다.
 * - 에이전트 탭은 10분 동안 쓰지 않거나 그 대화가 닫히면 닫는다. 자리가 없어도 남의 탭을 넘겨받지 않는다.
 * - alert·confirm·나가기 확인은 네이티브 창 대신 여기서 받는다: 창에서 떨어진 뷰의 네이티브 창은 앱 전체를 멈춘다.
 */

interface Tab {
  id: string
  view: WebContentsView
  /** 닫힌 뷰는 view.webContents가 undefined가 되므로 따로 들고 있는다 */
  wc: WebContents
  owner?: { chatId: string; title: string }
  /** 이 탭(팝업)을 연 탭 */
  parent?: string
  /** 이 탭에서 마지막으로 본, 구글 로그인 과정이 아닌 페이지. 팝업은 연 탭의 것을 물려받는다 */
  site?: string
  /** 열지 못했거나 멈춘 주소. 오류 화면(data:)이 떠 있는 동안만 있다: 주소창에 남기고 새로고침이 이 주소를 다시 연다 */
  failed?: string
  lastUsed: number
  /** 저장 안 한 내용이 있어도 나가도 된다고 한 번 허락됨 */
  leaveOk?: boolean
  /** 사용자 탭의 이동을 나가기 확인 뒤 다시 하는 함수 */
  retry?: () => void
  /** 지금 떠 있는 대화상자를 닫는 신호 */
  dialog?: AbortController
  dialogs: number
  muted?: boolean
}

/** 에이전트 대화 하나의 상태 */
interface Chat {
  /** 지금 조작하는 탭 */
  current?: string
  held: boolean
  /** 다음 결과에 실어 보낼 알림 (대화상자·내려받기·닫힌 탭). 페이지가 정한 글이 섞여 있다 */
  notes: string[]
  /** 렌더러가 죽거나 멈춰 탭을 바꿨으면 마지막 주소 */
  lost?: string
  /** 다음 confirm이 이 글이면 확인을 누른다 */
  expect?: string
  downloads: number
  /** 아직 옮겨 가지 않은 새 탭 */
  fresh: string[]
}

/** 대화마다 탭 수, 에이전트 탭 전체 수 */
const TABS_PER_CHAT = 4
const MAX_AGENT_TABS = 24
const MAX_USER_TABS = 20
const IDLE_MS = 10 * 60_000
/** 패널이 한 번도 열리지 않았을 때 페이지 크기 */
const DEFAULT_BOUNDS: Bounds = { x: 0, y: 0, width: 1100, height: 800 }
const HOME = 'https://www.google.com'

/** 페이지에 초점이 있을 때 받는 단축키. 새로고침과 확대는 앱의 단축키를 같이 쓰고, 여기서는 페이지에 한다 */
export type BrowserKey = BrowserShortcut | 'reload' | 'zoomIn' | 'zoomOut' | 'zoomReset'

export interface BrowserHooks {
  /** 사용자 탭의 방문 기록·북마크 (browser-history.ts). 에이전트 탭의 방문은 보내지 않는다 */
  visit?(url: string, title: string): void
  retitle?(url: string, title: string): void
  isBookmarked?(url: string): boolean
  /** 구글 로그인이 막혔을 때 대신 열 브라우저 */
  outside?(): OutsideBrowser
  /** 누른 키가 내장 브라우저에서 동작하는 단축키인지 (main/shortcuts.ts) */
  shortcut?(i: Electron.Input): BrowserKey | null
}

/** 대화상자 글 비교용: 공백을 줄이고 500자까지 */
export const dialogText = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, 500)

export class BuiltinBrowser {
  private tabs = new Map<string, Tab>()
  private chats = new Map<string, Chat>()
  private active = ''
  private bounds: Bounds = DEFAULT_BOUNDS
  private attached = false
  private onTop: WebContentsView | null = null
  /** 사용자가 직접 자기 탭을 고르면 에이전트 동작이 화면을 바꾸지 않는다 */
  private userPinned = false
  private seq = 0
  private sweeper: NodeJS.Timeout
  private closing = false
  private taken = new Set<string>()
  private waiters = new Map<string, Set<() => void>>()
  private finding = ''

  constructor(
    private win: BrowserWindow,
    private hooks: BrowserHooks = {}
  ) {
    this.active = this.createTab().id
    this.sweeper = setInterval(() => this.sweep(), 30_000)
    const ses = this.webContents.session
    const onDownload = (_e: unknown, item: DownloadItem, wc: WebContents) => this.onDownload(item, wc)
    ses.on('will-download', onDownload)
    win.on('closed', () => {
      this.closing = true
      clearInterval(this.sweeper)
      ses.off('will-download', onDownload)
      for (const t of this.tabs.values()) if (!t.wc.isDestroyed()) t.wc.close()
      for (const id of [...this.chats.keys()]) this.setHeld(id, false)
    })
  }

  /** 첫 사용자 탭 */
  get webContents(): WebContents {
    return this.userTabs()[0].wc
  }

  private userTabs(): Tab[] {
    return [...this.tabs.values()].filter((t) => !t.owner)
  }

  private get shown(): Tab {
    return this.tabs.get(this.active) ?? this.userTabs()[0]
  }

  // ── 탭 만들기·닫기 ──

  private createTab(owner?: Tab['owner'], from?: { webContents: WebContents; webPreferences?: Electron.WebPreferences; parent: string }): Tab {
    const id = `${owner ? 'a' : 'u'}${++this.seq}`
    const view = new WebContentsView({
      ...(from ? { webContents: from.webContents } : {}),
      webPreferences: { ...from?.webPreferences, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, backgroundThrottling: false, focusOnNavigation: false }
    } as Electron.WebContentsViewConstructorOptions)
    const tab: Tab = { id, view, wc: view.webContents, owner, parent: from?.parent, site: from && this.tabs.get(from.parent)?.site, lastUsed: Date.now(), dialogs: 0 }
    this.tabs.set(id, tab)
    this.place(tab)
    followIdentity(tab.wc, !!from)
    this.wire(tab)
    return tab
  }

  private wire(tab: Tab): void {
    const { wc } = tab
    wc.setBackgroundThrottling(false)
    // 확대는 이 탭에만 (기본은 같은 사이트의 다른 탭까지 바뀌어 에이전트의 좌표가 달라진다)
    wc.setZoomMode('isolated')
    wc.setWindowOpenHandler((d) => {
      if (!popupUrlAllowed(d.url)) return { action: 'deny' }
      const chat = tab.owner && this.chat(tab.owner.chatId)
      if (chat && !this.roomForPopup(tab)) {
        this.note(chat, `새 탭을 열지 못함: 이 대화의 탭이 ${TABS_PER_CHAT}개로 가득 참 (browser_tabs로 닫으세요)`)
        return { action: 'deny' }
      }
      if (!chat && this.userTabs().length >= MAX_USER_TABS) return { action: 'deny' }
      return {
        action: 'allow',
        outlivesOpener: true, // 기본은 연 탭이 닫힐 때 함께 닫힌다
        // 진짜 새 탭: opener·POST 본문이 이어진다. 새 탭도 wire를 거쳐 같은 주소 검사·대화상자·내려받기 규칙을 받는다
        createWindow: (o) => {
          const opts = o as Electron.BrowserWindowConstructorOptions & { webContents: WebContents }
          const t = this.createTab(tab.owner, { webContents: opts.webContents, webPreferences: opts.webPreferences, parent: tab.id })
          if (chat) chat.fresh.push(t.id)
          if (d.disposition !== 'background-tab' && (!chat || chat.held) && this.active === tab.id) this.show(t.id, false)
          this.pushTabs()
          return t.wc
        }
      }
    })
    // 페이지가 일으키는 이동은 http/https/about만 허용한다. data:는 페이지가 출처 없는 문서를 띄우는 데 쓸 수 있어 막는다.
    // (아래 오류 화면은 메인 프로세스가 loadURL로 직접 여는 것이라 will-navigate를 거치지 않는다)
    wc.on('will-navigate', (e, url) => {
      if (!/^(https?|about):/i.test(url)) {
        e.preventDefault()
        if (/^mailto:/i.test(url)) shell.openExternal(url)
      }
    })
    const seen = (url: string) => isSitePage(url) && (tab.site = url)
    wc.on('did-navigate', (_e, url) => {
      if (!url.startsWith('data:')) tab.failed = undefined
      seen(url)
    })
    wc.on('did-navigate-in-page', (_e, url, main) => main && seen(url))
    const push = () => {
      if (this.active === tab.id) this.pushState()
      this.pushTabs()
    }
    for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading'] as const) {
      wc.on(ev as 'did-navigate', push)
    }
    if (!tab.owner) {
      wc.on('did-navigate', (_e, url, code) => code < 400 && this.hooks.visit?.(url, wc.getTitle()))
      wc.on('did-navigate-in-page', (_e, url, main) => main && this.hooks.visit?.(url, wc.getTitle()))
      wc.on('page-title-updated', (_e, title) => this.hooks.retitle?.(wc.getURL(), title))
      wc.on('found-in-page', (_e, r) => this.active === tab.id && this.send('browser:found', { active: r.activeMatchOrdinal, total: r.matches }))
    }
    wc.on('before-input-event', (e, i) => {
      const key = this.active === tab.id ? this.hooks.shortcut?.(i) : null
      if (key && this.shortcut(tab, key)) e.preventDefault()
    })
    wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
      if (isMain && code !== -3) this.errorPage(tab, '페이지를 열 수 없습니다', url, `${desc} (${code})`)
    })
    this.wireDialogs(tab)
    wc.on('render-process-gone', (_e, d) => {
      if (d.reason === 'clean-exit' || this.closing) return
      if (tab.owner) this.replaceLost(tab)
      else this.errorPage(tab, '페이지가 멈췄습니다', wc.getURL(), '새로고침하면 다시 엽니다')
    })
    wc.once('destroyed', () => this.gone(tab))
  }

  private errorPage(tab: Tab, title: string, url: string, detail: string): void {
    tab.failed = /^https?:/i.test(url) ? url : undefined
    const html = `<html><title>${escapeHtml(mt(title))}</title><body style="font-family:-apple-system;padding:24px;color:#ccc;background:#1e1e1e"><h3>${escapeHtml(mt(title))}</h3><p>${escapeHtml(url)}</p><p>${escapeHtml(mt(detail))}</p></body></html>`
    if (!tab.wc.isDestroyed()) tab.wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {})
  }

  /** 탭이 사라졌다 (우리가 닫았거나, 페이지가 window.close()를 불렀거나) */
  private gone(tab: Tab): void {
    if (this.closing || this.tabs.get(tab.id) !== tab) return
    this.tabs.delete(tab.id)
    tab.dialog?.abort()
    this.detach(tab.view)
    let next: string | undefined = tab.parent && this.tabs.has(tab.parent) ? tab.parent : undefined
    if (tab.owner) {
      const chat = this.chats.get(tab.owner.chatId)
      if (chat) {
        chat.fresh = chat.fresh.filter((x) => x !== tab.id)
        next ??= this.ownTabs(tab.owner.chatId).at(-1)?.id
        if (chat.current === tab.id) {
          chat.current = next
          if (next) this.note(chat, '보던 탭이 닫혀 원래 탭으로 돌아옴')
        }
      }
    } else if (!this.userTabs().length) this.createTab()
    if (this.active === tab.id) this.show(next ?? this.userTabs().at(-1)!.id, false)
    else this.pushTabs()
  }

  private close(tab: Tab): void {
    if (tab.wc.isDestroyed()) return this.gone(tab)
    // close()가 destroyed를 늦게 알릴 수 있어 목록에서 먼저 뺀다
    this.gone(tab)
    tab.wc.close()
  }

  /** 사용자가 탭을 닫는다. 에이전트 탭도 닫을 수 있다 (다음 호출에서 새로 연다) */
  closeTab(id: string): void {
    const t = this.tabs.get(id)
    if (!t) return
    if (t.owner && this.ownTabs(t.owner.chatId).length === 1) this.setHeld(t.owner.chatId, false)
    this.close(t)
  }

  /** 사용자 새 탭 */
  newTab(): void {
    if (this.userTabs().length >= MAX_USER_TABS) return
    const t = this.createTab()
    void t.wc.loadURL('about:blank').catch(() => {})
    this.show(t.id)
    this.send('browser:command', 'address' satisfies BrowserCommand)
  }

  // ── 에이전트 탭 ──

  private chat(id: string): Chat {
    let c = this.chats.get(id)
    if (!c) this.chats.set(id, (c = { held: false, notes: [], downloads: 0, fresh: [] }))
    return c
  }

  private ownTabs(chatId: string): Tab[] {
    return [...this.tabs.values()].filter((t) => t.owner?.chatId === chatId)
  }

  private note(c: Chat, s: string): void {
    c.notes.push(s.slice(0, 900))
    if (c.notes.length > 20) c.notes.splice(0, c.notes.length - 20)
  }

  /** 팝업 자리: 대화의 탭이 가득 차면 지금 탭도 그 탭을 연 탭도 첫 탭도 아닌 가장 오래된 팝업을 닫는다. 남의 탭은 건드리지 않는다 */
  private roomForPopup(from: Tab): boolean {
    const own = this.ownTabs(from.owner!.chatId)
    const cur = this.chat(from.owner!.chatId).current
    if (own.length >= TABS_PER_CHAT) {
      const old = own.filter((t) => t.parent && ![from.id, from.parent, cur].includes(t.id)).sort((a, b) => a.lastUsed - b.lastUsed)[0]
      if (!old) return false
      for (const t of own) if (t.parent === old.id) t.parent = old.parent // 뒤로 가면 그 위의 탭으로
      this.close(old)
    }
    return this.agentTabCount() < MAX_AGENT_TABS
  }

  private agentTabCount(): number {
    return [...this.tabs.values()].filter((t) => t.owner).length
  }

  /**
   * 에이전트가 쓸 탭 (대화마다 하나에서 시작). 자리가 없으면 오래 쓰지 않은 탭만 정리해 보고, 그래도 없으면 오류로 알린다.
   * 새 탭은 빈 페이지에서 시작한다 (사용자 탭의 페이지를 몰래 다시 불러오지 않는다).
   */
  async agentTab(actor: { id: string; title: string }): Promise<Tab> {
    const c = this.chat(actor.id)
    let t = this.currentOf(actor.id)
    if (!t) {
      if (this.agentTabCount() >= MAX_AGENT_TABS) this.sweep()
      if (this.agentTabCount() >= MAX_AGENT_TABS) throw new Error(`브라우저 탭이 가득 찼습니다 (에이전트 탭 ${MAX_AGENT_TABS}개). 다른 작업이 끝난 뒤 다시 시도하거나 사용자에게 알리세요`)
      t = this.createTab({ chatId: actor.id, title: actor.title })
      c.current = t.id
      await t.wc.loadURL('about:blank').catch(() => {}) // 빈 문서라도 있어야 CDP 명령이 답한다
    }
    t.lastUsed = Date.now()
    this.follow(t)
    return t
  }

  /** 따라가기: 보이는 탭이 (고정하지 않은) 사용자 탭이거나, 보이는 에이전트 탭이 3초 넘게 조용하면 이 탭을 보여 준다 */
  private follow(t: Tab): void {
    const cur = this.shown
    if (cur.id === t.id) return this.pushTabs()
    const heldShown = !!cur.owner && this.chat(cur.owner.chatId).held
    const same = cur.owner && cur.owner.chatId === t.owner?.chatId
    if (!heldShown && (same || (cur.owner ? Date.now() - cur.lastUsed > 3000 : !this.userPinned))) this.show(t.id, false)
    else this.pushTabs()
  }

  /** 대화가 지금 조작하는 탭 (닫혔으면 없음) */
  currentOf(chatId: string): Tab | undefined {
    const id = this.chats.get(chatId)?.current
    return id ? this.tabs.get(id) : undefined
  }

  /** 대화가 닫혔다: 그 대화의 탭만 닫는다 */
  release(chatId: string): void {
    this.setHeld(chatId, false)
    this.chats.delete(chatId)
    for (const t of this.ownTabs(chatId)) this.close(t)
  }

  /** 렌더러가 죽거나 답하지 않는 탭을 새 탭으로 바꾼다 */
  replaceLost(tab: Tab): void {
    if (!tab.owner || this.tabs.get(tab.id) !== tab) return
    const c = this.chat(tab.owner.chatId)
    const url = tab.wc.isDestroyed() ? '' : tab.wc.getURL()
    const wasShown = this.active === tab.id
    const wasCurrent = c.current === tab.id
    const kill = !tab.wc.isDestroyed() && !tab.wc.isCrashed()
    const t = this.createTab(tab.owner)
    void t.wc.loadURL('about:blank').catch(() => {})
    if (wasCurrent) {
      c.current = t.id
      c.lost = url || '(알 수 없음)'
    }
    if (wasShown) this.show(t.id, false)
    if (kill) tab.wc.forcefullyCrashRenderer()
    this.close(tab)
  }

  /** 탭을 잃은 적이 있으면 마지막 주소를 한 번 돌려준다 */
  takeLost(chatId: string): string | null {
    const c = this.chats.get(chatId)
    const u = c?.lost
    if (c) c.lost = undefined
    return u ?? null
  }

  /** 동작이 새 탭을 열었으면 그 탭으로 옮긴다 */
  followPopup(chatId: string): string | null {
    const c = this.chat(chatId)
    const id = c.fresh.filter((x) => this.tabs.has(x)).at(-1)
    c.fresh = []
    if (!id) return null
    return this.selectAgentTab(chatId, id) ? `새 탭이 열려 그 탭으로 옮김: ${this.tabs.get(id)!.wc.getURL().slice(0, 2000) || '빈 탭'}. 원래 탭은 browser_back이나 browser_tabs로` : null
  }

  agentTabs(chatId: string): { id: string; title: string; url: string; current: boolean }[] {
    const cur = this.chats.get(chatId)?.current
    return this.ownTabs(chatId).map((t) => ({ id: t.id, title: t.wc.getTitle(), url: t.wc.getURL(), current: t.id === cur }))
  }

  selectAgentTab(chatId: string, id: string): boolean {
    const t = this.tabs.get(id)
    if (t?.owner?.chatId !== chatId) return false
    this.chat(chatId).current = id
    t.lastUsed = Date.now()
    this.follow(t)
    return true
  }

  closeAgentTab(chatId: string, id: string): boolean {
    const t = this.tabs.get(id)
    if (t?.owner?.chatId !== chatId) return false
    this.close(t)
    return true
  }

  /** 뒤로. 기록이 없는 팝업이면 닫고 연 탭으로 돌아간다 */
  agentBack(chatId: string): void {
    const t = this.currentOf(chatId)
    if (!t) return
    if (t.wc.navigationHistory.canGoBack()) t.wc.navigationHistory.goBack()
    else if (t.parent && this.tabs.has(t.parent)) this.close(t)
  }

  setLeaveOk(chatId: string, ok: boolean): void {
    const t = this.currentOf(chatId)
    if (t) t.leaveOk = ok
  }

  expectDialog(chatId: string, message: string | null): void {
    this.chat(chatId).expect = message === null ? undefined : dialogText(message)
  }

  /** 쌓인 알림. 받는 중인 파일이 있으면 잠깐 기다린다 */
  async takeNotes(chatId: string, waitMs = 4000): Promise<string[]> {
    const until = Date.now() + waitMs
    while ((this.chats.get(chatId)?.downloads ?? 0) > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 50))
    return this.chats.get(chatId)?.notes.splice(0) ?? []
  }

  // ── 넘겨받기 ──

  isHeld(chatId: string): boolean {
    return this.chats.get(chatId)?.held === true
  }

  /** 사용자가 이 탭의 대화를 넘겨받거나 돌려준다. 넘겨받은 동안 그 대화의 브라우저 도구는 멈춘다 */
  hold(tabId: string, on: boolean): void {
    const t = this.tabs.get(tabId)
    if (t?.owner) this.setHeld(t.owner.chatId, on)
  }

  private setHeld(chatId: string, on: boolean): void {
    const c = this.chats.get(chatId)
    if (!c || c.held === on) return
    c.held = on
    c.expect = undefined
    if (!on) {
      // 사용자가 마지막으로 보던 그 대화의 탭에서 이어 간다
      if (this.shown.owner?.chatId === chatId) c.current = this.active
      c.fresh = []
      for (const t of this.ownTabs(chatId)) t.lastUsed = Date.now()
      for (const w of this.waiters.get(chatId) ?? []) w()
    }
    this.pushState()
    this.pushTabs()
  }

  /** 돌려줄 때까지 기다린다. 시간이 지나면 false */
  waitReleased(chatId: string, ms: number): Promise<boolean> {
    if (!this.isHeld(chatId)) return Promise.resolve(true)
    return new Promise((res) => {
      const set = this.waiters.get(chatId) ?? new Set()
      this.waiters.set(chatId, set)
      const end = (ok: boolean) => {
        clearTimeout(timer)
        set.delete(done)
        res(ok)
      }
      const done = () => end(true)
      const timer = setTimeout(() => end(false), ms)
      set.add(done)
    })
  }

  /** 에이전트가 혼자 쓰는 탭인가 (사용자 탭이거나 넘겨받았으면 아니다) */
  private byAgent(tab: Tab): Chat | null {
    const c = tab.owner && this.chats.get(tab.owner.chatId)
    return c && !c.held ? c : null
  }

  // ── 대화상자 ──

  private wireDialogs(tab: Tab): void {
    const wc = tab.wc as unknown as NodeJS.EventEmitter
    // Electron 내부 이벤트. 이름이 바뀌면 원래 동작(네이티브 창)으로 남고 tests/e2e/browser-builtin.ts가 잡는다
    if (wc.listenerCount('-run-dialog') > 0) {
      wc.removeAllListeners('-run-dialog')
      wc.on('-run-dialog', (info: { dialogType: string; messageText: string }, done: (ok: boolean, text: string) => void) => {
        void this.runDialog(tab, info.dialogType, String(info.messageText ?? '')).then((ok) => done(ok, ''), () => done(false, ''))
      })
      wc.on('-cancel-dialogs', () => tab.dialog?.abort())
    }
    tab.wc.on('will-prevent-unload', (e) => {
      if (tab.leaveOk) {
        tab.leaveOk = false
        return e.preventDefault()
      }
      const c = this.byAgent(tab)
      if (c) return this.note(c, '페이지가 나가기를 막아 그대로 머무름 (저장하지 않은 내용이 있을 수 있음). 버리고 나가려면 browser_navigate에 leave: true를 넣으세요')
      const retry = tab.retry
      void this.ask(tab, { message: mt('이 페이지에서 나갈까요?'), detail: mt(retry ? '저장하지 않은 내용이 사라질 수 있어요.' : '저장하지 않은 내용이 사라질 수 있어요. 나가기를 고른 뒤 링크를 다시 눌러 주세요.'), buttons: [mt('나가기'), mt('머무르기')] }).then((r) => {
        if (r !== 0 || tab.wc.isDestroyed()) return
        tab.leaveOk = true
        retry?.()
      })
    })
  }

  /** alert은 닫고, confirm은 기본으로 취소한다. 에이전트가 미리 적은 글과 똑같은 confirm만 한 번 확인을 누른다 */
  private async runDialog(tab: Tab, type: string, message: string): Promise<boolean> {
    const c = this.byAgent(tab)
    if (!c) {
      if (tab.muted) return false
      const n = ++tab.dialogs
      const r = await this.ask(tab, { message: message.slice(0, 1000), detail: hostOf(tab.wc.getURL()), buttons: type === 'confirm' ? [mt('확인'), mt('취소')] : [mt('확인')], checkboxLabel: n > 2 ? mt('이 탭의 대화상자를 더 보지 않기') : undefined })
      return r === 0
    }
    const text = dialogText(message)
    if (++tab.dialogs % 20 === 0) await new Promise((r) => setTimeout(r, 500)) // 끝없이 띄우는 페이지가 메인 프로세스를 붙잡지 않게
    if (type !== 'confirm') {
      this.note(c, `알림창: ${JSON.stringify(text)} → 닫음`)
      return true
    }
    const ok = c.expect !== undefined && c.expect === text
    c.expect = undefined
    this.note(c, ok ? `확인창: ${JSON.stringify(text)} → 확인을 누름` : `확인창: ${JSON.stringify(text)} → 취소함. 확인을 누르려면 같은 버튼을 accept_dialog에 이 글을 그대로 넣어 다시 누르세요`)
    return ok
  }

  /** 사용자 탭의 대화상자: IDE 창에 붙는 시트로 띄운다. 페이지가 사라지면 -1 */
  private async ask(tab: Tab, o: { message: string; detail: string; buttons: string[]; checkboxLabel?: string }): Promise<number> {
    if (this.win.isDestroyed()) return -1
    const ac = (tab.dialog = new AbortController())
    try {
      const r = await dialog.showMessageBox(this.win, { type: 'question', ...o, defaultId: 0, cancelId: o.buttons.length - 1, signal: ac.signal })
      if (r.checkboxChecked) tab.muted = true
      return ac.signal.aborted ? -1 : r.response
    } finally {
      if (tab.dialog === ac) tab.dialog = undefined
    }
  }

  // ── 내려받기 ──

  private onDownload(item: DownloadItem, wc: WebContents): void {
    const tab = [...this.tabs.values()].find((t) => t.wc === wc)
    if (!tab) return
    // 내려받기만 하고 비어 있는 새 탭은 닫는다
    const closeEmpty = () => tab.parent && !tab.wc.isDestroyed() && isEmptyPopup(tab.wc) && this.close(tab)
    const c = this.byAgent(tab)
    if (!c) {
      // 사용자: 저장 위치를 묻는 기본 창을 그대로 쓰고, 끝나면 격리 속성만 붙인다
      item.once('done', (_e, state) => {
        if (state === 'completed' && item.getSavePath()) void quarantine(item.getSavePath()).catch((e) => console.error('[browser]', (e as Error).message))
      })
      closeEmpty()
      return
    }
    const site = hostOf(item.getURL())
    let path: string
    try {
      if (c.downloads >= 5) throw new Error('한 번에 5개까지만 받습니다')
      path = downloadPath(item.getFilename(), downloadDir(), this.taken)
    } catch (e) {
      item.cancel()
      this.note(c, `내려받지 않음: ${(e as Error).message}`)
      closeEmpty()
      return
    }
    const part = path + '.part'
    const name = basename(path)
    this.taken.add(path)
    c.downloads++
    item.setSavePath(part)
    let tooBig = false
    const check = () => {
      if (Math.max(item.getTotalBytes(), item.getReceivedBytes()) > MAX_DOWNLOAD_BYTES) {
        tooBig = true
        item.cancel()
      }
    }
    item.on('updated', check)
    const slow = setTimeout(() => this.note(c, `내려받는 중: ${name} (${site}). 끝나면 다음 결과에 알림`), 3500)
    item.once('done', (_e, state) => {
      void (async () => {
        try {
          if (state !== 'completed') throw new Error(tooBig ? `파일이 너무 큽니다 (최대 ${formatSize(MAX_DOWNLOAD_BYTES)})` : state === 'cancelled' ? '취소됨' : '연결이 끊김')
          await quarantine(part)
          renameSync(part, path)
          this.note(c, `내려받음: ${name} (${formatSize(item.getReceivedBytes())}, ${site}) → ${path}`)
        } catch (e) {
          rmSync(part, { force: true })
          this.note(c, `내려받기 실패: ${name} (${(e as Error).message})`)
        } finally {
          clearTimeout(slow)
          this.taken.delete(path)
          c.downloads--
        }
      })()
    })
    check()
    closeEmpty()
  }

  // ── 보이기 ──

  /** 탭을 보여 준다 */
  show(id: string, byUser = true): void {
    const t = this.tabs.get(id)
    if (!t) return
    if (byUser) this.userPinned = !t.owner
    if (this.active !== id) this.stopFind()
    this.active = id
    if (this.attached) this.attach()
    this.pushState()
    this.pushTabs()
  }

  /** 보이는 탭 하나만 창에 붙인다 */
  private attach(): void {
    const view = this.shown.view
    if (this.onTop === view) return
    const old = this.onTop
    this.place(this.shown)
    this.win.contentView.addChildView(view)
    this.onTop = view
    if (old) this.win.contentView.removeChildView(old)
  }

  private detach(view: WebContentsView | null): void {
    if (!view || this.onTop !== view) return
    this.onTop = null
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(view)
  }

  /**
   * 오래 쓰지 않은 에이전트 탭을 닫는다 (보이는 탭과 넘겨받은 탭은 남긴다).
   * 떨어진 탭의 그리기만 멈추는 방법은 쓰지 않는다: 다시 켰을 때 입력이 답하지 않는다 (Electron 45에서 확인).
   */
  private sweep(): void {
    for (const t of [...this.tabs.values()]) {
      if (!t.owner || this.chat(t.owner.chatId).held || (this.attached && t.id === this.active)) continue
      if (Date.now() - t.lastUsed > IDLE_MS) this.close(t)
    }
  }

  private place(t: Tab): void {
    const b = this.bounds
    t.view.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) })
  }

  setBounds(b: Bounds | null): void {
    if (!b || b.width < 10 || b.height < 10) {
      this.attached = false
      this.detach(this.onTop)
      return
    }
    this.bounds = b
    for (const t of this.tabs.values()) this.place(t)
    if (this.attached) return
    this.attached = true
    this.attach()
    const first = this.userTabs()[0]
    if (!first.wc.getURL()) first.wc.loadURL(HOME).catch(() => {})
  }

  /** 패널의 정지 그림: 지금 보이는 탭을 JPEG로 찍는다. 패널이 화면에 붙어 있지 않으면 null (뷰가 그려지지 않는다) */
  async captureShown(maxSide: number, quality: number): Promise<{ jpeg: Buffer; w: number; h: number } | null> {
    const wc = this.shown.wc
    if (!this.attached || wc.isDestroyed()) return null
    const img = await wc.capturePage()
    if (img.isEmpty()) return null
    const { width, height } = img.getSize()
    const k = Math.min(1, maxSide / Math.max(width, height))
    const out = k < 1 ? img.resize({ width: Math.max(1, Math.round(width * k)), quality: 'good' }) : img
    const sz = out.getSize()
    return { jpeg: out.toJPEG(quality), w: sz.width, h: sz.height }
  }

  // ── 사용자 조작 (보이는 탭) ──

  /** 나가기 확인에서 "나가기"를 고르면 같은 동작을 다시 한다 */
  private act(fn: (wc: WebContents) => void): void {
    const t = this.shown
    const go = () => !t.wc.isDestroyed() && fn(t.wc)
    t.retry = go
    setTimeout(() => t.retry === go && (t.retry = undefined), 3000)
    go()
  }
  navigate(input: string): void {
    const url = normalizeUrl(input)
    this.act((wc) => void wc.loadURL(url).catch(() => {}))
  }
  back(): void {
    const t = this.shown
    if (!t.wc.navigationHistory.canGoBack() && t.parent && this.tabs.has(t.parent)) return this.show(t.parent)
    this.act((wc) => wc.navigationHistory.canGoBack() && wc.navigationHistory.goBack())
  }
  forward(): void {
    this.act((wc) => wc.navigationHistory.canGoForward() && wc.navigationHistory.goForward())
  }
  reload(): void {
    const failed = this.shown.failed
    this.act((wc) => (failed ? void wc.loadURL(failed).catch(() => {}) : wc.reload()))
  }
  stop(): void {
    this.shown.wc.stop()
  }

  /** 확대: 사용자 탭만 (에이전트 탭은 좌표가 달라져 바꾸지 않는다). 0이면 100% */
  zoom(step: number): void {
    const t = this.shown
    if (t.owner) return
    t.wc.setZoomFactor(step === 0 ? 1 : Math.min(3, Math.max(0.5, Math.round((t.wc.getZoomFactor() + step) * 10) / 10)))
    this.pushState()
  }

  find(text: string, forward = true): void {
    const t = this.shown
    if (t.owner) return
    if (!text) return this.stopFind()
    t.wc.findInPage(text, { forward, findNext: this.finding !== text })
    this.finding = text
  }
  stopFind(): void {
    if (!this.finding) return
    this.finding = ''
    for (const t of this.userTabs()) if (!t.wc.isDestroyed()) t.wc.stopFindInPage('clearSelection')
  }

  private shortcut(tab: Tab, key: BrowserKey): boolean {
    if (key === 'browserAddress' || (key === 'browserFind' && !tab.owner)) {
      this.win.webContents.focus()
      this.send('browser:command', (key === 'browserFind' ? 'find' : 'address') satisfies BrowserCommand)
    } else if (key === 'reload') this.reload()
    else if (key === 'browserBack') this.back()
    else if (key === 'browserForward') this.forward()
    else if (key === 'browserNewTab') this.newTab()
    else if (!tab.owner && key === 'zoomIn') this.zoom(0.1)
    else if (!tab.owner && key === 'zoomOut') this.zoom(-0.1)
    else if (!tab.owner && key === 'zoomReset') this.zoom(0)
    else return false
    return true
  }

  /** 보이는 사용자 탭의 주소와 제목 (북마크용). 에이전트 탭이면 null */
  userPage(): { url: string; title: string } | null {
    const t = this.shown
    return t.owner ? null : { url: t.wc.getURL(), title: t.wc.getTitle() }
  }

  /** 보이는 탭이 구글의 로그인 거부 화면이면, 앱 밖 브라우저에서 대신 열 주소. 아니면 null */
  outsidePage(): string | null {
    const t = this.shown
    const url = t.wc.isDestroyed() ? '' : t.wc.getURL()
    return googleLoginBlocked(url) ? outsideUrl(url, t.site) : null
  }

  // ── 화면에 알리기 ──

  private send(channel: string, data: unknown): void {
    if (!this.closing && !this.win.isDestroyed()) this.win.webContents.send(channel, data)
  }

  pushState(): void {
    const t = this.shown
    if (this.closing || !t || t.wc.isDestroyed()) return
    const raw = t.wc.getURL()
    const url = /^(data:|about:blank)/.test(raw) ? (t.failed ?? '') : raw
    this.send('browser:state', {
      url,
      title: t.wc.getTitle(),
      canGoBack: t.wc.navigationHistory.canGoBack() || !!(t.parent && this.tabs.has(t.parent)),
      canGoForward: t.wc.navigationHistory.canGoForward(),
      loading: t.wc.isLoading(),
      tabId: t.id,
      ...(t.owner ? { owner: t.owner.title, held: this.isHeld(t.owner.chatId) } : {}),
      zoom: t.owner ? 1 : Math.round(t.wc.getZoomFactor() * 100) / 100,
      ...(t.failed ? { failed: true as const } : {}),
      bookmarked: !t.owner && !!url && !!this.hooks.isBookmarked?.(url),
      ...(googleLoginBlocked(url) ? { loginBlocked: this.hooks.outside?.() ?? 'default' } : {})
    } satisfies BrowserState)
  }

  private pushTabs(): void {
    const list: BrowserTab[] = [...this.tabs.values()]
      .filter((t) => !t.wc.isDestroyed())
      .map((t) => {
        const url = t.wc.getURL()
        return {
          id: t.id,
          title: /^(data:|about:blank|$)/.test(url) && !t.failed ? '' : t.wc.getTitle() || url,
          owner: t.owner?.title,
          active: t.id === this.active,
          ...(t.owner && this.isHeld(t.owner.chatId) ? { held: true } : {})
        }
      })
    this.send('browser:tabs', list)
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url.slice(0, 40)
  } catch {
    return url.slice(0, 40)
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}
