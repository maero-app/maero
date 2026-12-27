import { useEffect, useState } from 'react'

/** intervalMs마다 현재 시각을 새로 읽는다 (0이면 멈춤). 남은 시간 표시용 */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!intervalMs) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs])
  return now
}
