import { inflateSync } from 'node:zlib'
import { TabClosedError, UserControlError, type AgentTab } from './agent-tab'
import type { FieldDesc } from './filled-secrets'
import { PinStop, type PinPage } from './pin-input'

/**
 * browser_request_pin의 페이지 쪽: 숫자판 영역 캡처, 같은 자리 누르기, 일반 칸에 숫자 넣기.
 * 두 엔진(ego lite·내장) 모두 CDP(Page.captureScreenshot, Input.dispatch*)로 똑같이 한다.
 *
 * - 누르기 직전에 다시 찍어 누를 자리 둘레가 사용자가 본 그림과 같은지 본다. 배열이 저절로 바뀌었으면 누르지 않는다.
 * - 다시 찍은 때와 누르는 때 사이에 숫자판의 다른 칸이 바뀌면(guard) 그 누름을 페이지에 닿기 전에 버린다.
 * - 누른 뒤에는 배열이 바뀌고 멈출 때까지만 기다린다. 크게 바뀌지 않았으면(늦게 섞는 판일 수 있다) 일반 안정화까지 기다린다.
 * - 누른 뒤 마우스를 숫자판 밖으로 옮기고 단추의 포커스를 뺀다: 마지막에 누른 단추의 강조가 에이전트의 화면에 남지 않게.
 * - 입력하는 동안 값이 바뀐 칸은 칸 단위로 가린다. 숫자 자체는 저장하지 않는다 (짧은 숫자를 본문에서 지우면 오히려 드러난다).
 */

/** browser-agent.ts가 넘겨주는 것 */
export interface PinHost {
  tab: AgentTab
  /** 대상 문서의 격리 world에서 실행 */
  run<T>(fn: string, arg: unknown): Promise<T>
  /** 읽을 수 있는 모든 문서에서 실행 (iframe 포함) */
  runAll<T>(fn: string, arg: unknown): Promise<T[]>
  /** 최상위 문서에서 실행 */
  top<T>(fn: string, arg: unknown): Promise<T>
  /** 대상 문서 좌표 → 최상위 화면 좌표. check면 조상 문서에서 가려지지 않았는지 본다 */
  toTop(x: number, y: number, check: boolean): Promise<{ x: number; y: number }>
  /** 지금 문서: 최상위와 대상 iframe의 주소·로더. iframe이 사라졌으면 frame은 null */
  docs(): Promise<{ top: DocId; frame: DocId | null }>
  settle(): Promise<void>
  click(x: number, y: number): Promise<void>
  /** 이 칸들을 이후 결과에서 가린다 */
  hide(fields: FieldDesc[]): void
}
export interface DocId {
  url: string
  origin: string
  loader: string
}

