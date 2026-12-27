// 도구 호출 묶기·요약(순수). 데스크톱 채팅(renderer/lib/toolGroups.ts가 다시 내보냄)과 폰 채팅이 같은 기준을 쓴다.
// 폰 클라이언트(remote/toolgroup-client.ts)는 이 로직의 ES5 거울이고, tests/unit/tool-groups.test.ts가 둘이 같은 결과인지 확인한다.

export interface ToolItem {
  kind: 'tool'
  toolId: string
  name: string
  input: string
  status: 'running' | 'done' | 'failed'
  output?: string
}

export type Block<T extends { kind: string }> = { kind: 'item'; item: T; index: number } | { kind: 'tools'; key: string; tools: ToolItem[]; index: number }

/** 연속된 도구 항목을 한 덩어리로 묶는다. 어시스턴트 글·사용자 글·오류가 끼면 거기서 끊는다 */
export function groupItems<T extends { kind: string }>(items: T[]): Block<T>[] {
  const out: Block<T>[] = []
  items.forEach((item, index) => {
    if (item.kind !== 'tool') return void out.push({ kind: 'item', item, index })
    const last = out[out.length - 1]
    if (last?.kind === 'tools') last.tools.push(item as unknown as ToolItem)
    else out.push({ kind: 'tools', key: `tools:${(item as unknown as ToolItem).toolId || index}`, tools: [item as unknown as ToolItem], index })
  })
  return out
}

/** 서브에이전트 호출은 그래프에 따로 노드가 있어 도구 그룹에서는 한 줄 항목으로만 보인다 */
export const isSubagentTool = (name: string) => name === 'Agent' || name === 'Task'

/** mcp__서버__이름과 서버.이름에서 접두사를 뗀다 */
export function shortToolName(name: string): string {
  if (!name) return '도구'
  return name.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '').replace(/^[\w-]+\./, '')
}

export interface ToolSummary {
  total: number
  running: number
  failed: number
  /** 이름별 개수, 많은 순(같으면 처음 나온 순) */
  byName: [string, number][]
  /** 실행 중인 가장 최근 도구 */
  current?: ToolItem
  /** 권한 승인을 기다리는 중: 이 대화에 승인 요청이 있고 실행 중인 도구가 있을 때 */
  waiting: boolean
}

export function summarizeTools(tools: ToolItem[], permissionPending = false): ToolSummary {
  const counts = new Map<string, number>()
  let running = 0
  let failed = 0
  let current: ToolItem | undefined
  for (const t of tools) {
    const n = shortToolName(t.name)
    counts.set(n, (counts.get(n) ?? 0) + 1)
    if (t.status === 'running') {
      running++
      current = t
    } else if (t.status === 'failed') failed++
  }
  const byName = [...counts].sort((a, b) => b[1] - a[1])
  return { total: tools.length, running, failed, byName, current, waiting: permissionPending && running > 0 }
}

/** 접힌 줄의 글: "도구 12개 실행 · Bash 8, Read 3, Edit 1 · 실패 1" (실행 중이면 "실행 중") */
export function summaryText(s: ToolSummary, maxNames = 4): string {
  const shown = s.byName.slice(0, maxNames).map(([n, c]) => `${n} ${c}`)
  const rest = s.byName.length - maxNames
  const parts = [`도구 ${s.total}개 ${s.running > 0 ? '실행 중' : '실행'}`, shown.join(', ') + (rest > 0 ? ` 외 ${rest}종` : '')]
  if (s.failed > 0) parts.push(`실패 ${s.failed}`)
  return parts.filter(Boolean).join(' · ')
}

/** 도구 입력(JSON 문자열)에서 한 줄 요약: 명령, 경로, URL 같은 대표 값 우선 */
export function toolSummary(input: string, max = 90): string {
  let s = input.split('\n')[0]
  try {
    const o = JSON.parse(input)
    if (o && typeof o === 'object') {
      const key = ['command', 'file_path', 'path', 'url', 'pattern', 'query', 'description', 'text', 'ref', 'prompt'].find((k) => typeof o[k] === 'string' && o[k])
      const first = key ? o[key] : Object.values(o).find((v) => typeof v === 'string' && v)
      s = typeof first === 'string' ? first : JSON.stringify(o)
    }
  } catch {
    /* JSON이 아니면 첫 줄 그대로 */
  }
  s = s.replace(/\s+/g, ' ').trim()
  return s.length > max ? s.slice(0, max) + '…' : s
}
