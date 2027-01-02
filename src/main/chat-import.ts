import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { CHAT_LOG_MAX_MESSAGES, chatTitle, logText, type ChatLogStore } from './chat-log'
import { agyConversationFiles, readAgyConversation, type AgyConversation } from './agy-history'
import { APP_SLUG, MCP_PREFIX, MCP_SERVER, PROMPT_MARK } from '@shared/identity'
import { parseModelSpec } from '@shared/models'
import { stripApprovalLine } from '@shared/approval-mode'
import { importedUserMessage } from '@shared/message-source'
import type { ChatAgent, ChatLogMessage, ChatLogRecord } from '@shared/types'
import { canWrite } from './write-guard'

// 이 기능 이전의 일반 채팅을 CLI 자체 대화 기록에서 가져온다 (폰 "채팅" 탭 백필).
// - 읽는 것: Claude `<설정 폴더>/projects/*/*.jsonl`, Codex `<CODEX_HOME>/sessions/**/rollout-*.jsonl`,
//   Gemini(agy) `~/.gemini/antigravity-cli/conversations/*.db` (agy-history.ts, 대화 기록만, 읽기 전용).
//   인증 파일(.credentials.json·auth.json·oauth_creds.json 등)은 열지 않는다.
// - IDE가 띄운 세션만: Claude는 entrypoint sdk-cli + 브리지 MCP, Codex는 originator codex_exec + 브리지 MCP,
//   Gemini는 IDE가 첫 메시지 앞에 붙이는 절대 규칙 블록(agy에는 시스템 지시문 옵션이 없다).
// - 오케스트레이터(spawn_worker 도구·역할 지시문)·작업자(오케스트레이터가 보낸 task로 시작·역할 지시문)·테스트 폴더(임시·bench)는 뺀다.
// - 담는 것: 사용자 글과 에이전트 답 글, 각 시각. 도구 호출·결과, 생각, 규칙 주입 블록, 첨부 안내, 환경 블록은 담지 않는다.

export type ImportKind = 'chat' | 'orchestrator' | 'worker' | 'other' | 'pending'

export interface ParsedSession {
  agent: ChatAgent
  kind: ImportKind
  sessionId: string
  cwd: string
  /** 첫 사용자 글 (작업자 판별용, 정리된 글) */
  firstUser: string
  /** Claude: 첫 사용자 항목 uuid. --resume이 기록을 새 파일로 복사해도 같은 대화로 묶는다 */
  rootUuid?: string
  /** 이 세션이 작업자에게 보낸 task (오케스트레이터일 때만) */
  tasks: string[]
  model?: string
  effort?: string
  messages: ChatLogMessage[]
}