/** 페이지 함수들. H는 browser-agent.ts의 공용 도우미 */
export const pinFns = (helpers: string) => {
  // cur: 지금 숫자판. 누를 때마다 통째로 다시 그리는 페이지면 같은 자리의 같은 요소로 다시 찾는다
  const H = `${helpers}
    const cur = () => {
      const p = globalThis.__idePin
      if (!p) return null
      if (p.el.isConnected) return p.el
      let e = null
      try { e = p.sel ? document.querySelector(p.sel) : p.id ? document.getElementById(p.id) : null } catch (x) {}
      if (!e) e = [...document.getElementsByTagName(p.el.tagName)].find((x) => x.className === p.el.className && pathOf(x) === p.path) || null
      if (e) p.el = e
      return e
    }`
  return {
  /** 대상을 정하고 화면에 보이게 한다. 분홍 테두리는 그리지 않는다 (그림이 달라진다) */
  mark: `(a) => {
    ${H}
    let el = null
    try { el = a.ref ? ((globalThis.__ideRefs && globalThis.__ideRefs.get(a.ref)) || null) : document.querySelector(a.selector) } catch (e) {}
    if (!el || !el.isConnected) return { error: 'missing' }
    if (/^(IFRAME|FRAME|HTML|BODY)$/.test(el.tagName)) return { error: 'wide' }
    const mode = textEntry(el) ? 'input' : 'pad'
    if (mode === 'input' && (el.readOnly || el.disabled)) return { error: 'readonly' }
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    globalThis.__idePin = { el, sel: a.ref ? '' : a.selector, id: el.id, path: pathOf(el) }
    return { mode }
  }`,
  /** 숫자판이 이 문서의 보이는 영역에서 차지하는 자리 */
  rect: `() => {
    ${H}
    const p = cur()
    if (!p || !vis(p)) return null
    const r = p.getBoundingClientRect()
    const x = Math.max(0, r.left), y = Math.max(0, r.top)
    const w = Math.min(innerWidth, r.right) - x, h = Math.min(innerHeight, r.bottom) - y
    return w < 8 || h < 8 ? null : { x, y, w, h }
  }`,
  /** 이 지점을 받는 것이 숫자판 안쪽인가. 안에 또 iframe이 있으면 그 문서를 확인할 수 없어 누르지 않는다 */
  hit: `(a) => {
    ${H}
    const p = cur()
    if (!p) return false
    const outer = document.elementFromPoint(a.x, a.y)
    const t = deepAt(a.x, a.y)
    if (!t || /^(IFRAME|FRAME)$/.test(t.tagName)) return false
    return p.contains(outer) || p.contains(t)
  }`,
  /**
   * 지금부터 누를 때까지 숫자판이 바뀌는지 지켜본다 (다시 찍기 전에 건다). 바뀐 뒤에 온 누름은 페이지에 닿기 전에 버린다.
   * 누를 단추 안쪽과 그 조상의 속성은 마우스를 올릴 때도 바뀌므로 보지 않는다
   */
  guard: `(a) => {
    ${H}
    const g = globalThis
    if (g.__idePinGuard) g.__idePinGuard.off()
    const p = cur()
    if (!p) return null
    const e = deepAt(a.x, a.y)
    const key = (e && e.closest('button,a,li,td,[role=button],[onclick]')) || e
    let moved = false, blocked = false, drop = false
    const see = (l) => { for (const m of l) if (!(p.contains(m.target) || m.target.contains(p))) continue; else if (!key || !(key.contains(m.target) || (m.type === 'attributes' && m.target.contains(key)))) moved = true }
    const obs = new MutationObserver(see)
    obs.observe(p.getRootNode(), { subtree: true, childList: true, attributes: true, characterData: true })
    const types = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']
    const on = (ev) => {
      if (ev.type === 'pointerdown') { see(obs.takeRecords()); drop = moved; blocked = blocked || drop }
      if (drop) { ev.preventDefault(); ev.stopImmediatePropagation() }
    }
    for (const t of types) addEventListener(t, on, true)
    const off = () => { obs.disconnect(); clearTimeout(timer); for (const t of types) removeEventListener(t, on, true); g.__idePinGuard = null; return blocked }
    const timer = setTimeout(off, 5000)
    g.__idePinGuard = { off }
    return true
  }`,
  /** 지켜보기를 끝낸다. 누름을 버렸으면 true */
  unguard: `() => (globalThis.__idePinGuard ? globalThis.__idePinGuard.off() : false)`,
  /** 문서가 잠잠해진 지 몇 ms인가. start면 지금부터 지켜본다. 기다리지 않고 바로 답한다 (ego lite는 기다리는 평가가 캡처까지 막는다) */
  quiet: `(a) => {
    const g = globalThis
    if (a.end || a.start || !g.__idePinQuiet) {
      if (g.__idePinQuiet) g.__idePinQuiet.obs.disconnect()
      g.__idePinQuiet = null
      if (a.end) return 0
      const w = { at: performance.now(), obs: null }
      w.obs = new MutationObserver(() => { w.at = performance.now() })
      w.obs.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
      g.__idePinQuiet = w
    }
    return performance.now() - g.__idePinQuiet.at
  }`,
  /** 누른 단추에 남은 포커스를 뺀다. 글자를 받는 칸의 포커스는 그대로 둔다 */
  blur: `() => {
    ${H}
    const p = cur(), e = deepActive()
    if (p && e && e !== document.body && p.contains(e) && !textEntry(e)) e.blur()
  }`,
  /**
   * 글자 칸의 값을 기억해 두고(start), 그 뒤 달라진 칸을 가림 표시하며 특징만 돌려준다. 값과 숫자는 돌려주지 않는다.
   * len은 달라진 칸들의 글자 수 합 (칸이 입력을 받았는지 보는 데만 쓴다)
   */
  fields: `(a) => {
    ${H}
    const g = globalThis
    const list = []
    const walk = (root) => { for (const e of root.querySelectorAll('*')) { if (textEntry(e) || e.isContentEditable) list.push(e); if (e.shadowRoot) walk(e.shadowRoot) } }
    walk(document)
    const val = (e) => String(e.value !== undefined ? e.value : e.textContent || '')
    if (a.start) { g.__idePinVals = new Map(list.map((e) => [e, val(e)])); return { fields: [], len: 0 } }
    const was = g.__idePinVals
    if (!was) return { fields: [], len: 0 }
    if (!g.__ideFilled) g.__ideFilled = new WeakSet()
    const hit = list.filter((e) => val(e) && val(e) !== (was.get(e) || ''))
    for (const e of hit) g.__ideFilled.add(e)
    if (a.end) { g.__idePinVals = null; g.__idePin = null }
    return { fields: hit.map(descOf), len: hit.reduce((n, e) => n + val(e).length, 0) }
  }`,
  /**
   * 칸에 포커스가 있고 글자를 받을 수 있는가. 있으면 특징을 돌려준다.
   * start: 전에 같은 숫자가 들어 있었어도 '바뀐 칸'으로 세게 기억한 값을 비운다 (같은 숫자인지가 결과로 드러나지 않게)
   */
  focus: `(a) => {
    ${H}
    const p = cur()
    if (!p) return null
    if (a.start) { p.focus(); if (p.select) p.select(); if (globalThis.__idePinVals) globalThis.__idePinVals.set(p, '') }
    const e = deepActive()
    if (!e || !textEntry(e) || (a.start && e !== p)) return null
    if (!globalThis.__ideFilled) globalThis.__ideFilled = new WeakSet()
    globalThis.__ideFilled.add(e)
    return descOf(e)
  }`,
  view: `() => ({ w: innerWidth, h: innerHeight, sx: scrollX, sy: scrollY, dpr: devicePixelRatio || 1 })`
  }
}

