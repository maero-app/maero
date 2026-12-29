import type { DoneEvent } from '../done-notify'

/**
 * 완료·질문 알림을 폰으로 보내는 줄. 무엇을 알릴지는 done-notify.ts가 정하고, 여기서는 설정·보는 중·묶기만 본다.
 *
 * - 짧은 시간에 여러 번 바뀌면 묶는다: 첫 변화 뒤 windowMs를 기다렸다 한 번에 내보내고, 직전 내보내기로부터 gapMs 안이면 그만큼 미룬다.
 *   같은 세션은 마지막 상태 하나만 남는다. 시작 알림은 같은 세션에 startCooldownMs마다 한 번만.
 * - 알림 문구에는 세션 제목·상태·결과 첫 줄 요약(짧게, 토큰처럼 보이는 값은 가림)만 넣는다. 본문은 인증된 /api/push/pending으로만 나가고
 *   푸시 서비스에는 종류 코드만 간다 (push.ts).
 */

export type SessState = 'start' | 'done' | 'error' | 'ask'

export interface SessNote {
  /** 폰 앱이 여는 세션 id (ChatInfo.id) */
  chatId: string
  /** 그 대화의 기록 id. chatId가 바뀌었거나 닫혔을 때 이것으로 다시 연다 (작업자는 지휘자의 기록) */
  thread?: string
  title: string
  state: SessState
  /** 완료·오류일 때 결과 첫 줄 요약, 질문이면 그 물음 */
  summary?: string
  /** 작업자 세션의 알림 (설정이 따로다) */
  worker?: true
  /** 끝난 작업이 지휘자에게 전달되지 못했다 */
  stuck?: true
  at: number
}

export interface SessPrefs {
  sessionStart: boolean
  /** 채팅·오케스트레이션 완료와 질문 */
  sessionDone: boolean
  /** 작업자가 끝날 때마다 */
  workerDone: boolean
  /** 작업자 실패·확인할 완료 */
  worker: boolean
}

/** 켜 둔 종류인가 */
export function wanted(n: Pick<SessNote, 'state' | 'worker' | 'stuck'>, p: SessPrefs): boolean {
  if (n.state === 'start') return p.sessionStart
  if (n.worker) return n.state === 'done' && p.workerDone // 작업자 실패는 지휘자가 처리하지 못했을 때만 따로 알린다
  return p.sessionDone || (!!n.stuck && p.worker)
}

const TITLE_MAX = 40
const SUMMARY_MAX = 80

/** 토큰·키처럼 보이는 값을 가린다 (요약에 비밀값이 섞여 잠금 화면에 보이지 않게) */
export function redact(s: string): string {
  return s
    .replace(/\b(sk|pk|rk|ghp|gho|ghs|ghu|github_pat|xox[abprs]|AKIA|AIza|ya29)[-_A-Za-z0-9.]{8,}/g, '[가림]')
    .replace(/\b(eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})/g, '[가림]')
    .replace(/\b(password|passwd|pwd|secret|token|api[_-]?key|비밀번호|암호)\s*[:=]\s*\S+/gi, '$1: [가림]')
    .replace(/[A-Za-z0-9+_-]{32,}={0,2}/g, '[가림]')
    .replace(/\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{1,4}\b/g, '[가림]')
}

const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

