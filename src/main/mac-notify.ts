import type { ChatInfo, MacNotifyKinds, PermissionRequest } from '@shared/types'
import type { DoneEvent } from './done-notify'
import { noteTitle, summarize } from './remote/session-push'
import { KIND_HEADLINE } from './user-approval'

/**
 * macOS 알림: 마에로 창이 앞에 없을 때 승인 요청·작업 완료를 맥에서도 알린다. 폰 알림 설정과는 상관없다.
 *
 * - 판단만 한다. electron을 import하지 않고 창 상태·표시·시각은 deps로 받는다 (index.ts가 연결, 테스트는 목).
 * - 알림은 알려 주기만 한다. 허용·거부 단추는 없고, 누르면 창이 앞으로 와 승인 카드가 보인다.
 * - 완료·질문을 언제 알릴지는 done-notify.ts가 정한다. 문구는 고정 제목 + 대화 이름 + 가림 처리한 결과 첫 줄(summarize)이다.
 * - 승인 알림의 문구는 승인 종류와 대화 이름뿐이다. 명령·경로·제목·금액·변수명처럼 요청 안에 든 글은 읽지 않는다.
 * - 알림이 안 되거나 실패해도 승인 흐름에 예외를 던지지 않는다.
 * - 표시에 실패하면 한 번만 다른 방식(fallback, osascript)으로 띄운다. 그 알림은 눌러도 마에로가 열리지 않고 닫을 수 없어 문구가 다르다.
 */

/** 거의 동시에 온 요청을 모으는 시간 */
export const COLLECT_MS = 700
/** 소리는 이 간격에 한 번만. 그 안에 더 온 요청은 소리 없이 알림만 바꾼다 */
export const RING_GAP_MS = 10_000

export interface MacNote {
  title: string
  subtitle: string
  body: string
  silent: boolean
}

export interface MacNotifyDeps {
  /** 설정 "맥 알림" */
  enabled(): boolean
  /** Notification.isSupported() */
  supported(): boolean
  /** 마에로 창이 앞에 있는가 (보이고, 최소화가 아니고, 포커스가 있음) */
  front(): boolean
  /** 알림을 띄운다. 돌려준 close로 닫는다. 실패는 던지거나 failed로 알린다 */
  show(note: MacNote, on: { click(): void; failed(error: string): void }): { close(): void }
  /** show가 실패했을 때 대신 띄운다. done은 한 번 부르고, 실패면 이유를 준다 */
  fallback?(note: MacNote, done: (error?: string) => void): void
  /** 알림을 눌렀다: 창을 앞으로 가져오고 이 요청들의 카드를 보인다 */
  open(ids: string[]): void
  /** 완료 알림을 눌렀다: 창을 앞으로 가져오고 그 대화를 연다 */
  openChat?(id: string): void
  /** 완료 알림의 종류별 켜고 끄기 */
  kinds?(): MacNotifyKinds
  /** 한국어 원문 → 화면 언어 */
  tr(ko: string): string
  now?(): number
  schedule?(fn: () => void, ms: number): void
  log?(rec: Record<string, unknown>): void
}

/** 알림 하나에 담는 요청. title·body는 이 파일의 고정 문구다 */
export interface MacNotifyItem {
  id: string
  title: string
  body: string
  /** 대화 이름 (macChatName). 모르면 빈 글 */
  chat: string
}

const OPEN_CARD = '눌러서 승인 카드를 확인하세요'
const OPEN_CARD_TIMED = '눌러서 승인 카드를 확인하세요. 시간이 지나면 자동으로 거부돼요'

const OPEN_CHAT = '눌러서 대화를 확인하세요'

