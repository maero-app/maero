import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { AgentUsage, ChatInfo, ChatLogSummary, SessionSummary, UsageSnapshot, WidgetPeer, WidgetSummary, WidgetTokenInfo } from '@shared/types'

// 폰 홈·잠금 화면 위젯(아이폰 앱) 전용 읽기 전용 토큰과 요약.
// - 토큰 w1.<id>.<secret>은 기기 토큰(d1.)과 분리된다. 서버는 w1 토큰으로 GET /api/widget/summary 하나만 받고 나머지는 모두 403이다.
// - 저장은 SHA-256 해시만, 파일 권한 600. 원문은 발급 응답에만 있다.

const TOKEN_RE = /^w1\.([0-9a-f]{16})\.([0-9a-f]{64})$/
const MAX_TOKENS = 10
const sha = (s: string) => createHash('sha256').update(s).digest()

interface Stored extends WidgetTokenInfo {
  hash: string
  /** 토큰을 받아 간 짝 맺은 기기. 공용 토큰(Tailscale 모드)으로 붙은 폰이면 없다 */
  device?: string
}

export function cleanWidgetName(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 40) : ''
  return s || '위젯'
}

export const isWidgetToken = (v: unknown): v is string => typeof v === 'string' && v.startsWith('w1.')

/** 위젯 토큰 저장소 (파일, 권한 600) */
export class WidgetTokenStore {
  private items: Stored[] = []
  private savedAt = 0

  constructor(private file: string, private now = () => Date.now()) {
    try {
      if (existsSync(file)) {
        const j = JSON.parse(readFileSync(file, 'utf8'))
        if (Array.isArray(j?.tokens)) this.items = j.tokens.filter((d: Stored) => d && /^[0-9a-f]{16}$/.test(d.id) && /^[0-9a-f]{64}$/.test(d.hash))
      }
    } catch {
      this.items = []
    }
  }

  private save(): void {
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, JSON.stringify({ tokens: this.items }, null, 1), { mode: 0o600 })
    chmodSync(tmp, 0o600)
    renameSync(tmp, this.file)
    this.savedAt = this.now()
  }

  list(): WidgetTokenInfo[] {
    return this.items.map(({ hash: _h, device: _d, ...d }) => d)
  }

  /** 새 토큰. 원문은 반환값에만 있다. 상한을 넘으면 가장 오래 안 쓴 것부터 폐기 */
  add(name: unknown, device?: string): { info: WidgetTokenInfo; token: string } {
    const id = randomBytes(8).toString('hex')
    const secret = randomBytes(32).toString('hex')
    const d: Stored = { id, name: cleanWidgetName(name), createdAt: this.now(), lastUsedAt: null, hash: sha(secret).toString('hex'), ...(device ? { device } : {}) }
    this.items.push(d)
    if (this.items.length > MAX_TOKENS) this.items = this.items.sort((a, b) => (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt)).slice(0, MAX_TOKENS)
    this.save()
    const { hash: _h, device: _d, ...info } = d
    return { info, token: `w1.${id}.${secret}` }
  }

  /** 유효한 위젯 토큰이면 id, 아니면 null */
  verify(token: unknown): string | null {
    if (typeof token !== 'string') return null
    const m = TOKEN_RE.exec(token)
    if (!m) return null
    const d = this.items.find((x) => x.id === m[1])
    if (!d) return null
    return timingSafeEqual(sha(m[2]), Buffer.from(d.hash, 'hex')) ? d.id : null
  }

  /** 마지막 사용 시각 (파일 쓰기는 10분에 한 번까지) */
  touch(id: string): void {
    const d = this.items.find((x) => x.id === id)
    if (!d) return
    d.lastUsedAt = this.now()
    if (this.now() - this.savedAt > 10 * 60_000) this.save()
  }

  revoke(id: unknown): boolean {
    const n = this.items.length
    this.items = this.items.filter((d) => d.id !== id)
    if (this.items.length === n) return false
    this.save()
    return true
  }

  /** 이 토큰을 받아 간 기기 (공용 토큰으로 붙은 폰이면 undefined) */
  deviceOf(id: string): string | undefined {
    return this.items.find((x) => x.id === id)?.device
  }

  /** 기기를 해지하면 그 기기가 받아 간 위젯 토큰도 함께 폐기한다 */
  revokeDevice(device: string): void {
    const n = this.items.length
    this.items = this.items.filter((d) => d.device !== device)
    if (this.items.length !== n) this.save()
  }

  /** 등록이 남은 기기의 토큰만 둔다 (기기 수 상한에 밀려 해지된 폰의 위젯도 끊는다) */
  keepDevices(ids: string[]): void {
    const n = this.items.length
    this.items = this.items.filter((d) => !d.device || ids.includes(d.device))
    if (this.items.length !== n) this.save()
  }

  revokeAll(): void {
    this.items = []
    this.save()
  }

  get size(): number {
    return this.items.length
  }
}