// ── 그림 비교 ──

export interface Pixels {
  w: number
  h: number
  /** 픽셀당 바이트 */
  n: number
  data: Uint8Array
}

/** 캡처 PNG(8비트, 인터레이스 없음)를 픽셀로 푼다. 다른 형식이면 null */
export function decodePng(b: Buffer): Pixels | null {
  if (b.length < 33 || b.readUInt32BE(0) !== 0x89504e47) return null
  const w = b.readUInt32BE(16)
  const h = b.readUInt32BE(20)
  const n = b[25] === 6 ? 4 : b[25] === 2 ? 3 : 0
  if (b[24] !== 8 || !n || b[28] !== 0 || !w || !h || w * h > 40_000_000) return null
  const idat: Buffer[] = []
  for (let i = 8; i + 12 <= b.length; ) {
    const len = b.readUInt32BE(i)
    if (b.toString('latin1', i + 4, i + 8) === 'IDAT') idat.push(b.subarray(i + 8, i + 8 + len))
    i += 12 + len
  }
  let raw: Buffer
  try {
    raw = inflateSync(Buffer.concat(idat))
  } catch {
    return null
  }
  const row = w * n
  if (raw.length < (row + 1) * h) return null
  const out = new Uint8Array(row * h)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)]
    for (let x = 0; x < row; x++) {
      const at = y * row + x
      const a = x >= n ? out[at - n] : 0
      const up = y ? out[at - row] : 0
      const c = x >= n && y ? out[at - row - n] : 0
      let p = 0
      if (f === 1) p = a
      else if (f === 2) p = up
      else if (f === 3) p = (a + up) >> 1
      else if (f === 4) {
        const da = Math.abs(up - c)
        const db = Math.abs(a - c)
        const dc = Math.abs(a + up - 2 * c)
        p = da <= db && da <= dc ? a : db <= dc ? up : c
      }
      out[at] = raw[y * (row + 1) + 1 + x] + p
    }
  }
  return { w, h, n, data: out }
}

