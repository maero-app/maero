import type { Node, NodeChange } from '@xyflow/react'

export type NodeSizes = Record<string, { width: number; height: number }>

/**
 * React Flow가 잰 노드 크기를 모은다. 바뀐 것이 없으면 같은 객체를 돌려준다.
 * onNodesChange가 주는 것은 배열이 아니라 반복할 수 있는 NodeChangeset이다
 */
export function applySizes(cur: NodeSizes, changes: Iterable<NodeChange>): NodeSizes {
  let next = cur
  for (const c of changes) {
    if (c.type !== 'dimensions' || !c.dimensions) continue
    const { width, height } = c.dimensions
    if (next[c.id]?.width === width && next[c.id]?.height === height) continue
    next = { ...next, [c.id]: { width, height } }
  }
  return next
}

/**
 * 잰 크기를 노드에 다시 붙인다. 노드 객체를 새로 만들 때 measured가 없으면 React Flow는 다시 잴 때까지 노드를 숨기는데,
 * 이벤트가 몰려 연달아 새로 만들면 다시 재지 못하고 모든 노드가 숨은 채 남는다.
 */
export function withSizes(nodes: Node[], sizes: NodeSizes): Node[] {
  return nodes.map((n) => (sizes[n.id] ? { ...n, measured: sizes[n.id] } : n))
}
