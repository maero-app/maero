import type { ChatInfo, TurnActivity } from '@shared/types'
import { formatElapsed } from './subagentNodes'
import { tr } from './i18n'

/** 도구가 이만큼 돌면 도구 시간을 따로 보인다 */
export const TOOL_TIME_MS = 10_000

const LABEL = { working: 'progressWorking', thinking: 'progressThinking', writing: 'progressWriting', tool: 'progressTool', worker: 'progressWorker', subagent: 'progressSubagent', approval: 'progressApproval', switching: 'progressSwitching', compacting: 'progressCompacting' } as const

export const progressLabel = (a: TurnActivity): string => tr(LABEL[a.kind])

/** 이 대화가 지금 하는 일. 도는데 자세한 것을 모르면 작업 중과 시간만 */
export const activityOf = (info: Pick<ChatInfo, 'status' | 'runningSince' | 'activity'>): TurnActivity | undefined =>
  info.activity ?? (info.status === 'running' && info.runningSince ? { kind: 'working', startedAt: info.runningSince } : undefined)

/** 진행 줄의 글. 폰(remote/mobile-ui.ts progText)과 말과 순서가 같다 (tests/unit/phone-progress-ui.test.ts가 비교한다) */
export function progressText(a: TurnActivity, now: number): { label: string; detail: string; time: string; note: string } {
  const quiet = a.quietSince === undefined ? 0 : Math.floor((now - a.quietSince) / 60_000)
  return {
    label: progressLabel(a),
    detail: [a.tool, a.detail].filter(Boolean).join(' '),
    time: formatElapsed(now - a.startedAt),
    note: quiet > 0 ? tr('progressQuiet', { n: quiet }) : (a.kind === 'tool' || a.kind === 'compacting') && a.since !== undefined && now - a.since >= TOOL_TIME_MS ? tr(a.kind === 'tool' ? 'progressToolTime' : 'progressCompactTime', { time: formatElapsed(now - a.since) }) : ''
  }
}
