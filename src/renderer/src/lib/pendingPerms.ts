import { useSyncExternalStore } from 'react'
import type { ChatInfo, PermissionRequest } from '@shared/types'

/** 대기 중인 승인 요청과 카드 열림 상태. 상태 바 버튼과 승인 카드가 같이 쓴다 */
export interface PendingPerms {
  reqs: PermissionRequest[]
  /** 카드를 접어 둔 상태. 요청이 새로 오면 다시 펼쳐진다 */
  hidden: boolean
}

let state: PendingPerms = { reqs: [], hidden: false }
let started = false
const subs = new Set<() => void>()

function set(next: PendingPerms): void {
  state = next
  for (const s of subs) s()
}

/** 메인의 목록에 맞춘다 */
function load(): void {
  void window.api.permissions.pending().then((l) => {
    const rest = state.reqs.filter((c) => !l.some((x) => x.id === c.id))
    set({ reqs: [...l, ...rest], hidden: state.hidden })
  })
}

function start(): void {
  if (started) return
  started = true
  load()
  // 누른 허용이 막혔으면(AI가 화면을 조작하는 중) 치운 카드를 되돌린다
  window.api.guard.onRefused((what) => what === 'perm:respond' && load())
  window.api.permissions.onRequest((r) => {
    if (state.reqs.some((c) => c.id === r.id)) return
    set({ reqs: [...state.reqs, r], hidden: false })
  })
  window.api.permissions.onResolved((id) => {
    const reqs = state.reqs.filter((c) => c.id !== id)
    set({ reqs, hidden: reqs.length ? state.hidden : false })
  })
  // 카드는 앞의 몇 장만 보이므로 알림이 가리킨 요청을 맨 앞으로 옮긴다
  window.api.permissions.onReveal((ids) => {
    const hit = (r: PermissionRequest) => ids.includes(r.id)
    set({ reqs: [...state.reqs.filter(hit), ...state.reqs.filter((r) => !hit(r))], hidden: false })
  })
}

export function removePendingPerm(id: string): void {
  const reqs = state.reqs.filter((c) => c.id !== id)
  set({ reqs, hidden: reqs.length ? state.hidden : false })
}

export function setPermCardHidden(hidden: boolean): void {
  if (state.hidden !== hidden) set({ ...state, hidden })
}

function subscribe(cb: () => void): () => void {
  start()
  subs.add(cb)
  return () => subs.delete(cb)
}

export function usePendingPerms(): PendingPerms {
  return useSyncExternalStore(subscribe, () => state)
}

/** 이 대화와 그 작업자가 기다리는 승인 수 */
export const approvalsOf = (chatId: string, all: ChatInfo[], reqs: PermissionRequest[]): number =>
  reqs.length ? reqs.filter((r) => r.chatId === chatId || all.some((c) => c.id === r.chatId && c.parentId === chatId)).length : 0