export interface WidgetInputs {
  chats: ChatInfo[]
  /** 대기 중인 승인 요청의 chatId 목록 (건수 = 길이) */
  pendingChatIds: (string | undefined)[]
  queueLength(chatId: string): number
  usage: UsageSnapshot | null
  startedAt: number
  now: number
  /** 저장된 채팅과 오케스트레이션 (닫힌 대화 상대와 즐겨찾기) */
  logs?: ChatLogSummary[]
  sessions?: SessionSummary[]
  /** 열린 대화의 마지막 답 */
  lastText?(chatId: string): string
  /** 앱 잠금이 켜져 있다: 제목과 답을 뺀다 */
  locked?: boolean
}

const MAX_ITEMS = 6
/** 위젯 상대 목록 상한 */
const MAX_PEERS = 30
const MAX_LAST = 120
const short = (s: string, n = 40) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** 한도 남은 %: 요약에서 빼는 창(aside)을 뺀 창 중 가장 많이 쓴 창 기준 */
export function leftPercent(a: AgentUsage | undefined): WidgetSummary['usage']['claude'] {
  if (!a) return null
  const used = a.windows.filter((w) => !w.aside && w.usedPercent != null).map((w) => w.usedPercent as number)
  const left = a.state === 'ok' && used.length ? Math.max(0, Math.min(100, Math.round(100 - Math.max(...used)))) : null
  return { left: a.limitReached ? 0 : left, limitReached: !!a.limitReached, state: a.state }
}

/** 답을 위젯의 한 줄로: 코드 블록·마크다운 표시를 빼고 앞부분만 */
export function oneLine(text: string): string {
  const s = text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/[\u0000-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return short(s, MAX_LAST)
}

/** 위젯의 대화 상대: 열린 대화와 저장된 기록을 기록 id로 합친다. 작업자는 뺀다 */
function peers(i: WidgetInputs): WidgetPeer[] {
  const out = new Map<string, WidgetPeer>()
  const put = (p: WidgetPeer, title: string, last: string) => {
    const line = i.locked ? '' : oneLine(last)
    out.set(p.id, { ...p, ...(!i.locked && title ? { title: short(title, 60) } : {}), ...(line ? { last: line } : {}) })
  }
  const saved = (id: string, kind: WidgetPeer['kind'], r: { agent: ChatInfo['agent']; title: string; updatedAt: number }, favorite: boolean, last: string) =>
    put({ id, kind, agent: r.agent, favorite, status: 'idle', running: 0, approvals: 0, at: r.updatedAt }, r.title, last)
  for (const l of i.logs ?? []) saved(l.id, 'chat', l, !!l.favorite, l.lastRole === 'assistant' ? l.lastText : '')
  for (const s of i.sessions ?? []) if (s.restorable || s.openChatId) saved(s.id, 'orchestrator', s, s.pinned, s.lastMessageRole === 'assistant' ? s.lastMessage : '')
  for (const c of i.chats) {
    if (c.role === 'worker' || c.parentId) continue
    const id = c.thread ?? c.id
    const team = i.chats.filter((x) => x.id === c.id || x.parentId === c.id)
    const ids = new Set(team.map((x) => x.id))
    const old = out.get(id)
    put(
      {
        id,
        kind: c.role === 'orchestrator' ? 'orchestrator' : 'chat',
        agent: c.agent,
        favorite: c.favorite ?? old?.favorite ?? false,
        status: c.status,
        running: team.filter((x) => x.status === 'running').length,
        approvals: i.pendingChatIds.filter((x) => !!x && ids.has(x)).length,
        at: Math.max(old?.at ?? 0, c.activeAt ?? 0, c.runningSince ?? 0)
      },
      c.title,
      i.lastText?.(c.id) || old?.last || ''
    )
  }
  return [...out.values()].sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.at - a.at).slice(0, MAX_PEERS)
}

/** 위젯 요약 (순수 함수). 경로·명령줄·규칙·세션 id는 넣지 않는다 */
export function widgetSummary(i: WidgetInputs): WidgetSummary {
  const orch = i.chats.find((c) => c.role === 'orchestrator' && !c.parentId)
  const workers = i.chats.filter((c) => !!c.parentId)
  const pendingSet = new Set(i.pendingChatIds.filter((x): x is string => !!x))
  const isWaiting = (c: ChatInfo) => c.status !== 'running' && (pendingSet.has(c.id) || i.queueLength(c.id) > 0)
  const running = workers.filter((c) => c.status === 'running')
  const waiting = workers.filter(isWaiting)
  const items = [...running, ...waiting].slice(0, MAX_ITEMS).map((c) => ({ title: i.locked ? '작업자' : short(c.title || '작업자'), status: c.status, waiting: isWaiting(c) || pendingSet.has(c.id) }))
  return {
    v: 1,
    locked: !!i.locked,
    running: i.chats.filter((c) => c.status === 'running').length,
    peers: peers(i),
    ide: { up: true, startedAt: i.startedAt },
    orchestrator: orch ? { status: orch.status, title: i.locked ? '오케스트레이터' : short(orch.title || '오케스트레이터') } : null,
    workers: { running: running.length, waiting: waiting.length, items },
    approvals: { pending: i.pendingChatIds.length },
    usage: { claude: leftPercent(i.usage?.claude), codex: leftPercent(i.usage?.codex), gemini: leftPercent(i.usage?.gemini) },
    updatedAt: i.now
  }
}
