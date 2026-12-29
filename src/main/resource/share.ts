import type { ChatInfo } from '@shared/types'
import { RESOURCE_PARTS, type ResourceDetail, type ResourcePartKind, type ResourceUse } from '@shared/resource'

/** 프로세스를 마에로의 대화·도우미와 그 밖의 앱으로 나눈다 (순수 함수) */
export interface Proc extends ResourceUse {
  pid: number
  ppid: number
  /** .app 이름 */
  app: string | null
  /** 실행 파일 이름 */
  name: string | null
}

export interface ShareInput {
  procs: Proc[]
  /** 마에로 자신 */
  self: number
  /** 대화의 AI CLI */
  chatPids: { id: string; pid: number }[]
  tags: ReadonlyMap<number, ResourcePartKind>
  chats: ChatInfo[]
  /** 전체 메모리 (많이 쓰는 순서를 정할 때) */
  totalMem: number
  measuring: boolean
}

/** 에이전트 브라우저의 앱 이름 */
const BROWSER_APP = 'ego lite'
const MAX_OTHERS = 5

const add = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : a + b)
const plus = (a: ResourceUse, b: ResourceUse): ResourceUse => ({ cpu: add(a.cpu, b.cpu), mem: add(a.mem, b.mem) })
const NONE: ResourceUse = { cpu: null, mem: null }

export function share(i: ShareInput): ResourceDetail {
  const byPid = new Map(i.procs.map((p) => [p.pid, p]))
  // 열쇠: 'chat:<id>', 도우미 종류, 또는 null(마에로 것이 아님)
  const owner = new Map<number, string | null>([[i.self, 'app'], ...[...i.tags].map(([pid, k]): [number, string] => [pid, k]), ...i.chatPids.map((c): [number, string] => [c.pid, 'chat:' + c.id])])
  /** 가장 가까운 조상의 것이 된다: CLI가 띄운 프로세스는 그 대화에 더한다 */
  const ownerOf = (pid: number): string | null => {
    const path: number[] = []
    const seen = new Set<number>()
    let at = pid
    let hit: string | null = null
    while (at > 0 && !seen.has(at)) {
      const known = owner.get(at)
      if (known !== undefined) {
        hit = known
        break
      }
      seen.add(at)
      path.push(at)
      at = byPid.get(at)?.ppid ?? 0
    }
    for (const p of path) owner.set(p, hit)
    return hit
  }
  const sums = new Map<string, ResourceUse>()
  const others = new Map<string, ResourceUse>()
  let maero = NONE
  for (const p of i.procs) {
    const o = ownerOf(p.pid) ?? (p.app === BROWSER_APP ? 'browser' : null)
    if (o) {
      sums.set(o, plus(sums.get(o) ?? NONE, p))
      maero = plus(maero, p)
    } else {
      const name = p.app ?? p.name
      if (name) others.set(name, plus(others.get(name) ?? NONE, p))
    }
  }
  const weight = (u: ResourceUse) => Math.max((u.cpu ?? 0) / 100, (u.mem ?? 0) / i.totalMem)
  const heavy = (a: ResourceUse, b: ResourceUse) => weight(b) - weight(a)
  const title = (id?: string) => i.chats.find((c) => c.id === id)?.title
  return {
    measuring: i.measuring,
    maero,
    chats: i.chats
      .flatMap((c) => {
        const u = sums.get('chat:' + c.id)
        const parentTitle = title(c.parentId)
        return u ? [{ id: c.id, title: c.title, agent: c.agent, role: c.role, status: c.status, ...(parentTitle ? { parentTitle } : {}), ...u }] : []
      })
      .sort(heavy),
    parts: RESOURCE_PARTS.flatMap((kind) => (sums.has(kind) ? [{ kind, ...sums.get(kind)! }] : [])).sort(heavy),
    others: [...others].map(([name, u]) => ({ name, ...u })).sort(heavy).slice(0, MAX_OTHERS)
  }
}