/** 대신 띄우는 알림의 본문: 눌러도 마에로가 열리지 않을 수 있어 "눌러서"라고 적지 않는다 */
const UNCLICKABLE: Record<string, string> = {
  [OPEN_CARD]: '마에로 창에서 승인 카드를 확인하세요',
  [OPEN_CARD_TIMED]: '마에로 창에서 승인 카드를 확인하세요. 시간이 지나면 자동으로 거부돼요',
  [OPEN_CHAT]: '마에로 창에서 대화를 확인하세요'
}

/** 승인 종류만 적은 고정 문구 */
export function approvalKind(r: Pick<PermissionRequest, 'tool' | 'approval'>): string {
  if (r.approval) return KIND_HEADLINE[r.approval.kind]
  if (r.tool === 'Bash') return '명령 실행 승인 요청'
  if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(r.tool)) return '파일 수정 승인 요청'
  if (/^(Read|NotebookRead|Grep|Glob|LS)$/.test(r.tool)) return '파일 읽기 승인 요청'
  return '도구 사용 승인 요청'
}

export const approvalItem = (r: PermissionRequest, chat: string): MacNotifyItem => ({ id: r.id, title: approvalKind(r), body: r.expiresAt ? OPEN_CARD_TIMED : OPEN_CARD, chat })

/** 비밀값 입력 요청 (secret-input.ts). 데스크톱 카드가 없고 맥 입력 창과 폰에서 넣는다. 변수명·설명은 싣지 않는다 */
export const secretItem = (id: string): MacNotifyItem => ({ id: `secret:${id}`, title: '비밀값 입력 요청', body: '맥에 뜬 입력 창이나 폰에서 넣어 주세요', chat: '' })

/** 숫자 비밀번호 직접 누르기 (pin-input.ts). 사이트와 용도는 싣지 않는다 */
export const pinItem = (id: string): MacNotifyItem => ({ id: `pin:${id}`, title: '숫자 비밀번호 입력 요청', body: '마에로 창이나 폰에서 직접 눌러 주세요', chat: '' })

/**
 * 알림에 적을 대화 이름. 사용자가 정한 이름과 작업자 이름만 쓴다:
 * 자동 제목은 첫 메시지를 잘라 만든 것일 수 있어 역할 이름으로 대신한다.
 */
export function macChatName(info: Pick<ChatInfo, 'title' | 'named' | 'parentId' | 'role'> | undefined, tr: (ko: string) => string): string {
  if (!info) return ''
  if (info.named || info.parentId) return noteTitle(info.title)
  return tr(info.role === 'orchestrator' ? '오케스트레이터' : '채팅')
}

/** 켜 둔 종류인가. 시작과 작업자 실패(지휘자가 처리한다)는 맥에 알리지 않는다 */
export function macWants(ev: Pick<DoneEvent, 'kind' | 'state' | 'stuck'>, k: MacNotifyKinds): boolean {
  if (ev.state === 'start') return false
  if (ev.kind === 'worker') return ev.state === 'done' && k.worker
  if (ev.kind === 'failure') return k.failure
  return k.done || (!!ev.stuck && k.failure)
}

export function doneTitle(ev: Pick<DoneEvent, 'kind' | 'state' | 'stuck'>): string {
  if (ev.kind === 'failure') return '작업자가 실패했거나 결과가 전달되지 않았어요'
  if (ev.kind === 'worker') return '작업자가 끝났어요'
  if (ev.state === 'ask') return '답을 기다리고 있어요'
  if (ev.state === 'error') return '작업이 오류로 끝났어요'
  return '작업이 끝났어요'
}

type Live = { close?: () => void }

export class MacNotifier {
  /** 끝나지 않은 요청. 같은 요청으로 두 번 울리지 않게 한다 */
  private seen = new Set<string>()
  private waiting = new Map<string, MacNotifyItem>()
  /** 지금 떠 있는 승인 알림에 담긴, 아직 처리되지 않은 요청 */
  private shown = new Map<string, MacNotifyItem>()
  private live: Live | null = null
  /** 곧 띄울 완료 알림과 떠 있는 완료 알림 (대화마다 하나) */
  private ended = new Map<string, DoneEvent>()
  private endedLive = new Map<string, Live>()
  private endedArmed = false
  private armed = false
  private rangAt: number | null = null

