import type { ChatInfo } from '@shared/types'
import { runningIn, type ActivitySource } from './activity'
import { tr } from './i18n'

/** 접은 창의 열쇠 목록에 넣고 빼기. 바뀐 것이 없으면 같은 배열 */
export const fold = (folded: string[], key: string): string[] => (folded.includes(key) ? folded : [...folded, key])
export const unfold = (folded: string[], key: string): string[] => (folded.includes(key) ? folded.filter((k) => k !== key) : folded)
/** 펼쳐져 있는 창. 접은 창은 보고 있는 창이 될 수 없다 */
export const expandedKeys = (open: string[], folded: string[]): string[] => open.filter((k) => !folded.includes(k))

/** 이 대화나 그 아래에서 지금 도는 일이 있는가 */
export function paneBusy(info: ChatInfo, src: ActivitySource): boolean {
  const mine = src.workers.filter((w) => w.parentId === info.id)
  return info.status === 'running' || [info.id, ...mine.map((w) => w.id)].some((id) => runningIn(id, src).length > 0)
}

/** 세로줄의 상태 표시. ran: 접힌 동안 도는 것을 본 적이 있는가 (끝남은 그때만 알린다) */
export function stripStatus(status: ChatInfo['status'], busy: boolean, ran: boolean): 'running' | 'background' | 'failed' | 'done' | 'stopped' | null {
  if (busy) return status === 'running' ? 'running' : 'background'
  if (status === 'failed') return 'failed'
  if (!ran) return null
  return status === 'stopped' ? 'stopped' : 'done'
}

/** 끝내면 멈추거나 사라지는 것 */
export interface ClosingWork {
  replying: boolean
  workers: number
  subagents: number
  commands: number
  queued: number
  /** 터미널에서 앞에 도는 프로그램 이름 */
  program?: string
}

/** 대화를 끝내기 전에 물어야 하면 무엇이 도는지, 바로 끝내도 되면 null */
export function closingWork(info: ChatInfo, src: ActivitySource, queued: number): ClosingWork | null {
  const owners = [info.id, ...src.workers.filter((w) => w.parentId === info.id).map((w) => w.id)]
  const items = owners.flatMap((id) => runningIn(id, src))
  const n = (kind: string) => items.filter((i) => i.kind === kind).length
  const work: ClosingWork = { replying: info.status === 'running', workers: n('worker'), subagents: n('subagent'), commands: n('command'), queued }
  return work.replying || items.length || queued ? work : null
}

/** 확인창 문구: 도는 일이 있으면 멈춘다고, 줄 세운 메시지뿐이면 사라진다고 적는다 */
export function closingText(w: ClosingWork): { title: string; lines: string[] } {
  const runs = w.replying || w.workers || w.subagents || w.commands || w.program
  return {
    title: runs ? tr('closeStopsWork') : tr('closeDropsQueue'),
    lines: [
      w.replying && tr('busyReplying'),
      w.workers && tr('busyWorkers', { n: w.workers }),
      w.subagents && tr('busySubagents', { n: w.subagents }),
      w.commands && tr('busyCommands', { n: w.commands }),
      w.queued && tr('busyQueued', { n: w.queued }),
      w.program && tr('busyProgram', { name: w.program })
    ].filter((x): x is string => !!x)
  }
}

/** 터미널에 알려도 되는 크기인가. 접히거나 숨는 도중의 0에 가까운 크기는 화면을 깨뜨리므로 버린다 */
export const usableTermSize = (d: { cols: number; rows: number } | undefined): boolean => !!d && d.cols >= 10 && d.rows >= 3
