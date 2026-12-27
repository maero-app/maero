import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DATA_DIR, ensureDir } from './paths'
import { historyUrl } from './browser-url'
import type { BrowserBookmark, BrowserLibrary, BrowserSuggestion, BrowserVisit } from '@shared/types'

/**
 * 내장 브라우저의 방문 기록과 북마크. 사용자 탭 전용이다.
 * - 에이전트 탭의 방문은 browser.ts가 여기로 보내지 않고, 이 내용을 돌려주는 에이전트 도구도 없다.
 * - 파일은 데이터 폴더에 0600으로, 내용은 맥 키체인 열쇠(Electron safeStorage)로 암호화해 둔다. 암호화를 쓸 수 없으면 저장하지 않고 메모리에만 둔다.
 *   같은 사용자로 도는 에이전트가 셸로 파일을 읽어도 내용을 볼 수 없고, permission-policy.ts의 보호 경로이기도 하다.
 * - 폰(remote/)이나 외부로 보내는 길이 없다. 주소는 historyUrl로 사용자 정보·토큰을 뺀 것만 남긴다.
 */
export const HISTORY_FILE = join(DATA_DIR, 'browser-history.json')
export const BOOKMARKS_FILE = join(DATA_DIR, 'browser-bookmarks.json')
export const LIBRARY_FILES = [HISTORY_FILE, BOOKMARKS_FILE]
export const HISTORY_DAYS = [7, 30, 90] as const
const MAX_VISITS = 5000
const MAX_BOOKMARKS = 1000
const DAY = 24 * 60 * 60_000

export interface Codec {
  available(): boolean
  encrypt(s: string): Buffer
  decrypt(b: Buffer): string
}

export class BrowserLibraryStore {
  private visits: BrowserVisit[] = []
  private marks: BrowserBookmark[] = []
  private on = true
  private days: number = 30
  private loaded = false
  private seq = 0
  private timer: NodeJS.Timeout | null = null
  /** 있던 파일을 풀지 못했다: 덮어쓰지 않는다 (키체인이 잠겨 있을 수 있음) */
  private locked = new Set<string>()

  constructor(
    private codec: Codec,
    private onChange: () => void = () => {},
    private files = { history: HISTORY_FILE, bookmarks: BOOKMARKS_FILE },
    private now: () => number = Date.now
  ) {}

  private load(): void {
    if (this.loaded) return
    this.loaded = true
    const h = this.read(this.files.history)
    if (h) {
      this.on = h.on !== false
      if ((HISTORY_DAYS as readonly number[]).includes(h.days)) this.days = h.days
      if (Array.isArray(h.visits)) this.visits = h.visits.filter((v: any) => v && typeof v.url === 'string' && historyUrl(v.url) === v.url && typeof v.ts === 'number').map((v: any) => ({ id: String(v.id), url: v.url, title: String(v.title ?? '').slice(0, 200), ts: v.ts, count: Number(v.count) || 1 }))
    }
    const b = this.read(this.files.bookmarks)
    if (Array.isArray(b?.items)) this.marks = b.items.filter((m: any) => m && typeof m.url === 'string' && historyUrl(m.url) === m.url).map((m: any) => ({ id: String(m.id), url: m.url, title: String(m.title ?? '').slice(0, 200), createdAt: Number(m.createdAt) || 0 }))
    this.prune()
  }

  private read(file: string): any {
    if (!existsSync(file)) return null
    try {
      if (!this.codec.available()) throw new Error('암호화 사용 불가')
      return JSON.parse(this.codec.decrypt(readFileSync(file)))
    } catch {
      this.locked.add(file)
      return null
    }
  }

  private write(file: string, data: unknown): void {
    if (this.locked.has(file) || !this.codec.available()) return
    ensureDir(dirname(file))
    const tmp = file + '.tmp'
    writeFileSync(tmp, this.codec.encrypt(JSON.stringify(data)), { mode: 0o600 })
    chmodSync(tmp, 0o600)
    renameSync(tmp, file)
  }

  /** 보관 기간이 지난 것과 개수 상한을 넘는 것을 버린다 */
  private prune(): void {
    const from = this.now() - this.days * DAY
    this.visits = this.visits.filter((v) => v.ts >= from).sort((a, b) => b.ts - a.ts).slice(0, MAX_VISITS)
  }

