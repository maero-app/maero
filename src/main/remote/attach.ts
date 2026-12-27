// 폰 첨부 업로드: POST /api/attach(파일 하나씩), GET /api/attach/<대화>/<파일>(인증된 썸네일·다운로드).
// 저장은 데스크톱과 같은 saveUploads/attachDir를 쓴다. 폰에는 서버 경로를 알리지 않고 업로드 id만 돌려준다.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync, unlinkSync } from 'node:fs'
import { basename, join, sep } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { attachDir, saveUploads, sniffImage } from '../attachments'
import { mapLimit, shrinkImage } from '../image-resize'
import { IMAGE_SEND_BUDGET, MAX_ATTACHMENTS, MAX_FILE_BYTES, MAX_TOTAL_BYTES, extOf, imageLimit, safeName } from '@shared/attachments'
import type { AttachmentRef } from '@shared/types'

export const ATTACH_TTL_MS = 30 * 60_000
const PER_MIN = 40
const CHAT_RE = /^[\w-]{1,80}$/
const IMG_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif'])
/** 폰에서는 실행·설치 파일을 받지 않는다 (에이전트가 열 일이 없고, 실수로 실행될 위험만 있다) */
export const BLOCKED_EXT = new Set([
  'exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'sh', 'command', 'app', 'dmg', 'pkg', 'jar', 'vbs', 'ps1', 'apk', 'ipa', 'dylib', 'so', 'bin', 'workflow', 'terminal'
])

/** 폰에 보여 주는 첨부 정보: 이름·종류·크기·인증이 필요한 URL. 서버 경로·썸네일 원본은 없다 */
export interface PhoneAttachment {
  id?: string
  name: string
  mime: string
  size: number
  kind: 'image' | 'file'
  url: string
}

interface Pending {
  chatId: string
  ref: AttachmentRef
  at: number
}

export class AttachError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message)
  }
}

export interface AttachDeps {
  hasChat(id: string): boolean
  /** 이미지 미리보기(작은 data URL). 데스크톱 채팅 화면이 쓴다. 없으면 생략 */
  thumb?(buf: Buffer): string | undefined
  ttlMs?: number
  now?: () => number
}

/** 사용자가 지운 업로드를 파일까지 정리하기 위한 최소 삭제 */
function rm(path: string): void {
  try {
    unlinkSync(path)
  } catch {
    /* 이미 없음 */
  }
}

/** 출발지(ip)별 분당 횟수 제한 */
export class PerMinute {
  private hits = new Map<string, number[]>()
  constructor(private max: number, private now: () => number = Date.now) {}

  limited(ip: string): boolean {
    const now = this.now()
    const h = (this.hits.get(ip) ?? []).filter((t) => now - t < 60_000)
    if (h.length >= this.max) {
      this.hits.set(ip, h)
      return true
    }
    h.push(now)
    this.hits.set(ip, h)
    if (this.hits.size > 100) this.hits.clear()
    return false
  }
}

const jpgName = (name: string) => name.replace(/\.[^.]*$/, '') + '.jpg'

export class AttachStore {
  private pending = new Map<string, Pending>()
  private rate = new PerMinute(PER_MIN, () => this.now())
  private seq = 0
  private timer: NodeJS.Timeout | null = null

  constructor(private d: AttachDeps) {}

  private now = () => (this.d.now ?? Date.now)()

