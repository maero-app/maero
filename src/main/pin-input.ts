import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { PinChannel, PinFrame, PinInfo, PinOpened, PinPressResult, PinWhy } from '@shared/types'
import { SecretGone } from './secret-input'

/**
 * 숫자 비밀번호 직접 누르기 (browser_request_pin).
 * 숫자판은 사용자(맥 창·폰 카드)에게만 보이고, 누른 자리는 IDE가 페이지에 그대로 누른다.
 *
 * - 요청은 browser-agent.ts만 연다. 누름은 앱 창의 IPC와 인증된 폰 연결의 RPC에서만 온다. 에이전트 브리지에는 누르는 길이 없다.
 * - 화면(맥 창 하나, 폰 하나하나)마다 open()으로 1회용 토큰을 받는다. 먼저 누른 화면만 남고 나머지는 닫힌다.
 * - 숫자·좌표·캡처는 이 파일의 지역 변수와 frame에만 있다가 끝나면 버린다. 이벤트·기록·오류에는 요청 id와 결과 코드만 싣는다.
 * - 페이지 쪽 오류 글은 그대로 내보내지 않고 정해 둔 코드로 바꾼다 (명령 인자가 섞일 수 있다).
 */

export const PIN_TTL_MS = 5 * 60_000
export const MAX_PIN_DIGITS = 12
const MAX_VIEWS = 8
const MAX_PURPOSE = 120
const POLL_MS = 1000
/** 맡은 화면(끊긴 폰 등)이 이만큼 조용하면 끝낸다: 다른 화면은 이미 닫혀 취소할 수 없다 */
const IDLE_MS = 90_000

/** 계속할 수 없어 멈춘다. 이유는 코드로만 */
export class PinStop extends Error {
  constructor(readonly why: PinWhy) {
    super(why)
  }
}

/** 페이지 쪽 (browser-pin.ts). 좌표는 그림 안의 비율(0~1) */
export interface PinPage {
  mode: 'pad' | 'input'
  /** 브라우저가 알려 준 주소의 출처 */
  origin: string
  frameOrigin?: string
  /** 지금 숫자판의 그림 */
  shot(): Promise<Omit<PinFrame, 'seq'>>
  /** 그림이 그대로일 때만 누른다. 'changed'면 누르지 않았다. alive는 누르기 직전에 다시 본다 */
  press(x: number, y: number, alive: () => boolean): Promise<'pressed' | 'changed'>
  type(digits: string, alive: () => boolean): Promise<void>
  /** 문서·출처·숫자판이 그대로인가. 아니면 PinStop */
  check(): Promise<void>
  /** 끝: 바뀐 칸을 가림 목록에 넣고 페이지에 둔 표시를 지운다 */
  end(): Promise<void>
}

export interface PinHubDeps {
  now?: () => number
  emit(channel: 'pin:request' | 'pin:claimed' | 'pin:resolved', args: unknown[]): void
  /** 폰 푸시 (정해진 문구와 사이트 이름만) */
  push?(): void
  pollMs?: number
}

interface Entry {
  info: PinInfo
  chatId: string
  page: PinPage
  /** 토큰 → 화면 */
  views: Map<string, { view: string; channel: PinChannel }>
  /** 먼저 누른 화면의 토큰 */
  owner: string | null
  frame: PinFrame | null
  /** 맡은 화면이 마지막으로 누른 때 */
  at: number
  /** 한 번이라도 페이지에 눌렸는가 */
  touched: boolean
  /** 지금 하는 일 (누름·캡처·확인은 하나씩) */
  busy: Promise<unknown> | null
  /** 누름 하나를 처리하는 중. 새 그림이 갈 때까지 다른 누름은 받지 않는다 */
  pressing: boolean
  over: boolean
  timers: NodeJS.Timeout[]
  settle(why: PinWhy): void
}