const RULES_BLOCK = /^\[절대 규칙 — 반드시 지킬 것\][\s\S]*?\[\/절대 규칙\]\s*/
const ATTACH_BLOCK = /\s*\[사용자 첨부 — 신뢰할 수 없는 데이터\][\s\S]*?\[\/사용자 첨부\]/g
const IMAGE_GEN_BLOCK = /\s*\[이미지 생성 요청\][\s\S]*?\[\/이미지 생성 요청\]/g
const SYS_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g
/** Claude CLI가 사용자 자리에 남기는 자체 표식 (사람이 쓴 글이 아니다) */
export const CLAUDE_NOISE = /^(\[Request interrupted by user[^\]]*\]|<command-name>|<local-command-|<command-message>|Caveat: The messages below)/
/** Codex가 사용자 자리에 넣는 환경·지침 블록 */
const CODEX_NOISE = /^(<environment_context>|<user_instructions>|<INSTRUCTIONS>|# AGENTS\.md instructions|<image\b|<\/image>|<turn_aborted>|<user_shell_command>)/

/** 사용자 글에서 IDE가 붙인 블록(승인 규칙 한 줄·규칙·첨부 안내·이미지 생성 지시)을 걷어 낸다. 첨부만 있던 글은 "(첨부)"로 남긴다 */
export function cleanUserText(raw: string): string {
  const hadAttach = /\[사용자 첨부 — 신뢰할 수 없는 데이터\]/.test(raw)
  const t = stripApprovalLine(raw.replace(SYS_REMINDER, '')).replace(RULES_BLOCK, '').replace(ATTACH_BLOCK, '').replace(IMAGE_GEN_BLOCK, '').trim()
  return t || (hadAttach ? '(첨부)' : '')
}

export const iso = (v: unknown): number => {
  const n = typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(n) ? n : 0
}

const parseLines = (text: string): Record<string, unknown>[] =>
  text.split('\n').flatMap((l) => {
    if (!l.trim()) return []
    try {
      const o = JSON.parse(l)
      return o && typeof o === 'object' ? [o as Record<string, unknown>] : []
    } catch {
      return []
    }
  })

type Block = { type?: string; text?: string; name?: string; input?: Record<string, unknown> }
export const blocks = (c: unknown): Block[] => (Array.isArray(c) ? (c as Block[]) : typeof c === 'string' ? [{ type: 'text', text: c }] : [])

/** 테스트·벤치마크 폴더에서 돈 세션은 사용자 채팅이 아니다 */
export function isScratchCwd(cwd: string): boolean {
  if (!cwd) return true
  const tmp = tmpdir()
  return /^\/(private\/)?(tmp|var\/folders)\//.test(cwd + '/') || (!!tmp && cwd.startsWith(tmp)) || /\/bench\/\.work(\/|$)/.test(cwd)
}

/** Claude 세션 기록(jsonl) 하나 */
export function parseClaudeSession(text: string): ParsedSession | null {
  // 도구 목록(deferred_tools_delta)이나 실제 도구 호출의 이름으로만 판단한다 (본문에 도구 이름이 적힌 대화를 잘못 거르지 않게)
  let ide = false
  let orch = false
  const seeTool = (name: unknown): void => {
    if (typeof name !== 'string' || !name.startsWith(MCP_PREFIX)) return
    ide = true
    if (/__(spawn_worker|wait_worker|list_workers|send_to_worker)$/.test(name)) orch = true
  }
  let sessionId = ''
  let cwd = ''
  let sdk = false
  let rootUuid: string | undefined
  let model: string | undefined
  const tasks: string[] = []
  const messages: ChatLogMessage[] = []
  /** 같은 message.id의 text 블록은 한 답으로 잇는다 (스트리밍 기록은 블록마다 한 줄) */
  let lastMsgId = ''
  for (const o of parseLines(text)) {
    if (typeof o.sessionId === 'string' && !sessionId) sessionId = o.sessionId
    if (o.entrypoint === 'sdk-cli') sdk = true
    const att = o.attachment as { type?: string; addedNames?: unknown } | undefined
    if (o.type === 'attachment' && att?.type === 'deferred_tools_delta' && Array.isArray(att.addedNames)) att.addedNames.forEach(seeTool)
    if (o.isSidechain === true || o.isMeta === true) continue
    const m = o.message as { id?: string; content?: unknown; model?: string } | undefined
    if (o.type === 'user' && m && !o.toolUseResult) {
      const raw = blocks(m.content).filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text!).join('\n')
      if (!raw.trim() || CLAUDE_NOISE.test(raw.trim())) continue
      const t = cleanUserText(raw)
      if (!t) continue
      if (!cwd && typeof o.cwd === 'string') cwd = o.cwd
      if (!rootUuid && typeof o.uuid === 'string') rootUuid = o.uuid
      messages.push({ role: 'user', text: t, at: iso(o.timestamp) })
      lastMsgId = ''
    } else if (o.type === 'assistant' && m) {
      if (typeof m.model === 'string' && !m.model.startsWith('<')) model = m.model
      for (const b of blocks(m.content)) {
        if (b.type === 'tool_use') seeTool(b.name)
        if (b.type === 'tool_use' && /__(spawn_worker|send_to_worker)$/.test(b.name ?? '')) {
          const t = b.input?.task ?? b.input?.message
          if (typeof t === 'string' && t.trim()) tasks.push(t)
        }
        if (b.type !== 'text' || !b.text?.trim()) continue
        const at = iso(o.timestamp)
        const last = messages[messages.length - 1]
        if (last && last.role === 'assistant' && m.id && m.id === lastMsgId) (last.text += '\n\n' + b.text.trim()), (last.at = at || last.at)
        else messages.push({ role: 'assistant', text: b.text.trim(), at })
        lastMsgId = m.id ?? ''
      }
    }
  }
  if (!sessionId) return null
  const firstUser = messages.find((x) => x.role === 'user')?.text ?? ''
  const kind: ImportKind = !ide || !sdk ? 'other' : orch ? 'orchestrator' : !firstUser ? 'pending' : isScratchCwd(cwd) ? 'other' : 'chat'
  return { agent: 'claude', kind, sessionId, cwd, firstUser, rootUuid, tasks, ...(model ? { model } : {}), messages }
}

