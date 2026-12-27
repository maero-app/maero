import { useSyncExternalStore } from 'react'
import type { ChatInfo } from '@shared/types'

/**
 * 칸에 없는 동안 새 답이 온 대화. 열쇠는 앱을 다시 켜도 같은 ChatInfo.thread(목록 줄의 id)다.
 */
const KEY = 'unreadChats'
const MAX = 200

export const threadOf = (i: ChatInfo): string => i.thread ?? i.id

/** 답이 막 끝났는데 보이지 않는 대화인가. 사용자가 중지한 것과 작업자는 세지 않는다 */
export const answeredUnseen = (was: ChatInfo | undefined, now: ChatInfo, seen: boolean): boolean => !seen && !now.parentId && was?.status === 'running' && (now.status === 'done' || now.status === 'failed')

function load(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string').slice(-MAX)
  } catch {
    /* 처음 상태로 */
  }
  return []
}

let state: ReadonlySet<string> | null = null
const subs = new Set<() => void>()
const get = (): ReadonlySet<string> => (state ??= new Set(load()))

function set(next: string[]): void {
  state = new Set(next.slice(-MAX))
  localStorage.setItem(KEY, JSON.stringify([...state]))
  for (const s of subs) s()
}

export const markUnread = (thread: string): void => {
  if (!get().has(thread)) set([...get(), thread])
}
export const markRead = (threads: string[]): void => {
  if (threads.some((t) => get().has(t))) set([...get()].filter((t) => !threads.includes(t)))
}

export function useUnread(): ReadonlySet<string> {
  return useSyncExternalStore((cb) => (subs.add(cb), () => subs.delete(cb)), get)
}