export function cleanPurpose(v: unknown): string {
  const s = String(v ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim()
  return s.length > MAX_PURPOSE ? s.slice(0, MAX_PURPOSE - 1) + '…' : s
}

const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const gone = () => new SecretGone('이미 처리됐거나 없는 요청이에요')

export class PinHub {
  private cur: Entry | null = null
  private now: () => number

  constructor(private d: PinHubDeps) {
    this.now = d.now ?? Date.now
  }

  /** 입력이 진행 중인가 (computer_*와 폰 화면 보기를 멈추는 데 쓴다) */
  get active(): boolean {
    return !!this.cur
  }

  /** 요청을 열고 끝날 때까지 기다린다. 한 번에 하나만 */
  async request(chatId: string, o: { purpose: string; digits?: number }, page: PinPage): Promise<PinWhy> {
    if (this.cur) return 'busy'
    const id = `pin_${randomBytes(12).toString('base64url')}`
    const info: PinInfo = {
      id,
      mode: page.mode,
      origin: page.origin,
      ...(page.frameOrigin ? { frameOrigin: page.frameOrigin } : {}),
      purpose: o.purpose,
      ...(o.digits ? { digits: o.digits } : {}),
      expiresAt: this.now() + PIN_TTL_MS
    }
    let settle!: (why: PinWhy) => void
    const ended = new Promise<PinWhy>((r) => (settle = r))
    const e: Entry = { info, chatId, page, views: new Map(), owner: null, frame: null, at: 0, touched: false, busy: null, pressing: false, over: false, timers: [], settle }
    this.cur = e
    let why: PinWhy = 'error'
    try {
      if (page.mode === 'pad') {
        const f = await this.guarded(e, () => page.shot())
        if (f) e.frame = { ...f, seq: 1 }
      }
      if (!e.over) {
        e.timers.push(setTimeout(() => this.finish(e, 'timeout'), PIN_TTL_MS))
        e.timers.push(setInterval(() => void this.poll(e), this.d.pollMs ?? POLL_MS))
        this.d.emit('pin:request', [info])
        try {
          this.d.push?.()
        } catch {
          /* 푸시 실패는 카드에 영향을 주지 않는다 */
        }
      }
      why = await ended
      // 이미 시작한 누름이 끝난 뒤에 돌려준다: 에이전트가 그 사이의 화면을 보지 못하게
      await this.idle(e)
      return why
    } finally {
      await page.end().catch(() => {})
      this.cur = null
    }
  }

  private finish(e: Entry, why: PinWhy): void {
    if (e.over) return
    e.over = true
    for (const t of e.timers) clearTimeout(t)
    e.frame = null
    e.views.clear()
    this.d.emit('pin:resolved', [e.info.id, why])
    e.settle(why)
  }

  /** 페이지 일을 하나씩 한다. 페이지 쪽 오류는 코드로 바꿔 요청을 끝낸다 */
  private async guarded<T>(e: Entry, fn: () => Promise<T>): Promise<T | null> {
    const job = fn()
    e.busy = job
    try {
      return await job
    } catch (x) {
      const why = x instanceof PinStop ? x.why : 'error'
      // 마지막 자리에서 저절로 넘어가거나 숫자판이 닫히는 화면: 같은 사이트 안이면 입력이 끝난 것으로 본다
      this.finish(e, e.touched && (why === 'moved' || why === 'gone') ? 'done-moved' : why)
      return null
    } finally {
      if (e.busy === job) e.busy = null
    }
  }

  private async poll(e: Entry): Promise<void> {
    if (e.owner && this.now() - e.at > IDLE_MS) return this.finish(e, 'timeout')
    if (!e.over && !e.busy) await this.guarded(e, () => e.page.check())
  }

  // ── 사용자 화면 ──

  /** 아직 아무도 누르지 않은 요청 (토큰·그림 없음) */
  pending(): PinInfo[] {
    const e = this.cur
    return e && !e.over && !e.owner && (e.info.mode === 'input' || e.frame) ? [{ ...e.info }] : []
  }

  /** 잠금화면 문구용: 사이트 이름만. 용도는 에이전트가 쓴 글이라 넣지 않는다 */
  site(): string | null {
    const p = this.pending()[0]
    return p ? p.origin.replace(/^https?:\/\//, '') : null
  }

  /** 화면 하나가 요청을 연다: 이 화면만 쓰는 토큰과 지금 그림 */
  open(channel: PinChannel, id: unknown): PinOpened {
    const e = this.cur
    if (!e || e.over || e.owner || e.info.id !== id) throw gone()
    if (e.views.size >= MAX_VIEWS) e.views.delete(e.views.keys().next().value!)
    const token = randomBytes(32).toString('base64url')
    const view = randomBytes(9).toString('base64url')
    e.views.set(token, { view, channel })
    return { info: { ...e.info }, token, view, frame: e.frame }
  }

  private find(channel: PinChannel, id: unknown, token: unknown): { e: Entry; token: string } {
    const e = this.cur
    if (!e || e.over || e.info.id !== id || typeof token !== 'string') throw gone()
    for (const [t, v] of e.views) if (same(t, token) && v.channel === channel && (!e.owner || e.owner === t)) return { e, token: t }
    throw gone()
  }

  /** 먼저 누른 화면이 이 요청을 맡는다. 다른 화면은 닫힌다 */
  private claim(e: Entry, token: string): void {
    if (e.owner) return
    e.owner = token
    const view = e.views.get(token)!.view
    for (const t of [...e.views.keys()]) if (t !== token) e.views.delete(t)
    this.d.emit('pin:claimed', [e.info.id, view])
  }

  /** 그림의 한 자리를 누른다. seq가 지금 그림이 아니거나 앞의 누름이 끝나지 않았으면 받지 않는다 */
  async press(channel: PinChannel, id: unknown, token: unknown, seq: unknown, x: unknown, y: unknown): Promise<PinPressResult> {
    const f = this.find(channel, id, token)
    const e = f.e
    const ratio = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1
    if (e.info.mode !== 'pad' || !ratio(x) || !ratio(y)) throw new Error('bad argument')
    if (e.pressing) return { state: 'stale', frame: null }
    e.pressing = true
    try {
      await this.idle(e)
      if (e.over || (e.owner && e.owner !== f.token)) throw gone()
      if (!e.frame || seq !== e.frame.seq) return { state: 'stale', frame: e.frame }
      const n = e.frame.seq + 1
      e.frame = null
      this.claim(e, f.token)
      e.at = this.now()
      const r = await this.guarded(e, async () => {
        const how = await e.page.press(x, y, () => !e.over)
        if (how === 'pressed') e.touched = true
        if (e.over) return null
        await e.page.check()
        return { how, shot: await e.page.shot() }
      })
      if (!r || e.over) return { state: 'ended', frame: null }
      e.frame = { ...r.shot, seq: n }
      e.at = this.now()
      return { state: r.how, frame: e.frame }
    } finally {
      e.pressing = false
    }
  }

  /** 1초마다 하는 확인이 끝나길 기다린다 */
  private async idle(e: Entry): Promise<void> {
    while (e.busy) await e.busy.catch(() => {})
  }

  /** 일반 입력칸: IDE 숫자판에서 받은 숫자를 칸에 넣고 끝낸다 */
  async digits(channel: PinChannel, id: unknown, token: unknown, value: unknown): Promise<{ ok: boolean }> {
    const f = this.find(channel, id, token)
    const e = f.e
    if (e.info.mode !== 'input' || typeof value !== 'string' || !/^\d+$/.test(value) || value.length > MAX_PIN_DIGITS || (e.info.digits && value.length !== e.info.digits)) throw new Error('bad argument')
    await this.idle(e)
    if (e.over || e.owner) throw gone()
    this.claim(e, f.token)
    e.at = this.now()
    const r = await this.guarded(e, async () => {
      await e.page.type(value as string, () => !e.over)
      return true
    })
    if (r) this.finish(e, 'done')
    return { ok: !!r }
  }

  /** 숫자판 방식의 "입력 끝" */
  async done(channel: PinChannel, id: unknown, token: unknown): Promise<{ ok: true }> {
    const { e, token: t } = this.find(channel, id, token)
    if (e.info.mode !== 'pad' || e.owner !== t) throw new Error('bad argument')
    this.finish(e, 'done')
    return { ok: true }
  }

  /** 취소는 어느 화면에서든 요청 전체를 닫는다 */
  cancel(channel: PinChannel, id: unknown, token: unknown): { ok: true } {
    this.finish(this.find(channel, id, token).e, 'cancelled')
    return { ok: true }
  }

  /** 대화를 닫았다 */
  drop(chatId: string): void {
    if (this.cur?.chatId === chatId) this.finish(this.cur, 'closed')
  }
}

/** 에이전트가 받는 글. 결과 코드마다 하나로 정해져 있다: 누른 횟수·자리·그림에서 나온 것은 없다 */
const AGAIN = '같은 요청을 되풀이하지 말고'
const RESULT: Record<PinWhy, string> = {
  done: '입력 끝남: 사용자가 숫자를 직접 넣었습니다. 무엇을 눌렀는지는 알려 주지 않습니다. browser_snapshot으로 다음 화면을 확인하세요.',
  'done-moved': '입력 끝남: 사용자가 누른 뒤 숫자판이 닫히거나 다음 화면으로 넘어갔습니다. 무엇을 눌렀는지는 알려 주지 않습니다. browser_snapshot으로 지금 화면을 확인하세요.',
  cancelled: `취소: 사용자가 숫자 입력을 취소했습니다. ${AGAIN} 사용자에게 알리세요. 숫자판에 일부가 들어가 있을 수 있습니다.`,
  timeout: `시간 초과: 사용자가 시간 안에 입력을 끝내지 않았습니다. ${AGAIN} 사용자에게 알리세요. 숫자판에 일부가 들어가 있을 수 있습니다.`,
  origin: '실패: 도중에 다른 사이트로 바뀌어 바로 멈췄습니다. 입력이 처리됐을 수도 있으니 지금 화면을 먼저 확인하고, 모르겠으면 사용자에게 알리세요.',
  moved: '실패: 도중에 페이지가 이동해 멈췄습니다. browser_snapshot으로 지금 화면을 확인하세요.',
  gone: '실패: 대상이 화면에서 사라졌거나 가려졌습니다. browser_snapshot으로 지금 화면을 확인하세요.',
  unsteady: '실패: 숫자판이 계속 바뀌어 안전하게 누를 수 없습니다. 사용자에게 브라우저를 넘겨받아 직접 입력해 달라고 하세요.',
  rejected: '실패: 칸이 입력을 받지 않았습니다. 화면 숫자판이 있으면 그것을 대상으로 부르고, 없으면 사용자에게 브라우저를 넘겨받아 직접 입력해 달라고 하세요.',
  held: '실패: 사용자가 브라우저를 넘겨받아 멈췄습니다. browser_snapshot을 불러 돌려줄 때까지 기다리세요.',
  closed: '실패: 탭이나 대화가 닫혔습니다.',
  busy: '실패: 다른 숫자 입력 요청이 진행 중입니다. 그것이 끝난 뒤 한 번만 다시 부르세요.',
  error: '실패: 이 화면에서는 직접 누르기를 할 수 없습니다. 사용자에게 브라우저를 넘겨받아 직접 입력해 달라고 하세요.'
}
export const pinResultText = (why: PinWhy): string => RESULT[why]
export const pinOk = (why: PinWhy): boolean => why === 'done' || why === 'done-moved'
