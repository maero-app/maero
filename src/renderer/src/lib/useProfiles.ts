import { useEffect, useState } from 'react'
import type { ProfilesState } from '@shared/types'

/** 등록된 계정과 지금 쓰는 계정. 계정이 추가되거나 다른 곳(설정·폰)에서 바꾸면 다시 받는다 */
export function useProfiles(on: boolean): ProfilesState | null {
  const [state, setState] = useState<ProfilesState | null>(null)
  useEffect(() => {
    if (!on) return
    let live = true
    const load = () => void window.api.profiles.list().then((p) => live && setState(p)).catch(() => {})
    load()
    const off = window.api.profiles.onChanged(load)
    return () => {
      live = false
      off()
    }
  }, [on])
  return state
}
