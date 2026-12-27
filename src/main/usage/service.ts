import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { UsageSink } from '../agents/base'
import { BIN } from '../paths'
import type { AccountUsage, AgentUsage, UsageSnapshot, UsageWindow } from '@shared/types'
import { probeClaudeUsage } from './claude'
import { fetchCodexUsage } from './codex'
import { fetchAgyUsage } from './agy'
import { parseClaudeRateLimitInfo, resetFromNow } from './parse'

const POLL_MS = 2 * 60_000
const CLAUDE_PROBE_EVERY_MS = 60 * 60_000
const GEMINI_QUOTA_FALLBACK_MS = 6 * 60 * 60_000
const TURN_DEBOUNCE_MS = 3000

export interface UsageDeps {
  /** 에이전트별 자식 프로세스 환경 (그 계정의 *_HOME이 들어 있다. 계정을 주지 않으면 활성 계정) */
  env(agent: 'claude' | 'codex', profile?: string): Record<string, string>
  /** 현재 활성 프로필 이름. 화면의 Claude 값은 늘 이 계정의 것이다 */
  claudeProfile(): string
  /** 등록된 Claude 계정 이름. 없어진 계정의 값은 보이지 않는다 */
  claudeProfiles?(): string[]
  /** 같은 것, GPT와 (옛 gemini CLI의) Gemini. 없으면 계정 하나로 본다 */
  profile?(agent: 'codex' | 'gemini'): string
  profiles?(agent: 'codex' | 'gemini'): string[]
  /** Gemini 로그인 흔적: 파일·환경변수의 "존재"만 본다 (내용은 읽지 않는다) */
  geminiState(): 'ok' | 'login-required' | 'not-installed'
  /** Gemini 채팅 백엔드. 'agy'면 agy usage --json으로 남은 한도를 읽는다 (없으면 'gemini') */
  geminiBackend?(): 'agy' | 'gemini'
  /** agy 한도 조회 (테스트에서 바꿔 끼운다). 없으면 기본 경로의 agy를 실행한다 */
  fetchAgy?(): Promise<AgentUsage>
  /** 갱신된 스냅샷을 받는다 */
  emit(s: UsageSnapshot): void
  /** Claude 값을 재시작 뒤에도 보여 주기 위한 파일 (한도 숫자만 담는다). 없으면 저장 안 함 */
  cacheFile?: string
  now?: () => number
}

/** 초기화 시각이 지난 창: 그 뒤 사용량을 모른다 */
const isPast = (w: UsageWindow, now: number): boolean => !!w.resetsAt && w.resetsAt <= now
const expiredOf = (l: UsageWindow[], now: number): { expired?: UsageWindow[] } => {
  const expired = l.filter((w) => isPast(w, now))
  return expired.length ? { expired } : {}
}

/** 계정 하나의 마지막 값 */
interface ClaudeCache {
  fetchedAt: number
  status: string | null
  windows: UsageWindow[]
}

/**
 * 세 에이전트의 남은 한도를 모은다. 값은 각 CLI가 공식적으로 내놓는 경로에서만 얻는다:
 * - Codex: codex app-server의 account/rateLimits/read (2분마다 + 대화 턴이 끝날 때). 값은 계정별로 따로 두고, 다른 계정은 계정 화면을 열 때만 읽는다
 * - Claude: stream-json rate_limit_event (대화 중 자동 + 1시간마다 아주 짧은 프로브 + 맥·폰의 다시 확인 + 계정을 바꾼 직후).
 *   값은 계정별로 따로 둔다. 대화 중 이벤트는 그 프로세스를 띄운 계정에, 프로브는 시작할 때의 계정에 적는다
 * - Gemini(agy 백엔드): agy usage --json (2분마다 + Gemini 턴이 끝날 때). 토큰을 쓰지 않는다
 * - Gemini(옛 gemini CLI 백엔드): 헤드리스에서는 남은 쿼터를 알려 주지 않는다. 쿼터 소진 오류가 났을 때만 그 사실을 표시한다
 */
export class UsageService implements UsageSink {
  private codex = new Map<string, AgentUsage>()
  private claude = new Map<string, ClaudeCache>()
  private claudeErrors = new Map<string, string>()
  /** 확인하는 중인 계정 (계정마다 한 번에 하나) */
  private probing = new Map<string, Promise<void>>()
  private gemini = new Map<string, { message: string; at: number; resetsAt: number | null }>()
  private agy: AgentUsage | null = null
  private agyDebounce: NodeJS.Timeout | null = null
  private timer: NodeJS.Timeout | null = null
  private debounce: NodeJS.Timeout | null = null
  /** 턴이 끝나 다시 읽을 GPT 계정 */
  private ended = new Set<string>()
  private busy: Promise<void> | null = null
  private readonly now: () => number