/** 결과 본문의 첫 줄(마크다운 기호·코드 블록 제외, "## 결과" 같은 제목 줄은 본문 줄이 없을 때만)을 짧게 */
export function summarize(text: string, max = SUMMARY_MAX): string {
  if (typeof text !== 'string' || !text) return ''
  let fence = false
  let heading = ''
  for (const raw of text.split('\n')) {
    if (/^\s*```/.test(raw)) {
      fence = !fence
      continue
    }
    if (fence) continue
    if (/^\s*#{1,6}\s/.test(raw)) {
      heading ||= clean(raw.replace(/^\s*#{1,6}\s+/, '').replace(/[*_`]+/g, ''))
      continue
    }
    const line = clean(raw.replace(/^\s*(#{1,6}\s+|[-*+]\s+|>\s*|\d+[.)]\s+)/, '').replace(/[*_`]+/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'))
    if (!line || /^[-=|:\s]+$/.test(line)) continue
    return clip(redact(line), max)
  }
  return heading ? clip(redact(heading), max) : ''
}

export const noteTitle = (t: string): string => clip(redact(clean(t || '')) || '(제목 없음)', TITLE_MAX)

/** 폰이 받는 모양을 다시 검사한다 (pending·WebSocket으로 나가기 전) */
export function cleanNotes(v: unknown): SessNote[] {
  if (!Array.isArray(v)) return []
  return v
    .filter((n) => n && typeof n.chatId === 'string' && /^[\w-]{1,80}$/.test(n.chatId) && ['start', 'done', 'error', 'ask'].includes(n.state))
    .slice(-10)
    .map((n) => ({ chatId: n.chatId, ...(typeof n.thread === 'string' && /^[0-9a-f-]{36}$/i.test(n.thread) ? { thread: n.thread } : {}), title: noteTitle(String(n.title ?? '')), state: n.state, ...(n.summary ? { summary: clip(redact(clean(String(n.summary))), SUMMARY_MAX) } : {}), ...(n.worker ? { worker: true as const } : {}), ...(n.stuck ? { stuck: true as const } : {}), at: Number(n.at) || 0 }))
}

/** mac-watching: 맥에서 보는 중, phone-watching: 폰이 보는 중이라고 답함, remote-off: 원격 접속이 꺼졌거나 등록된 폰이 없음, pref-off: 그 종류를 끔, cooldown: 시작 알림 간격, new-turn: 보내기 전에 새 턴이 시작됨 */
export type SkipWhy = 'mac-watching' | 'phone-watching' | 'remote-off' | 'pref-off' | 'cooldown' | 'new-turn'

export interface SessionPushOptions {
  prefs: () => SessPrefs
  /** 묶은 알림을 내보낸다 */
  deliver: (notes: SessNote[]) => void
  /** 꺼져 있으면(원격 접속 끔·폰 없음) 기록만 하고 내보내지 않는다 */
  enabled?: () => boolean
  /** 작업자 실패·미처리 (내용 없는 고정 문구라 묶지 않고 따로 보낸다: PushService.notifyWorker) */
  failure?: () => void
  /** 사용자가 지금 맥에서 이 대화를 보고 있는 것이 확실한가 (창이 앞에 있고 방금까지 맥을 썼다). 그러면 알리지도, 안 읽음으로 두지도 않는다 */
  watching?: (id: string) => boolean
  /** 폰 (PhoneViews). 보고 있다고 알려 온 기억만으로는 빼지 않는다: 내보내기 직전에 물어 답이 온 대화만 뺀다 */
  phone?: Pick<PhoneViews, 'watching' | 'confirm'>
  /** 보내지 않은 이유를 남긴다 (대화 id와 제목은 싣지 않는다) */
  log?: (rec: { event: 'push-skip'; why: SkipWhy; state: SessState }) => void
  /** 안 읽음(끝났는데 폰에서 아직 열지 않은 세션) 목록이 바뀌었다 */
  onUnread?: (ids: string[]) => void
  /** 이 대화를 다시 열 때 쓸 기록 id */
  thread?: (id: string) => string | undefined
  now?: () => number
  schedule?: (fn: () => void, ms: number) => void
  windowMs?: number
  gapMs?: number
  startCooldownMs?: number
}

export class SessionPushQueue {
  private queue = new Map<string, SessNote>()
  private lastStart = new Map<string, number>()
  private unread = new Set<string>()
  private lastFlush = 0
  private armed = false
  private now: () => number

  constructor(private o: SessionPushOptions) {
    this.now = o.now ?? Date.now
  }

  private skip(why: SkipWhy, state: SessState): void {
    // 시작 알림은 기본이 꺼짐이다: 끈 것까지 적으면 턴마다 한 줄씩 쌓인다
    if (state === 'start' && !this.o.prefs().sessionStart) return
    this.o.log?.({ event: 'push-skip', why, state })
  }

  /** 알릴 일 하나 (DoneJudge) */
  note(ev: DoneEvent): void {
    const id = ev.info.id
    if (this.o.watching?.(id)) {
      this.queue.delete(id)
      return this.skip('mac-watching', ev.state)
    }
    const maybe = !!this.o.phone?.watching(id)
    if (ev.state !== 'start' && !maybe) this.markUnread(id)
    if (this.o.enabled && !this.o.enabled()) return this.skip('remote-off', ev.state)
    if (ev.kind === 'failure') {
      if (!maybe) return this.o.failure?.()
      void this.ask([id]).then((seen) => {
        if (seen.has(id)) return this.skip('phone-watching', ev.state)
        this.markUnread(id)
        this.o.failure?.()
      })
      return
    }
    const n = { state: ev.state, ...(ev.kind === 'worker' ? { worker: true as const } : {}), ...(ev.stuck ? { stuck: true as const } : {}) }
    if (!wanted(n, this.o.prefs())) return this.skip('pref-off', ev.state)
    const t = this.now()
    if (ev.state === 'start') {
      const last = this.lastStart.get(id) ?? 0
      if (last && t - last < (this.o.startCooldownMs ?? 10 * 60_000)) return this.skip('cooldown', ev.state)
      this.lastStart.set(id, t)
    }
    const summary = summarize(ev.text)
    this.queue.set(id, { chatId: id, ...this.thread(id), title: noteTitle(ev.info.title), ...n, ...(summary ? { summary } : {}), at: t })
    this.arm()
  }

  private thread(id: string): { thread?: string } {
    const thread = this.o.thread?.(id)
    return thread ? { thread } : {}
  }

  /** 새 턴이 시작됐거나 사용자가 말했다: 지난 결과의 안 읽음과 아직 안 보낸 알림을 지운다 */
  fresh(id: string): void {
    this.markRead(id)
    const n = this.queue.get(id)
    if (!n) return
    this.queue.delete(id)
    this.skip('new-turn', n.state)
  }

  /** 세션이 닫히면 기억을 지운다 (대기 중 알림은 그대로 나간다) */
  forget(id: string): void {
    this.lastStart.delete(id)
    this.markRead(id)
  }

  unreadIds(): string[] {
    return [...this.unread]
  }

  /** 폰이 그 대화를 열었다 */
  markRead(id: string): void {
    if (this.unread.delete(id)) this.o.onUnread?.(this.unreadIds())
  }

  private markUnread(id: string): void {
    if (this.unread.has(id)) return
    this.unread.add(id)
    this.o.onUnread?.(this.unreadIds())
  }

  private arm(): void {
    if (this.armed) return
    this.armed = true
    const t = this.now()
    const wait = Math.max(this.o.windowMs ?? 4000, this.lastFlush ? this.lastFlush + (this.o.gapMs ?? 30_000) - t : 0)
    const run = () => this.flush()
    if (this.o.schedule) this.o.schedule(run, wait)
    else setTimeout(run, wait).unref?.()
  }

  /** 폰에 물어 지금 보고 있다고 답한 대화 */
  private ask(ids: string[]): Promise<Set<string>> {
    return (this.o.phone?.confirm(ids) ?? Promise.resolve(new Set<string>())).catch(() => new Set<string>())
  }

  /** 모은 알림을 내보낸다 (테스트에서 바로 부를 수 있다). 폰이 보고 있을지 모르는 대화가 있으면 물어본 뒤에 */
  flush(): void {
    this.armed = false
    const notes = [...this.queue.values()]
    const maybe = notes.filter((n) => this.o.phone?.watching(n.chatId))
    if (!maybe.length) return this.out(notes, new Set())
    this.armed = true // 답을 기다리는 동안 온 알림은 다음 묶음으로
    void this.ask(maybe.map((n) => n.chatId)).then((seen) => {
      this.armed = false
      // 기다리는 사이 새 턴이 시작돼 지워졌거나 더 새것으로 바뀐 알림은 뺀다
      this.out(notes.filter((n) => this.queue.get(n.chatId) === n), seen)
      if (this.queue.size) this.arm()
    })
  }

  private out(notes: SessNote[], seen: Set<string>): void {
    const go = notes.filter((n) => {
      this.queue.delete(n.chatId)
      // 모으는 사이에 맥에서 그 대화를 열었으면 이미 본 것이다
      const why = this.o.watching?.(n.chatId) ? 'mac-watching' : seen.has(n.chatId) ? 'phone-watching' : null
      if (why) this.skip(why, n.state)
      else if (n.state !== 'start') this.markUnread(n.chatId)
      return !why
    })
    if (!go.length) return
    this.lastFlush = this.now()
    this.o.deliver(go.sort((a, b) => a.at - b.at))
  }
}

/**
 * 폰이 지금 화면에 열어 보고 있는 대화. 연결마다 따로 기억한다(폰이 여러 대일 수 있다).
 * 앱이 보일 때 'ui.visible'(true, 대화 id 또는 null)을 대화를 옮길 때마다·30초마다, 숨을 때 false를 보낸다.
 * 연결이 끊기거나(drop) 숨김 신호를 놓쳐도 ttlMs가 지나면 안 보는 것으로 친다.
 * 연결이 멈춘 채 앱을 나가면 숨김 신호가 오지 못한다. 그래서 알림을 뺄 때는 이 기억만 믿지 않고 confirm으로 지금 답하는지 묻는다.
 */
export class PhoneViews {
  private views = new Map<object, { chat: string; until: number }>()
  private asks = new Map<number, (chat: string) => void>()
  private seq = 0
  /** ask: 연결된 폰에 'ui:see' [번호, 대화 id들]를 보낸다. 그 대화가 화면에 보이는 폰만 같은 번호로 ui.visible을 부른다 */
  constructor(private o: { now?: () => number; ttlMs?: number; confirmMs?: number; onView?: (chatId: string) => void; ask?: (n: number, ids: string[]) => void } = {}) {}

  private now(): number {
    return (this.o.now ?? Date.now)()
  }

  /** ui.visible [보임, 대화 id | null, 물음에 답하는 것이면 그 번호] */
  handle(client: object, args: unknown[]): { ok: true } {
    const [visible, chat = null, n] = args
    if (args.length < 1 || args.length > 3 || (n !== undefined && typeof n !== 'number') || typeof visible !== 'boolean' || (chat !== null && (typeof chat !== 'string' || !/^[\w-]{1,80}$/.test(chat)))) throw new Error('bad argument')
    if (visible && chat) {
      this.views.set(client, { chat, until: this.now() + (this.o.ttlMs ?? 45_000) })
      this.o.onView?.(chat)
      if (typeof n === 'number') this.asks.get(n)?.(chat)
    } else this.views.delete(client)
    return { ok: true }
  }

  drop(client: object): void {
    this.views.delete(client)
  }

  watching(chatId: string): boolean {
    const t = this.now()
    return [...this.views.values()].some((v) => v.chat === chatId && t < v.until)
  }

  /** 이 대화들을 지금 보고 있는지 폰에 묻는다. 정한 시간 안에 답한 것만 돌려준다: 답이 없으면 안 보는 것이다 */
  confirm(ids: string[]): Promise<Set<string>> {
    const seen = new Set<string>()
    if (!this.o.ask || !ids.length) return Promise.resolve(seen)
    const n = ++this.seq
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.asks.delete(n)
        resolve(seen)
      }
      const timer = setTimeout(done, this.o.confirmMs ?? 2500)
      this.asks.set(n, (chat) => {
        if (ids.includes(chat)) seen.add(chat)
        if (seen.size === new Set(ids).size) done()
      })
      this.o.ask!(n, ids)
    })
  }
}

/** 사용자가 지금 맥 앞에 있는 것이 확실한가: 창이 앞에 있어도 맥을 쓰지 않고 있거나 화면이 잠겼으면 자리를 비운 것일 수 있다 */
export const atMac = (front: boolean, idle: string): boolean => front && idle === 'active'