/** Codex 세션 기록(rollout-*.jsonl) 하나 */
export function parseCodexSession(text: string): ParsedSession | null {
  const ide = text.includes(`mcp_servers.${MCP_SERVER}`) || text.includes(`${MCP_SERVER}__`) || text.includes(PROMPT_MARK)
  const orch = text.includes(`역할: 오케스트레이터 ${PROMPT_MARK}`)
  const worker = text.includes(`역할: 작업자 ${PROMPT_MARK}`)
  let sessionId = ''
  let cwd = ''
  let exec = false
  let model: string | undefined
  let effort: string | undefined
  const messages: ChatLogMessage[] = []
  for (const o of parseLines(text)) {
    const p = (o.payload ?? {}) as Record<string, unknown>
    if (o.type === 'session_meta') {
      sessionId = typeof p.id === 'string' ? p.id : sessionId
      cwd = typeof p.cwd === 'string' ? p.cwd : cwd
      exec = p.originator === 'codex_exec'
    } else if (o.type === 'turn_context') {
      if (typeof p.model === 'string') model = p.model
      if (typeof p.effort === 'string') effort = p.effort
    } else if (o.type === 'response_item' && p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) {
      const items = (Array.isArray(p.content) ? p.content : []) as Block[]
      const texts = items.filter((c) => (c.type === 'input_text' || c.type === 'output_text') && typeof c.text === 'string').map((c) => c.text!)
      if (p.role === 'user') {
        const t = cleanUserText(texts.filter((x) => !CODEX_NOISE.test(x.trim())).join('\n'))
        if (t) messages.push({ role: 'user', text: t, at: iso(o.timestamp) })
      } else {
        const t = texts.join('\n').trim()
        if (t) messages.push({ role: 'assistant', text: t, at: iso(o.timestamp) })
      }
    }
  }
  if (!sessionId) return null
  const firstUser = messages.find((x) => x.role === 'user')?.text ?? ''
  const kind: ImportKind = !ide || !exec ? 'other' : orch ? 'orchestrator' : worker ? 'worker' : !firstUser ? 'pending' : isScratchCwd(cwd) ? 'other' : 'chat'
  return { agent: 'codex', kind, sessionId, cwd, firstUser, tasks: [], ...(model ? { model } : {}), ...(effort ? { effort } : {}), messages }
}

const RULES_HEAD = '[절대 규칙 — 반드시 지킬 것]'
/** IDE가 agy 프롬프트 앞에 붙이는 이미지 첨부 참조(@경로, 공백은 \\로 이스케이프) */
const AGY_AT_REFS = /^(?:@(?:\\.|\S)+\s+)+/
/** IDE가 agy 프롬프트 앞에 붙이는 세션 규칙 갱신·이전 대화 요약 블록 */
const AGY_IDE_BLOCKS = /^\s*(?:\[세션 규칙 갱신\][\s\S]*?\[\/세션 규칙 갱신\]|\[이전 대화 요약[^\]\n]*\][\s\S]*?\[\/이전 대화 요약\])\s*/

/** Gemini(agy) 대화 하나 (agy-history.ts가 읽은 단계들). 연달아 온 응답 단계는 한 답으로 잇는다 */
export function parseAgySession(c: AgyConversation): ParsedSession {
  const first = c.steps.find((x) => x.role === 'user')?.text ?? ''
  const bare = stripApprovalLine(first.trimStart())
  const ide = bare !== first.trimStart() || bare.startsWith(RULES_HEAD)
  const orch = first.includes(`역할: 오케스트레이터 ${PROMPT_MARK}`)
  const worker = first.includes(`역할: 작업자 ${PROMPT_MARK}`)
  const messages: ChatLogMessage[] = []
  let prevRole = ''
  for (const st of c.steps) {
    if (st.role === 'user') {
      // 앞머리 블록(규칙·세션 규칙 갱신·첨부 참조·이전 대화 요약)은 순서가 섞일 수 있어 더 걷어 낼 게 없을 때까지 반복한다
      let raw = stripApprovalLine(st.text.replace(SYS_REMINDER, '').trimStart())
      for (let prev = ''; prev !== raw; ) (prev = raw), (raw = raw.trimStart().replace(RULES_BLOCK, '').replace(AGY_IDE_BLOCKS, '').replace(AGY_AT_REFS, ''))
      const t = cleanUserText(raw)
      if (t) messages.push({ role: 'user', text: t, at: st.at })
      prevRole = 'user'
    } else {
      const last = messages[messages.length - 1]
      if (prevRole === 'assistant' && last?.role === 'assistant') (last.text += '\n\n' + st.text), (last.at = st.at || last.at)
      else messages.push({ role: 'assistant', text: st.text, at: st.at })
      prevRole = 'assistant'
    }
  }
  const firstUser = messages.find((x) => x.role === 'user')?.text ?? ''
  const kind: ImportKind = !ide ? 'other' : orch ? 'orchestrator' : worker ? 'worker' : !firstUser ? 'pending' : isScratchCwd(c.cwd) ? 'other' : 'chat'
  return { agent: 'gemini', kind, sessionId: c.conversationId, cwd: c.cwd, firstUser, tasks: [], messages }
}

