import { useSyncExternalStore } from 'react'
import { aiHolding } from './aiControl'
import type { Draft } from './attachments'

/** 입력창에 쓰던 글과 첨부. 칸이 다른 대화로 바뀌어 ChatPane이 내려가도 남는다 (이 창의 메모리에만 둔다: 비밀값이 섞일 수 있어 저장하지 않는다) */
export interface ComposerDraft {
  text: string
  atts: Draft[]
  /** 처리 중인 첨부 묶음 수 */
  busy: number
  /** AI가 마에로를 조작하며 쓴 글이 들어 있다. 다 지우거나 보내면 사라진다 */
  ai?: boolean
}

const EMPTY: ComposerDraft = { text: '', atts: [], busy: 0 }
const drafts = new Map<string, ComposerDraft>()
const subs = new Set<() => void>()

export const draftOf = (id: string): ComposerDraft => drafts.get(id) ?? EMPTY

export function setDraft(id: string, patch: Partial<ComposerDraft>): void {
  const next = { ...draftOf(id), ...patch }
  if (patch.text && aiHolding()) next.ai = true
  if (!next.text) delete next.ai
  if (next.text || next.atts.length || next.busy) drafts.set(id, next)
  else drafts.delete(id)
  for (const s of subs) s()
}

/** 쓰던 것이 있는가 */
export const hasDraft = (id: string): boolean => !!draftOf(id).text.trim() || draftOf(id).atts.length > 0

/** 끝낸 대화의 것을 버린다 */
export function dropDrafts(ids: string[]): void {
  for (const id of ids) drafts.delete(id)
}

const subscribe = (cb: () => void): (() => void) => {
  subs.add(cb)
  return () => subs.delete(cb)
}
export const useDraft = (id: string): ComposerDraft => useSyncExternalStore(subscribe, () => draftOf(id))
