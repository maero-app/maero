import type { HistoryRestoreResult, RestoreSettings, SessionRecord } from '@shared/types'
import { restoreProblem, type RestoreEnv } from './session-restore'

/** 시작 복원이 한 번에 시도하는 후보 수 (깨진 기록이 많아도 시작을 오래 붙잡지 않는다) */
const MAX_TRIES = 8

export interface StartupDeps {
  /** 저장된 오케스트레이션, 마지막 활동이 최근인 순 (깨진 파일은 이미 빠져 있다) */
  records(): SessionRecord[]
  /** 읽지 못해 건너뛴 파일 수 */
  corrupt(): number
  /** 지금 열려 있는 오케스트레이션 기록 id */
  openIds(): string[]
  restore(id: string, opts: { workers: boolean }): HistoryRestoreResult
  /** 복원할 것이 없을 때 새 오케스트레이션을 하나 연다 */
  createNew(): void
  env: RestoreEnv
}

export interface StartupResult {
  /** 이번에 새로 복원한 기록 id */
  restoredId?: string
  created: boolean
  /** 사용자에게 보일 안내 한 줄 */
  message?: string
}

/**
 * 시작할 때 가장 최근 오케스트레이션을 복원한다.
 * - 이미 열린 오케스트레이션이 있으면(openIds) 더 열지 않는다 (중복 방지).
 * - 복원할 수 없는 기록(손상·세션 id 없음·세션 파일 삭제 등)은 건너뛰고 다음으로 최근인 것을 시도한다.
 * - 하나도 못 열면 새 오케스트레이션을 만든다. restoreLastOrchestration이 false면 아무것도 하지 않는다.
 */
export function restoreOnStart(settings: RestoreSettings, d: StartupDeps): StartupResult {
  if (!settings.restoreLastOrchestration) return { created: false }
  if (d.openIds().length) return { created: false }
  const skipped: string[] = []
  const bad = d.corrupt()
  if (bad) skipped.push(`손상된 세션 파일 ${bad}개`)
  for (const rec of d.records().slice(0, MAX_TRIES)) {
    const problem = restoreProblem(rec, d.env)
    if (problem) {
      skipped.push(`"${rec.title}": ${problem}`)
      continue
    }
    let r: HistoryRestoreResult
    try {
      r = d.restore(rec.id, { workers: settings.restoreWorkers })
    } catch (e) {
      r = { ok: false, reason: (e as Error).message }
    }
    if (r.ok) {
      const notes = [...(skipped.length ? [`건너뜀: ${skipped.join(' / ')}`] : []), ...r.warnings]
      return { restoredId: rec.id, created: false, message: `최근 오케스트레이션을 복원했습니다: "${rec.title}"${notes.length ? ` (${notes.join(' / ')})` : ''}` }
    }
    skipped.push(`"${rec.title}": ${r.reason}`)
  }
  d.createNew()
  return { created: true, message: skipped.length ? `이전 오케스트레이션을 복원하지 못해 새로 시작했습니다 (${skipped.join(' / ')})` : undefined }
}
