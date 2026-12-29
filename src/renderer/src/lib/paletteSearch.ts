import { defaultFilter } from 'cmdk'
import type { ProjectInfo } from '@shared/projects'
import { groupRows, type ConvRow } from './projectRows'

/** Cmd+K에서 고르는 명령 (화면에 그리는 데 쓰는 것은 CommandPalette의 PaletteItem) */
export interface CommandLike {
  id: string
  group: string
  label: string
  keywords?: string[]
}

export type PaletteGroup<T> = { kind: 'commands'; name: string; frequent?: true; items: T[] } | { kind: 'projects'; items: ProjectInfo[]; more: number } | { kind: 'chats'; recent?: true; items: ConvRow[]; more: number }

export const RECENT_CHATS = 6
export const FREQUENT_COMMANDS = 7
/** 한 번에 그리는 수. 대화가 수천 개여도 화면에는 이만큼씩만 둔다 */
export const PALETTE_PAGE = 30
/** 쓴 기록이 없을 때 보이는 명령 */
const FIRST_COMMANDS = ['n-claude', 'n-codex', 'n-orch', 'n-term', 'settings', 'history', 'browser']

const norm = (s: string) => s.normalize('NFC').toLowerCase()
/** 이름이 얼마나 맞나: 같다 3, 앞이 같다 2, 들어 있다 1 */
const tier = (name: string, q: string) => {
  const n = norm(name)
  return n === q ? 3 : n.startsWith(q) ? 2 : n.includes(q) ? 1 : 0
}
const commandTier = (c: CommandLike, q: string) => Math.max(tier(c.label, q), ...c.label.split(' › ').map((p) => tier(p, q)), c.keywords?.some((k) => norm(k).includes(q)) ? 1 : 0)

/**
 * Cmd+K에 보일 것. 프로젝트와 대화를 찾는 범위는 왼쪽 "프로젝트와 대화 찾기"와 같다 (groupRows: 닫힌 대화 포함, 이름과 마지막 글, 이름이 맞는 프로젝트의 대화 모두).
 * 이름이 맞는 대화를 앞에 두고, 명령 이름이 더 잘 맞을 때만 명령을 위로 올린다 (맞는 정도가 같으면 대화가 먼저).
 */
export function searchPalette<T extends CommandLike>(o: { commands: T[]; rows: ConvRow[]; projects: ProjectInfo[]; query: string; used?: Record<string, number>; currentId?: string | null; limit?: number }): PaletteGroup<T>[] {
  const q = norm(o.query).trim()
  const limit = o.limit ?? PALETTE_PAGE
  if (!q) {
    const recent = o.rows.filter((r) => !r.openChatId || r.openChatId !== o.currentId).slice(0, RECENT_CHATS)
    const uses = (c: T) => (o.used && Object.hasOwn(o.used, c.id) ? o.used[c.id] : 0)
    const first = (c: T) => FIRST_COMMANDS.indexOf(c.id)
    const frequent = o.commands
      .filter((c) => uses(c) > 0 || first(c) >= 0)
      .sort((a, b) => uses(b) - uses(a) || first(a) - first(b))
      .slice(0, FREQUENT_COMMANDS)
    return [
      ...(recent.length ? [{ kind: 'chats' as const, recent: true as const, items: recent, more: 0 }] : []),
      ...(frequent.length ? [{ kind: 'commands' as const, name: '', frequent: true as const, items: frequent }] : [])
    ]
  }

  const scored = o.commands.map((c) => ({ c, score: defaultFilter!(c.label.normalize('NFC'), q, c.keywords) })).filter((x) => x.score > 0)
  scored.sort((a, b) => b.score - a.score)
  const groups = new Map<string, T[]>()
  for (const { c } of scored) groups.set(c.group, [...(groups.get(c.group) ?? []), c])
  const commands = [...groups].map(([name, items]) => ({ kind: 'commands' as const, name, items }))

  const g = groupRows(o.rows, o.projects, q)
  const found = [...g.pinned, ...g.recent]
  const projects = found.map((x) => x.project).filter((p) => tier(p.name, q) > 0)
  const hits = new Set([...g.favorites, ...found.flatMap((x) => x.rows), ...g.general])
  const named: ConvRow[] = []
  const others: ConvRow[] = []
  let best = Math.max(0, ...projects.map((p) => tier(p.name, q)))
  for (const r of o.rows) {
    if (!hits.has(r)) continue
    const t = tier(r.title, q)
    best = Math.max(best, t)
    ;(t ? named : others).push(r)
  }
  const chats = [...named, ...others]
  const things: PaletteGroup<T>[] = [
    ...(projects.length ? [{ kind: 'projects' as const, items: projects.slice(0, limit), more: Math.max(0, projects.length - limit) }] : []),
    ...(chats.length ? [{ kind: 'chats' as const, items: chats.slice(0, limit), more: Math.max(0, chats.length - limit) }] : [])
  ]
  return scored.some((x) => commandTier(x.c, q) > best) ? [...commands, ...things] : [...things, ...commands]
}

const USED_KEY = 'paletteUsed'
/** 대화 id가 든 명령(열기, 옆에 열기)은 세지 않는다 */
const counted = (id: string) => !/^(open|beside)-/.test(id)

/** 명령마다 고른 횟수. 이 맥의 화면 저장소에만 남는다 */
export function loadUsed(): Record<string, number> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(USED_KEY) ?? 'null')
    if (v && typeof v === 'object' && !Array.isArray(v)) return Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === 'number' && e[1] > 0))
  } catch {
    /* 처음 상태로 */
  }
  return {}
}
export function countUse(id: string): void {
  if (!counted(id)) return
  const used = loadUsed()
  localStorage.setItem(USED_KEY, JSON.stringify({ ...used, [id]: (used[id] ?? 0) + 1 }))
}
