/**
 * 작업 영역의 칸 배치 (순수). 배치는 나무다: 잎은 칸의 열쇠(chatId나 터미널 id), 가지는 가로(row)나 세로(col)로 똑같이 나눈 묶음.
 * 화면에 없는 대화는 배치에 없을 뿐 메인에서 계속 돈다.
 */
export type PaneNode = string | { dir: 'row' | 'col'; items: PaneNode[] }
export type Side = 'left' | 'right' | 'top' | 'bottom'
export type Zone = Side | 'center'
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** 칸의 최소 크기. 이보다 좁아지면 나누지 않는다 */
export const MIN_PANE_W = 400
export const MIN_PANE_H = 360
/** 접은 칸의 두께와 칸 사이 선 */
export const STRIP = 40
export const GAP = 1

export const paneKeys = (n: PaneNode | null): string[] => (n === null ? [] : typeof n === 'string' ? [n] : n.items.flatMap(paneKeys))

/** 빈 묶음은 없애고, 하나뿐이면 벗기고, 같은 방향으로 겹친 묶음은 펼친다 */
function group(dir: 'row' | 'col', items: (PaneNode | null)[]): PaneNode | null {
  const flat = items.flatMap((i): PaneNode[] => (i === null ? [] : typeof i !== 'string' && i.dir === dir ? i.items : [i]))
  return flat.length > 1 ? { dir, items: flat } : (flat[0] ?? null)
}

/** 잎마다 바꾼다. null이면 그 칸을 뺀다 */
function mapPanes(n: PaneNode | null, f: (key: string) => PaneNode | null): PaneNode | null {
  if (n === null) return null
  return typeof n === 'string' ? f(n) : group(n.dir, n.items.map((i) => mapPanes(i, f)))
}

export const removePanes = (n: PaneNode | null, gone: string[]): PaneNode | null => (paneKeys(n).some((k) => gone.includes(k)) ? mapPanes(n, (k) => (gone.includes(k) ? null : k)) : n)

/** target 옆에 key를 놓는다. key가 이미 다른 칸에 있으면 그 칸에서 옮겨 온다 */
export function splitPane(n: PaneNode | null, target: string, side: Side, key: string): PaneNode | null {
  if (target === key) return n
  const dir = side === 'left' || side === 'right' ? 'row' : 'col'
  return mapPanes(removePanes(n, [key]), (k) => (k !== target ? k : group(dir, side === 'left' || side === 'top' ? [key, k] : [k, key])))
}

/** target 칸의 내용을 key로 바꾼다. key가 이미 다른 칸에 있으면 두 칸이 자리를 바꾼다 */
export const putPane = (n: PaneNode | null, target: string, key: string): PaneNode | null => mapPanes(n, (k) => (k === target ? key : k === key ? target : k))

const allFolded = (n: PaneNode, folded: string[]): boolean => paneKeys(n).every((k) => folded.includes(k))

/** 칸마다 놓일 자리. 접은 칸은 40px만 쓰고, 나머지가 남은 자리를 똑같이 나눈다 */
export function layoutRects(n: PaneNode | null, box: Rect, folded: string[] = []): Map<string, Rect> {
  const out = new Map<string, Rect>()
  const place = (node: PaneNode, at: Rect, root: boolean): void => {
    if (typeof node === 'string') return void out.set(node, root && folded.includes(node) ? { ...at, w: Math.min(STRIP, at.w) } : at)
    const row = node.dir === 'row'
    const strips = node.items.filter((i) => allFolded(i, folded)).length
    const open = node.items.length - strips
    const room = (row ? at.w : at.h) - GAP * (node.items.length - 1)
    // 묶음 전체가 접혀 이미 40px만 받았으면 그 안에서는 길이를 똑같이 나눈다
    const strip = open || root ? STRIP : room / strips
    let pos = row ? at.x : at.y
    for (const i of node.items) {
      const size = Math.max(0, allFolded(i, folded) ? strip : (room - strips * strip) / open)
      place(i, row ? { ...at, x: pos, w: size } : { ...at, y: pos, h: size }, false)
      pos += size + GAP
    }
  }
  if (n !== null) place(n, box, true)
  return out
}

