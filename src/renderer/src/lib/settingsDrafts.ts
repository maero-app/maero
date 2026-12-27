import { useSyncExternalStore } from 'react'
import { SETTING_SECTION, isSettingId, type SettingsSection } from '@shared/settings-map'

/**
 * 설정 화면에서 쓰다 만 글. 분류를 옮기거나 창을 닫아도 앱이 켜져 있는 동안 남는다 (디스크에는 쓰지 않는다).
 * 열쇠는 `항목/칸` 모양이다.
 */
const drafts = new Map<string, string>()
const subs = new Set<() => void>()
let version = 0
const changed = () => {
  version++
  subs.forEach((f) => f())
}
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))

export function setDraft(key: string, value: string, saved: string): void {
  if (value === saved) drafts.delete(key)
  else drafts.set(key, value)
  changed()
}
export function clearDraft(key: string): void {
  if (drafts.delete(key)) changed()
}
export const getDraft = (key: string) => drafts.get(key)

/** 저장하지 않은 글이 남은 분류 */
export function draftSections(): Set<SettingsSection> {
  const ids = [...drafts.keys()].map((k) => k.split('/')[0]).filter(isSettingId)
  return new Set(ids.map((id) => SETTING_SECTION[id]))
}

export interface Draft {
  value: string
  dirty: boolean
  set(v: string): void
  clear(): void
}

/** 한 칸의 초안. 쓰다 만 글이 없으면 저장된 값을 보인다 */
export function useDrafts(): (key: string, saved: string) => Draft {
  useSyncExternalStore(subscribe, () => version, () => version)
  return (key, saved) => {
    const d = drafts.get(key)
    return { value: d ?? saved, dirty: d !== undefined && d !== saved, set: (v) => setDraft(key, v, saved), clear: () => clearDraft(key) }
  }
}
