import { canWrite } from './write-guard'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { accountOf, aiOf, clipMessage, isDeviceId, isRecordId, redactSecrets, saidOf } from './session-store'
import { parseModelSpec } from '@shared/models'
import { ACP_IDS } from '@shared/acp-agents'
import { isPlaced, parsePlace } from '@shared/projects'
import { isLocalCommand } from '@shared/slash-commands'
import { ATTACH_ROOT } from './attachments'
import type { AttachmentRef, ChatAgent, ChatEvent, ChatMark, ChatLogMessage, ChatLogRecord, ChatLogSummary, ChatStatus } from '@shared/types'
import { messageSource, userDisplayText } from '@shared/message-source'

// 일반 채팅(role 'chat') 기록. 폰 "채팅" 탭이 목록·본문을 보고 이어 간다.
// 오케스트레이터·작업자는 요약을 session-store.ts, 본문을 transcript-store.ts에 둔다.

/** 메시지 하나의 최대 글자 수 */
export const CHAT_LOG_MAX_TEXT = 20_000
/** 채팅 하나에 남기는 최근 메시지 수 */
export const CHAT_LOG_MAX_MESSAGES = 400
/** 남기는 기록 수 (넘으면 마지막 활동이 오래된 것부터 지운다). 즐겨찾기는 세지도 지우지도 않는다 */
export const CHAT_LOG_MAX_RECORDS = 300

/** 채팅 하나에 남기는 새로 시작·요약한 자리의 수 */
const MAX_MARKS = 50

const AGENTS: ChatAgent[] = ['claude', 'codex', 'gemini', ...ACP_IDS]
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

/** 저장할 글: 비밀값 모양을 가리고 상한까지 자른다 (줄바꿈은 그대로) */
export function logText(text: string): string {
  const t = redactSecrets(text)
  return t.length > CHAT_LOG_MAX_TEXT ? t.slice(0, CHAT_LOG_MAX_TEXT - 1) + '…' : t
}

function sanitizeMessage(v: unknown): ChatLogMessage | null {
  const m = v as Partial<ChatLogMessage> | null
  if (!m || (m.role !== 'user' && m.role !== 'assistant')) return null
  const text = str(m.text, CHAT_LOG_MAX_TEXT)
  const source = m.role === 'user' && (m.source === 'auto-delivery' || m.source === 'voice-handoff' || m.source === 'mac-work' || m.source === 'ai-typed') ? m.source : undefined
  return text ? { role: m.role, text, at: num(m.at), ...(source ? { source } : {}) } : null
}

/** 새로 시작·요약한 자리. 상한에 밀려난 메시지 앞의 것은 버린다 (마지막으로 새로 시작한 자리는 남긴다) */
function sanitizeMarks(v: unknown, firstAt: number): Pick<ChatLogRecord, 'marks'> {
  const all = (Array.isArray(v) ? v : []).flatMap((m): NonNullable<ChatLogRecord['marks']> => {
    const kind: ChatMark | null = m?.kind === 'clear' || m?.kind === 'compact' ? m.kind : null
    const text = str(m?.text, 200)
    return kind && text && num(m.at) ? [{ kind, text, at: num(m.at) }] : []
  })
  const last = all.map((m) => m.kind).lastIndexOf('clear')
  const marks = all.filter((m, i) => m.at >= firstAt || i === last).slice(-MAX_MARKS)
  return marks.length ? { marks } : {}
}

/** 저장된 첨부 참조: 첨부 폴더 안 경로만 받는다 (기록 파일이 바뀌어도 다른 파일을 붙이지 않게) */
export function sanitizeRef(v: unknown): AttachmentRef | null {
  const a = v as Partial<AttachmentRef> | null
  if (!a || typeof a.path !== 'string' || resolve(a.path) !== a.path || !a.path.startsWith(ATTACH_ROOT + sep)) return null
  const thumb = typeof a.thumb === 'string' && a.thumb.startsWith('data:image/') && a.thumb.length < 40000 ? a.thumb : undefined
  return { name: str(a.name, 300) || 'file', mime: str(a.mime, 100), size: num(a.size), kind: a.kind === 'image' ? 'image' : 'file', path: a.path, ...(thumb ? { thumb } : {}) }
}

