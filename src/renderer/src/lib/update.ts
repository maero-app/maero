import { useEffect, useState } from 'react'
import type { UpdateError, UpdateState } from '@shared/update'
import type { PlainKey } from './i18n'

export const UPDATE_ERROR: Record<UpdateError, PlainKey> = {
  offline: 'updateErrOffline',
  none: 'updateErrNone',
  tampered: 'updateErrTampered',
  signature: 'updateErrSignature',
  readonly: 'updateErrReadonly',
  failed: 'updateErrFailed'
}

/** 업데이트 상태. 처음 한 번 읽고 바뀔 때마다 받는다 */
export function useUpdate(): UpdateState | null {
  const [s, setS] = useState<UpdateState | null>(null)
  useEffect(() => {
    let fresh = false
    const off = window.api.update.onState((v) => {
      fresh = true
      setS(v)
    })
    void window.api.update.get().then((v) => !fresh && setS(v))
    return off
  }, [])
  return s
}
