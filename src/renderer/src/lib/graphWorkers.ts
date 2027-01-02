import type { MacWork } from '@shared/mac-work'
import type { ChatInfo, ClosedWorkerView } from '@shared/types'

/** 그래프에 그릴 작업자 하나: 살아 있는 탭이거나, 탭은 닫혔지만 기록으로 남은 것 */
export type GraphWorker = { id: string; info: ChatInfo; closed: false } | { id: string; closed: true; view: ClosedWorkerView }

/**
 * 살아 있는 작업자와 닫힌 작업자를 한 줄로 합친다 (살아 있는 것이 앞).
 * 같은 id가 양쪽에 있으면(되살린 직후) 살아 있는 쪽만 남긴다. hideClosed면 닫힌 것은 뺀다.
 */
export function graphWorkers(live: ChatInfo[], closed: ClosedWorkerView[], hideClosed = false): GraphWorker[] {
  const ids = new Set(live.map((w) => w.id))
  return [
    ...live.map((info): GraphWorker => ({ id: info.id, info, closed: false })),
    ...(hideClosed ? [] : closed.filter((c) => !ids.has(c.id)).map((view): GraphWorker => ({ id: view.id, closed: true, view })))
  ]
}

/** 닫힌 작업자를 SessionNode가 그대로 그릴 수 있는 ChatInfo 모양으로 (마지막 상태 유지) */
export function closedAsInfo(v: ClosedWorkerView): ChatInfo {
  return { id: v.id, agent: v.agent, profile: '', cwd: '', title: v.title, role: 'worker', parentId: v.parentId, status: v.status, rulesInjected: '', commandLine: '' }
}

const FAR = { checking: 'running', running: 'running', done: 'done', error: 'failed', interrupted: 'stopped' } as const

/** 다른 맥에 맡긴 일도 같은 노드와 탭으로 그린다 */
export function workAsInfo(w: MacWork): ChatInfo {
  return { id: w.id, agent: w.agent, profile: '', cwd: '', title: w.title, role: 'worker', parentId: w.root, status: FAR[w.state], rulesInjected: '', commandLine: '' }
}