/** 파일에서 읽은 값을 알려진 필드만 남겨 되살린다. 형식이 틀리면 null */
export function sanitizeChatLog(raw: unknown): ChatLogRecord | null {
  const r = raw as Partial<ChatLogRecord> | null
  if (!r || r.version !== 1 || !isRecordId(r.id) || !AGENTS.includes(r.agent as ChatAgent)) return null
  const messages = (Array.isArray(r.messages) ? r.messages : []).map(sanitizeMessage).filter((m): m is ChatLogMessage => !!m).slice(-CHAT_LOG_MAX_MESSAGES)
  const spec = parseModelSpec(r.agent as ChatAgent, r.model, r.effort) ?? {}
  const sessionId = str(r.sessionId, 200)
  return {
    version: 1,
    id: r.id,
    agent: r.agent as ChatAgent,
    profile: str(r.profile, 100) || 'default',
    cwd: str(r.cwd, 4096),
    title: str(r.title, 80) || '(제목 없음)',
    ...(r.named === true ? { named: true as const } : {}),
    ...(r.favorite === true ? { favorite: true as const } : {}),
    ...(parsePlace(r.place) ? { place: parsePlace(r.place) } : {}),
    ...(str(r.from, 40) ? { from: str(r.from, 40) } : {}),
    ...(isDeviceId(r.via) ? { via: r.via } : {}),
    ...saidOf(r),
    createdAt: num(r.createdAt),
    updatedAt: num(r.updatedAt),
    ...(sessionId ? { sessionId } : {}),
    ...spec,
    ...accountOf(r.agent as ChatAgent, r),
    ...aiOf(r),
    ...(r.imported === true ? { imported: true } : {}),
    ...sanitizeMarks(r.marks, messages[0]?.at ?? 0),
    messages
  }
}

/** 붙여넣은 시스템 프롬프트처럼 보이는 첫 글: 대괄호 블록·태그·제목(#)으로 시작하고 길거나, 아주 길다 */
const PROMPT_HEAD = /^\s*(\[[^\]\n]{1,160}\]|<[A-Za-z][\w-]*>|#{1,3}\s)/
export function isPromptLike(text: string): boolean {
  return (PROMPT_HEAD.test(text) && text.length > 300) || text.length > 1500
}

