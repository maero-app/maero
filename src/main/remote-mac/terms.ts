// 이 맥 화면에 보이는 상대 맥의 터미널. 끊기면 보던 것을 기억해 다시 붙고, 끊긴 동안 친 글자는 버린다. 다시 보내는 일은 없다.
import type { MacTermEvent, MacTermInfo, MacTermScreen } from '@shared/mac-remote'
import { cleanTerms, isId } from './clean'
import { MacLost, MacRefused } from './errors'

const INPUT = 16 * 1024
/** 한 번에 붙여 넣을 수 있는 글자 수. 더 크면 느린 연결에서 중간에 버려질 수 있다 */
const MAX_PASTE = 200_000
/** 앞의 입력이 이만큼 답이 없으면 끊긴 것으로 보고 더 받지 않는다 */
const SILENT_MS = 3000
const ACK = 16 * 1024
/** 상대가 약속(256K)보다 많이 보내면 화면이 멈추기 전에 떼어 놓는다 */
const FLOOD = 1024 * 1024
const MAX_TAIL = 400_000

export interface TermLink {
  call(m: string, a: unknown[], take?: (v: unknown) => void): Promise<unknown>
  emit(term: string, ev: MacTermEvent): void
}
interface Shown {
  /** 붙어 있다. 아니면 온 것을 버리고 친 것을 보내지 않는다 */
  live: boolean
  /** 붙는 시도의 번호 */
  turn: number
  own: { cols: number; rows: number } | null
  /** 화면에 주었지만 아직 그리지 않은 글자 수 */
  undrawn: number
  /** 그렸지만 상대에 아직 알리지 않은 글자 수 */
  unsaid: number
  /** 답을 기다리는 입력들의 보낸 시각 */
  waiting: Set<number>
}

const size = (v: unknown, or: number): number => (Number.isInteger(v) && (v as number) >= 2 && (v as number) <= 1000 ? (v as number) : or)
function cleanScreen(v: unknown): MacTermScreen {
  const o = (v ?? {}) as Record<string, unknown>
  return { tail: typeof o.tail === 'string' ? o.tail.slice(-MAX_TAIL) : '', cols: size(o.cols, 80), rows: Math.min(500, size(o.rows, 24)), mine: o.mine === true }
}

export class MacTerms {
  private shown = new Map<string, Shown>()
  private up = false

  constructor(private d: TermLink, private now = () => performance.now()) {}

  list = async (): Promise<MacTermInfo[]> => cleanTerms(await this.d.call('term.list', []))

  async open(project: string, cols: number, rows: number): Promise<string> {
    const r = (await this.d.call('term.open', [project, cols, rows, this.now()])) as { id?: unknown } | null
    if (!isId(r?.id)) throw new Error('bad answer')
    this.shown.set(r.id, { ...this.blank(), own: { cols, rows } })
    return r.id
  }

  private blank = (): Shown => ({ live: false, turn: 0, own: null, undrawn: 0, unsaid: 0, waiting: new Set() })

  show(term: string): void {
    const s = this.shown.get(term) ?? this.blank()
    this.shown.set(term, s)
    if (this.up) void this.attach(term, s)
    else this.d.emit(term, { t: 'off', why: 'lost' })
  }

  hide(term: string): void {
    if (!this.shown.delete(term) || !this.up) return
    void this.d.call('term.detach', [term]).catch(() => {})
  }

  private async attach(term: string, s: Shown): Promise<void> {
    const turn = ++s.turn
    const mine = () => s.turn === turn && this.shown.get(term) === s
    s.live = false
    s.waiting.clear()
    try {
      // 답을 받은 그 자리에서 붙은 것으로 한다: 바로 뒤에 온 출력이 빠지지 않는다
      await this.d.call('term.attach', [term, s.own?.cols ?? 80, s.own?.rows ?? 24, !!s.own, this.now()], (r) => mine() && this.draw(term, s, cleanScreen(r), false))
    } catch (e) {
      if (!mine() || e instanceof MacLost) return // 끊긴 것은 lost()가 알렸다
      const grant = e instanceof MacRefused && e.code === 'mac-grant'
      if (!grant) this.shown.delete(term)
      this.d.emit(term, { t: 'off', why: grant ? 'grant' : 'gone' })
    }
  }

