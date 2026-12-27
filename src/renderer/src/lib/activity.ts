import type { BackgroundCommandInfo, ChatEvent, ChatInfo, SubagentInfo } from '@shared/types'
import { shortToolName } from './toolGroups'
import { formatElapsed } from './subagentNodes'
import { tr } from './i18n'

export interface ActivityItem {
  id: string
  kind: 'worker' | 'subagent' | 'command'
  title: string
  startedAt?: number
  /** 마지막 활동 한 줄 (모르면 빈 글) */
  last: string
}

export interface ActivitySource {
  workers: ChatInfo[]
  subagents: SubagentInfo[]
  commands: BackgroundCommandInfo[]
}

/** 이 대화가 직접 띄운 것 가운데 지금 도는 것. 작업자가 띄운 것은 runningUnder */
export function runningIn(chatId: string, src: ActivitySource, last: Record<string, string> = {}): ActivityItem[] {
  return [
    ...src.workers.filter((w) => w.parentId === chatId && w.status === 'running').map((w): ActivityItem => ({ id: w.id, kind: 'worker', title: w.title, startedAt: w.runningSince, last: last[w.id] ?? '' })),
    ...src.subagents.filter((s) => s.ownerId === chatId && s.status === 'running').map((s): ActivityItem => ({ id: s.id, kind: 'subagent', title: s.title, startedAt: s.startedAt, last: s.lastActivity })),
    ...src.commands.filter((c) => c.ownerId === chatId && c.status === 'running').map((c): ActivityItem => ({ id: c.id, kind: 'command', title: c.title || tr('backgroundCommand'), startedAt: c.startedAt, last: '' }))
  ]
}

/** runningIn에 작업자가 띄운 것까지 더한다 (제목 앞에 작업자 이름). 지휘자 대화의 줄: 작업자가 답을 마쳤어도 그 명령이 돌면 보인다 */
export function runningUnder(chatId: string, src: ActivitySource, last?: Record<string, string>): ActivityItem[] {
  return [...runningIn(chatId, src, last), ...src.workers.filter((w) => w.parentId === chatId).flatMap((w) => runningIn(w.id, src).map((i) => ({ ...i, title: `${w.title}: ${i.title}` })))]
}

/** 한 줄 요약: "작업자 1개 실행 중 · 서브에이전트 2개 실행 중 · 1분 12초" (시간은 가장 오래된 것) */
export function activitySummary(items: ActivityItem[], now: number): string {
  const n = (k: ActivityItem['kind']) => items.filter((i) => i.kind === k).length
  const since = Math.min(...items.map((i) => i.startedAt ?? Infinity))
  return [
    n('worker') && tr('workersRunning', { n: n('worker') }),
    n('subagent') && tr('subagentsRunning', { n: n('subagent') }),
    n('command') && tr('commandsRunning', { n: n('command') }),
    isFinite(since) && formatElapsed(now - since)
  ]
    .filter(Boolean)
    .join(' · ')
}

/** 작업자의 마지막 활동 한 줄. 도구는 이름과 설명만 쓴다 (명령 전문에는 비밀값이 섞일 수 있다). 활동이 아니면 null */
export function activityLine(ev: ChatEvent): string | null {
  if (ev.type === 'text') return ev.text.replace(/\s+/g, ' ').trim().slice(0, 120) || null
  if (ev.type !== 'tool' || ev.status !== 'running' || !ev.name) return null
  let d: unknown
  try {
    d = JSON.parse(ev.input)?.description
  } catch {
    /* JSON이 아닌 입력 */
  }
  return `${shortToolName(ev.name)}${typeof d === 'string' && d ? `: ${d}` : ''}`.slice(0, 120)
}
