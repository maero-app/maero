import type { MacNotifyKinds, RestoreSettings, SettingsApprovalSettings, WorkerDoneSettings } from '@shared/types'

/** 승인 알림 간격·시작 복원·작업자 전달 옵션의 기본값, 검증, 병합 (순수 함수). 저장된 값이 깨져도 범위 안으로 되돌린다 */

export const DEFAULT_SETTINGS_APPROVAL: SettingsApprovalSettings = { pushCoalesceSec: 15 }

export const DEFAULT_RESTORE: RestoreSettings = {
  restoreLastOrchestration: true,
  restoreWorkers: true
}

export const PUSH_COALESCE_MAX = 300

const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)

/** 저장된 값이나 설정 화면의 변경분을 유효한 설정으로. 알려진 키만 받는다 */
export function normalizeSettingsApproval(raw: unknown, base: SettingsApprovalSettings = DEFAULT_SETTINGS_APPROVAL): SettingsApprovalSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as { pushCoalesceSec?: unknown }
  return { pushCoalesceSec: clampInt(v.pushCoalesceSec, base.pushCoalesceSec, 0, PUSH_COALESCE_MAX) }
}

export function normalizeRestore(raw: unknown, base: RestoreSettings = DEFAULT_RESTORE): RestoreSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return { restoreLastOrchestration: bool(r.restoreLastOrchestration, base.restoreLastOrchestration), restoreWorkers: bool(r.restoreWorkers, base.restoreWorkers) }
}

export const DEFAULT_MAC_NOTIFY_KINDS: MacNotifyKinds = { done: true, worker: false, failure: true }

export function normalizeMacNotifyKinds(raw: unknown, base: MacNotifyKinds = DEFAULT_MAC_NOTIFY_KINDS): MacNotifyKinds {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return { done: bool(r.done, base.done), worker: bool(r.worker, base.worker), failure: bool(r.failure, base.failure) }
}

export const DEFAULT_WORKER_DONE: WorkerDoneSettings = { autoWake: true, debounceSec: 3, recheckSec: 60, staleMinutes: 10 }

const clampInt = (v: unknown, d: number, min: number, max: number) => (typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d)

export function normalizeWorkerDone(raw: unknown, base: WorkerDoneSettings = DEFAULT_WORKER_DONE): WorkerDoneSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    autoWake: bool(r.autoWake, base.autoWake),
    debounceSec: clampInt(r.debounceSec, base.debounceSec, 0, 30),
    recheckSec: clampInt(r.recheckSec, base.recheckSec, 10, 600),
    staleMinutes: clampInt(r.staleMinutes, base.staleMinutes, 1, 120),
    ...(r.pushOnError === false ? { pushOnError: false as const } : {})
  }
}

/**
 * 작업자 실패 폰 알림의 스위치가 맥(workerDone.pushOnError)과 폰(PushPrefs.worker)에 따로 있던 것을 폰 쪽 하나로 옮긴다.
 * 둘 다 켜져 있어야 알림이 갔으므로, 맥에서 껐으면 폰 설정도 끈다. 폰 설정을 먼저 적고 옛 값을 지운다 (도중에 꺼지면 다음에 다시 한다). 옮겼으면 true
 */
export function movePushOnError(wd: WorkerDoneSettings, turnOff: () => void): boolean {
  if (wd.pushOnError !== false) return false
  turnOff()
  delete wd.pushOnError
  return true
}

/** 데스크톱 렌더러의 IPC 핸들러에서만 부른다 (폰·에이전트에는 입구가 없다) */
export function mergeWorkerDone(cur: WorkerDoneSettings, patch: unknown): WorkerDoneSettings {
  const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>
  return normalizeWorkerDone({ ...cur, ...Object.fromEntries(Object.entries(p).filter(([k]) => k in cur)) }, cur)
}
