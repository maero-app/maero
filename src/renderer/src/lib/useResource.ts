import { useEffect, useState } from 'react'
import type { ResourceSnapshot } from '@shared/resource'

/** 맥 자원 값을 받아 둔다. 창이 가려지면 재지 않게 하고, 자세한 칸이 열린 동안만 자주 잰다 (재는 일은 main의 resource/service.ts) */
export function useResource(open: boolean): ResourceSnapshot | null {
  const [snap, setSnap] = useState<ResourceSnapshot | null>(null)
  useEffect(() => {
    let alive = true
    window.api.resource.get().then((s) => alive && setSnap((x) => x ?? s)).catch(() => {})
    const off = window.api.resource.onUpdate(setSnap)
    return () => {
      alive = false
      off()
    }
  }, [])
  useEffect(() => {
    const tell = () => window.api.resource.watch(document.hidden ? 'off' : open ? 'open' : 'bar')
    tell()
    document.addEventListener('visibilitychange', tell)
    return () => {
      document.removeEventListener('visibilitychange', tell)
      window.api.resource.watch('off')
    }
  }, [open])
  return snap
}
