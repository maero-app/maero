import type { BackgroundCommandInfo, SubagentInfo } from '@shared/types'
import { tr } from './i18n'

/** 한 소유자 아래에 기본으로 보일 서브에이전트 수. 넘으면 "외 N개" 노드로 접는다 */
export const SUB_VISIBLE = 3

export const subNodeId = (id: string): string => `sub:${id}`
export const subMoreId = (ownerId: string): string => `submore:${ownerId}`

/** 경과 시간 표시: 45초, 3분 12초, 1시간 5분 */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return tr('s2', { v: s })
  const m = Math.floor(s / 60)
  if (m < 60) return tr('minS', { v: m, v2: s % 60 })
  return tr('hMin', { n: Math.floor(m / 60), v: m % 60 })
}

export function elapsedOf(s: SubagentInfo, now: number): number {
  return (s.status === 'running' ? now : s.endedAt ?? now) - s.startedAt
}

/** 그래프에 매달리는 것 하나: 서브에이전트, 또는 같은 모양으로 맞춘 백그라운드 명령 */
export type GraphSub = SubagentInfo & { command?: true }

/** 도는 백그라운드 명령을 서브에이전트 노드 모양으로. 끝난 명령은 그리지 않는다 */
export function commandNodes(list: BackgroundCommandInfo[]): GraphSub[] {
  return list
    .filter((c) => c.status === 'running')
    .map((c) => ({ ...c, title: c.title || tr('backgroundCommand'), command: true, kind: tr('backgroundCommand'), background: true, prompt: '', result: '', toolCount: 0, lastActivity: '' }))
}

/** 대화별로 지금 도는 서브에이전트·명령 수 (부모 노드에 표시) */
export function runningByOwner(list: GraphSub[]): Map<string, { subagents: number; commands: number }> {
  const out = new Map<string, { subagents: number; commands: number }>()
  for (const s of list) {
    if (s.status !== 'running') continue
    const c = out.get(s.ownerId) ?? { subagents: 0, commands: 0 }
    c[s.command ? 'commands' : 'subagents']++
    out.set(s.ownerId, c)
  }
  return out
}

/** 소유자별로 묶는다 (시작 순서 유지) */
export function groupByOwner(list: GraphSub[]): Map<string, GraphSub[]> {
  const out = new Map<string, GraphSub[]>()
  for (const s of [...list].sort((a, b) => a.startedAt - b.startedAt)) out.set(s.ownerId, [...(out.get(s.ownerId) ?? []), s])
  return out
}

/** 보일 것을 고른다: 실행 중인 것을 먼저, 나머지는 최근 순. 펼쳤으면 전부 */
export function pickVisible(items: GraphSub[], expanded: boolean, cap = SUB_VISIBLE): { shown: GraphSub[]; hidden: number } {
  if (expanded || items.length <= cap) return { shown: items, hidden: 0 }
  const ranked = [...items].sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || b.startedAt - a.startedAt)
  const shown = ranked.slice(0, cap).sort((a, b) => a.startedAt - b.startedAt)
  return { shown, hidden: items.length - shown.length }
}

export interface OwnerPos {
  x: number
  y: number
  main: boolean
}

export interface SubNodeSpec {
  id: string
  x: number
  y: number
  sub?: GraphSub
  more?: { ownerId: string; hidden: number; expanded: boolean }
}
export interface SubEdgeSpec {
  id: string
  source: string
  target: string
  status: SubagentInfo['status']
}

const ROW = 72

/**
 * 서브에이전트 노드 위치. 메인 것은 메인 노드 오른쪽에, 작업자 것은 그 노드 아래에 세로로 쌓는다.
 * ownerPos는 소유자 세션 노드의 왼쪽 위 좌표(너비 192). 알 수 없는 소유자의 것은 그리지 않는다.
 */
export function layoutSubagents(
  list: GraphSub[],
  ownerPos: Map<string, OwnerPos>,
  expanded: Set<string>,
  workerTop: number,
  cap = SUB_VISIBLE
): { nodes: SubNodeSpec[]; edges: SubEdgeSpec[] } {
  const nodes: SubNodeSpec[] = []
  const edges: SubEdgeSpec[] = []
  for (const [owner, items] of groupByOwner(list)) {
    const pos = ownerPos.get(owner)
    if (!pos) continue
    const { shown, hidden } = pickVisible(items, expanded.has(owner), cap)
    const x = pos.main ? pos.x + 192 + 48 : pos.x + 8
    const y0 = pos.main ? pos.y : workerTop
    const ids = new Set(shown.map((s) => s.id))
    shown.forEach((s, i) => {
      nodes.push({ id: subNodeId(s.id), x, y: y0 + i * ROW, sub: s })
      const viaParent = s.parentSubagentId && ids.has(s.parentSubagentId)
      edges.push({ id: `e-${subNodeId(s.id)}`, source: viaParent ? subNodeId(s.parentSubagentId!) : owner, target: subNodeId(s.id), status: s.status })
    })
    if (hidden > 0 || (expanded.has(owner) && items.length > cap)) {
      nodes.push({ id: subMoreId(owner), x, y: y0 + shown.length * ROW, more: { ownerId: owner, hidden, expanded: expanded.has(owner) } })
    }
  }
  return { nodes, edges }
}

export function runningSubagents(list: GraphSub[]): number {
  return list.filter((s) => s.status === 'running').length
}
