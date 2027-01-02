import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { canWrite } from './write-guard'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { sanitizeSubagentRecord } from './subagent-record'
import { parseModelSpec } from '@shared/models'
import { parsePlace } from '@shared/projects'
import { loadSessionRules } from '@shared/session-rules'
import { isAcpAgent } from '@shared/acp-agents'
import { aiSaidMode } from '@shared/approval-mode'
import { parseChatTitle } from '@shared/chat-title'
import { parseAccount, type ChatAccount } from '@shared/account'
import { parseAiState, type AiState } from '@shared/provider-switch'
import type { ChatAgent, SessionRecord, SessionRecordStatus, SessionSummary } from '@shared/types'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUSES: SessionRecordStatus[] = ['idle', 'running', 'done', 'failed', 'stopped', 'interrupted']

/** 짝 맺은 기기의 id (remote/devices.ts) */
export const isDeviceId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{16}$/.test(v)
/** 하던 일에 말을 보탠 다른 맥들 (ChatInfo.said) */
export function saidOf(o: { said?: unknown } | undefined): { said?: string[] } {
  const l = (Array.isArray(o?.said) ? o.said : []).filter((d) => isDeviceId(d) || !!aiSaidMode(d)).slice(-20)
  return l.length ? { said: l } : {}
}
export const isRecordId = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

/** 흔한 비밀값 모양을 가린다 (줄바꿈은 그대로) */
export function redactSecrets(text: string): string {
  return text
    .replace(/\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{30,})/g, '[비밀값 가림]')
    .replace(/((?:password|passwd|secret|token|api[_-]?key)\s*[=:]\s*)\S+/gi, '$1[가림]')
}

/** 목록에 보일 마지막 메시지: 공백을 줄이고 200자로 자른다. 흔한 비밀값 모양은 가린다 */
export function clipMessage(text: string, max = 200): string {
  const t = redactSecrets(text)
    .replace(/\s+/g, ' ')
    .trim()
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

/** 저장된 running은 "앱이 끝날 때 실행 중이었음"이다. 살아 있는 세션이 아니면 interrupted로 본다 */
export function normalizeStatus(s: SessionRecordStatus, live: boolean): SessionRecordStatus {
  return s === 'running' && !live ? 'interrupted' : s
}

/** 거쳐 온 chatId는 최근 것만 남기되, 본문 파일 이름인 첫 id는 지킨다 (transcript-store.ts) */
const capIds = (ids: string[]): string[] => (ids.length > 20 ? [ids[0], ...ids.slice(-19)] : ids)

function subagentsOf(v: unknown): { subagents?: SessionRecord['subagents'] } {
  const l = (Array.isArray(v) ? v : []).slice(0, 400).map(sanitizeSubagentRecord).filter((x): x is NonNullable<typeof x> => !!x)
  return l.length ? { subagents: l } : {}
}

/** 저장된 세션 규칙: 글이고 비어 있지 않을 때만 남긴다 (상한까지 자른다) */
function rulesOf(o: { sessionRules?: unknown } | undefined): { sessionRules?: string } {
  const r = loadSessionRules(o?.sessionRules)
  return r ? { sessionRules: r } : {}
}

/** 계정을 바꾼 상태는 Claude 대화에만 있다 */
export function accountOf(agent: ChatAgent, o: { account?: unknown }): { account?: ChatAccount } {
  const account = agent === 'claude' ? parseAccount(o.account) : undefined
  return account ? { account } : {}
}

/** AI를 바꾼 상태 (예전 기록에는 칸이 없다) */
export function aiOf(o: { ai?: unknown }): { ai?: AiState } {
  const ai = parseAiState(o.ai, parseAccount)
  return ai ? { ai } : {}
}

function sanitize(raw: unknown): SessionRecord | null {
  const r = raw as Partial<SessionRecord> | null
  if (!r || typeof r !== 'object' || r.version !== 1 || !isRecordId(r.id) || !r.main || typeof r.main !== 'object') return null
  const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d)
  const num = (v: unknown, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d)
  const status = (v: unknown): SessionRecordStatus => (STATUSES.includes(v as SessionRecordStatus) ? (v as SessionRecordStatus) : 'idle')
  const agent = (v: unknown): ChatAgent => (v === 'codex' || v === 'gemini' || isAcpAgent(v) ? v : 'claude')
  const m = r.main
  /** 저장된 모델·effort는 목록에 있는 값만 남긴다 (손으로 고친 파일이 CLI 인자로 흘러가지 않게) */
  const spec = (a: ChatAgent, o: { model?: unknown; effort?: unknown } | undefined) => parseModelSpec(a, o?.model, o?.effort) ?? {}
  const workers = (Array.isArray(r.workers) ? r.workers : []).slice(0, 40).map((w) => ({
    ids: capIds((Array.isArray(w?.ids) ? w.ids : []).filter((x): x is string => typeof x === 'string')),
    title: str(w?.title),
    agent: agent(w?.agent),
    profile: str(w?.profile, 'default'),
    cwd: str(w?.cwd),
    sessionId: typeof w?.sessionId === 'string' ? w.sessionId : undefined,
    ...spec(agent(w?.agent), w),
    ...rulesOf(w),
    ...accountOf(agent(w?.agent), w ?? {}),
    ...aiOf(w ?? {}),
    ...saidOf(w),
    status: status(w?.status),
    lastMessage: str(w?.lastMessage),
    ...(w?.closed === true ? { closed: true } : {}),
    // 숫자=전달함, null=전달 전, 없음=이 기능 이전 기록
    ...(typeof w?.notifiedAt === 'number' && isFinite(w.notifiedAt) ? { notifiedAt: w.notifiedAt } : w?.notifiedAt === null ? { notifiedAt: null } : {})
  }))
  return {
    version: 1,
    kind: 'orchestration',
    id: r.id,
    title: str(r.title, '오케스트레이터'),
    titleAuto: r.titleAuto !== false,
    createdAt: num(r.createdAt),
    updatedAt: num(r.updatedAt),
    status: status(r.status),
    pinned: r.pinned === true,
    ...(parsePlace(r.place) ? { place: parsePlace(r.place) } : {}),
    ...(isDeviceId(r.via) ? { via: r.via } : {}),
    ...saidOf(r),
    cwd: str(r.cwd),
    lastMessage: str(r.lastMessage),
    lastMessageRole: r.lastMessageRole === 'user' ? 'user' : 'assistant',
    workerCount: workers.length,
    main: {
      agent: agent(m.agent),
      profile: str(m.profile, 'default'),
      sessionId: typeof m.sessionId === 'string' ? m.sessionId : undefined,
      injectRules: m.injectRules !== false,
      permissionMode: typeof m.permissionMode === 'string' ? m.permissionMode : undefined,
      ...spec(agent(m.agent), m),
      ...rulesOf(m),
      ...accountOf(agent(m.agent), m),
      ...aiOf(m)
    },
    workers,
    ...subagentsOf(r.subagents)
  }
}

