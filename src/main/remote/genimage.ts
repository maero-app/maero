// 폰 채팅의 에이전트 생성 이미지: GET /api/image/<대화>/<id>[?dl=1] (인증된 요청만, server.ts가 인증을 먼저 본다).
// 폰은 경로를 모른다. 폰으로 나가는 'image' 이벤트(sanitizeEvent)가 허용 폴더 검사를 통과한 파일만 id로 등록하고,
// 요청이 오면 등록된 id의 파일을 다시 검사(realpath·확장자·크기·머리 바이트)한 뒤에만 준다. id는 파일 경로의 해시라 추측·탈출 경로가 없다.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { ChatEvent } from '@shared/types'
import { checkImage } from '../gen-images'
import { sniffImage } from '../attachments'
import type { AttachCtx } from './attach'

const CHAT_RE = /^[\w-]{1,80}$/
const ID_RE = /^[0-9a-f]{24}$/
const MAX_REGISTERED = 500
const reg = new Map<string, { chatId: string; path: string }>()

const keyOf = (chatId: string, path: string) => createHash('sha256').update(chatId).update('\0').update(path).digest('hex').slice(0, 24)

/** 허용된 이미지를 등록하고 폰용 URL을 돌려준다. 허용되지 않으면 undefined */
export function registerImage(chatId: string, path: string): string | undefined {
  const real = checkImage(path)
  if (!real) return undefined
  const id = keyOf(chatId, real)
  reg.delete(id)
  reg.set(id, { chatId, path: real })
  while (reg.size > MAX_REGISTERED) reg.delete(reg.keys().next().value as string)
  return `/api/image/${encodeURIComponent(chatId.replace(/[^\w-]/g, '_'))}/${id}`
}

/** 폰으로 보내는 image 이벤트: 경로를 빼고 인증이 필요한 URL만 남긴다 */
export function phoneImageEvent(ev: Extract<ChatEvent, { type: 'image' }>, chatId: string): ChatEvent {
  return { type: 'image', id: ev.id, name: ev.name, path: '', prompt: ev.prompt, url: registerImage(chatId, ev.path) }
}

/** 이 대화에서 폰에 보여 주도록 등록된 이미지의 실제 경로. 모르는 id·다른 대화의 id·더는 허용되지 않는 파일이면 null */
export function shownImage(chat: string, id: string): string | null {
  const hit = CHAT_RE.test(chat) && ID_RE.test(id) ? reg.get(id) : undefined
  return hit && hit.chatId.replace(/[^\w-]/g, '_') === chat ? checkImage(hit.path) : null
}

/** GET /api/image/<대화>/<id>. 등록된 id만, 대화가 맞을 때만 준다 */
export function handleImage(c: Pick<AttachCtx, 'req' | 'url' | 'json' | 'raw'>): void {
  if (c.req.method !== 'GET') return c.json(405, { error: 'method' })
  const parts = c.url.pathname.split('/')
  const chat = decodeURIComponent(parts[3] ?? '')
  const id = parts[4] ?? ''
  const real = parts.length === 5 ? shownImage(chat, id) : null
  if (!real) return c.json(404, { error: 'not found' })
  let buf: Buffer
  try {
    buf = readFileSync(real)
  } catch {
    return c.json(404, { error: 'not found' })
  }
  const mime = sniffImage(buf.subarray(0, 16))
  if (!mime) return c.json(404, { error: 'not found' })
  const name = basename(real).replace(/[^\w.-]/g, '_')
  c.raw(200, mime, buf, {
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${c.url.searchParams.get('dl') ? 'attachment' : 'inline'}; filename="${name}"`
  })
}
