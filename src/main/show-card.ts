import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { PinChannel, ShowCopyWhat, ShowInfo, ShowKind, ShowOpened, ShowValue, ShowWhy } from '@shared/types'
import { SecretGone } from './secret-input'
import { cleanPurpose } from './pin-input'
import { scrub } from './perm-history'

/**
 * 사용자 화면(맥 창·폰)에만 값을 보여 주는 카드. AI에게는 상태만 돌아간다.
 *
 * - 값의 출처는 셋이다: 짝 코드(pair), 키체인에 저장된 값(secret), 명령의 출력(output). 카드와 규칙은 하나다.
 * - 이벤트에는 겉면(ShowInfo)과 결과 코드만 싣는다. 값은 open()으로 1회용 토큰을 받은 화면이 "보기"나 "복사"를 누를 때 그 화면의 응답으로만 간다.
 * - 짝 코드와 키체인 값은 누르기 전에는 만들거나 읽지 않는다.
 * - 닫기·시간 초과·잠금 때 값을 버린다. 디스크·로그에는 쓰지 않는다. JS 문자열이라 메모리를 0으로 덮어쓰지는 못한다.
 * - 막는 것은 AI가 실수로 값을 보는 일이다. 셸을 쓸 수 있는 AI가 일부러 읽는 것은 막지 못한다.
 */

export const SHOW_TTL_MS = 5 * 60_000
export const SHOW_MAX_BYTES = 64 * 1024
const MAX_CARDS = 5
const MAX_VIEWS = 8
const POLL_MS = 2000

/** AI에게 돌려주는 상태 */
export type ShowState = 'shown' | 'seen' | 'connected' | 'closed' | 'timeout' | 'failed' | 'no-screen' | 'busy'

/** 마에로 자신의 이름으로 남겨 둔 키는 보여 주지 않는다. 접속 토큰·인증서 키·푸시 키는 다른 키체인 서비스에 있어 이 길로는 닿지 않는다 */
const INTERNAL = /^MAERO_/
export const isInternalSecret = (name: string): boolean => INTERNAL.test(name)

export interface ShowRequest {
  kind: ShowKind
  title?: string
  source?: string
  via?: ShowInfo['via']
  exit?: number
  /** 부른 대화. 셸에서 부른 것은 모른다 */
  chatId?: string
  /** 처음 누를 때 한 번 부른다 */
  load(): Promise<ShowValue>
  /** 끝날 때 한 번 부른다 (짝 코드 취소) */
  end?(why: ShowWhy): void
}

export interface ShowHubDeps {
  now?: () => number
  emit(channel: 'show:request' | 'show:seen' | 'show:resolved', args: unknown[]): void
  /** 지금 카드를 볼 수 있는 화면이 있는가 */
  screens(): boolean
  /** 맥 클립보드에 넣는다 */
  copy?(text: string, o: { shared: boolean }): Promise<boolean>
  /** 맥 화면에 값이 보이는지가 바뀌었다 */
  onMac?(): void
  pollMs?: number
}

interface View {
  view: string
  channel: PinChannel
  /** 값을 받았다 */
  seen: boolean
  /** 폰: 그 화면의 잠금이 풀려 있는가 */
  open: () => boolean
}
interface Entry {
  info: ShowInfo
  req: ShowRequest
  views: Map<string, View>
  value: Promise<ShowValue> | null
  seen: boolean
  over: ShowWhy | null
  timer: NodeJS.Timeout | null
  waiters: Set<() => void>
}

const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const gone = () => new SecretGone('이미 닫혔거나 없는 카드예요')
const always = () => true

/** 크기 한도까지만. 글자 중간에서 자르지 않는다 */
export function clipText(buf: Buffer, cut = false): { body: string; cut: boolean } {
  const over = buf.length > SHOW_MAX_BYTES
  let end = over ? SHOW_MAX_BYTES : buf.length
  if (over || cut) {
    let i = end
    while (i > 0 && end - i < 3 && (buf[i - 1] & 0xc0) === 0x80) i--
    const lead = i > 0 ? buf[i - 1] : 0
    const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1
    if (need > 1 && end - (i - 1) < need) end = i - 1
  }
  const body = buf.subarray(0, end).toString('utf8')
  return { body: over || cut ? body : body.replace(/\r?\n$/, ''), cut: over || cut }
}

export class ShowHub {
  private cards = new Map<string, Entry>()
  private now: () => number
  private poll: NodeJS.Timeout | null = null

  constructor(private d: ShowHubDeps) {
    this.now = d.now ?? Date.now
  }

  /** 맥 창에 값이 보이는 중인가 (화면 캡처·computer_*·폰 화면 보기를 막는 데 쓴다) */
  get onMac(): boolean {
    return [...this.cards.values()].some((e) => [...e.views.values()].some((v) => v.seen && v.channel === 'mac'))
  }

