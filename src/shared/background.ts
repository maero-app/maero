import type { ChatInfo, ChatStatus } from './types'

/** 답과 따로 도는 일 하나 (화면용) */
export interface BackgroundWork {
  id: string
  kind: 'worker' | 'subagent' | 'command'
  title: string
  startedAt?: number
}

/** 화면에 보일 대화 상태. background: 답은 끝났지만 띄워 둔 일이 돈다 */
export type ShownStatus = ChatStatus | 'background'

/**
 * 이 대화 아래에서 도는 것 모두: 답하는 중인 작업자, 자신과 작업자의 서브에이전트·백그라운드 명령.
 * 작업자가 띄운 것은 제목 앞에 작업자 이름을 붙인다. 폰 화면(remote/mobile-ui.ts bgWork)도 같은 규칙이다
 */
export function backgroundWork(info: ChatInfo, all: ChatInfo[]): BackgroundWork[] {
  const mine = all.filter((c) => c.parentId === info.id)
  return [
    ...mine.filter((w) => w.status === 'running').map((w): BackgroundWork => ({ id: w.id, kind: 'worker', title: w.title, startedAt: w.runningSince })),
    ...(info.background ?? []),
    ...mine.flatMap((w) => (w.background ?? []).map((b): BackgroundWork => ({ ...b, title: b.title ? `${w.title}: ${b.title}` : w.title })))
  ]
}

/** AI를 바꾸고 아직 말을 보내지 않았으면 대기다: 앞 AI의 실패를 새 AI의 것처럼 보이지 않는다. 폰의 shown도 같은 규칙이다 */
export const shownStatus = (info: ChatInfo, all: ChatInfo[]): ShownStatus => (info.status === 'running' ? 'running' : backgroundWork(info, all).length ? 'background' : info.fresh ? 'idle' : info.status)
