/**
 * browser_fill_secret으로 넣은 비밀값을 이후 모든 도구 결과에서 가린다 (browser-agent.ts가 쓴다).
 *
 * - 값은 메인 프로세스 메모리에만 둔다. 파일·로그·페이지(격리 world 포함)·에이전트로 내보내지 않는다. 그래서 비교는 늘 여기서 하고,
 *   페이지 함수는 자르기 전의 글을 돌려준다(pad). 자른 뒤에 비교하면 값의 앞부분만 남아 새기 때문이다.
 * - 긴 값(숫자 7자리 이상, 그 밖 6자 이상)은 본문·제목·주소·링크 어디에 나오든 가린다. 공백·하이픈·대소문자·전각·%XX 인코딩과
 *   전화번호의 +82/앞자리 0 차이는 같은 값으로 본다.
 * - 짧은 값(카드 비밀번호 앞 2자리, CVC 등)은 값을 아예 저장하지 않고 넣은 칸만 가린다. 본문에서 지우면 오탐이 많고,
 *   아무 글이나 넣어 보며 무엇이 가려지는지로 값을 알아낼 수 있다.
 * - 마지막으로 넣거나 가린 지 KEEP_MS가 지나면 지운다. 앱을 끄면 모두 사라진다.
 */

export const SECRET_MASK = '[비밀값]'
export const KEEP_MS = 24 * 60 * 60_000
const MIN_DIGITS = 7
const MIN_CHARS = 6

/** 비밀값을 넣은 칸의 특징 (넣기 전에 읽는다. 값은 없다). 페이지가 칸을 다시 그려도 알아보는 데 쓴다 */
export interface FieldDesc {
  /** 문서 출처와 경로 */
  o: string
  p: string
  n: string
  i: string
  l: string
  h: string
  /** 문서 안 위치 (tag:nth-of-type …) */
  x: string
}
/** wide: 짧은 값이라 값으로는 못 찾으므로 같은 출처의 다른 쪽에서도 같은 이름의 칸을 가린다 */
export type FieldMark = FieldDesc & { wide: boolean }

type Span = [number, number]
/** 글자마다 원문의 시작·끝 위치를 함께 든 글 */
interface Mapped {
  text: string
  start: ArrayLike<number>
  end: ArrayLike<number>
}

const SEP = /[\s\-\\\u00ad\u200b-\u200f\u2010-\u2015\u2060\u2212\ufe58\ufe63\ufeff]/
const DIGIT_SEP = /[\s\-\\\u00ad\u200b-\u200f\u2010-\u2015\u2060\u2212\ufe58\ufe63\ufeff.,()/+_·•∙]/

const plain = (text: string): Mapped => {
  const start = new Uint32Array(text.length)
  const end = new Uint32Array(text.length)
  for (let i = 0; i < text.length; i++) (start[i] = i), (end[i] = i + 1)
  return { text, start, end }
}

/** 구분 글자를 빼고 소문자·NFKC로 맞춘다 */
function squeeze(m: Mapped, sep: RegExp): Mapped {
  const out: string[] = []
  const start: number[] = []
  const end: number[] = []
  for (let i = 0; i < m.text.length; i++) {
    const c = m.text[i]
    if (sep.test(c)) continue
    const v = c < '\x80' ? c.toLowerCase() : c.normalize('NFKC').toLowerCase()
    for (let k = 0; k < v.length; k++) {
      if (sep.test(v[k])) continue
      out.push(v[k])
      start.push(m.start[i])
      end.push(m.end[i])
    }
  }
  return { text: out.join(''), start, end }
}

/** %XX를 한 겹 푼다 (UTF-8). 풀 수 없는 것은 그대로 둔다 */
function unescapeUrl(m: Mapped): Mapped {
  const out: string[] = []
  const start: number[] = []
  const end: number[] = []
  const put = (s: string, a: number, b: number) => {
    for (let k = 0; k < s.length; k++) out.push(s[k]), start.push(m.start[a]), end.push(m.end[b])
  }
  for (let i = 0; i < m.text.length; ) {
    const hex = m.text[i] === '%' ? /^%([0-9a-f]{2})/i.exec(m.text.slice(i, i + 3)) : null
    if (hex) {
      const b = parseInt(hex[1], 16)
      const len = 3 * (b < 0x80 ? 1 : b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : 2)
      try {
        const s = decodeURIComponent(m.text.slice(i, i + len))
        put(s, i, Math.min(i + len, m.text.length) - 1)
        i += len
        continue
      } catch {
        /* 아래에서 그대로 둔다 */
      }
    }
    put(m.text[i], i, i)
    i++
  }
  return { text: out.join(''), start, end }
}

