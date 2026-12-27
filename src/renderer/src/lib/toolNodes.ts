import { MCP_PREFIX, MCP_SERVER } from '@shared/identity'
import type { ChatEvent } from '@shared/types'

export type ToolState = { name: string; status: 'running' | 'done' | 'failed'; since: number }
export type ToolMap = Map<string, ToolState>

/** 그래프에 둘 도구 노드의 최대 개수. 넘으면 오래된 것부터 버린다 */
export const MAX_TOOL_NODES = 50
/** running 상태로 이 시간이 지나면 강제로 지운다 (완료 이벤트 누락 대비 안전장치) */
export const TOOL_TTL = 10 * 60 * 1000

/** 브리지 도구 이름만 통과시키고 접두사를 뗀다 (Claude: mcp__서버__x, Codex: 서버.x) */
export function bridgeToolName(name: string): string | null {
  const short = name.startsWith(MCP_PREFIX) ? name.slice(MCP_PREFIX.length) : name.replace(new RegExp(`^${MCP_SERVER}[./]`), '')
  return short !== name ? short : null
}

/**
 * 도구 이벤트 하나를 반영한다. 완료/실패 이벤트는 name이 비어 있을 수 있으므로 toolId로만 짝짓는다
 * (규약: shared/types.ts의 ChatEvent 주석). 이름이 없고 맵에도 없는 toolId는 브리지 도구가 아니므로 무시한다.
 */
export function applyToolEvent(cur: ToolMap, ev: ChatEvent, now: number): ToolMap {
  if (ev.type !== 'tool') return cur
  const prev = cur.get(ev.toolId)
  const name = bridgeToolName(ev.name) ?? prev?.name
  if (!name) return cur
  const next = new Map(cur)
  next.set(ev.toolId, { name, status: ev.status, since: prev?.since ?? now })
  while (next.size > MAX_TOOL_NODES) next.delete(next.keys().next().value as string)
  return next
}

/** 턴 종료·중지 같은 때: running인 노드를 모두 지운다 (끝난 노드는 자기 타이머가 지운다) */
export function dropRunning(cur: ToolMap): ToolMap {
  const next: ToolMap = new Map()
  for (const [id, t] of cur) if (t.status !== 'running') next.set(id, t)
  return next.size === cur.size ? cur : next
}

/** TTL을 넘긴 running 노드를 골라낸다 */
export function expireTools(cur: ToolMap, now: number, ttl = TOOL_TTL): { map: ToolMap; expired: [string, ToolState][] } {
  const expired = [...cur].filter(([, t]) => t.status === 'running' && now - t.since > ttl)
  if (!expired.length) return { map: cur, expired }
  const next = new Map(cur)
  for (const [id] of expired) next.delete(id)
  return { map: next, expired }
}

export function runningCount(cur: ToolMap): number {
  let n = 0
  for (const t of cur.values()) if (t.status === 'running') n++
  return n
}
