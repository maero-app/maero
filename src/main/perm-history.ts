import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DATA_DIR, ensureDir } from './paths'
import { ASK_WORDS, MODE_WORDS, isApprovalMode, type ApprovalMode, type AskToggle } from '@shared/approval-mode'
import type { PermHistoryEntry, PermissionRequest, PermResult } from '@shared/types'

export const PERM_HISTORY_FILE = join(DATA_DIR, 'perm-history.json')
export const PERM_HISTORY_MAX = 50
/** 카드 없이 통과한 기록은 따로 센다: 저절로 통과한 많은 명령이 사용자가 누른 기록을 밀어내지 않게 */
export const PERM_HISTORY_AUTO_MAX = 50
/** 예전에 등급이나 승인 모드로 통과한 기록은 많아 또 따로 센다 */
export const PERM_HISTORY_TIER_MAX = 200
/** 폰에서 승인 모드를 바꾼 기록도 따로 센다: 여러 번 바꿔서 다른 기록을 밀어낼 수 없다 */
export const PERM_HISTORY_MODE_MAX = 50
/** 폰에서 절대 규칙을 고친 기록도 따로 센다 */
export const PERM_HISTORY_RULES_MAX = 50
/** 새로 만드는 것은 trash뿐이고 나머지는 예전 기록이다 */
const AUTO = new Set(['tier', 'trash', 'list', 'login', 'mode', 'time', 'made'])

function trim(items: PermHistoryEntry[]): PermHistoryEntry[] {
  let hand = 0
  let auto = 0
  let tier = 0
  let mode = 0
  let rules = 0
  return items.filter((e) => (e.kind === 'mode' ? ++mode <= PERM_HISTORY_MODE_MAX : e.kind === 'rules' ? ++rules <= PERM_HISTORY_RULES_MAX : e.auto === 'tier' || e.auto === 'mode' ? ++tier <= PERM_HISTORY_TIER_MAX : e.auto ? ++auto <= PERM_HISTORY_AUTO_MAX : ++hand <= PERM_HISTORY_MAX))
}

const SECRETISH = /:\/\/[^\s/@:]+:[^\s/@]+(?=@)|\B--?(?:password|passwd|pass|token|secret|api-?key|user|auth|oauth2-bearer|cookie)[= ]\s*\S+|\B-(?:u|b)\s+\S+:\S+|\b(?:gh[pousr]_|github_pat_|xox[a-z]-|AKIA|AIza|npm_|glpat-)[A-Za-z0-9_-]{6,}|(password|passwd|pwd|passcode|token|secret|api[_-]?key|authorization|비밀번호|암호)\s*[=:]\s*(?:(?:bearer|basic|token)\s+)?\S+|bearer\s+\S+|\bsk-[A-Za-z0-9_-]{8,}|\b[A-Za-z0-9+/_-]{32,}={0,2}/gi