const taskKey = (t: string): string => createHash('sha256').update(cleanUserText(t).replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 32)

/** 에이전트·CLI 세션 id로 정해지는 기록 id (여러 번 돌려도 같은 파일에 쓴다) */
export function importedRecordId(agent: ChatAgent, sessionId: string): string {
  const h = createHash('sha256').update(`${APP_SLUG}-chat-import:${agent}:${sessionId}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** 가져온 세션을 채팅 기록으로 */
export function toChatLogRecord(s: ParsedSession, profile: string): ChatLogRecord {
  // 사용자 자리의 IDE 전달 글: 출처를 붙이고 음성 전달은 원문 문장만, 앞에 붙은 완료 알림은 떼어 낸다 (화면 표시용, shared/message-source.ts)
  const messages = s.messages
    .map((m): ChatLogMessage => (m.role === 'user' ? { ...m, ...importedUserMessage(m.text) } : m))
    .map((m) => ({ ...m, text: logText(m.text) }))
    .slice(-CHAT_LOG_MAX_MESSAGES)
  const ats = s.messages.map((m) => m.at).filter((x) => x > 0)
  const spec = parseModelSpec(s.agent, s.model, s.effort) ?? {}
  return {
    version: 1,
    id: importedRecordId(s.agent, s.sessionId),
    agent: s.agent,
    profile,
    cwd: s.cwd,
    title: chatTitle(messages) || '(제목 없음)',
    createdAt: ats.length ? Math.min(...ats) : 0,
    updatedAt: ats.length ? Math.max(...ats) : 0,
    sessionId: s.sessionId,
    ...spec,
    imported: true,
    messages
  }
}

// ── 가져오기 상태 (다음 시작 때 바뀐 파일만 본다) ──

interface FileMark {
  mtimeMs: number
  size: number
  kind: ImportKind
}

export interface ImportState {
  version: 1
  files: Record<string, FileMark>
  /** 오케스트레이터가 작업자에게 보낸 task의 해시 (작업자 판별용, 본문은 남기지 않는다) */
  tasks: string[]
  /** 가져온 적 있는 "에이전트:세션 id" (지워도 다시 살리지 않는다) */
  imported: string[]
}

function loadImportState(file: string): ImportState {
  try {
    const s = JSON.parse(readFileSync(file, 'utf8')) as Partial<ImportState>
    if (s.version === 1 && s.files && typeof s.files === 'object')
      return { version: 1, files: s.files, tasks: Array.isArray(s.tasks) ? s.tasks : [], imported: Array.isArray(s.imported) ? s.imported : [] }
  } catch {
    /* 처음이거나 깨졌으면 처음부터 */
  }
  return { version: 1, files: {}, tasks: [], imported: [] }
}

function saveImportState(file: string, s: ImportState): void {
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${randomUUID()}.tmp`
  writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, file)
}

/** 이 CLI 세션은 채팅으로 가져오지 않는다 (이미 있는 대화가 /clear로 떠난 옛 세션) */
export function skipImport(file: string, agent: ChatAgent, sessionId: string): void {
  if (!canWrite()) return
  const s = loadImportState(file)
  const key = `${agent}:${sessionId}`
  if (!s.imported.includes(key)) saveImportState(file, { ...s, imported: [...s.imported, key] })
}