/** 펼친 칸이 모두 최소 크기를 지키는가 */
export const roomy = (n: PaneNode | null, box: Rect, folded: string[] = []): boolean => [...layoutRects(n, box, folded)].every(([k, r]) => folded.includes(k) || (r.w >= MIN_PANE_W && r.h >= MIN_PANE_H))

/**
 * 화면이 좁아(창 줄이기, 브라우저 열기) 최소 크기를 못 지키면 나중에 본 칸부터 남기고 잠시 감춘다.
 * 저장된 배치는 그대로라 넓어지면 돌아온다. recent: 본 순서 (마지막이 지금 보는 칸)
 */
export function fitLayout(n: PaneNode | null, box: Rect, folded: string[], recent: string[]): PaneNode | null {
  let cur = n
  while (!roomy(cur, box, folded)) {
    const open = paneKeys(cur).filter((k) => !folded.includes(k))
    if (open.length < 2) return cur
    // 본 적 없는 칸, 오래전에 본 칸 순으로 감춘다. 같으면 뒤쪽 칸부터
    const drop = open.reduce((a, b) => (recent.lastIndexOf(b) <= recent.lastIndexOf(a) ? b : a))
    cur = removePanes(cur, [drop])
  }
  return cur
}

/** 목록에서 고른 대화를 보인다: 이미 있으면 그대로, 아니면 보고 있는 칸(slot)의 내용을 바꾼다. 칸을 늘리지 않는다 */
export function showIn(n: PaneNode | null, key: string, slot: string | null): PaneNode {
  const keys = paneKeys(n)
  if (n === null || !keys.length) return key
  if (keys.includes(key)) return n
  // 모두 접혀 있으면 바꿀 칸이 없다: 접은 줄 옆의 빈자리에 연다
  return (slot && keys.includes(slot) ? putPane(n, slot, key) : splitPane(n, keys[keys.length - 1], 'right', key)) ?? key
}

/** 끌어다 놓기와 "옆에 나누어 열기". 나눌 자리가 없으면 그 칸을 바꾼다 (zone이 center로 돌아온다) */
export function dropIn(n: PaneNode | null, key: string, target: string | null, zone: Zone, box: Rect, folded: string[]): { layout: PaneNode; zone: Zone } {
  if (n === null || target === null) return { layout: key, zone: 'center' }
  if (target === key) return { layout: n, zone: 'center' }
  if (zone !== 'center' && !folded.includes(target)) {
    const split = splitPane(n, target, zone, key)
    if (split && roomy(split, box, folded.filter((k) => k !== key))) return { layout: split, zone }
  }
  return { layout: putPane(n, target, key) ?? key, zone: 'center' }
}

/** 칸 안의 어디를 가리키는가: 가장자리 1/4이면 그쪽, 아니면 가운데 */
export function zoneAt(r: Rect, x: number, y: number): Zone {
  const d: [Side, number][] = [['left', (x - r.x) / r.w], ['right', (r.x + r.w - x) / r.w], ['top', (y - r.y) / r.h], ['bottom', (r.y + r.h - y) / r.h]]
  const [side, near] = d.reduce((a, b) => (b[1] < a[1] ? b : a))
  return near < 0.25 ? side : 'center'
}

/** 놓으면 차지할 자리 (미리 보기) */
export function zoneRect(r: Rect, zone: Zone): Rect {
  const w = r.w / 2
  const h = r.h / 2
  return { center: r, left: { ...r, w }, right: { ...r, x: r.x + w, w }, top: { ...r, h }, bottom: { ...r, y: r.y + h, h } }[zone]
}

// ── 저장 ──