  /** 주기적 정리 시작. 앱이 끝나는 것을 막지 않는다 */
  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.sweep(), 60_000)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** 메시지로 보내지 않은 업로드를 TTL 뒤 파일째 지운다 */
  sweep(): number {
    const ttl = this.d.ttlMs ?? ATTACH_TTL_MS
    let n = 0
    for (const [id, p] of this.pending) {
      if (this.now() - p.at < ttl) continue
      rm(p.ref.path)
      this.pending.delete(id)
      n++
    }
    return n
  }

  pendingCount(chatId?: string): number {
    return [...this.pending.values()].filter((p) => !chatId || p.chatId === chatId).length
  }

  rateLimited(ip: string): boolean {
    return this.rate.limited(ip)
  }

  /** 파일 하나를 저장하고 id를 돌려준다. 검사: 대화·개수·크기·확장자·이미지 머리 바이트 */
  add(chatId: string, rawName: string, mime: string, buf: Buffer): PhoneAttachment {
    if (!CHAT_RE.test(chatId) || !this.d.hasChat(chatId)) throw new AttachError(404, 'no-chat', '대화를 찾을 수 없어요')
    const name = safeName(rawName)
    const ext = extOf(name)
    if (BLOCKED_EXT.has(ext)) throw new AttachError(415, 'blocked-type', `${name}: 이 종류의 파일은 올릴 수 없어요`)
    if (!buf.length) throw new AttachError(400, 'empty', `${name}: 빈 파일이에요`)
    if (buf.length > MAX_FILE_BYTES) throw new AttachError(413, 'too-large', `${name}: 파일이 너무 커요 (최대 ${MAX_FILE_BYTES / 1024 / 1024}MB)`)
    this.sweep()
    const mine = [...this.pending.values()].filter((p) => p.chatId === chatId)
    if (mine.length >= MAX_ATTACHMENTS) throw new AttachError(409, 'too-many', `첨부는 한 번에 최대 ${MAX_ATTACHMENTS}개예요`)
    if (mine.reduce((s, p) => s + p.ref.size, 0) + buf.length > MAX_TOTAL_BYTES) throw new AttachError(413, 'total-too-large', '첨부 전체 크기가 너무 커요 (최대 50MB)')
    const sniffed = sniffImage(buf)
    // 이미지 확장자인데 내용이 이미지가 아니면 거부 (이름만 바꾼 파일). HEIC는 폰이 JPEG로 바꿔 올려야 한다
    if (IMG_EXT.has(ext) && !sniffed) throw new AttachError(415, 'bad-image', `${name}: 이미지 형식을 읽지 못했어요. JPEG나 PNG로 올려 주세요`)
    const thumb = sniffed ? this.d.thumb?.(buf) : undefined
    const [ref] = saveUploads(chatId, [{ name, mime: sniffed ?? mime, data: buf.toString('base64'), thumb }], this.now() * 1000 + (this.seq++ % 1000))
    const id = randomBytes(12).toString('hex')
    this.pending.set(id, { chatId, ref, at: this.now() })
    return { id, ...toPhone(ref, chatId) }
  }

  private images(chatId: string, ids: unknown): [string, Pending][] {
    if (!Array.isArray(ids)) return []
    return [...new Set(ids)].flatMap((id) => {
      const p = typeof id === 'string' ? this.pending.get(id) : undefined
      return p && p.chatId === chatId && p.ref.kind === 'image' ? [[id, p] as [string, Pending]] : []
    })
  }

  /** 함께 보내는 사진의 합계가 커서 보내기 전에 줄여야 하는지 */
  needsFit(chatId: string, ids: unknown): boolean {
    const l = this.images(chatId, ids)
    return l.length > 1 && l.reduce((n, [, p]) => n + p.ref.size, 0) > IMAGE_SEND_BUDGET
  }

  /** 사진이 여러 장이라 합계가 크면 사본을 더 줄인다. id는 그대로 두고 파일만 바꾼다 */
  async fit(chatId: string, ids: unknown): Promise<void> {
    if (!this.needsFit(chatId, ids)) return
    const l = this.images(chatId, ids)
    const limit = imageLimit(l.length)
    await mapLimit(l, 4, async ([id, p]) => {
      if (p.ref.size <= limit.bytes) return
      const small = await shrinkImage(p.ref.path, limit)
      // 줄이는 사이 사용자가 뺐거나 정리됐으면 버린다
      if (!small || this.pending.get(id) !== p) return
      const [ref] = saveUploads(chatId, [{ name: jpgName(p.ref.name), mime: 'image/jpeg', data: small.toString('base64'), thumb: p.ref.thumb }], this.now() * 1000 + (this.seq++ % 1000))
      this.pending.set(id, { ...p, ref })
      rm(p.ref.path)
    })
  }

  /** chat.send가 부른다: id 목록을 검사해 참조로 바꾸고 임시 목록에서 뺀다 (이후엔 보낸 첨부로 영구 보관) */
  take(chatId: string, ids: unknown): AttachmentRef[] {
    if (ids === undefined || ids === null) return []
    if (!Array.isArray(ids) || ids.length > MAX_ATTACHMENTS) throw new Error('첨부 형식이 올바르지 않습니다')
    const uniq = [...new Set(ids)]
    const out: Pending[] = []
    for (const id of uniq) {
      const p = typeof id === 'string' ? this.pending.get(id) : undefined
      if (!p || p.chatId !== chatId || !existsSync(p.ref.path)) throw new Error('첨부를 찾을 수 없습니다. 다시 올려 주세요')
      out.push(p)
    }
    for (const id of uniq) this.pending.delete(id as string)
    return out.map((p) => p.ref)
  }

  /** 올린 뒤 보내기 전에 칩의 x로 뺀 업로드를 지운다 */
  discard(chatId: string, id: string): boolean {
    const p = this.pending.get(id)
    if (!p || p.chatId !== chatId) return false
    rm(p.ref.path)
    this.pending.delete(id)
    return true
  }

  /** 썸네일·다운로드용: <대화>/<파일명>을 그 대화의 첨부 폴더 안에서만 찾는다 */
  resolve(chatId: string, file: string): { path: string; image: string | null } | null {
    if (!CHAT_RE.test(chatId) || !file || file !== basename(file) || file.includes('\0') || file.startsWith('.')) return null
    const dir = attachDir(chatId)
    let real: string
    try {
      real = realpathSync(join(dir, file))
      const root = realpathSync(dir) + sep
      if (!real.startsWith(root) || !statSync(real).isFile()) return null
    } catch {
      return null
    }
    const head = readFileSync(real).subarray(0, 16)
    return { path: real, image: sniffImage(head) }
  }
}

