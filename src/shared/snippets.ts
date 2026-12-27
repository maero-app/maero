/** 글 조각 저장소: 자주 쓰는 세션 규칙·프롬프트를 이름 붙여 저장한다. 데스크톱과 폰이 같은 데이터(데이터 폴더의 snippets.json)를 쓴다. 말단 모듈 */
import { SESSION_RULES_MAX } from './session-rules'

export type SnippetKind = 'rule' | 'prompt'

export interface Snippet {
  id: string
  kind: SnippetKind
  name: string
  text: string
  createdAt: number
  updatedAt: number
  /** 마지막으로 가져오기·복사·입력창 넣기를 한 시각 (없으면 0) */
  usedAt: number
}

/** 저장(새로 만들기·수정) 입력. id가 있으면 수정 */
export interface SnippetInput {
  id?: string
  kind: SnippetKind
  name: string
  text: string
}

export type SnippetSaveResult = { ok: true; item: Snippet } | { ok: false; reason: string }

/** 본문 상한: 세션 규칙 상한과 같다 (규칙 조각을 그대로 세션 규칙에 넣을 수 있게) */
export const SNIPPET_TEXT_MAX = SESSION_RULES_MAX
export const SNIPPET_NAME_MAX = 60
/** 종류마다 최대 개수 */
export const SNIPPETS_PER_KIND_MAX = 200

export const SNIPPET_SECRET_NOTE = '비밀번호·API 키·토큰 같은 비밀값은 저장하지 마세요. 이 저장소는 맥에 평문 파일로 남습니다.'

export const SNIPPET_KIND_LABEL: Record<SnippetKind, string> = { rule: '규칙', prompt: '프롬프트' }

export const isSnippetKind = (v: unknown): v is SnippetKind => v === 'rule' || v === 'prompt'

/** 형식이 분명한 비밀값만 거부한다 (규칙 글의 "비밀번호" 같은 낱말은 막지 않는다) */
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\b(?:password|passwd|api[_-]?key|secret|token)\s*[=:]\s*['"]?[^\s'"]{8,}/i
]

export function looksSecret(text: string): boolean {
  return SECRET_PATTERNS.some((r) => r.test(text))
}

const clean = (s: string): string => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')

export type SnippetParse = { ok: true; value: SnippetInput } | { ok: false; reason: string }

/** IPC·폰 입력 검사. 알려진 필드만 받고, 이름은 한 줄로, 본문은 상한·비밀값 검사를 한다 */
export function parseSnippetInput(v: unknown): SnippetParse {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, reason: '형식이 맞지 않습니다' }
  const o = v as Record<string, unknown>
  if (!isSnippetKind(o.kind)) return { ok: false, reason: '종류는 규칙 또는 프롬프트여야 합니다' }
  if (typeof o.name !== 'string' || typeof o.text !== 'string') return { ok: false, reason: '이름과 내용은 글이어야 합니다' }
  if (o.id !== undefined && (typeof o.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(o.id))) return { ok: false, reason: '형식이 맞지 않습니다' }
  const name = clean(o.name).replace(/\s+/g, ' ').trim()
  const text = clean(o.text).trim()
  if (!name) return { ok: false, reason: '이름을 입력해 주세요' }
  if (name.length > SNIPPET_NAME_MAX) return { ok: false, reason: `이름은 ${SNIPPET_NAME_MAX}자까지입니다` }
  if (!text) return { ok: false, reason: '내용을 입력해 주세요' }
  if (text.length > SNIPPET_TEXT_MAX) return { ok: false, reason: `내용은 ${SNIPPET_TEXT_MAX}자까지입니다 (지금 ${text.length}자)` }
  if (looksSecret(text) || looksSecret(name)) return { ok: false, reason: '비밀값(키·토큰·비밀번호)처럼 보이는 내용은 저장할 수 없습니다' }
  return { ok: true, value: { ...(typeof o.id === 'string' ? { id: o.id } : {}), kind: o.kind, name, text } }
}

/** 저장 파일의 한 건을 검사해 알려진 필드만 남긴다 (손상·변조된 파일이 화면으로 새지 않게) */
export function loadSnippet(v: unknown): Snippet | null {
  const o = v as Record<string, unknown> | null
  if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(o.id)) return null
  if (!isSnippetKind(o.kind) || typeof o.name !== 'string' || typeof o.text !== 'string') return null
  const name = clean(o.name).replace(/\s+/g, ' ').trim().slice(0, SNIPPET_NAME_MAX)
  const text = clean(o.text).trim().slice(0, SNIPPET_TEXT_MAX)
  if (!name || !text) return null
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0)
  const createdAt = num(o.createdAt)
  return { id: o.id, kind: o.kind, name, text, createdAt, updatedAt: num(o.updatedAt) || createdAt, usedAt: num(o.usedAt) }
}

/** 최근 사용순 (사용한 적 없으면 수정 시각), 같으면 이름순 */
export function sortSnippets(list: Snippet[]): Snippet[] {
  const key = (s: Snippet) => Math.max(s.usedAt, s.updatedAt)
  return [...list].sort((a, b) => key(b) - key(a) || a.name.localeCompare(b.name, 'ko'))
}

export type RulesMergeMode = 'append' | 'replace'

/** 지금 세션 규칙에 저장소 규칙을 덧붙이거나 바꾼다. 결과가 상한을 넘으면 null */
export function mergeRules(current: string, add: string, mode: RulesMergeMode): string | null {
  const cur = current.trim()
  const next = mode === 'replace' || !cur ? add.trim() : `${cur}\n\n${add.trim()}`
  return next.length > SESSION_RULES_MAX ? null : next
}

/** 저장할 때 기본 이름: 첫 줄 앞부분 */
export function defaultSnippetName(text: string): string {
  const line = text.trim().split('\n')[0]?.trim() ?? ''
  return line.length > 30 ? line.slice(0, 29) + '…' : line
}