/** 앱을 다시 켜면 chatId가 바뀌므로 대화는 기록 id(ChatInfo.thread)로 적는다. 터미널은 새로고침에만 살아남는다 */
export interface SavedPane {
  /** mac: 상대 맥의 대화. id는 칸 열쇠(shared/mac-remote.ts의 macKey) 그대로다 */
  kind: 'chat' | 'orchestrator' | 'terminal' | 'mac'
  id: string
  folded?: true
}
export type SavedNode = SavedPane | { dir: 'row' | 'col'; items: SavedNode[] }
/** layout이 null이면 사용자가 칸을 모두 닫아 둔 것이다 (저장한 적 없음과 다르다) */
export interface SavedLayout {
  v: 1
  layout: SavedNode | null
  /** 보고 있던 칸의 id */
  focus?: string
}

/** 배치를 저장할 모양으로. ref가 null인 칸(아직 기록이 없는 대화)은 뺀다 */
export function saveLayout(n: PaneNode | null, ref: (key: string) => SavedPane | null, focus: string | null): SavedLayout {
  const walk = (x: PaneNode): SavedNode | null => {
    if (typeof x === 'string') return ref(x)
    const items = x.items.map(walk).filter((i) => i !== null)
    return items.length > 1 ? { dir: x.dir, items } : (items[0] ?? null)
  }
  const at = focus ? ref(focus)?.id : undefined
  return { v: 1, layout: n === null ? null : walk(n), ...(at ? { focus: at } : {}) }
}

const MAX_SAVED = 12

/** 저장한 글을 읽는다. 없거나 모르는 모양이면 null */
export function parseLayout(raw: string | null): SavedLayout | null {
  let left = MAX_SAVED
  const read = (x: unknown, depth: number): SavedNode | null => {
    if (!x || typeof x !== 'object' || depth > MAX_SAVED) return null
    const o = x as Record<string, unknown>
    if ((o.dir === 'row' || o.dir === 'col') && Array.isArray(o.items)) {
      const items = o.items.map((i) => read(i, depth + 1)).filter((i) => i !== null)
      return items.length > 1 ? { dir: o.dir, items } : (items[0] ?? null)
    }
    if ((o.kind !== 'chat' && o.kind !== 'orchestrator' && o.kind !== 'terminal' && o.kind !== 'mac') || typeof o.id !== 'string' || !o.id || --left < 0) return null
    return { kind: o.kind, id: o.id, ...(o.folded === true ? { folded: true as const } : {}) }
  }
  try {
    const o = JSON.parse(raw ?? 'null') as Record<string, unknown> | null
    if (o?.v !== 1) return null
    const layout = read(o.layout, 0)
    if (o.layout !== null && !layout) return null
    return { v: 1, layout, ...(typeof o.focus === 'string' ? { focus: o.focus } : {}) }
  } catch {
    return null
  }
}

export const savedPanes = (n: SavedNode | null): SavedPane[] => (n === null ? [] : 'dir' in n ? n.items.flatMap(savedPanes) : [n])

/** 저장한 배치를 지금 열려 있는 열쇠로 되살린다. 열쇠를 못 찾은 칸은 빠진다 */
export function reviveLayout(saved: SavedLayout, keyOf: (p: SavedPane) => string | undefined): { layout: PaneNode | null; folded: string[]; focus: string | null } {
  const seen = new Set<string>()
  const folded: string[] = []
  let focus: string | null = null
  const walk = (x: SavedNode): PaneNode | null => {
    if ('dir' in x) return group(x.dir, x.items.map(walk))
    const key = keyOf(x)
    if (!key || seen.has(key)) return null
    seen.add(key)
    if (x.folded) folded.push(key)
    if (x.id === saved.focus) focus = key
    return key
  }
  return { layout: saved.layout && walk(saved.layout), folded, focus }
}

/** 배치를 저장하기 전 판에서 넘어왔다 (열린 대화가 모두 창이던 때): 최근 두 개만 칸에 두고 나머지는 목록에 열린 채 둔다 */
export function firstLayout(open: { key: string; at: number }[]): PaneNode | null {
  return group('row', [...open].sort((a, b) => b.at - a.at).slice(0, 2).map((o) => o.key))
}