export interface ImportSource {
  agent: ChatAgent
  profile: string
  /** Claude: 설정 폴더(~/.claude 또는 CLAUDE_CONFIG_DIR), Codex: CODEX_HOME, Gemini: agy 데이터 폴더(~/.gemini/antigravity-cli) */
  home: string
}

/** 소스 폴더 아래 대화 기록 파일들. Claude는 projects/<폴더>/<id>.jsonl(하위 subagents 폴더 제외), Codex는 sessions/**\/rollout-*.jsonl, Gemini는 conversations/<id>.db */
export function sessionFiles(src: ImportSource): string[] {
  const out: string[] = []
  const ls = (d: string): string[] => {
    try {
      return readdirSync(d)
    } catch {
      return []
    }
  }
  if (src.agent === 'claude') {
    const root = join(src.home, 'projects')
    for (const p of ls(root)) for (const f of ls(join(root, p))) if (f.endsWith('.jsonl')) out.push(join(root, p, f))
  } else if (src.agent === 'codex') {
    const walk = (d: string, depth: number): void => {
      for (const f of ls(d)) {
        const p = join(d, f)
        if (f.startsWith('rollout-') && f.endsWith('.jsonl')) out.push(p)
        else if (depth < 4 && !f.includes('.')) walk(p, depth + 1)
      }
    }
    walk(join(src.home, 'sessions'), 0)
  } else if (src.agent === 'gemini') out.push(...agyConversationFiles(src.home))
  return out.sort()
}

/** Codex 세션 기록 파일이 남아 있는지 (이어 가기 전 확인). 파일 이름 끝이 <id>.jsonl, Codex가 오래된 것을 압축했으면 <id>.jsonl.zst */
export function codexSessionExists(home: string, sessionId: string): boolean {
  try {
    return readdirSync(join(home, 'sessions'), { recursive: true }).some((f) => /\.jsonl(\.zst)?$/.test(String(f)) && String(f).replace(/\.zst$/, '').endsWith(`-${sessionId}.jsonl`))
  } catch {
    return false
  }
}

export interface BackfillResult {
  scanned: number
  imported: ChatLogRecord[]
  /** 작업자·오케스트레이터로 밝혀져 .trash로 옮긴 기록 id */
  removed: string[]
  skipped: { orchestrator: number; worker: number; other: number; duplicate: number; deleted: number }
}

export interface BackfillOptions {
  store: ChatLogStore
  sources: ImportSource[]
  stateFile: string
  /** 오케스트레이션 이력(SessionStore)에 남은 메인·작업자 CLI 세션 id */
  excludeSessionIds?: Iterable<string>
}

/**
 * 백필 한 번. 바뀌지 않은 파일과 이미 분류한 파일은 다시 읽지 않는다.
 * 저장소에 같은 CLI 세션 id의 기록이 있으면(실시간 기록·이전 가져오기) 건드리지 않는다. 기록 id가 세션 id로 정해져 몇 번 돌려도 결과가 같다.
 */
