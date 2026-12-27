import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

// agy(Antigravity CLI) 대화 기록 읽기 (폰 "채팅" 탭 백필). 대화 기록 DB만 읽는다. 인증 정보(키링·oauth 파일)는 열지 않는다.
// - 위치: <~/.gemini/antigravity-cli>/conversations/<conversation_id>.db (SQLite). conversation_id = IDE가 --conversation으로 잇는 세션 id.
// - steps 테이블의 step_payload는 스키마 없는 protobuf다. 확인한 필드만 쓴다 (agy 1.6.x):
//   5.1 = 시각 {1: 초, 2: 나노초}, 19.2 = 사용자 글 (step_type 14), 20.1 = 응답 본문 (step_type 15, 없으면 20.8).
//   trajectory_metadata_blob에 작업 폴더 file:// URI (첫 번째가 cwd, 그 뒤는 --add-dir).
// - DB는 immutable 읽기 전용으로 연다 (agy 파일·잠금을 건드리지 않는다).

export const AGY_STEP_USER = 14
export const AGY_STEP_RESPONSE = 15

type Field = [number, number | Uint8Array]

function varint(b: Uint8Array, p: number): [number, number] {
  let r = 0
  let m = 1
  for (let i = 0; i < 10; i++) {
    if (p >= b.length) throw new Error('잘린 varint')
    const x = b[p++]
    r += (x & 0x7f) * m
    m *= 128
    if (!(x & 0x80)) return [r, p]
  }
  throw new Error('varint가 너무 깁니다')
}

/** protobuf 메시지의 최상위 필드들 (번호, varint 값 또는 길이 구분 바이트). 고정 길이 필드는 건너뛴다 */
export function protoFields(b: Uint8Array): Field[] {
  const out: Field[] = []
  let p = 0
  while (p < b.length) {
    let tag: number
    ;[tag, p] = varint(b, p)
    const f = Math.floor(tag / 8)
    const w = tag & 7
    if (f === 0) throw new Error('잘못된 필드 번호')
    if (w === 0) {
      let v: number
      ;[v, p] = varint(b, p)
      out.push([f, v])
    } else if (w === 2) {
      let l: number
      ;[l, p] = varint(b, p)
      if (p + l > b.length) throw new Error('잘린 필드')
      out.push([f, b.subarray(p, p + l)])
      p += l
    } else if (w === 1) p += 8
    else if (w === 5) p += 4
    else throw new Error('알 수 없는 wire type')
  }
  return out
}

/** 경로를 따라 내려간 첫 필드 (없거나 형식이 다르면 undefined) */
export function protoGet(b: Uint8Array, ...path: number[]): number | Uint8Array | undefined {
  let cur: number | Uint8Array = b
  for (const f of path) {
    if (typeof cur === 'number') return undefined
    const hit: Field | undefined = protoFields(cur).find(([k]) => k === f)
    if (!hit) return undefined
    cur = hit[1]
  }
  return cur
}

const utf8 = (v: number | Uint8Array | undefined): string => (v instanceof Uint8Array ? Buffer.from(v).toString('utf8') : '')

/** protobuf 안에서 처음 나오는 file:// 문자열 (작업 폴더) */
function firstFileUri(b: Uint8Array, depth = 0): string {
  if (depth > 6) return ''
  let fields: Field[]
  try {
    fields = protoFields(b)
  } catch {
    return ''
  }
  for (const [, v] of fields) {
    if (!(v instanceof Uint8Array)) continue
    const s = Buffer.from(v).toString('utf8')
    if (s.startsWith('file:///') && !/[\u0000-\u001f�]/.test(s)) return s
    const sub = firstFileUri(v, depth + 1)
    if (sub) return sub
  }
  return ''
}

export interface AgyStep {
  role: 'user' | 'assistant'
  text: string
  at: number
}

export interface AgyConversation {
  conversationId: string
  cwd: string
  steps: AgyStep[]
}

/** step_payload 하나를 사용자 글·응답 본문으로. 해당 없으면 null */
export function agyStepFromPayload(stepType: number, payload: Uint8Array): AgyStep | null {
  try {
    const sec = protoGet(payload, 5, 1, 1)
    const ns = protoGet(payload, 5, 1, 2)
    const at = typeof sec === 'number' ? sec * 1000 + Math.floor((typeof ns === 'number' ? ns : 0) / 1e6) : 0
    if (stepType === AGY_STEP_USER) {
      const text = utf8(protoGet(payload, 19, 2))
      return text.trim() ? { role: 'user', text, at } : null
    }
    if (stepType === AGY_STEP_RESPONSE) {
      const text = utf8(protoGet(payload, 20, 1)) || utf8(protoGet(payload, 20, 8))
      return text.trim() ? { role: 'assistant', text: text.trim(), at } : null
    }
  } catch {
    /* 모르는 형식은 건너뛴다 */
  }
  return null
}

/** 대화 DB 하나를 읽는다. 열 수 없거나 형식이 다르면 null */
export function readAgyConversation(file: string): AgyConversation | null {
  const name = file.split('/').pop() ?? ''
  if (!name.endsWith('.db')) return null
  const url = pathToFileURL(file)
  url.searchParams.set('immutable', '1')
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(url, { readOnly: true })
    const rows = db.prepare(`select step_type, step_payload from steps where step_type in (${AGY_STEP_USER}, ${AGY_STEP_RESPONSE}) order by idx`).all() as { step_type: number; step_payload: Uint8Array | null }[]
    const steps: AgyStep[] = []
    for (const r of rows) {
      if (!r.step_payload) continue
      const s = agyStepFromPayload(r.step_type, r.step_payload)
      if (s) steps.push(s)
    }
    let cwd = ''
    try {
      const m = db.prepare('select data from trajectory_metadata_blob limit 1').get() as { data: Uint8Array | null } | undefined
      const uri = m?.data ? firstFileUri(m.data) : ''
      if (uri) cwd = fileURLToPath(uri).replace(/\/+$/, '')
    } catch {
      /* 작업 폴더를 모르면 빈 값 (테스트 폴더 판정에서 빠진다) */
    }
    return { conversationId: name.slice(0, -3), cwd, steps }
  } catch {
    return null
  } finally {
    try {
      db?.close()
    } catch {
      /* 이미 닫힘 */
    }
  }
}

/** agy 데이터 폴더(~/.gemini/antigravity-cli) 아래 대화 DB 목록 */
export function agyConversationFiles(home: string): string[] {
  const dir = join(home, 'conversations')
  try {
    return readdirSync(dir).filter((f) => /^[0-9a-f-]{36}\.db$/.test(f)).map((f) => join(dir, f)).sort()
  } catch {
    return []
  }
}