  constructor(private deps: UsageDeps) {
    this.now = deps.now ?? Date.now
    this.loadCache()
  }

  start(): void {
    if (this.timer) return
    void this.refresh(false)
    this.timer = setInterval(() => void this.refresh(false), POLL_MS)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.debounce) clearTimeout(this.debounce)
    if (this.agyDebounce) clearTimeout(this.agyDebounce)
    this.timer = this.debounce = this.agyDebounce = null
  }

  // ── UsageSink: 대화 중 CLI가 알려 준 신호 ──
  claudeRateLimit(info: unknown, profile: string): void {
    const r = parseClaudeRateLimitInfo(info)
    if (!r.windows.length && !r.status) return
    this.mergeClaude(profile, r.windows, r.status)
    this.emit()
  }

  geminiQuota(message: string, resetInMs: number | null, profile: string): void {
    const now = this.now()
    this.gemini.set(this.isAgy() ? 'default' : profile, { message: message.replace(/\s+/g, ' ').slice(0, 200), at: now, resetsAt: resetFromNow(resetInMs, now) })
    this.emit()
  }

  /** 대화 턴이 끝났을 때: Codex(또는 agy 백엔드의 Gemini) 한도를 곧 다시 읽는다 (여러 턴이 몰리면 한 번만) */
  turnEnded(agent: string, profile = this.active('codex')): void {
    if (agent === 'gemini' && this.isAgy()) {
      if (this.agyDebounce) clearTimeout(this.agyDebounce)
      this.agyDebounce = setTimeout(() => void this.refreshAgy().then(() => this.emit()), TURN_DEBOUNCE_MS)
      return
    }
    if (agent !== 'codex') return
    this.ended.add(profile)
    if (this.debounce) clearTimeout(this.debounce)
    this.debounce = setTimeout(() => {
      const l = [...this.ended]
      this.ended.clear()
      void Promise.all(l.map((p) => this.refreshCodex(p))).then(() => this.emit())
    }, TURN_DEBOUNCE_MS)
  }

  /** Gemini 로그인 상태만 다시 계산해 내보낸다 (agy 백엔드면 agy usage를 다시 읽는다). 새로 만든 스냅샷의 gemini 항목을 돌려준다 */
  async recheckGemini(): Promise<AgentUsage> {
    if (this.isAgy()) await this.refreshAgy()
    this.emit()
    return this.geminiUsage()
  }

  private active(agent: 'codex' | 'gemini'): string {
    return this.deps.profile?.(agent) ?? 'default'
  }

  /** 계정 화면이 읽은 GPT 계정의 한도. 읽지 못한 것으로 전에 본 값을 지우지 않는다 */
  codexSeen(profile: string, u: AgentUsage): void {
    if (u.state !== 'ok') return
    this.putCodex(profile, u)
    this.emit()
  }

  /** 사용자가 쓸 계정을 골랐다: 화면을 바로 그 계정으로 바꾸고 한도를 확인한다 */
  async accountChanged(agent: 'claude' | 'codex' | 'gemini' = 'claude'): Promise<void> {
    const p = agent === 'claude' ? this.refreshClaude() : agent === 'codex' ? this.refreshCodex() : Promise.resolve()
    this.emit()
    await p
    this.emit()
  }

  /**
   * forceClaude=true(맥의 새로고침, 폰의 다시 시도)면 Claude 프로브도 즉시 보낸다. 정기 조회가 도는 중이어도 이 요청은 버리지 않는다.
   * 연달아 불러도 겹치지 않는다: Codex·agy는 도는 조회 하나를, Claude는 계정마다 하나를 함께 기다린다.
   */
  async refresh(forceClaude: boolean): Promise<void> {
    const c = this.claude.get(this.deps.claudeProfile())
    const claudeStale = !c || this.now() - c.fetchedAt > CLAUDE_PROBE_EVERY_MS
    const claude = forceClaude || claudeStale ? this.refreshClaude() : null
    this.busy ??= Promise.all([this.refreshCodex(), this.isAgy() ? this.refreshAgy() : null])
      .then(() => {})
      .finally(() => (this.busy = null))
    if (claude) this.emit() // 확인하는 중임을 맥과 폰에 바로 보인다
    await Promise.all([this.busy, claude])
    this.emit()
  }

  /** 도중에 계정을 바꿔도 시작할 때의 계정에 적는다 */
  private async refreshCodex(profile = this.active('codex')): Promise<void> {
    const u = await fetchCodexUsage(this.deps.env('codex', profile))
    this.putCodex(profile, u)
  }

  private putCodex(profile: string, u: AgentUsage): void {
    this.codex.set(profile, u)
    if (u.state === 'ok') this.saveCache()
  }

  private isAgy(): boolean {
    return this.deps.geminiBackend?.() === 'agy'
  }

  private async refreshAgy(): Promise<void> {
    this.agy = await (this.deps.fetchAgy ? this.deps.fetchAgy() : fetchAgyUsage(BIN.agy, process.env))
  }

  /** 지금 활성 계정의 한도를 확인한다. 도중에 계정을 바꿔도 시작할 때의 계정에 적는다 */
  private refreshClaude(): Promise<void> {
    const profile = this.deps.claudeProfile()
    const running = this.probing.get(profile)
    if (running) return running
    const p = probeClaudeUsage(this.deps.env('claude'))
      .then((r) => {
        if ('error' in r) return void this.claudeErrors.set(profile, r.error)
        this.mergeClaude(profile, r.windows, r.status)
      })
      .catch((e: Error) => void this.claudeErrors.set(profile, `claude 실행 실패: ${e.message}`))
      .finally(() => this.probing.delete(profile))
    this.probing.set(profile, p)
    return p
  }

  private mergeClaude(profile: string, windows: UsageWindow[], status: string | null): void {
    const old = this.claude.get(profile)
    const keep = old?.windows.filter((w) => !windows.some((n) => n.id === w.id)) ?? []
    this.claude.set(profile, { fetchedAt: this.now(), status: status ?? old?.status ?? null, windows: [...keep, ...windows] })
    this.claudeErrors.delete(profile)
    this.saveCache()
  }

  // ── 스냅샷 ──
  snapshot(): UsageSnapshot {
    return { claude: this.claudeUsage(), codex: this.codexUsage(), gemini: this.geminiUsage() }
  }

  private emit(): void {
    this.deps.emit(this.snapshot())
  }

  private codexUsage(): AgentUsage {
    const account = this.active('codex')
    const all = this.deps.profiles?.('codex') ?? [account]
    const others = all.flatMap((name): AccountUsage[] => {
      const o = name === account ? undefined : this.codex.get(name)
      if (o?.state !== 'ok' || !o.fetchedAt) return []
      const now = this.now()
      const windows = o.windows.filter((w) => !isPast(w, now))
      return [{ account: name, windows, ...expiredOf(o.windows, now), limitReached: windows.some((w) => (w.usedPercent ?? 0) >= 100), fetchedAt: o.fetchedAt }]
    })
    const who = { ...(all.length > 1 ? { account } : {}), ...(others.length ? { others } : {}) }
    const c = this.codex.get(account)
    if (!c) return { agent: 'codex', ...who, state: 'pending', windows: [], fetchedAt: null, source: 'codex app-server', note: '조회 중' }
    // 초기화 시각이 지난 창은 다음 조회 전까지 값을 믿을 수 없다
    const now = this.now()
    return { ...c, ...who, windows: c.windows.map((w) => (isPast(w, now) ? { ...w, usedPercent: null } : w)), ...expiredOf(c.windows, now) }
  }

  /** 초기화 시각이 지난 창은 그 뒤 사용량을 모르므로 값에서 빼고 expired로 따로 알린다 */
  private live(c: ClaudeCache): { windows: UsageWindow[]; expired?: UsageWindow[]; limitReached: boolean } {
    const now = this.now()
    const windows = c.windows.filter((w) => !isPast(w, now))
    return { windows, ...expiredOf(c.windows, now), limitReached: c.status === 'rejected' || windows.some((w) => (w.usedPercent ?? 0) >= 100) }
  }

  private claudeUsage(): AgentUsage {
    const account = this.deps.claudeProfile()
    const checking = this.probing.has(account)
    const error = checking ? undefined : this.claudeErrors.get(account)
    const all = this.deps.claudeProfiles?.()
    const others: AccountUsage[] = (all ?? []).flatMap((name) => {
      const o = name === account ? undefined : this.claude.get(name)
      return o ? [{ account: name, ...this.live(o), fetchedAt: o.fetchedAt }] : []
    })
    const base = { agent: 'claude' as const, ...(all?.length === 1 ? {} : { account }), // 계정이 하나면 이름을 보일 일이 없다
      ...(checking ? { checking: true } : {}), ...(others.length ? { others } : {}), source: 'Claude stream-json rate_limit_event' }
    const c = this.claude.get(account)
    if (!c) return { ...base, state: error ? 'error' : 'pending', windows: [], fetchedAt: null, note: error ?? '조회 중' }
    const { windows, expired, limitReached } = this.live(c)
    const note = checking ? '조회 중' : error ?? (c.status === 'allowed_warning' ? '한도에 가까워지고 있습니다' : windows.length ? undefined : '아직 받은 한도 정보가 없습니다')
    return { ...base, state: windows.length || limitReached ? 'ok' : checking ? 'pending' : error ? 'error' : 'unavailable', windows, ...(expired ? { expired } : {}), limitReached, note, fetchedAt: c.fetchedAt }
  }

  private geminiUsage(): AgentUsage {
    if (this.isAgy()) return this.agyUsage()
    const src = 'Gemini CLI 오류 메시지'
    const account = this.active('gemini')
    const base = { agent: 'gemini' as const, ...((this.deps.profiles?.('gemini').length ?? 1) > 1 ? { account } : {}), windows: [] as UsageWindow[], fetchedAt: null, source: src }
    const st = this.deps.geminiState()
    if (st === 'not-installed') return { ...base, state: 'unavailable', note: 'Gemini 프로그램이 설치되어 있지 않습니다' }
    const now = this.now()
    const g = this.gemini.get(account)
    if (g && (g.resetsAt ? g.resetsAt > now : now - g.at < GEMINI_QUOTA_FALLBACK_MS)) {
      return {
        ...base,
        state: 'ok',
        limitReached: true,
        windows: [{ id: 'quota', label: '한도 소진', usedPercent: 100, resetsAt: g.resetsAt }],
        note: g.resetsAt ? undefined : '초기화 시각은 받지 못했습니다',
        fetchedAt: g.at
      }
    }
    if (st === 'login-required') return { ...base, state: 'login-required', note: 'Gemini 로그인이 필요합니다 (아래 로그인 버튼)' }
    return { ...base, state: 'unavailable', note: 'Gemini는 남은 한도를 알려 주지 않습니다 (터미널에서 gemini를 실행하고 /stats를 입력해 확인)' }
  }

  /** agy 백엔드: 받은 창을 그대로 쓰되, 초기화 시각이 지난 창은 다음 조회 전까지 값을 모르는 것으로 둔다 */
  private agyUsage(): AgentUsage {
    const src = 'agy usage --json'
    const a = this.agy
    if (!a) return { agent: 'gemini', state: 'pending', windows: [], fetchedAt: null, source: src, note: '조회 중' }
    if (a.state === 'login-required') return { ...a, windows: [], note: 'Gemini 로그인이 필요합니다 (맥의 터미널에서 agy login을 실행해 로그인)' }
    const now = this.now()
    const windows = a.windows.map((w) => (isPast(w, now) ? { ...w, usedPercent: null } : w))
    return { ...a, windows, ...expiredOf(a.windows, now), limitReached: windows.some((w) => !w.aside && (w.usedPercent ?? 0) >= 100) }
  }

  // ── 캐시 (Claude·GPT의 숫자와 프로필 이름만. 토큰·계정 정보 없음) ──
  private loadCache(): void {
    const f = this.deps.cacheFile
    if (!f || !existsSync(f)) return
    try {
      const raw = JSON.parse(readFileSync(f, 'utf8'))
      // 옛 형식은 계정 하나의 값이 맨 바깥에 있다: { profile, fetchedAt, status, windows }
      const all: [string, any][] = raw?.accounts && typeof raw.accounts === 'object' ? Object.entries(raw.accounts) : typeof raw?.profile === 'string' ? [[raw.profile, raw]] : []
      for (const [name, c] of all) {
        if (typeof c?.fetchedAt !== 'number' || !Array.isArray(c.windows)) continue
        this.claude.set(name, {
          fetchedAt: c.fetchedAt,
          status: typeof c.status === 'string' ? c.status : null,
          windows: c.windows.filter((w: any) => w && typeof w.id === 'string' && typeof w.label === 'string')
        })
      }
      for (const [name, c] of Object.entries<any>(raw?.codex && typeof raw.codex === 'object' ? raw.codex : {})) {
        if (typeof c?.fetchedAt !== 'number' || !Array.isArray(c.windows)) continue
        this.codex.set(name, {
          agent: 'codex', state: 'ok', source: 'codex app-server (account/rateLimits/read)', fetchedAt: c.fetchedAt,
          windows: c.windows.filter((w: any) => w && typeof w.id === 'string' && typeof w.label === 'string')
        })
      }
    } catch {
      /* 깨진 캐시는 무시 */
    }
  }

  private saveCache(): void {
    const f = this.deps.cacheFile
    if (!f) return
    try {
      writeFileSync(f, JSON.stringify({ accounts: Object.fromEntries(this.claude), codex: Object.fromEntries([...this.codex].filter(([, u]) => u.state === 'ok').map(([n, u]) => [n, { fetchedAt: u.fetchedAt, windows: u.windows }])) }), { mode: 0o600 })
    } catch {
      /* 캐시는 없어도 된다 */
    }
  }
}

export const usageCacheFile = (dataDir: string) => join(dataDir, 'usage-cache.json')