/** 한 줄 요지: 첫 줄의 첫 문장, 마크다운 기호를 걷어 낸다 */
function gist(text: string): string {
  const line = text.split('\n').map((l) => l.replace(/^\s*(#{1,6}\s+|[-*>]\s+|\d+[.)]\s+)/, '').replace(/\*\*|__|`/g, '').trim()).find((l) => l) ?? ''
  const m = /^(.+?[.!?。])(\s|$)/.exec(line)
  return (m ? m[1] : line).trim()
}

/**
 * 목록 제목 (모델 호출 없는 단순 규칙). 보통은 첫 사용자 글 앞 40자.
 * 첫 글이 긴 시스템 프롬프트면 ① 그 글에서 닫는 블록([/…], </…>) 뒤의 문장 ② 다음 사용자 글 ③ 첫 답의 요지 순으로 고른다.
 */
export function chatTitle(messages: ChatLogMessage[], max = 40): string {
  // 자동 전달은 제목 후보에서 빼고, 음성 전달은 사용자 원문 문장만 쓴다
  const users = messages.flatMap((m) => {
    const text = m.role === 'user' ? userDisplayText(m) : null
    return text && text.trim() && !isLocalCommand(text) ? [{ ...m, text }] : []
  })
  const first = users[0]?.text.trim() ?? ''
  if (!first) return ''
  if (!isPromptLike(first)) return clipMessage(first, max)
  const tail = /^[\s\S]*(?:\[\/[^\]\n]{1,80}\]|<\/[A-Za-z][\w-]*>)([\s\S]*)$/.exec(first)?.[1].trim() ?? ''
  if (tail && !isPromptLike(tail)) return clipMessage(tail, max)
  const next = users.slice(1).find((m) => !isPromptLike(m.text.trim()))
  if (next) return clipMessage(next.text.trim(), max)
  const ans = messages.find((m) => m.role === 'assistant' && gist(m.text))
  if (ans) return clipMessage(gist(ans.text), max)
  return clipMessage(first, max)
}

/** 기록의 제목: 앞부분이 남아 있으면(상한으로 잘린 적 없으면) 규칙으로 다시 계산, 아니면 저장된 제목 */
export function recordTitle(r: ChatLogRecord): string {
  // 사용자가 정한 이름은 그대로 쓴다
  if (r.named) return r.title
  return (r.messages.length < CHAT_LOG_MAX_MESSAGES && chatTitle(r.messages)) || r.title
}

/** 파일로 남길 것이 있는 채팅인가: 메시지·직접 정한 이름. 없으면 열려 있는 동안만 목록에 보이고 즐겨찾기할 수 없다 */
export const isKept = (r: ChatLogRecord): boolean => !!(r.messages.length || r.named)

/** 목록용 요약. 폰에 그대로 가므로 경로·세션 id·프로필을 넣지 않는다 */
export function summarizeChatLog(r: ChatLogRecord, open?: { chatId: string; status: ChatStatus }, projectId?: string): ChatLogSummary {
  // 미리보기: 자동 전달 원문은 건너뛰고 그 앞의 마지막 메시지를 보인다 (음성 전달은 사용자 원문 문장)
  let last: { role: 'user' | 'assistant'; text: string } | undefined
  for (let i = r.messages.length - 1; i >= 0 && !last; i--) {
    const m = r.messages[i]
    const text = m.role === 'user' ? userDisplayText(m) : m.text
    if (text !== null) last = { role: m.role, text }
  }
  return {
    id: r.id,
    agent: r.agent,
    profile: r.profile,
    ...(projectId ? { projectId } : {}),
    ...(isPlaced(r.place, projectId) ? { placed: true as const } : {}),
    title: recordTitle(r),
    ...(r.from ? { from: r.from } : {}),
    ...(r.named ? { named: true as const } : {}),
    ...(r.favorite ? { favorite: true as const } : {}),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    count: r.messages.length,
    lastText: last ? clipMessage(last.text, 120) : '',
    lastRole: last?.role ?? 'assistant',
    ...(open ? { openChatId: open.chatId, status: open.status } : {}),
    resumable: !!r.sessionId,
    ...(r.imported ? { imported: true } : {})
  }
}

/** 기록의 메시지를 채팅 화면 이벤트로 (복원 때 transcript 앞에 넣는다) */
export function chatLogEvents(r: ChatLogRecord): ChatEvent[] {
  const marks = [...(r.marks ?? [])]
  const line = (m: (typeof marks)[number]): ChatEvent => ({ type: 'notice', text: m.text, mark: m.kind, at: m.at })
  const out = r.messages.flatMap((m, i): ChatEvent[] => {
    const next = marks.findIndex((x) => x.at > m.at)
    const before = marks.splice(0, next < 0 ? marks.length : next)
    return [
      ...before.map(line),
      m.role === 'user'
        ? { type: 'user', text: m.text, prepended: false, ...(m.at ? { at: m.at } : {}), ...(m.source ? { source: m.source } : {}) }
        : { type: 'text', msgId: `log-${i}`, key: `log-${i}`, text: m.text, ...(m.at ? { at: m.at } : {}) }
    ]
  })
  return [...out, ...marks.map(line)]
}

/**
 * 채팅 이벤트 하나를 기록에 반영한다. 바뀌었으면 true.
 * 사용자 글은 그대로, 에이전트 답은 최종 text만 (스트리밍 조각·도구·이미지·오류는 담지 않는다).
 * 같은 key의 text가 다시 오면(같은 블록의 최종본) 마지막 답을 바꿔 쓴다. lastKey는 채팅마다 호출하는 쪽이 들고 있는다.
 */
export function applyChatLogEvent(r: ChatLogRecord, ev: ChatEvent, lastKey: { v: string }, now = Date.now()): boolean {
  if (ev.type === 'notice' && ev.mark) {
    r.marks = [...(r.marks ?? []), { kind: ev.mark, text: ev.text, at: ev.at ?? now }].slice(-MAX_MARKS)
    lastKey.v = ''
    return true
  }
  if (ev.type !== 'user' && ev.type !== 'text') return false
  const text = logText(ev.text)
  if (!text.trim()) return false
  const at = ev.at ?? now
  if (ev.type === 'user') {
    const source = messageSource(ev)
    r.messages.push({ role: 'user', text, at, ...(source ? { source } : {}) })
    lastKey.v = ''
  } else {
    const last = r.messages[r.messages.length - 1]
    if (last && last.role === 'assistant' && lastKey.v && lastKey.v === ev.key) (last.text = text), (last.at = at)
    else r.messages.push({ role: 'assistant', text, at })
    lastKey.v = ev.key
  }
  // 제목: 첫 사용자 글 앞부분 (긴 프롬프트로 시작했으면 다음 글이나 첫 답의 요지). 앞부분 몇 개로 정해지므로 대화 초반에만 다시 계산한다
  if (r.messages.length <= 20 && !r.named) r.title = chatTitle(r.messages) || r.title
  if (r.messages.length > CHAT_LOG_MAX_MESSAGES) r.messages.splice(0, r.messages.length - CHAT_LOG_MAX_MESSAGES)
  if (!r.createdAt) r.createdAt = at
  r.updatedAt = Math.max(r.updatedAt, at)
  return true
}

/** 데이터 폴더의 chats/<id>.json — 일반 채팅 하나당 파일 하나 */
export class ChatLogStore {
  constructor(readonly dir: string, private max = CHAT_LOG_MAX_RECORDS) {}

  private file(id: string): string {
    if (!isRecordId(id)) throw new Error('잘못된 채팅 id')
    return join(this.dir, `${id}.json`)
  }

  read(id: string): ChatLogRecord | null {
    try {
      return sanitizeChatLog(JSON.parse(readFileSync(this.file(id), 'utf8')))
    } catch {
      return null
    }
  }

  /** 임시 파일에 쓴 뒤 rename으로 바꿔 끼운다. 상한을 넘으면 오래된 기록을 지운다 (여러 개를 이어 쓸 때는 마지막에만 trim) */
  write(rec: ChatLogRecord, trim = true): void {
    if (!canWrite()) return
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const f = this.file(rec.id)
    const isNew = !existsSync(f)
    const tmp = `${f}.${randomUUID()}.tmp`
    writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 })
    chmodSync(tmp, 0o600)
    renameSync(tmp, f)
    if (isNew && trim) this.trim(rec.id)
  }

  /** 깨진 파일은 건너뛰고 마지막 활동이 최근인 순으로 */
  list(): ChatLogRecord[] {
    if (!existsSync(this.dir)) return []
    const out: ChatLogRecord[] = []
    for (const name of readdirSync(this.dir)) {
      const id = name.endsWith('.json') ? name.slice(0, -5) : ''
      if (!isRecordId(id)) continue
      const r = this.read(id)
      if (r) out.push(r)
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  private get bin(): string {
    return join(this.dir, '.trash')
  }

  /**
   * 지우지 않고 같은 폴더의 .trash/로 옮긴다 (되돌릴 수 있게). 영구 삭제는 하지 않는다.
   * CLI 세션 id가 있으면 삭제 표시(chats/.deleted.json)를 남겨 백필이 같은 대화를 다시 가져오지 않게 한다.
   */
  trash(id: string): void {
    if (!canWrite()) return
    const f = this.file(id)
    if (!existsSync(f)) return
    const rec = this.read(id)
    mkdirSync(this.bin, { recursive: true, mode: 0o700 })
    if (rec?.sessionId) this.saveDeleted({ ...this.loadDeleted(), [id]: { key: `${rec.agent}:${rec.sessionId}`, at: Date.now() } })
    renameSync(f, join(this.bin, `${id}.json`))
  }

  /** .trash/에서 되살린다 (폰 "실행 취소"). 같은 id가 이미 목록에 있으면 그대로 둔다. 되살렸으면 true */
  restore(id: string): boolean {
    if (!canWrite()) return false
    const f = this.file(id)
    const src = join(this.bin, `${id}.json`)
    if (!existsSync(src) || existsSync(f)) return false
    renameSync(src, f)
    const d = this.loadDeleted()
    if (d[id]) {
      delete d[id]
      this.saveDeleted(d)
    }
    return true
  }

  /** 삭제 표시가 남은 "에이전트:CLI 세션 id" (백필이 건너뛴다) */
  deletedKeys(): Set<string> {
    return new Set(Object.values(this.loadDeleted()).map((x) => x.key))
  }

  private loadDeleted(): Record<string, { key: string; at: number }> {
    try {
      const raw = JSON.parse(readFileSync(join(this.dir, '.deleted.json'), 'utf8')) as Record<string, { key?: unknown; at?: unknown }>
      const out: Record<string, { key: string; at: number }> = {}
      for (const [id, v] of Object.entries(raw ?? {})) if (isRecordId(id) && typeof v?.key === 'string') out[id] = { key: v.key.slice(0, 260), at: num(v.at) }
      return out
    } catch {
      return {}
    }
  }

  private saveDeleted(d: Record<string, { key: string; at: number }>): void {
    if (!canWrite()) return
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const f = join(this.dir, '.deleted.json')
    const tmp = `${f}.${randomUUID()}.tmp`
    writeFileSync(tmp, JSON.stringify(d), { mode: 0o600 })
    chmodSync(tmp, 0o600)
    renameSync(tmp, f)
  }

  remove(id: string): void {
    if (!canWrite()) return
    const f = this.file(id)
    if (existsSync(f)) unlinkSync(f)
  }

  private trim(keep: string): void {
    const all = this.list().filter((r) => !r.favorite)
    for (const r of all.slice(this.max)) {
      if (r.id === keep) continue
      try {
        this.remove(r.id)
      } catch {
        /* 다음 쓰기 때 다시 시도한다 */
      }
    }
  }
}

/** 이어 쓰기 맥락의 최대 글자 수 */
export const CHAT_LOG_CONTEXT_MAX = 6000

/**
 * CLI 세션을 이어 갈 수 없을 때(만료·삭제) 새 세션의 첫 메시지 앞에 붙일 이전 대화 요약.
 * 최근 메시지부터 거꾸로 채우고(메시지당 600자) 상한을 넘으면 앞쪽을 버린다. 화면에는 보이지 않고 에이전트에만 간다.
 */
export function chatLogContext(r: ChatLogRecord, max = CHAT_LOG_CONTEXT_MAX): string {
  const lines: string[] = []
  let size = 0
  const cleared = r.marks?.filter((m) => m.kind === 'clear').at(-1)?.at ?? 0 // 새로 시작했으면 그 뒤만
  for (let i = r.messages.length - 1; i >= 0 && r.messages[i].at >= cleared; i--) {
    const m = r.messages[i]
    const t = m.text.replace(/\s+/g, ' ').trim()
    const line = `${m.role !== 'user' ? '어시스턴트' : m.source === 'mac-work' ? '다른 맥의 AI(사용자가 아님)' : m.source === 'ai-typed' ? '마에로를 조작한 AI(사용자가 아님)' : '사용자'}: ${t.length > 600 ? t.slice(0, 599) + '…' : t}`
    if (size + line.length > max) break
    lines.unshift(line)
    size += line.length + 1
  }
  if (!lines.length) return ''
  const skipped = r.messages.length - lines.length
  return `[이전 대화 요약 — 이전 세션을 이어갈 수 없어 새로 이어 쓴다. 아래는 참고용 기록이다]\n${skipped > 0 ? `(앞의 메시지 ${skipped}개 생략)\n` : ''}${lines.join('\n')}\n[/이전 대화 요약]\n\n`
}