  /** 카드를 띄운다. 짝 코드 카드는 한 장만: 떠 있으면 그 카드를 이어서 쓴다 */
  request(r: ShowRequest): { id: string } | { state: 'no-screen' | 'busy' } {
    if (!this.d.screens()) return { state: 'no-screen' }
    if (r.kind === 'pair') for (const e of this.cards.values()) if (e.info.kind === 'pair') return { id: e.info.id }
    if (this.cards.size >= MAX_CARDS) return { state: 'busy' }
    const id = `show_${randomBytes(12).toString('base64url')}`
    const title = cleanPurpose(r.title)
    const source = r.kind === 'output' ? scrub(r.source, 200) : cleanPurpose(r.source)
    const info: ShowInfo = {
      id,
      kind: r.kind,
      ...(title ? { title } : {}),
      ...(source ? { source } : {}),
      ...(r.via ? { via: r.via } : {}),
      ...(r.exit ? { exit: r.exit } : {}),
      expiresAt: this.now() + SHOW_TTL_MS
    }
    const e: Entry = { info, req: r, views: new Map(), value: null, seen: false, over: null, timer: null, waiters: new Set() }
    this.cards.set(id, e)
    this.arm(e)
    this.poll ??= setInterval(() => this.lockedOut(), this.d.pollMs ?? POLL_MS)
    this.d.emit('show:request', [{ ...info }])
    return { id }
  }

  private arm(e: Entry): void {
    if (e.timer) clearTimeout(e.timer)
    e.timer = setTimeout(() => this.finish(e, 'timeout'), Math.max(0, e.info.expiresAt - this.now()))
  }

  /** 값을 본 화면이 모두 잠긴 폰이면 닫는다. 짝 코드는 새 앱으로 옮겨 가야 쓸 수 있어 만료까지 둔다 (폰 화면에서는 잠길 때 지운다) */
  private lockedOut(): void {
    for (const e of [...this.cards.values()]) {
      const seen = [...e.views.values()].filter((v) => v.seen)
      if (e.info.kind !== 'pair' && seen.length && seen.every((v) => v.channel === 'phone' && !v.open())) this.finish(e, 'locked')
    }
  }

  /** 맥 화면이 잠겼다: 맥에서 본 카드를 닫는다 */
  macLocked(): void {
    for (const e of [...this.cards.values()]) if ([...e.views.values()].some((v) => v.seen && v.channel === 'mac')) this.finish(e, 'locked')
  }

  private finish(e: Entry, why: ShowWhy): void {
    if (e.over) return
    e.over = why
    if (e.timer) clearTimeout(e.timer)
    const mac = this.onMac
    e.views.clear()
    e.value = null
    const { end } = e.req
    // 명령의 출력은 load가 붙들고 있다: 함께 버린다
    e.req = { kind: e.req.kind, load: () => Promise.reject(gone()) }
    this.cards.delete(e.info.id)
    if (!this.cards.size && this.poll) {
      clearInterval(this.poll)
      this.poll = null
    }
    end?.(why)
    this.d.emit('show:resolved', [e.info.id, why])
    if (mac !== this.onMac) this.d.onMac?.()
    for (const f of [...e.waiters]) f()
  }

  /** 상태가 정해질 때까지 기다린다: 짝 코드는 끝날 때까지, 나머지는 사용자가 볼 때까지. stop이나 시간이 먼저면 'shown'·'seen' */
  wait(id: string, ms = SHOW_TTL_MS + 5000, stop?: Promise<unknown>): Promise<ShowState> {
    const e = this.cards.get(id)
    if (!e) return Promise.resolve('closed')
    const state = (): ShowState => (e.over ? (e.over === 'locked' || e.over === 'replaced' ? 'closed' : e.over) : e.seen ? 'seen' : 'shown')
    const done = () => !!e.over || (e.seen && e.info.kind !== 'pair')
    if (done()) return Promise.resolve(state())
    return new Promise((r) => {
      const end = () => {
        clearTimeout(t)
        e.waiters.delete(check)
        r(state())
      }
      const check = () => done() && end()
      const t = setTimeout(end, ms)
      e.waiters.add(check)
      void stop?.then(end)
    })
  }

  // ── 사용자 화면 ──

  /** 떠 있는 카드들의 겉면 */
  pending(): ShowInfo[] {
    return [...this.cards.values()].map((e) => ({ ...e.info }))
  }

  open(channel: PinChannel, id: unknown): ShowOpened {
    const e = typeof id === 'string' ? this.cards.get(id) : undefined
    if (!e) throw gone()
    // 오래된 화면부터 뺀다. 값을 보고 있는 화면은 남긴다
    if (e.views.size >= MAX_VIEWS) e.views.delete([...e.views].find(([, v]) => !v.seen)?.[0] ?? e.views.keys().next().value!)
    const token = randomBytes(32).toString('base64url')
    const view = randomBytes(9).toString('base64url')
    e.views.set(token, { view, channel, seen: false, open: always })
    return { info: { ...e.info }, token, view }
  }

  private find(channel: PinChannel, id: unknown, token: unknown): { e: Entry; v: View } {
    const e = typeof id === 'string' ? this.cards.get(id) : undefined
    if (e && typeof token === 'string') for (const [t, v] of e.views) if (same(t, token) && v.channel === channel) return { e, v }
    throw gone()
  }