interface Needles {
  digits: boolean
  list: string[]
  /** 원문 길이 (자르기 여유 계산용) */
  len: number
}

/** 긴 값이면 찾을 모양들, 짧으면 null */
export function needlesOf(value: string): Needles | null {
  const d = squeeze(plain(value), DIGIT_SEP).text
  if (/^\d+$/.test(d)) {
    if (d.length < MIN_DIGITS) return null
    const list = new Set([d])
    // 앞의 0과 한국 국가 번호를 뺀 알맹이. 어떤 모양으로 적어도 이 부분은 그대로 남는다
    const core = /^82\d{9,11}$/.test(d) ? d.slice(2).replace(/^0/, '') : d.replace(/^0+/, '')
    if (core.length >= MIN_DIGITS) for (const p of ['82', '820', '0', '']) list.add(p + core)
    // 다른 나라 번호(+1 …)는 국가 번호 길이를 모르므로 1~3자리를 뺀 모양도 본다
    if (/^\s*\+/.test(value)) for (let k = 1; k <= 3; k++) if (d.length - k >= 9) list.add(d.slice(k))
    return { digits: true, list: [...list], len: value.length }
  }
  const g = squeeze(plain(value), SEP).text
  return g.length < MIN_CHARS ? null : { digits: false, list: [g], len: value.length }
}

export class FilledSecrets {
  private values = new Map<string, Needles & { at: number }>()
  private fields: (FieldMark & { at: number })[] = []
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(private now: () => number = Date.now) {}

  /** 칸에 넣기 직전에 부른다 */
  add(value: string, field?: FieldDesc | null): void {
    if (!value) return
    const at = this.now()
    const n = needlesOf(value)
    if (n) this.values.set(value, { ...n, at })
    if (field) this.put(field, !n, at)
    this.tick()
  }

  private put(field: FieldDesc, wide: boolean, at: number): void {
    const old = this.fields.find((f) => (['o', 'p', 'n', 'i', 'l', 'h', 'x'] as const).every((k) => f[k] === field[k]))
    if (old) (old.at = at), (old.wide ||= wide)
    else this.fields.push({ ...field, wide, at })
  }