/** 한 줄 요약에서 비밀처럼 보이는 조각을 가리고 길이를 줄인다 */
export function scrub(s: unknown, max = 120): string {
  const t = String(s ?? '').replace(SECRETISH, '[숨김]').replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

const KINDS = new Set(['settings', 'auth', 'tool', 'approval', 'mode', 'rules'])
const RESULTS = new Set(['allow', 'deny', 'timeout'])
const CHANNELS = new Set(['phone', 'desktop', 'system'])

/** 요청 → 내역 한 건. 에이전트가 부른 승인은 요약(종류·제목·금액)과 설명만 남기고 항목 값은 남기지 않는다 */
export function toEntry(req: PermissionRequest, result: PermResult, channel: PermHistoryEntry['channel'], requestedAt: number, now = Date.now()): PermHistoryEntry {
  const e = { id: req.id, at: now, requestedAt, result, channel, chatTitle: scrub(req.chatTitle, 80) }
  const a = req.approval
  if (a) return { ...e, kind: 'approval', target: scrub(req.summary, 140), requester: e.chatTitle, ...(a.detail ? { reason: scrub(a.detail, 160) } : {}) }
  const tool = scrub(req.tool, 40)
  return { ...e, kind: 'tool', tool, target: `${tool}: ${scrub(req.summary, 100)}` }
}

const changed = (target: string, chatTitle: string, at = Date.now()): PermHistoryEntry => ({ id: randomUUID(), at, requestedAt: at, kind: 'mode', target, result: 'allow', channel: 'phone', chatTitle: scrub(chatTitle, 80) })
/** 폰에서 승인 모드를 바꾼 기록. title이 null이면 기본 모드 */
export const modeEntry = (was: ApprovalMode, now: ApprovalMode, title: string | null): PermHistoryEntry => changed(title === null ? `기본 모드: ${MODE_WORDS[was]} → ${MODE_WORDS[now]}` : `대화 모드: ${MODE_WORDS[was]} → ${MODE_WORDS[now]}`, title ?? '')
/** 폰에서 규칙 한 줄의 항목을 켜거나 끈 기록 */
export const askEntry = (what: AskToggle, on: boolean): PermHistoryEntry => changed(on ? `승인받고 할 일 켬: ${ASK_WORDS[what]}` : `승인받고 할 일 끔: ${ASK_WORDS[what]}`, '')
/** 폰에서 절대 규칙을 고친 기록. 규칙 글은 남기지 않는다. project가 null이면 글로벌 규칙 */
export const rulesEntry = (project: string | null): PermHistoryEntry => ({ ...changed(project === null ? '글로벌 규칙을 고침' : `프로젝트 규칙을 고침: ${scrub(project, 60)}`, ''), kind: 'rules' })
/** 폰에서 "메시지마다 규칙"을 켜거나 끈 기록 */
export const everyEntry = (on: boolean): PermHistoryEntry => ({ ...changed(on ? '메시지마다 규칙 켬' : '메시지마다 규칙 끔', ''), kind: 'rules' })

/** 저장된 JSON의 한 건을 검사해 알려진 필드만 남긴다 (손상·변조된 파일이 화면으로 새지 않게) */
function clean(v: unknown): PermHistoryEntry | null {
  const o = v as Record<string, unknown> | null
  if (!o || typeof o !== 'object') return null
  if (typeof o.id !== 'string' || typeof o.at !== 'number' || !KINDS.has(o.kind as string) || !RESULTS.has(o.result as string) || !CHANNELS.has(o.channel as string)) return null
  const s = (k: string, max: number): string | undefined => (typeof o[k] === 'string' && o[k] ? scrub(o[k], max) : undefined)
  const e: PermHistoryEntry = {
    id: o.id.slice(0, 64),
    at: o.at,
    requestedAt: typeof o.requestedAt === 'number' ? o.requestedAt : o.at,
    kind: o.kind as PermHistoryEntry['kind'],
    target: scrub(o.target, 160),
    result: o.result as PermResult,
    channel: o.channel as PermHistoryEntry['channel'],
    chatTitle: scrub(o.chatTitle, 80)
  }
  for (const [k, max] of [['requester', 80], ['reason', 160], ['tool', 40], ['app', 60], ['pane', 80], ['action', 60], ['element', 80], ['targetApp', 60]] as const) {
    const x = s(k, max)
    if (x) (e as unknown as Record<string, unknown>)[k] = x
  }
  if (o.danger === true) e.danger = true
  if (AUTO.has(o.auto as string)) e.auto = o.auto as PermHistoryEntry['auto']
  if (e.auto && isApprovalMode(o.mode)) e.mode = o.mode
  return e
}

/**
 * 최근 승인 처리 내역: 서버 메모리 + 권한 600 JSON 파일. 최대 50건(카드 없이 통과한 것은 따로 50건, 등급·모드로 통과한 것은 200건), 오래된 것부터 버린다.
 * 지우는 입구는 일부러 만들지 않았다 (폰 토큰이 탈취돼도 기록을 지울 수 없게). 데스크톱에서는 파일을 직접 지운다.
 */
export class PermHistory {
  private items: PermHistoryEntry[] = []

  constructor(private file = PERM_HISTORY_FILE) {
    try {
      if (existsSync(file)) {
        const j = JSON.parse(readFileSync(file, 'utf8'))
        if (Array.isArray(j.items)) this.items = trim(j.items.map(clean).filter((x: PermHistoryEntry | null): x is PermHistoryEntry => !!x))
      }
    } catch {
      /* 깨진 파일은 내역 없음으로 */
    }
  }

  /** 최신순 */
  list(): PermHistoryEntry[] {
    return this.items.map((e) => ({ ...e }))
  }

  record(e: PermHistoryEntry): void {
    this.items = trim([e, ...this.items.filter((x) => x.id !== e.id)])
    try {
      ensureDir(dirname(this.file))
      const tmp = this.file + '.tmp'
      writeFileSync(tmp, JSON.stringify({ items: this.items }, null, 2), { mode: 0o600 })
      chmodSync(tmp, 0o600)
      renameSync(tmp, this.file)
    } catch {
      /* 저장 실패해도 메모리 내역과 승인 흐름은 그대로 */
    }
  }
}
