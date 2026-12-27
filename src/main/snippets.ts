import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { DATA_DIR, ensureDir } from './paths'
import { SNIPPETS_PER_KIND_MAX, isSnippetKind, loadSnippet, parseSnippetInput, sortSnippets } from '@shared/snippets'
import type { Snippet, SnippetSaveResult } from '@shared/snippets'

export const SNIPPETS_FILE = join(DATA_DIR, 'snippets.json')

/**
 * 글 조각 저장소(규칙·프롬프트): 메모리 + 권한 600 JSON 파일. 입력 검사는 shared/snippets.ts가 한다.
 * 데스크톱 IPC와 폰 RPC가 같은 인스턴스를 쓰고, 바뀌면 onChange로 알린다.
 */
export class SnippetStore {
  private items: Snippet[] = []
  onChange?: () => void

  constructor(private file = SNIPPETS_FILE) {
    try {
      if (existsSync(file)) {
        const j = JSON.parse(readFileSync(file, 'utf8'))
        const seen = new Set<string>()
        if (Array.isArray(j.items))
          for (const v of j.items) {
            const s = loadSnippet(v)
            if (s && !seen.has(s.id)) {
              seen.add(s.id)
              this.items.push(s)
            }
          }
      }
    } catch {
      /* 깨진 파일은 빈 저장소로 (다음 저장 때 덮어쓴다) */
    }
  }

  /** 최근 사용순. kind를 주면 그 종류만 */
  list(kind?: unknown): Snippet[] {
    const k = isSnippetKind(kind) ? kind : undefined
    return sortSnippets(this.items.filter((s) => !k || s.kind === k)).map((s) => ({ ...s }))
  }

  /** 새로 만들기(id 없음) 또는 수정(id 있음). 수정은 종류를 바꾸지 않는다 */
  save(input: unknown, now = Date.now()): SnippetSaveResult {
    const p = parseSnippetInput(input)
    if (!p.ok) return p
    const { id, kind, name, text } = p.value
    if (id) {
      const cur = this.items.find((s) => s.id === id)
      if (!cur) return { ok: false, reason: '저장소에 없는 항목입니다' }
      if (cur.kind !== kind) return { ok: false, reason: '종류는 바꿀 수 없습니다' }
      Object.assign(cur, { name, text, updatedAt: now })
      this.persist()
      return { ok: true, item: { ...cur } }
    }
    if (this.items.filter((s) => s.kind === kind).length >= SNIPPETS_PER_KIND_MAX) return { ok: false, reason: `저장소가 가득 찼습니다 (${SNIPPETS_PER_KIND_MAX}개). 안 쓰는 항목을 지워 주세요` }
    const item: Snippet = { id: randomBytes(9).toString('base64url'), kind, name, text, createdAt: now, updatedAt: now, usedAt: 0 }
    this.items.push(item)
    this.persist()
    return { ok: true, item: { ...item } }
  }

  remove(id: unknown): boolean {
    if (typeof id !== 'string') return false
    const n = this.items.length
    this.items = this.items.filter((s) => s.id !== id)
    if (this.items.length === n) return false
    this.persist()
    return true
  }

  /** 가져오기·복사·입력창 넣기 때 부른다 (최근 사용순 정렬용) */
  touch(id: unknown, now = Date.now()): boolean {
    const cur = typeof id === 'string' ? this.items.find((s) => s.id === id) : undefined
    if (!cur) return false
    cur.usedAt = now
    this.persist()
    return true
  }

  private persist(): void {
    try {
      ensureDir(dirname(this.file))
      const tmp = this.file + '.tmp'
      writeFileSync(tmp, JSON.stringify({ version: 1, items: this.items }, null, 2), { mode: 0o600 })
      chmodSync(tmp, 0o600)
      renameSync(tmp, this.file)
    } catch {
      /* 저장 실패해도 메모리 값은 유지한다 */
    }
    this.onChange?.()
  }
}