  private async take(e: Entry, v: View): Promise<ShowValue> {
    let val: ShowValue
    try {
      val = await (e.value ??= e.req.load())
    } catch (x) {
      if (e.over) throw gone()
      this.finish(e, 'failed')
      throw x
    }
    // 읽는 사이에 닫혔으면 보내지 않는다
    if (e.over || ![...e.views.values()].includes(v)) throw gone()
    if (e.info.kind === 'pair' && e.info.expiresAt !== val.expiresAt) {
      e.info.expiresAt = val.expiresAt
      this.arm(e)
    }
    return val
  }

  private mark(e: Entry, v: View): void {
    const first = !v.seen
    v.seen = true
    e.seen = true
    if (first) this.d.emit('show:seen', [e.info.id, v.view])
    if (first && v.channel === 'mac') this.d.onMac?.()
    for (const f of [...e.waiters]) f()
  }

  /** "보기": 누른 화면의 응답으로만 값을 준다 */
  async reveal(channel: PinChannel, id: unknown, token: unknown, open: () => boolean = always): Promise<ShowValue> {
    const { e, v } = this.find(channel, id, token)
    v.open = open
    const val = await this.take(e, v)
    if (!open()) throw gone()
    this.mark(e, v)
    const { pair, ...rest } = val
    const { qrSvg: _qr, ...light } = pair ?? {}
    return { ...rest, expiresAt: e.info.expiresAt, ...(pair ? { pair: channel === 'mac' ? pair : (light as NonNullable<ShowValue['pair']>) } : {}) }
  }

  /** 맥의 "복사": 값을 화면으로 보내지 않고 클립보드에 넣는다 */
  async copy(id: unknown, token: unknown, what: unknown): Promise<{ ok: boolean }> {
    const { e, v } = this.find('mac', id, token)
    if (!(['text', 'err', 'link', 'code'] as ShowCopyWhat[]).includes(what as ShowCopyWhat)) throw new Error('bad argument')
    const val = await this.take(e, v)
    const text = what === 'text' ? val.text?.body : what === 'err' ? val.err?.body : what === 'link' ? val.pair?.link : val.pair?.code
    if (!text || !this.d.copy) return { ok: false }
    this.mark(e, v)
    // 짝 코드는 옆의 아이폰에 붙여 넣을 수 있게 기기 사이 클립보드에 둔다
    return { ok: await this.d.copy(text, { shared: !!val.pair }) }
  }

  /** 닫기는 어느 화면에서든 카드 전체를 닫는다 */
  close(channel: PinChannel, id: unknown, token: unknown): { ok: true } {
    this.finish(this.find(channel, id, token).e, 'closed')
    return { ok: true }
  }

  // ── 안에서 부르는 것 ──

  /** 짝 맺기가 끝났다 */
  paired(): void {
    for (const e of [...this.cards.values()]) if (e.info.kind === 'pair' && e.value) this.finish(e, 'connected')
  }

  /** 설정 화면이 새 코드를 만들었거나 취소했다: 카드의 코드는 이제 쓸 수 없다 */
  pairingChanged(expiresAt: number | null): void {
    for (const e of [...this.cards.values()]) if (e.info.kind === 'pair' && e.seen && e.info.expiresAt !== expiresAt) this.finish(e, 'replaced')
  }

  /** 대화를 멈추거나 닫았다: 아직 안 본 카드만 닫는다 */
  drop(chatId: string): void {
    for (const e of [...this.cards.values()]) if (e.req.chatId === chatId && !e.seen) this.finish(e, 'closed')
  }

  stop(): void {
    for (const e of [...this.cards.values()]) this.finish(e, 'closed')
  }
}

/** AI가 받는 글. 상태마다 하나로 정해져 있다: 값·주소·기기 이름은 없다 */
const WORDS: Record<ShowState, string> = {
  shown: '보여 줌: 사용자 화면에 카드를 띄웠고 아직 떠 있습니다. 값은 알려 주지 않습니다.',
  seen: '사용자가 봄: 사용자가 카드에서 값을 열거나 복사했습니다. 값은 알려 주지 않습니다.',
  connected: '연결됨: 새 폰이 연결됐습니다.',
  closed: '닫음: 카드가 닫혔습니다. 같은 요청을 되풀이하지 마세요.',
  timeout: '시간 초과: 시간이 지나 카드가 닫혔습니다. 같은 요청을 되풀이하지 말고 사용자에게 알리세요.',
  failed: '실패: 값을 읽지 못했습니다. 키체인에 저장돼 있는지 확인하세요 (값은 읽지 않습니다).',
  'no-screen': '볼 수 있는 화면 없음: 맥의 마에로 창이 닫혀 있고, 연결돼 잠금이 풀린 폰도 없습니다. 사용자에게 화면을 열어 달라고 하세요.',
  busy: '실패: 이미 떠 있는 카드가 많습니다. 사용자가 닫은 뒤 다시 부르세요.'
}
export const showText = (s: ShowState): string => WORDS[s]
export const showOk = (s: ShowState): boolean => s === 'shown' || s === 'seen' || s === 'connected' || s === 'closed'