  constructor(private d: MacNotifyDeps) {}

  /** 새 승인 요청. 창이 앞에 있으면 카드가 이미 보이므로 알리지 않는다 */
  request(item: MacNotifyItem): void {
    this.safe(() => {
      if (this.seen.has(item.id)) return
      this.seen.add(item.id)
      if (!this.d.enabled() || this.d.front()) return
      this.waiting.set(item.id, item)
      if (this.armed) return
      this.armed = true
      try {
        this.later(() => this.flush())
      } catch (e) {
        this.armed = false // 예약에 실패해도 다음 요청은 다시 시도한다
        throw e
      }
    })
  }

  private later(fn: () => void): void {
    const run = () => this.safe(fn)
    if (this.d.schedule) this.d.schedule(run, COLLECT_MS)
    else setTimeout(run, COLLECT_MS).unref?.()
  }

  /** 끝난 일·질문 하나 (DoneJudge). 잠깐 두었다 띄워, 대기열의 다음 메시지로 바로 이어지면 띄우지 않는다 */
  finished(ev: DoneEvent): void {
    this.safe(() => {
      if (!this.wants(ev) || this.d.front()) return
      this.ended.set(ev.info.id, ev)
      if (this.endedArmed) return
      this.endedArmed = true
      try {
        this.later(() => this.flushEnded())
      } catch (e) {
        this.endedArmed = false
        throw e
      }
    })
  }

  /** 그 대화가 다시 돌거나 닫혔다: 지난 완료 알림을 거둔다 */
  fresh(id: string): void {
    this.safe(() => {
      this.ended.delete(id)
      const l = this.endedLive.get(id)
      this.endedLive.delete(id)
      this.close(l ?? null)
    })
  }

  private wants(ev: DoneEvent): boolean {
    return this.d.enabled() && macWants(ev, this.d.kinds?.() ?? { done: true, worker: false, failure: true })
  }

  private flushEnded(): void {
    this.endedArmed = false
    const list = [...this.ended]
    this.ended.clear()
    if (this.d.front() || !this.d.supported()) return
    for (const [id, ev] of list) {
      if (!this.wants(ev)) continue
      this.fresh(id)
      const me: Live = {}
      this.endedLive.set(id, me)
      const sum = summarize(ev.text)
      this.show(
        me,
        { title: doneTitle(ev), subtitle: macChatName(ev.info, (s) => this.d.tr(s)), body: sum || OPEN_CHAT, silent: this.quiet() },
        'done',
        () => {
          if (this.endedLive.get(id) !== me) return null
          this.endedLive.delete(id)
          return []
        },
        { raw: !!sum, click: () => this.d.openChat?.(id) }
      )
    }
  }

  /** 방금 울렸으면 소리 없이 */
  private quiet(): boolean {
    const now = (this.d.now ?? Date.now)()
    const silent = this.rangAt !== null && now - this.rangAt < RING_GAP_MS
    if (!silent) this.rangAt = now
    return silent
  }

  /** 요청이 끝났다 (맥·폰의 응답, 시간 초과, 취소). 묶은 알림은 담긴 요청이 모두 끝나면 닫는다 */
  resolved(id: string): void {
    this.safe(() => {
      this.seen.delete(id)
      this.waiting.delete(id)
      if (this.shown.delete(id) && !this.shown.size) this.closeLive()
    })
  }

  /** 설정을 끄거나 앱이 끝날 때: 떠 있는 알림을 모두 닫는다 */
  clear(): void {
    this.safe(() => {
      this.waiting.clear()
      this.shown.clear()
      this.closeLive()
      for (const id of [...this.ended.keys(), ...this.endedLive.keys()]) this.fresh(id)
    })
  }