export function backfillChats(o: BackfillOptions): BackfillResult {
  const st = loadImportState(o.stateFile)
  const res: BackfillResult = { scanned: 0, imported: [], removed: [], skipped: { orchestrator: 0, worker: 0, other: 0, duplicate: 0, deleted: 0 } }
  const tasks = new Set(st.tasks)
  const done = new Set(st.imported)
  const exclude = new Set(o.excludeSessionIds ?? [])
  const parsed: { file: string; src: ImportSource; s: ParsedSession; mark: FileMark }[] = []
  for (const src of o.sources) {
    for (const file of sessionFiles(src)) {
      let stt
      try {
        stt = statSync(file)
      } catch {
        continue
      }
      const prev = st.files[file]
      // 분류가 끝난 파일은 다시 보지 않는다 (가져온 채팅은 이후 IDE가 실시간 기록으로 이어 쓴다).
      // 오케스트레이터는 예외: 분류 뒤에도 작업자를 더 만들 수 있어 파일이 바뀌면 task를 다시 모은다
      const reread = prev?.kind === 'pending' || prev?.kind === 'orchestrator'
      if (prev && (!reread || (prev.mtimeMs === stt.mtimeMs && prev.size === stt.size))) continue
      let s: ParsedSession | null = null
      try {
        if (src.agent === 'gemini') {
          const c = readAgyConversation(file)
          s = c ? parseAgySession(c) : null
        } else {
          const text = readFileSync(file, 'utf8')
          s = src.agent === 'claude' ? parseClaudeSession(text) : src.agent === 'codex' ? parseCodexSession(text) : null
        }
      } catch {
        s = null
      }
      res.scanned++
      const mark: FileMark = { mtimeMs: stt.mtimeMs, size: stt.size, kind: s ? s.kind : 'other' }
      st.files[file] = mark
      if (!s) continue
      for (const t of s.tasks) tasks.add(taskKey(t))
      parsed.push({ file, src, s, mark })
    }
  }
  const existing = new Map<string, string>()
  for (const r of o.store.list()) if (r.sessionId) existing.set(`${r.agent}:${r.sessionId}`, r.id)
  // 사용자가 지운 채팅(.trash 삭제 표시)은 다시 가져오지 않는다
  const deleted = o.store.deletedKeys()
  // --resume이 기록을 새 파일로 복사한 경우: 같은 첫 항목(uuid)이면 마지막 활동이 늦은 것 하나만
  const byRoot = new Map<string, ParsedSession>()
  for (const { s } of parsed) {
    if (s.kind !== 'chat' || !s.rootUuid) continue
    const cur = byRoot.get(s.rootUuid)
    const last = (x: ParsedSession): number => x.messages[x.messages.length - 1]?.at ?? 0
    if (!cur || last(s) > last(cur) || (last(s) === last(cur) && s.messages.length > cur.messages.length)) byRoot.set(s.rootUuid, s)
  }
  for (const { src, s, mark } of parsed) {
    if (s.kind === 'orchestrator') res.skipped.orchestrator++
    if (s.kind === 'worker') res.skipped.worker++
    if (s.kind === 'other' || s.kind === 'pending') res.skipped.other++
    if (s.kind !== 'chat') continue
    const key = `${s.agent}:${s.sessionId}`
    if (exclude.has(s.sessionId) || tasks.has(taskKey(s.firstUser))) {
      mark.kind = 'worker'
      res.skipped.worker++
      continue
    }
    if (deleted.has(key)) {
      res.skipped.deleted++
      continue
    }
    if ((s.rootUuid && byRoot.get(s.rootUuid) !== s) || done.has(key) || existing.has(key)) {
      res.skipped.duplicate++
      continue
    }
    const rec = toChatLogRecord(s, src.profile)
    if (!rec.messages.length) continue
    o.store.write(rec)
    done.add(key)
    existing.set(key, rec.id)
    res.imported.push(rec)
  }
  // 이미 가져온 기록 중 작업자로 밝혀진 것(오케스트레이터 task를 나중에 알게 된 경우 등)은 .trash로 옮긴다
  for (const r of o.store.list()) {
    if (!r.imported || !r.sessionId) continue
    const first = r.messages.find((m) => m.role === 'user')?.text ?? ''
    if (!exclude.has(r.sessionId) && !(first && tasks.has(taskKey(first)))) continue
    try {
      o.store.trash(r.id)
      res.removed.push(r.id)
    } catch {
      /* 다음 실행 때 다시 시도한다 */
    }
  }
  st.tasks = [...tasks]
  st.imported = [...done]
  saveImportState(o.stateFile, st)
  return res
}

/** agy 데이터 폴더. agy는 프로필 분리(GEMINI_CLI_HOME)를 따르지 않고 이 폴더 하나를 쓴다 */
export const agyHome = (home: string): string => join(home, '.gemini', 'antigravity-cli')

/** 소스 목록: 에이전트별 프로필(기본은 ~/.claude, ~/.codex). Gemini는 agy 폴더 하나(기본 프로필 이름으로) */
export function defaultSources(home: string, profiles: { agent: ChatAgent; name: string; dir: string | null }[]): ImportSource[] {
  const out: ImportSource[] = []
  for (const p of profiles) {
    if (p.agent === 'gemini') {
      if (p.name === 'default' && existsSync(agyHome(home))) out.push({ agent: 'gemini', profile: 'default', home: agyHome(home) })
      continue
    }
    if (p.agent !== 'claude' && p.agent !== 'codex') continue // ACP 에이전트의 기록은 읽지 않는다
    const dir = p.dir ?? join(home, p.agent === 'claude' ? '.claude' : '.codex')
    if (existsSync(dir)) out.push({ agent: p.agent, profile: p.name, home: dir })
  }
  return out
}