/** (x, y) 비율 둘레 가로 rx·세로 ry 픽셀 안에서 다른 픽셀 수. 크기가 다르면 무한대 */
export function patchDiff(a: Pixels, b: Pixels, x: number, y: number, rx: number, ry: number): number {
  if (a.w !== b.w || a.h !== b.h || a.n !== b.n) return Infinity
  const cx = Math.round(x * (a.w - 1))
  const cy = Math.round(y * (a.h - 1))
  let off = 0
  for (let j = Math.max(0, cy - ry); j <= Math.min(a.h - 1, cy + ry); j++)
    for (let i = Math.max(0, cx - rx); i <= Math.min(a.w - 1, cx + rx); i++) {
      const at = (j * a.w + i) * a.n
      if (Math.abs(a.data[at] - b.data[at]) + Math.abs(a.data[at + 1] - b.data[at + 1]) + Math.abs(a.data[at + 2] - b.data[at + 2]) > 24) off++
    }
  return off
}

/**
 * 배열이 통째로 바뀐 것으로 볼 만큼 다른가: 가로 3 × 세로 4로 나눈 칸의 절반 넘게 달라졌는가.
 * 누름 효과나 찍힌 점(●)만 달라진 것은 아니라고 본다. 크기가 다르면 알 수 없으므로 아니라고 본다
 */
export function reshuffled(a: Pixels, b: Pixels): boolean {
  if (a.w !== b.w || a.h !== b.h || a.n !== b.n) return false
  let tiles = 0
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 3; c++) {
      const [x0, x1] = [c, c + 1].map((v) => Math.floor((v * a.w) / 3))
      const [y0, y1] = [r, r + 1].map((v) => Math.floor((v * a.h) / 4))
      let off = 0
      for (let y = y0; y < y1; y += 2)
        for (let x = x0; x < x1; x += 2) {
          const at = (y * a.w + x) * a.n
          if (Math.abs(a.data[at] - b.data[at]) + Math.abs(a.data[at + 1] - b.data[at + 1]) + Math.abs(a.data[at + 2] - b.data[at + 2]) > 24) off++
        }
      if (off > ((x1 - x0) * (y1 - y0)) / 4 / 200) tiles++
    }
  return tiles > 6
}

// ── 본체 ──

/** 보이는 부분이 이보다 작으면 누를 수 없는 것으로 본다 (보통 입력칸은 높이 20 안팎) */
const MIN_SIDE = { pad: 24, input: 8 }
/** 누를 자리 둘레에서 이만큼(CSS 픽셀 넓이)까지 다른 것은 같은 그림으로 본다 */
const SLACK = 2
/** 숫자판을 다시 그리는 동안 잠깐 사라진 것을 기다리는 시간 */
const REDRAW_MS = 1500
/** 배열이 바뀐 뒤 눌림 효과가 멈추기를 이만큼까지 지켜본다 */
const FAST_MS = 600
/** 배열이 바뀌지 않았으면 적어도 이만큼, 그리고 문서가 QUIET_MS 동안 잠잠할 때까지(길어도 SETTLE_MS) 기다린다. 일반 settle과 같은 값 */
const MIN_MS = 210
const QUIET_MS = 150
const SETTLE_MS = 2000
/** 잇달아 이만큼 바뀌면 그만둔다 */
const MAX_CHANGED = 4