/** 데이터 폴더의 sessions/<id>.json — 오케스트레이션 하나당 파일 하나 */
export class SessionStore {
  /** 목록이 달라졌을 때: 새 기록·삭제·이름/즐겨찾기 변경 (열린 기록의 잦은 저장은 알리지 않는다) */
  onChange: (() => void) | null = null

  constructor(readonly dir: string) {}

  private file(id: string): string {
    if (!isRecordId(id)) throw new Error('잘못된 세션 id')
    return join(this.dir, `${id}.json`)
  }

  read(id: string): SessionRecord | null {
    try {
      return sanitize(JSON.parse(readFileSync(this.file(id), 'utf8')))
    } catch {
      return null
    }
  }

  /** 임시 파일에 쓴 뒤 rename으로 바꿔 끼운다 (쓰다 끊겨도 옛 파일이 온전히 남는다) */
  write(rec: SessionRecord): void {
    if (!canWrite()) return
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const f = this.file(rec.id)
    const fresh = !existsSync(f)
    const tmp = `${f}.${randomUUID()}.tmp`
    writeFileSync(tmp, JSON.stringify(rec, null, 2), { mode: 0o600 })
    chmodSync(tmp, 0o600)
    renameSync(tmp, f)
    if (fresh) this.onChange?.()
  }

  private get bin(): string {
    return join(this.dir, '.trash')
  }

  /** 사용자가 지운 기록: 일반 채팅처럼 .trash/로 옮긴다 (되돌릴 수 있게). 옛 버전은 이 폴더를 보지 않는다 */
  trash(id: string): boolean {
    const f = this.file(id)
    if (!canWrite() || !existsSync(f)) return false
    mkdirSync(this.bin, { recursive: true, mode: 0o700 })
    renameSync(f, join(this.bin, `${id}.json`))
    this.onChange?.()
    return true
  }