  private draw(term: string, s: Shown, screen: MacTermScreen, skipped: boolean): void {
    s.live = true
    s.undrawn = screen.tail.length
    s.unsaid = 0
    if (!screen.mine) s.own = null
    this.d.emit(term, { t: 'screen', screen, skipped })
  }

  /** 연결됐거나 끊겼거나 권한이 바뀌었다 */
  set(up: boolean, why: 'lost' | 'grant'): void {
    if (up === this.up) return
    this.up = up
    for (const [term, s] of [...this.shown]) {
      if (up) void this.attach(term, s)
      else {
        s.turn++
        s.live = false
        s.waiting.clear()
        this.d.emit(term, { t: 'off', why })
      }
    }
  }

  /** 못 보냈으면 false: 화면이 버렸다고 알린다 */
  write(term: string, data: string): boolean {
    const s = this.shown.get(term)
    if (!s?.live || data.length > MAX_PASTE) return false
    const at = this.now()
    const [oldest] = s.waiting
    if (oldest !== undefined && at - oldest > SILENT_MS) return false
    for (let i = 0; i < data.length; ) {
      let end = Math.min(data.length, i + INPUT)
      // 두 칸짜리 글자(이모지 등)를 가르지 않는다
      if (end < data.length && /[\ud800-\udbff]/.test(data[end - 1])) end--
      const t = at + s.waiting.size * 1e-6 // 같은 순간의 조각도 따로 센다
      s.waiting.add(t)
      const turn = s.turn
      void this.d.call('term.write', [term, data.slice(i, end), at]).then(
        (r) => {
          s.waiting.delete(t)
          if (r !== 'late' || s.turn !== turn || this.shown.get(term) !== s) return
          this.d.emit(term, { t: 'late' })
          void this.attach(term, s) // 이 맥이 잠들었다 깬 경우에도 시각 기준을 새로 잡는다
        },
        () => s.waiting.delete(t)
      )
      i = end
    }
    return true
  }

  drawn(term: string, n: number): void {
    const s = this.shown.get(term)
    if (!s?.live) return
    s.undrawn = Math.max(0, s.undrawn - n)
    s.unsaid += n
    if (s.unsaid < ACK && s.undrawn) return
    void this.d.call('term.ack', [term, s.unsaid]).catch(() => {})
    s.unsaid = 0
  }

  size(term: string, cols: number, rows: number): void {
    const s = this.shown.get(term)
    if (!s?.live) return
    s.own = { cols, rows }
    void this.d.call('term.size', [term, cols, rows]).catch(() => {})
  }

  end = async (term: string): Promise<void> => void (await this.d.call('term.end', [term]))

  /** 상대에게서 온 이벤트 */
  event(ch: string, a: unknown[]): void {
    const term = a[0]
    const s = typeof term === 'string' ? this.shown.get(term) : undefined
    if (!s?.live || typeof term !== 'string') return
    if (ch === 'term:data' && typeof a[1] === 'string') {
      s.undrawn += a[1].length
      if (s.undrawn > FLOOD) {
        s.live = false
        this.shown.delete(term)
        void this.d.call('term.detach', [term]).catch(() => {})
        return this.d.emit(term, { t: 'off', why: 'flood' })
      }
      this.d.emit(term, { t: 'data', data: a[1] })
    } else if (ch === 'term:screen') this.draw(term, s, cleanScreen(a[1]), true)
    else if (ch === 'term:size') {
      const { cols, rows, mine } = cleanScreen(a[1])
      if (!mine) s.own = null
      this.d.emit(term, { t: 'size', cols, rows, mine })
    } else if (ch === 'term:exit') {
      this.shown.delete(term)
      this.d.emit(term, { t: 'exit', code: Number.isInteger(a[1]) ? (a[1] as number) : 0 })
    }
  }
}