/** 첨부 참조를 폰용 정보로 (경로·썸네일 본문 없음). 파일명은 폴더 안 이름이라 경로가 드러나지 않는다 */
export function toPhone(ref: AttachmentRef, chatId: string): PhoneAttachment {
  return { name: ref.name, mime: ref.mime, size: ref.size, kind: ref.kind, url: `/api/attach/${encodeURIComponent(chatId.replace(/[^\w-]/g, '_'))}/${encodeURIComponent(basename(ref.path))}` }
}

/** 서버가 넘겨 주는 응답 도구 (헤더 규칙은 server.ts가 그대로 적용한다) */
export interface AttachCtx {
  req: IncomingMessage
  res: ServerResponse
  ip: string
  url: URL
  originOk: boolean
  json(code: number, obj: unknown, extra?: Record<string, string>): void
  raw(code: number, type: string, body: Buffer, extra?: Record<string, string>): void
}

/** 업로드 한 번의 본문 상한: 파일 25MB (base64 변환 전 원본 기준) */
export const MAX_UPLOAD_BODY = MAX_FILE_BYTES

export function handleAttach(store: AttachStore, c: AttachCtx): void {
  const { req, url } = c
  const fail = (code: number, error: string, message: string, extra: Record<string, string> = {}) => c.json(code, { error, message }, extra)
  if (req.method === 'GET') return get(store, c)
  if (req.method === 'DELETE') {
    if (!c.originOk) return fail(403, 'bad-origin', '허용되지 않은 출처예요')
    const ok = store.discard(url.searchParams.get('chat') ?? '', url.searchParams.get('id') ?? '')
    return c.json(ok ? 200 : 404, { ok })
  }
  if (req.method !== 'POST') return fail(405, 'method', '허용되지 않는 요청이에요')
  if (!c.originOk) return fail(403, 'bad-origin', '허용되지 않은 출처예요')
  if (store.rateLimited(c.ip)) return fail(429, 'rate-limited', '너무 자주 올렸어요. 잠시 뒤 다시 시도해 주세요', { 'Retry-After': '30' })
  const chatId = url.searchParams.get('chat') ?? ''
  const name = (url.searchParams.get('name') ?? '').slice(0, 300)
  const mime = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
  readUpload(c, (buf) => {
    try {
      c.json(200, { ok: true, attachment: store.add(chatId, name, mime, buf) })
    } catch (e) {
      if (e instanceof AttachError) fail(e.status, e.code, e.message)
      else fail(500, 'failed', '첨부를 저장하지 못했어요')
    }
  })
}

/** 파일 하나짜리 본문을 상한(MAX_UPLOAD_BODY)까지만 읽는다 */
function readUpload(c: AttachCtx, done: (buf: Buffer) => void): void {
  const { req } = c
  const fail = (code: number, error: string, message: string) => c.json(code, { error, message })
  const len = Number(req.headers['content-length'])
  if (!Number.isFinite(len) || len <= 0) return fail(411, 'length-required', '파일 크기를 알 수 없어요')
  req.setTimeout(60_000, () => req.destroy())
  let size = 0
  const chunks: Buffer[] = []
  let dead = false
  // 상한 초과: 응답을 먼저 보내고, 소켓은 일정량까지 흘려보낸 뒤 닫는다 (바로 닫으면 클라이언트가 응답 대신 연결 오류를 받는다)
  const reject = () => {
    if (dead) return
    dead = true
    chunks.length = 0
    fail(413, 'too-large', `파일이 너무 커요 (최대 ${MAX_FILE_BYTES / 1024 / 1024}MB)`)
  }
  if (len > MAX_UPLOAD_BODY) reject()
  req.on('data', (b: Buffer) => {
    size += b.length
    if (size > MAX_UPLOAD_BODY) reject()
    if (dead) {
      if (size > MAX_UPLOAD_BODY + 8 * 1024 * 1024) req.destroy()
      return
    }
    chunks.push(b)
  })
  req.on('end', () => {
    if (!dead) done(Buffer.concat(chunks))
  })
}

function get(store: AttachStore, c: AttachCtx): void {
  const m = /^\/api\/attach\/([^/]+)\/([^/]+)$/.exec(c.url.pathname)
  let chat = '', file = ''
  try {
    if (m) [chat, file] = [decodeURIComponent(m[1]), decodeURIComponent(m[2])]
  } catch {
    /* 잘못된 인코딩은 아래에서 404 */
  }
  const f = m ? store.resolve(chat, file) : null
  if (!f) return c.json(404, { error: 'not found' })
  const body = readFileSync(f.path)
  // 이미지는 머리 바이트로 판별한 형식으로만 인라인. 그 밖의 파일은 내려받기로만 준다
  const hdr = { 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' }
  // ?dl=1: 폰 사진 뷰어의 저장 대체 경로(공유 시트가 없을 때). 형식은 그대로, 내려받기로만 바꾼다
  if (f.image && c.url.searchParams.get('dl')) return c.raw(200, f.image, body, { ...hdr, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(basename(f.path))}` })
  if (f.image) return c.raw(200, f.image, body, hdr)
  c.raw(200, 'application/octet-stream', body, { ...hdr, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(basename(f.path))}` })
}