  private flush(): void {
    this.armed = false
    const fresh = [...this.waiting.values()]
    this.waiting.clear()
    // 모으는 사이에 창이 앞으로 왔으면 이미 카드를 본 것이다
    if (!fresh.length || !this.d.enabled() || this.d.front() || !this.d.supported()) return
    const items = [...this.shown.values(), ...fresh]
    this.closeLive()
    const silent = this.quiet()
    this.shown = new Map(items.map((i) => [i.id, i]))
    const me: Live = {}
    this.live = me
    this.show(me, this.compose(items, silent), 'approval', () => {
      if (this.live !== me) return null
      const left = [...this.shown.values()]
      this.live = null
      this.shown.clear()
      return left
    })
  }

  /** 한국어 원문으로 만든다. 화면 언어로는 띄우기 직전에 바꾼다 */
  private compose(items: MacNotifyItem[], silent: boolean): MacNote {
    const [a] = items
    if (items.length === 1) return { title: a.title, subtitle: a.chat, body: a.body, silent }
    const one = items.every((i) => i.chat === a.chat)
    return { title: `승인 요청 ${items.length}건`, subtitle: one ? a.chat : '', body: items.some((i) => i.body === OPEN_CARD_TIMED) ? OPEN_CARD_TIMED : OPEN_CARD, silent }
  }

  /** 알림 하나를 띄운다. take는 이 알림이 아직 떠 있는 것이면 담긴 요청을 돌려주며 비우고, 바뀌었거나 닫혔으면 null */
  private show(me: Live, note: MacNote, kind: string, take: () => MacNotifyItem[] | null, o: { raw?: boolean; click?: () => void } = {}): void {
    // raw: 본문이 고정 문구가 아니라 결과 첫 줄이다. 옮기지 않는다
    const words = (n: MacNote): MacNote => ({ ...n, title: this.d.tr(n.title), body: o.raw ? n.body : this.d.tr(n.body) })
    const failed = (error: string) => {
      const left = take()
      this.d.log?.({ event: 'failed', via: 'electron', kind, error: error.slice(0, 200) })
      // 이미 끝난 요청이거나 새 알림으로 바뀌었거나 다시 온 실패면 대신 띄우지 않는다. 그래서 한 알림에 대신은 한 번뿐이다
      if (!left || !this.d.fallback || !this.d.enabled() || this.d.front()) return
      const again = left.length ? this.compose(left, note.silent) : note
      this.d.fallback(words({ ...again, body: UNCLICKABLE[again.body] ?? again.body }), (e) =>
        this.safe(() => this.d.log?.(e === undefined ? { event: 'show', via: 'osascript', kind, count: left.length || 1, silent: note.silent } : { event: 'failed', via: 'osascript', kind, error: e.slice(0, 200) }))
      )
    }
    try {
      const h = this.d.show(words(note), {
        click: () =>
          this.safe(() => {
            const items = take() ?? []
            if (o.click) o.click()
            else this.d.open(items.map((i) => i.id))
          }),
        failed: (e) => this.safe(() => failed(e))
      })
      me.close = () => h.close()
      this.d.log?.({ event: 'show', via: 'electron', kind, count: kind === 'approval' ? this.shown.size : 1, silent: note.silent })
    } catch (e) {
      failed(String((e as Error)?.message ?? e))
    }
  }

  private closeLive(): void {
    const l = this.live
    this.live = null
    this.close(l)
  }

  private close(l: Live | null): void {
    try {
      l?.close?.()
    } catch {
      /* 이미 닫힌 알림 */
    }
  }

  /** 알림의 어떤 오류도 승인 흐름으로 나가지 않는다 */
  private safe(fn: () => void): void {
    try {
      fn()
    } catch (e) {
      try {
        this.d.log?.({ event: 'error', error: String((e as Error)?.message ?? e).slice(0, 200) })
      } catch {
        /* 기록 실패는 무시 */
      }
    }
  }
}