  private saveHistory(soon = false): void {
    if (soon) {
      this.timer ??= setTimeout(() => this.flush(), 1500)
      this.timer.unref?.()
      return
    }
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.prune()
    this.write(this.files.history, { on: this.on, days: this.days, visits: this.visits })
  }

  /** 미뤄 둔 저장을 마친다 (앱 종료 시) */
  flush(): void {
    if (this.timer) this.saveHistory()
  }

  /** 사용자 탭이 쪽을 열었다 */
  visit(raw: string, title: string): void {
    this.load()
    const url = this.on ? historyUrl(raw) : null
    if (!url) return
    const old = this.visits.find((v) => v.url === url)
    if (old) {
      old.ts = this.now()
      old.count++
      if (title) old.title = title.slice(0, 200)
      this.visits = [old, ...this.visits.filter((v) => v !== old)]
    } else this.visits.unshift({ id: `h${this.now().toString(36)}${++this.seq}`, url, title: title.slice(0, 200), ts: this.now(), count: 1 })
    this.saveHistory(true)
    this.onChange()
  }

  /** 제목은 이동 뒤에 정해진다 */
  retitle(raw: string, title: string): void {
    this.load()
    const url = title ? historyUrl(raw) : null
    const v = url && this.visits.find((x) => x.url === url)
    if (!v || v.title === title) return
    v.title = title.slice(0, 200)
    this.saveHistory(true)
  }

  get(query = ''): BrowserLibrary {
    this.load()
    this.prune()
    const hit = matcher(query)
    return { on: this.on, days: this.days, saved: this.codec.available() && !this.locked.size, visits: this.visits.filter(hit).slice(0, 300), bookmarks: this.marks.filter(hit) }
  }

  configure(p: { on?: unknown; days?: unknown }): void {
    this.load()
    if (typeof p.on === 'boolean') this.on = p.on
    if ((HISTORY_DAYS as readonly unknown[]).includes(p.days)) this.days = p.days as number
    this.saveHistory()
    this.onChange()
  }

  removeVisit(id: string): void {
    this.load()
    this.visits = this.visits.filter((v) => v.id !== id)
    this.saveHistory()
    this.onChange()
  }

  clearVisits(): void {
    this.load()
    this.visits = []
    this.locked.delete(this.files.history) // 전체 지우기는 풀지 못한 옛 파일도 덮어쓴다
    this.saveHistory()
    this.onChange()
  }

  isBookmarked(raw: string): boolean {
    this.load()
    const url = historyUrl(raw)
    return !!url && this.marks.some((m) => m.url === url)
  }

  /** 북마크를 넣거나 뺀다 */
  toggleBookmark(raw: string, title: string): void {
    this.load()
    const url = historyUrl(raw)
    if (!url) return
    const had = this.marks.some((m) => m.url === url)
    if (had) this.marks = this.marks.filter((m) => m.url !== url)
    else if (this.marks.length < MAX_BOOKMARKS) this.marks.unshift({ id: `b${this.now().toString(36)}${++this.seq}`, url, title: title.slice(0, 200), createdAt: this.now() })
    this.saveMarks()
  }

  removeBookmark(id: string): void {
    this.load()
    this.marks = this.marks.filter((m) => m.id !== id)
    this.saveMarks()
  }

  private saveMarks(): void {
    this.write(this.files.bookmarks, { items: this.marks })
    this.onChange()
  }

  /** 주소창 자동 완성: 북마크 먼저, 그다음 자주·최근에 본 쪽 */
  suggest(query: string, limit = 6): BrowserSuggestion[] {
    this.load()
    if (!query.trim()) return []
    const hit = matcher(query)
    const out = new Map<string, BrowserSuggestion>()
    for (const m of this.marks.filter(hit)) out.set(m.url, { url: m.url, title: m.title, kind: 'bookmark' })
    for (const v of this.visits.filter(hit).sort((a, b) => b.count - a.count || b.ts - a.ts)) if (!out.has(v.url)) out.set(v.url, { url: v.url, title: v.title, kind: 'history' })
    return [...out.values()].slice(0, limit)
  }
}

/** 띄어 쓴 낱말이 주소나 제목에 모두 들어 있는가 */
function matcher(query: string): (x: { url: string; title: string }) => boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return (x) => {
    const s = `${x.url.replace(/^https?:\/\/(www\.)?/, '')} ${x.title}`.toLowerCase()
    return words.every((w) => s.includes(w))
  }
}
