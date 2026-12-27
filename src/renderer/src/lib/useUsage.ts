import { useEffect, useState } from 'react'
import type { UsageSnapshot } from '@shared/types'

/** 한도 스냅샷을 받아 둔다: 처음 한 번 읽고, 메인이 갱신할 때마다 바뀐다. 읽기만 하고 새로 확인하지 않는다 */
export function useUsage(): UsageSnapshot | null {
  const [snap, setSnap] = useState<UsageSnapshot | null>(null)
  useEffect(() => {
    let alive = true
    window.api.usage.get().then((s) => alive && setSnap(s)).catch(() => {})
    const off = window.api.usage.onUpdate(setSnap)
    return () => {
      alive = false
      off()
    }
  }, [])
  return snap
}