  /** 방금 지운 기록 되살리기 */
  restore(id: string): boolean {
    const f = this.file(id)
    const src = join(this.bin, `${id}.json`)
    if (!canWrite() || !existsSync(src) || existsSync(f)) return false
    renameSync(src, f)
    this.onChange?.()
    return true
  }

  /** 깨졌거나 버전이 다른 파일은 건너뛰고, 마지막 활동이 최근인 순으로 돌려준다 */
  list(): SessionRecord[] {
    if (!existsSync(this.dir)) return []
    const out: SessionRecord[] = []
    for (const name of readdirSync(this.dir)) {
      const id = name.endsWith('.json') ? name.slice(0, -5) : ''
      if (!isRecordId(id)) continue
      const r = this.read(id)
      if (r) out.push(r)
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** 지휘자·작업자의 CLI 세션 id. 지운 기록 것도 넣는다: 빼면 다음 시작의 채팅 가져오기가 지운 작업을 일반 채팅으로 되살릴 수 있다 */
  cliSessionIds(): string[] {
    const all = [...this.list(), ...new SessionStore(this.bin).list()]
    return all.flatMap((r) => [r.main.sessionId, ...r.workers.map((w) => w.sessionId)]).filter((x): x is string => !!x)
  }

  /** 읽지 못해 list()가 건너뛰는 .json 파일 수 (시작 복원 안내용) */
  corrupt(): number {
    if (!existsSync(this.dir)) return 0
    return readdirSync(this.dir).filter((n) => n.endsWith('.json') && isRecordId(n.slice(0, -5)) && !this.read(n.slice(0, -5))).length
  }

  remove(id: string): void {
    if (!canWrite()) return
    const f = this.file(id)
    if (!existsSync(f)) return
    unlinkSync(f)
    this.onChange?.()
  }

  /**
   * 오래 쓰지 않은 세션 기록(.json)을 지운다. 세션 규칙은 이 파일 안에만 있어 함께 사라진다.
   * 마지막 활동(updatedAt)이 days일보다 오래된 것만 대상이고, 가장 최근 기록·즐겨찾기한 기록·keep에 든(열려 있는) 기록은 남긴다.
   * days가 0 이하면 아무것도 지우지 않는다. 읽지 못하는 파일과 .json이 아닌 파일은 건드리지 않는다. 지운 id 목록을 돌려준다.
   */
  prune(days: number, opts: { now?: number; keep?: string[] } = {}): string[] {
    if (!(days > 0)) return []
    const cutoff = (opts.now ?? Date.now()) - days * 86_400_000
    const keep = new Set(opts.keep ?? [])
    const [latest, ...rest] = this.list() // 최근 활동 순
    if (!latest) return []
    const gone: string[] = []
    for (const r of rest) {
      const at = r.updatedAt || r.createdAt
      if (!at || at >= cutoff || r.pinned || keep.has(r.id)) continue
      try {
        this.remove(r.id)
        gone.push(r.id)
      } catch {
        /* 못 지운 파일은 다음 시작 때 다시 시도한다 */
      }
    }
    return gone
  }

  /** 제목·즐겨찾기(pinned)·정한 소속(place, null이면 지운다) 같은 사용자 편집. 활동 시간은 바꾸지 않는다 */
  patch(id: string, p: { title?: string; pinned?: boolean; place?: string | null }): SessionRecord | null {
    const r = this.read(id)
    if (!r) return null
    const t = parseChatTitle(p.title)
    if (t.ok) (r.title = t.title), (r.titleAuto = false)
    if (typeof p.pinned === 'boolean') r.pinned = p.pinned
    if (p.place === null) delete r.place
    else if (p.place !== undefined) r.place = p.place
    this.write(r)
    this.onChange?.()
    return r
  }
}

export function summarize(r: SessionRecord, live: boolean, problem: string | null, openChatId?: string): SessionSummary {
  return {
    id: r.id,
    title: r.title,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    status: normalizeStatus(r.status, live),
    pinned: r.pinned,
    cwd: r.cwd,
    agent: r.main.agent,
    profile: r.main.profile,
    workerCount: r.workerCount,
    openWorkerCount: r.workers.filter((w) => !w.closed).length,
    lastMessage: r.lastMessage,
    lastMessageRole: r.lastMessageRole,
    restorable: problem === null,
    problem: problem ?? undefined,
    openChatId
  }
}
