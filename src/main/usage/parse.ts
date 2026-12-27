import type { AgentUsage, UsageWindow } from '@shared/types'

// 한도 응답을 IDE 표시용으로 바꾸는 순수 함수들 (프로세스·네트워크 없이 테스트한다)

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const clampPct = (n: number) => Math.max(0, Math.min(100, Math.round(n * 10) / 10))

/** 창 길이(분) → 이름 */
export function windowLabel(mins: number | null | undefined): string {
  if (!mins || mins <= 0) return '한도'
  if (mins % 10080 === 0) return mins === 10080 ? '주간' : `${mins / 10080}주`
  if (mins % 1440 === 0) return mins === 1440 ? '일일' : `${mins / 1440}일`
  if (mins % 60 === 0) return `${mins / 60}시간`
  return `${mins}분`
}

/**
 * Codex app-server account/rateLimits/read 결과.
 * primary/secondary 창의 usedPercent·resetsAt(초)을 쓴다. 버킷이 여럿이면 limitId(또는 limitName)를 앞에 붙인다.
 */
export function parseCodexRateLimits(result: unknown, now = Date.now()): AgentUsage {
  const base: AgentUsage = { agent: 'codex', state: 'error', windows: [], fetchedAt: now, source: 'codex app-server (account/rateLimits/read)' }
  if (!isObj(result)) return { ...base, note: '응답 형식을 알 수 없습니다' }
  const buckets: Record<string, any> = isObj(result.rateLimitsByLimitId) && Object.keys(result.rateLimitsByLimitId).length ? result.rateLimitsByLimitId : isObj(result.rateLimits) ? { codex: result.rateLimits } : {}
  const windows: UsageWindow[] = []
  let plan: string | undefined
  let reached = false
  for (const [id, b] of Object.entries(buckets)) {
    if (!isObj(b)) continue
    plan ||= typeof b.planType === 'string' ? b.planType : undefined
    if (b.rateLimitReachedType) reached = true
    const prefix = id === 'codex' ? '' : `${typeof b.limitName === 'string' && b.limitName ? b.limitName : id} `
    for (const key of ['primary', 'secondary'] as const) {
      const w = b[key]
      if (!isObj(w) || typeof w.usedPercent !== 'number') continue
      const used = clampPct(w.usedPercent)
      if (used >= 100) reached = true
      windows.push({
        id: `${id}:${key}`,
        label: prefix + windowLabel(typeof w.windowDurationMins === 'number' ? w.windowDurationMins : null),
        usedPercent: used,
        resetsAt: typeof w.resetsAt === 'number' ? w.resetsAt * 1000 : null
      })
    }
  }
  if (!windows.length) return { ...base, note: '한도 창 정보가 응답에 없습니다 (API 키 로그인이면 한도가 없을 수 있음)' }
  return { ...base, state: 'ok', windows, plan, limitReached: reached }
}

const CLAUDE_LABEL: Record<string, string> = {
  five_hour: '5시간 세션',
  seven_day: '주간',
  seven_day_opus: '주간 (Opus)',
  seven_day_sonnet: '주간 (Sonnet)',
  overage: '추가 사용량'
}

export const claudeWindowLabel = (id: string) => CLAUDE_LABEL[id] ?? id.replace(/_/g, ' ')

/** Claude stream-json rate_limit_event.rate_limit_info 에서 확인된 창들을 뽑는다. utilization은 0~1 비율이다 */
export function parseClaudeRateLimitInfo(info: unknown): { windows: UsageWindow[]; status: string | null } {
  if (!isObj(info)) return { windows: [], status: null }
  const status = typeof info.status === 'string' ? info.status : null
  const out = new Map<string, UsageWindow>()
  if (isObj(info.unifiedWindows)) {
    for (const [id, w] of Object.entries(info.unifiedWindows)) {
      if (!isObj(w)) continue
      const u = typeof w.utilization === 'number' ? clampPct(w.utilization * 100) : null
      out.set(id, { id, label: claudeWindowLabel(id), usedPercent: u, resetsAt: typeof w.resetsAt === 'number' ? w.resetsAt * 1000 : null })
    }
  }
  // 창 상세가 없고 종류만 온 경우: 비율은 모르지만 초기화 시각은 안다
  if (!out.size && typeof info.rateLimitType === 'string') {
    const id = info.rateLimitType
    out.set(id, { id, label: claudeWindowLabel(id), usedPercent: null, resetsAt: typeof info.resetsAt === 'number' ? info.resetsAt * 1000 : null })
  }
  return { windows: [...out.values()], status }
}

/** 오류문에서 "...resets 3pm" 같은 건 해석하지 않는다. 초기화까지 남은 시간(ms)이 명시된 경우만 쓴다 */
export function resetFromNow(resetInMs: number | null, now = Date.now()): number | null {
  return resetInMs && resetInMs > 0 ? now + resetInMs : null
}

// ── Antigravity CLI (agy usage --json) ──

const AGY_SRC = 'agy usage --json'
const isGeminiGroup = (name: string) => /gemini/i.test(name)

