import type { SessionSubagentRecord, SubagentStatus } from '@shared/types'

export const PROMPT_CAP = 400
export const RESULT_CAP = 600
export const ACTIVITY_CAP = 120

const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d)
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object'

/** 영속 레코드 하나를 검증해 정리한다 (session-store sanitize용) */
export function sanitizeSubagentRecord(raw: unknown): SessionSubagentRecord | null {
  const r = raw as Partial<SessionSubagentRecord> | null
  if (!isObj(r) || typeof r.id !== 'string' || !r.id) return null
  const num = (v: unknown, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d)
  const status: SubagentStatus = r.status === 'running' || r.status === 'done' || r.status === 'failed' || r.status === 'stopped' ? r.status : 'stopped'
  return {
    id: r.id,
    ...(typeof r.taskId === 'string' ? { taskId: r.taskId } : {}),
    ...(typeof r.parentSubagentId === 'string' ? { parentSubagentId: r.parentSubagentId } : {}),
    title: str(r.title).slice(0, 80),
    kind: str(r.kind, 'general-purpose').slice(0, 60),
    background: r.background === true,
    status,
    startedAt: num(r.startedAt),
    ...(typeof r.endedAt === 'number' && isFinite(r.endedAt) ? { endedAt: r.endedAt } : {}),
    prompt: str(r.prompt).slice(0, PROMPT_CAP),
    result: str(r.result).slice(0, RESULT_CAP),
    toolCount: Math.max(0, Math.floor(num(r.toolCount))),
    lastActivity: str(r.lastActivity).slice(0, ACTIVITY_CAP),
    owner: (Array.isArray(r.owner) ? r.owner : []).filter((x): x is string => typeof x === 'string').slice(-20)
  }
}
