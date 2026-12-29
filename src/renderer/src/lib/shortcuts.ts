import { useEffect, useRef, useSyncExternalStore } from 'react'
import { RENDERER_SHORTCUTS, shortcutMap, shortcutOf, type KeyPress, type RendererShortcut, type ShortcutMap, type ShortcutSettings } from '@shared/shortcuts'

// 지금 쓰는 단축키. 설정이 바뀌면 App이 넣고, 키 표시와 키 처리가 모두 여기를 본다
let map: ShortcutMap = shortcutMap(null)
const subs = new Set<() => void>()
let recording = false

export function setShortcuts(s: ShortcutSettings): void {
  const next = shortcutMap(s)
  if ((Object.keys(next) as (keyof ShortcutMap)[]).every((id) => next[id] === map[id])) return
  map = next
  subs.forEach((f) => f())
}
export const getShortcuts = (): ShortcutMap => map
export const useShortcuts = (): ShortcutMap => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), getShortcuts, getShortcuts)

/** 설정에서 새 키를 받는 중: 누른 키가 원래 동작을 하지 않게 화면·메뉴·전역 단축키를 모두 멈춘다 */
export function setRecording(on: boolean): void {
  recording = on
  window.api.shortcuts.recording(on)
}

type Press = KeyPress & Pick<KeyboardEvent, 'repeat' | 'preventDefault' | 'stopPropagation'>
export type ShortcutActions = Record<RendererShortcut, () => void>
/** 꾹 누르면 이어서 하는 것 */
const REPEATS: RendererShortcut[] = ['chatUp', 'chatDown']

/**
 * 앱 안 단축키 처리. 글을 쓰는 칸보다 먼저 받아(capture) 단축키의 글자가 글에 들어가지 않게 하고, 단축키가 아닌 키는 그대로 둔다.
 * voiceFailed: 음성 대화 키를 전역으로 등록하지 못했다 (창이 앞에 있을 때 여기서 대신 받는다)
 */
export function handleShortcut(e: Press, run: ShortcutActions, voiceFailed = false): RendererShortcut | null {
  if (recording) return null
  const id = shortcutOf(map, RENDERER_SHORTCUTS, e) ?? (voiceFailed && shortcutOf(map, ['voice'], e) ? 'voiceWindow' : null)
  if (!id) return null
  e.preventDefault()
  e.stopPropagation()
  if (!e.repeat || REPEATS.includes(id)) run[id]()
  return id
}

export function useShortcutKeys(run: ShortcutActions, voiceFailed: () => boolean): void {
  const latest = useRef({ run, voiceFailed })
  latest.current = { run, voiceFailed }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => void handleShortcut(e, latest.current.run, latest.current.voiceFailed())
    window.addEventListener('keydown', onKey, true)
    const off = window.api.shortcuts.onRun((id) => latest.current.run[id]())
    return () => {
      off()
      window.removeEventListener('keydown', onKey, true)
    }
  }, [])
}