  private tick(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.sweep(), 10 * 60_000)
    this.timer.unref?.()
  }

  /** 값은 모르고 칸만 가린다 (browser_request_pin: 사용자가 직접 누른 숫자) */
  addField(field: FieldDesc): void {
    this.put(field, true, this.now())
    this.tick()
  }

  private sweep(): void {
    const old = this.now() - KEEP_MS
    for (const [k, v] of this.values) if (v.at <= old) this.values.delete(k)
    this.fields = this.fields.filter((f) => f.at > old)
    if (!this.values.size && !this.fields.length && this.timer) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }

  /** 기억하는 긴 값이나 칸이 있는가 */
  get active(): boolean {
    this.sweep()
    return this.values.size > 0 || this.fields.length > 0
  }

  /** 페이지로 넘기는 칸 특징 (값 없음) */
  marks(): FieldMark[] {
    this.sweep()
    return this.fields.map(({ at: _at, ...f }) => f)
  }

  /** 페이지 함수가 자를 때 더 남겨야 하는 글자 수: 잘린 자리에 걸친 값도 온전히 보고 가린다 (값의 길이가 드러나지 않게 256 단위) */
  get pad(): number {
    this.sweep()
    const max = Math.max(0, ...[...this.values.values()].map((v) => v.len))
    return max ? Math.ceil((max * 9 + 64) / 256) * 256 : 0
  }

  private spans(text: string): Span[] {
    this.sweep()
    if (!this.values.size || !text) return []
    const forms = [plain(text)]
    // 주소에 두 번까지 겹쳐 인코딩된 값도 본다. 첫 겹에서 +는 공백이다
    for (let k = 0; k < 3 && forms[k] && /%[0-9a-f]{2}/i.test(forms[k].text); k++) forms.push(unescapeUrl(k ? forms[k] : { ...forms[k], text: forms[k].text.replace(/\+/g, ' ') }))
    const found: Span[] = []
    const cache = new Map<string, Mapped>()
    for (const v of this.values.values()) {
      for (const [i, f] of forms.entries()) {
        const key = `${v.digits}${i}`
        let m = cache.get(key)
        if (!m) cache.set(key, (m = squeeze(f, v.digits ? DIGIT_SEP : SEP)))
        for (const n of v.list)
          for (let at = m.text.indexOf(n); at >= 0; at = m.text.indexOf(n, at + 1)) {
            found.push([m.start[at], m.end[at + n.length - 1]])
            v.at = this.now()
          }
      }
    }
    found.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    const out: Span[] = []
    for (const s of found) {
      const last = out[out.length - 1]
      if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1])
      else out.push([s[0], s[1]])
    }
    return out
  }

  /** 가린 뒤 원문 기준 limit자까지만 남긴다 */
  mask(text: string, limit = Infinity): string {
    let out = ''
    let at = 0
    for (const [s, e] of this.spans(text)) {
      if (s >= limit) break
      out += text.slice(at, s) + SECRET_MASK
      at = e
    }
    return at < limit ? out + text.slice(at, limit) : out
  }

  /** 이미 잘린 글: 끝에 값의 앞부분(3자 이상)만 남았으면 그것도 가린다 */
  maskTail(text: string): string {
    for (const v of this.values.values()) {
      const m = squeeze(plain(text), v.digits ? DIGIT_SEP : SEP)
      for (const n of v.list)
        for (let k = Math.min(n.length - 1, m.text.length); k >= 3; k--) if (m.text.endsWith(n.slice(0, k))) return this.mask(text.slice(0, m.start[m.text.length - k])) + SECRET_MASK
    }
    return this.mask(text)
  }

  /** 이어지는 조각들(나뉜 입력칸, 글자 노드)에 걸친 값도 찾는다. 조각마다 가릴 범위를 돌려준다 */
  maskPieces(pieces: string[]): Span[][] {
    const out: Span[][] = pieces.map(() => [])
    const spans = this.spans(pieces.join('\n'))
    let base = 0
    let k = 0
    for (const [i, p] of pieces.entries()) {
      const stop = base + p.length
      while (k < spans.length && spans[k][1] <= base) k++
      for (let j = k; j < spans.length && spans[j][0] < stop; j++) {
        const a = Math.max(spans[j][0], base) - base
        const b = Math.min(spans[j][1], stop) - base
        if (b > a) out[i].push([a, b])
      }
      base = stop + 1
    }
    return out
  }

  /** 객체 안의 모든 글을 가린 사본 (화면 표시용 도구 인자) */
  maskDeep<T>(v: T): T {
    if (typeof v === 'string') return this.mask(v) as T
    if (Array.isArray(v)) return v.map((x) => this.maskDeep(x)) as T
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.maskDeep(x)])) as T
    return v
  }
}

/**
 * 비밀값이 든 칸을 selector의 값 비교로 알아내지 못하게 한다: `[value^="01"]`이 맞는지 틀리는지로 한 글자씩 맞힐 수 있다.
 * 값 비교는 단추·체크 칸에만 되도록 바꾸고, 다른 요소를 거치는 복합 selector면 null (쓸 수 없음)
 */
export function guardSelector(selector: string): string | null {
  // 이름을 이스케이프(`[\76 alue`)해 피하는 것도 값 비교로 본다
  if (!/\[\s*(?:[^\]\s"'=]*\|\s*)?value\b/i.test(selector) && !/\[[^\]"'=]*\\/.test(selector) && !/\[[^\]]*\/\*/.test(selector)) return selector
  const rest = selector.trim().replace(/\[(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\]"'])*\]/g, '')
  if (/[\s>+~,:[\]\\/]/.test(rest)) return null
  return `${selector.trim()}:not(textarea):not(input:not([type=submit],[type=button],[type=reset],[type=image],[type=checkbox],[type=radio]))`
}