interface Area {
  x: number
  y: number
  w: number
  h: number
  sx: number
  sy: number
  dpr: number
  /** 대상 문서의 왼쪽 위가 최상위 화면에서 있는 자리 */
  ox: number
  oy: number
}
interface Shot {
  data: string
  px: Pixels
  area: Area
}

const bare = (u: string): string => u.split('#')[0]
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function openPin(host: PinHost, H: string, target: { ref: string; selector: string }): Promise<PinPage> {
  const F = pinFns(H)
  const key = host.tab.key
  const first = await host.docs()
  const m = await host.run<{ mode?: 'pad' | 'input'; error?: string }>(F.mark, target)
  if (m.error === 'readonly') throw new Error('이 칸은 읽기 전용이라 숫자를 넣을 수 없습니다. 화면에 뜬 숫자판을 감싼 요소를 대상으로 부르세요')
  if (m.error === 'wide') throw new Error('페이지 전체나 iframe 자체는 대상으로 쓸 수 없습니다. 숫자판을 감싼 요소(iframe 안이면 "f2:e5" ref나 frame과 selector)를 고르세요')
  if (m.error || !m.mode) throw new Error(target.ref ? 'STALE_REF: 요소가 없습니다. 최신 결과의 ref를 쓰세요.' : 'selector에 맞는 요소가 없습니다')
  await host.runAll(F.fields, { start: true })

  let shown: { px: Pixels; area: Area } | null = null
  let changed = 0
  /** 누른 뒤 이미 확정한 새 그림. shot()이 한 번 쓰고 버린다 */
  let ready: Shot | null = null

  /** 엔진·페이지 오류를 코드로 바꾼다. 원래 글은 버린다 */
  const coded = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn()
    } catch (e) {
      if (e instanceof PinStop) throw e
      if (e instanceof UserControlError) throw new PinStop('held')
      if (e instanceof TabClosedError || !host.tab.alive()) throw new PinStop('closed')
      throw new PinStop('error')
    }
  }

  const check = async (): Promise<void> => {
    if (!host.tab.alive() || host.tab.key !== key) throw new PinStop('closed')
    const now = await host.docs()
    const judge = (was: DocId, is: DocId | null) => {
      if (!is) throw new PinStop('gone')
      if (is.origin !== was.origin) throw new PinStop('origin')
      if (is.loader !== was.loader || bare(is.url) !== bare(was.url)) throw new PinStop('moved')
    }
    judge(first.top, now.top)
    if (first.frame) judge(first.frame, now.frame)
  }

  const area = async (): Promise<Area> => {
    let r: { x: number; y: number; w: number; h: number } | null = null
    for (const until = Date.now() + REDRAW_MS; ; await sleep(100)) {
      r = await host.run(F.rect, null)
      if (r || Date.now() > until) break
      await check() // 이동한 것이면 기다리지 않는다
    }
    if (!r) throw new PinStop('gone')
    const [v, o] = await Promise.all([
      host.top<{ w: number; h: number; sx: number; sy: number; dpr: number }>(F.view, null),
      first.frame ? host.toTop(0, 0, false) : { x: 0, y: 0 }
    ])
    const x = Math.max(0, r.x + o.x)
    const y = Math.max(0, r.y + o.y)
    const w = Math.min(v.w, r.x + o.x + r.w) - x
    const h = Math.min(v.h, r.y + o.y + r.h) - y
    if (Math.min(w, h) < MIN_SIDE[m.mode!]) throw new PinStop('gone')
    return { x, y, w, h, sx: v.sx, sy: v.sy, dpr: v.dpr, ox: o.x, oy: o.y }
  }

  const capture = async (at?: Area): Promise<Shot> => {
    const a = at ?? (await area())
    // 폰에서도 또렷하게 가로 900픽셀쯤으로 찍되 두 배를 넘기지 않는다
    const scale = Math.min(2, Math.max(1, 900 / (a.w * a.dpr)))
    const r = await host.tab.cdp<{ data: string }>('Page.captureScreenshot', { format: 'png', clip: { x: a.x + a.sx, y: a.y + a.sy, width: a.w, height: a.h, scale }, captureBeyondViewport: false })
    const px = decodePng(Buffer.from(r.data, 'base64'))
    if (!px) throw new PinStop('error')
    return { data: r.data, px, area: a }
  }

  const learn = async (end = false): Promise<number> => {
    const got = await host.runAll<{ fields: FieldDesc[]; len: number }>(F.fields, { end })
    host.hide(got.flatMap((x) => x.fields))
    return got.reduce((n, x) => n + x.len, 0)
  }

  /** 그 자리를 실제로 받는 것이 대상인지 문서마다 확인하고 누른다. 확인은 함께 하고, 모두 끝난 뒤에만 누른다 */
  const tap = async (a: Area, x: number, y: number, alive: () => boolean): Promise<void> => {
    const at = { x: x - a.ox, y: y - a.oy }
    const covered = async (): Promise<void> => {
      if (first.frame) await host.toTop(at.x, at.y, true).catch((e) => Promise.reject(e instanceof UserControlError || e instanceof TabClosedError ? e : new PinStop('gone')))
    }
    const [now, hit, top] = await Promise.allSettled([check(), host.run<boolean>(F.hit, at), covered()])
    // 이동·출처 바뀜을 먼저 알린다: 문서가 바뀌면 나머지 확인도 함께 실패한다
    for (const r of [now, hit, top]) if (r.status === 'rejected') throw r.reason
    if (hit.status !== 'fulfilled' || !hit.value) throw new PinStop('gone')
    if (alive()) await host.click(x, y)
  }

  /** 눌림 효과가 가라앉아 잇단 두 장이 같아질 때까지 (시계처럼 늘 바뀌는 것이 있으면 몇 번 보고 그대로 쓴다) */
  const steady = async (): Promise<Shot> => {
    let c = await capture()
    for (let i = 0; i < 4; i++) {
      await sleep(60)
      const next = await capture()
      const still = next.data === c.data
      c = next
      if (still) break
    }
    return c
  }

  /**
   * 누른 뒤의 새 그림. 배열이 통째로 바뀌고 잇단 두 장이 같으면 바로 쓴다.
   * 점만 찍혔거나 그대로면 아직 섞기 전일 수 있으므로, 그사이에도 계속 보면서 문서가 잠잠해질 때까지 기다린 뒤 멈춘 그림을 쓴다.
   * 이동 중이면 null (일반 안정화로 간다)
   */
  const settled = async (was: Pixels): Promise<Shot | null> => {
    const t = Date.now()
    const loading = () => host.tab.isLoading().catch(() => true)
    let c = await capture()
    let moved = reshuffled(was, c.px)
    for (;;) {
      const next = await capture()
      const still = next.data === c.data
      c = next
      if (!still) moved = reshuffled(was, c.px)
      else if (moved) return (await loading()) ? null : c
      const past = Date.now() - t
      if (moved ? past < FAST_MS : past < MIN_MS) continue
      if (moved || past > SETTLE_MS || (await host.run<number>(F.quiet, {})) >= QUIET_MS) break
    }
    return (await loading()) ? null : steady()
  }

  return {
    mode: m.mode,
    origin: first.top.origin,
    ...(first.frame && first.frame.origin !== first.top.origin ? { frameOrigin: first.frame.origin } : {}),
    check: () => coded(check),
    shot: () =>
      coded(async () => {
        const c = ready ?? (await steady())
        ready = null
        shown = { px: c.px, area: c.area }
        return { image: 'data:image/png;base64,' + c.data, w: Math.round(c.area.w), h: Math.round(c.area.h) }
      }),
    press: (fx, fy, alive) =>
      coded(async () => {
        ready = null
        const was = shown
        if (!was) throw new PinStop('error')
        const alike = async (): Promise<Shot | null> => {
          // 지켜보기를 건 뒤에 찍는다: 찍은 뒤 누르기 전에 섞이면 누름이 버려진다
          const a = await area()
          await host.run(F.guard, { x: a.x + fx * a.w - a.ox, y: a.y + fy * a.h - a.oy })
          const c = await capture(a)
          if (Math.abs(c.area.w - was.area.w) > 1 || Math.abs(c.area.h - was.area.h) > 1) return null
          // 단추 가장자리를 눌러도 그 단추의 숫자가 들어오게 넉넉히 본다 (가로 3칸, 세로 4칸 숫자판의 반 칸 + 여유)
          const k = c.px.w / c.area.w
          const rx = Math.round(Math.max(26, c.area.w / 6 + 12) * k)
          const ry = Math.round(Math.max(26, c.area.h / 8 + 12) * k)
          return patchDiff(was.px, c.px, fx, fy, rx, ry) <= SLACK * k * k ? c : null
        }
        const unguard = () => host.run<boolean>(F.unguard, null).catch(() => false)
        const miss = (): 'changed' => {
          if (++changed >= MAX_CHANGED) throw new PinStop('unsteady')
          return 'changed'
        }
        // 이동·출처 확인과 다시 찍기를 함께 하고, 확인의 결과를 먼저 본다
        const [now, seen] = await Promise.allSettled([check(), alike()])
        for (const r of [now, seen]) if (r.status === 'rejected') throw r.reason
        let c = seen.status === 'fulfilled' ? seen.value : null
        for (let i = 0; !c && i < 4; i++) {
          await sleep(130) // 깜박이는 커서처럼 잠깐 다른 것일 수 있다
          c = await alike()
        }
        if (!c) {
          await unguard()
          return miss()
        }
        const a = c.area
        await tap(a, a.x + fx * a.w, a.y + fy * a.h, alive)
        if (await unguard()) return miss()
        changed = 0
        await Promise.all([host.tab.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 }), host.run(F.blur, null).catch(() => {}), host.run(F.quiet, { start: true }).catch(() => 0)])
        const known = learn().catch(() => 0)
        ready = await settled(c.px).catch((e) => {
          if (e instanceof UserControlError || e instanceof TabClosedError) throw e
          return null // 숫자판이 사라졌거나 이동 중: 안정화한 뒤 PinHub의 확인이 까닭을 가린다
        })
        await known
        if (!ready) {
          await host.settle()
          await learn().catch(() => {})
        }
        return 'pressed'
      }),
    type: (digits, alive) =>
      coded(async () => {
        await check()
        const a = await area()
        await tap(a, a.x + a.w / 2, a.y + a.h / 2, alive)
        if (!alive()) return
        const f = await host.run<FieldDesc | null>(F.focus, { start: true })
        if (!f) throw new PinStop('rejected')
        host.hide([f])
        for (const [i, d] of [...digits].entries()) {
          // 한 글자씩 넣는다: 칸이 여러 개로 나뉜 화면은 다음 칸으로 저절로 넘어간다
          if (i) {
            await check()
            const next = await host.run<FieldDesc | null>(F.focus, {})
            if (!next) throw new PinStop('rejected')
            host.hide([next])
          }
          if (!alive()) return
          const k = { key: d, code: 'Digit' + d, windowsVirtualKeyCode: 48 + Number(d) }
          await host.tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', text: d, ...k })
          await host.tab.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k })
        }
        await host.settle()
        try {
          await check()
        } catch (e) {
          // 마지막 자리에서 저절로 넘어가는 화면: 다 넣은 뒤 같은 사이트 안에서 바뀐 것은 정상이다
          if (e instanceof PinStop && (e.why === 'moved' || e.why === 'gone')) return
          throw e
        }
        if ((await learn()) < digits.length) throw new PinStop('rejected')
      }),
    end: async () => {
      shown = null
      ready = null
      await host.run(F.quiet, { end: true }).catch(() => 0)
      await sleep(200) // 마지막 누름이 늦게 채우는 칸까지 가린다
      await learn(true)
    }
  }
}