/** 버킷 이름·window 값으로 5h/weekly를 구분한다 */
function agyWindowKind(window: string, name: string): '5h' | 'weekly' | null {
  const s = `${window} ${name}`.toLowerCase()
  if (/5h|five hour|5[- ]hour/.test(s)) return '5h'
  if (/week/.test(s)) return 'weekly'
  return null
}

interface AgyBucket {
  group: string
  kind: '5h' | 'weekly'
  remaining: number
  resetsAt: number | null
}

/** 그룹·버킷을 표시용 창으로. Gemini 그룹이 앞, agy 안의 Claude·GPT 그룹은 요약에서 뺀다(aside) */
function agyWindows(buckets: AgyBucket[]): UsageWindow[] {
  const rank = (b: AgyBucket) => (isGeminiGroup(b.group) ? 0 : 2) + (b.kind === '5h' ? 0 : 1)
  return [...buckets]
    .sort((a, b) => rank(a) - rank(b))
    .map((b) => {
      const gem = isGeminiGroup(b.group)
      const label = b.kind === '5h' ? '5시간' : '주간'
      return {
        id: `agy:${gem ? 'gemini' : '3p'}:${b.kind}`,
        label: gem ? label : `Claude·GPT ${label}`,
        usedPercent: clampPct(100 - b.remaining),
        resetsAt: b.resetsAt,
        ...(gem ? {} : { aside: true })
      }
    })
}

const parseTime = (v: unknown): number | null => {
  if (typeof v !== 'string' || !v.trim()) return null
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : null
}

/** command.data.groups[].buckets[] (remaining_fraction 0~1, reset_time ISO) */
function agyFromJson(data: unknown): AgyBucket[] {
  if (!isObj(data) || !Array.isArray(data.groups)) return []
  const out: AgyBucket[] = []
  for (const g of data.groups) {
    if (!isObj(g) || !Array.isArray(g.buckets)) continue
    const group = typeof g.name === 'string' ? g.name : ''
    for (const b of g.buckets) {
      if (!isObj(b) || typeof b.remaining_fraction !== 'number') continue
      const kind = agyWindowKind(String(b.window ?? ''), String(b.name ?? b.id ?? ''))
      if (!kind) continue
      out.push({ group, kind, remaining: b.remaining_fraction * 100, resetsAt: parseTime(b.reset_time) })
    }
  }
  return out
}

/** "Gemini Models\tWeekly Limit Remaining\t98%\t2026-12-27T00:56:41Z" 줄들 */
function agyFromText(text: string): AgyBucket[] {
  const out: AgyBucket[] = []
  for (const line of text.split(/\r?\n/)) {
    const cols = line.split('\t').map((c) => c.trim())
    if (cols.length < 3) continue
    const m = /^(\d+(?:\.\d+)?)%$/.exec(cols[2])
    const kind = agyWindowKind('', cols[1])
    if (!m || !kind) continue
    out.push({ group: cols[0], kind, remaining: Number(m[1]), resetsAt: parseTime(cols[3]) })
  }
  return out
}

/**
 * `agy usage --json`의 stdout(또는 `agy usage` 텍스트)을 Gemini 한도로 바꾼다.
 * JSON의 command.data.groups를 먼저 쓰고, 없으면 response(또는 원문) 탭 구분 텍스트를 읽는다.
 */
export function parseAgyUsage(stdout: string, now = Date.now()): AgentUsage {
  const base: AgentUsage = { agent: 'gemini', state: 'error', windows: [], fetchedAt: now, source: AGY_SRC }
  const raw = (stdout ?? '').trim()
  if (!raw) return { ...base, note: 'Gemini(agy)가 빈 응답을 돌려줬습니다' }
  if (/sign in|log ?in/i.test(raw) && !raw.startsWith('{')) return { ...base, state: 'login-required', note: '로그인 필요', fetchedAt: null }
  let buckets: AgyBucket[] = []
  let text = raw
  try {
    const j = JSON.parse(raw)
    if (isObj(j)) {
      if (typeof j.status === 'string' && j.status !== 'SUCCESS') {
        const msg = String(j.error ?? j.response ?? j.status)
        if (/sign in|log ?in/i.test(msg)) return { ...base, state: 'login-required', note: '로그인 필요', fetchedAt: null }
        return { ...base, note: `Gemini 한도를 확인하지 못했습니다: ${msg.replace(/\s+/g, ' ').slice(0, 160)}` }
      }
      buckets = agyFromJson(j.command?.data)
      text = typeof j.response === 'string' ? j.response : ''
    }
  } catch {
    /* JSON이 아니면 텍스트로 읽는다 */
  }
  if (!buckets.length) buckets = agyFromText(text)
  if (!buckets.length) return { ...base, note: 'Gemini 응답에 한도 정보가 없습니다' }
  const windows = agyWindows(buckets)
  return { ...base, state: 'ok', windows, limitReached: windows.some((w) => !w.aside && (w.usedPercent ?? 0) >= 100) }
}
