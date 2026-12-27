import { MAX_ATTACHMENTS, MAX_FILE_BYTES, MAX_TOTAL_BYTES, imageLimit, isImageMime, mimeFromName, formatSize, type ImageLimit } from '@shared/attachments'
import type { AttachmentUpload } from '@shared/types'
import { tr } from './i18n'

export interface Draft extends AttachmentUpload {
  id: string
  size: number
  kind: 'image' | 'file'
  /** 이미지를 자동으로 줄였으면 원본 크기 */
  resizedFrom?: number
}

function toBase64(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

// CSP(img-src 'self' data:)가 blob: 주소를 막으므로 <img> 대신 createImageBitmap으로 연다
export async function loadImage(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' })
  } catch {
    throw new Error(tr('cantOpenTheImage2'))
  }
}

export function drawScaled(img: ImageBitmap, maxEdge: number, type: string, q: number): Promise<Blob> {
  const k = Math.min(1, maxEdge / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(img.width * k))
  c.height = Math.max(1, Math.round(img.height * k))
  const ctx = c.getContext('2d')!
  if (type === 'image/jpeg') {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
  }
  ctx.drawImage(img, 0, 0, c.width, c.height)
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error(tr('imageConversionFailed')))), type, q))
}

/** 한도 안에 들 때까지 변을 줄이고 JPEG 품질을 낮춘다. 끝내 못 줄이면 null */
async function shrink(img: ImageBitmap, limit: ImageLimit): Promise<Blob | null> {
  let edge = limit.edge
  let q = 0.9
  let out = await drawScaled(img, edge, 'image/jpeg', q)
  while (out.size > limit.bytes && edge > 400) {
    edge = Math.round(edge * 0.8)
    q = Math.max(0.6, q - 0.1)
    out = await drawScaled(img, edge, 'image/jpeg', q)
  }
  return out.size > limit.bytes ? null : out
}

/** 파일 하나를 보낼 수 있는 형태로: 이미지는 한도를 넘으면 줄이고 미리보기를 만든다 */
export async function processFile(file: File, limit = imageLimit(1), fallbackName = tr('pastedImage')): Promise<Draft> {
  let name = file.name || fallbackName
  let mime = file.type || mimeFromName(name)
  if (file.size > MAX_FILE_BYTES) throw new Error(tr('tooLargeMax', { name, formatSize: formatSize(file.size), formatSize2: formatSize(MAX_FILE_BYTES) }))
  let blob: Blob = file
  let thumb: string | undefined
  let resizedFrom: number | undefined
  const image = isImageMime(mime)
  if (image) {
    let img: ImageBitmap
    try {
      img = await loadImage(file)
    } catch {
      throw new Error(tr('cantOpenTheImage3', { name }))
    }
    if (file.size > limit.bytes || Math.max(img.width, img.height) > limit.trigger) {
      const out = await shrink(img, limit)
      if (!out) throw new Error(tr('couldntMakeTheImageSmall', { name }))
      blob = out
      resizedFrom = file.size
      mime = 'image/jpeg'
      name = name.replace(/\.\w+$/, '') + '.jpg'
    }
    thumb = (await drawScaled(img, 96, 'image/jpeg', 0.7).then(blobToDataUrl)) as string
    img.close()
  }
  return { id: crypto.randomUUID(), name, mime, size: blob.size, kind: image ? 'image' : 'file', data: toBase64(await blob.arrayBuffer()), thumb, resizedFrom }
}

function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader()
    r.onload = () => res(String(r.result))
    r.onerror = () => rej(r.error)
    r.readAsDataURL(b)
  })
}

/** 파일이거나, 차례가 되면 읽어 오는 파일 (큰 원본을 한꺼번에 메모리에 올리지 않는다) */
export type Source = File | { name: string; image: true; load(): Promise<File> }

/** 이미 붙어 있던 이미지도 장수가 늘었으면 새 한도에 맞춰 더 줄인다 */
async function refit(d: Draft, limit: ImageLimit): Promise<Draft> {
  if (d.kind !== 'image' || d.size <= limit.bytes) return d
  const r = await processFile(base64ToFile(d.name, d.data), limit)
  return { ...r, id: d.id, thumb: d.thumb, resizedFrom: d.resizedFrom ?? d.size }
}

/** 현재 목록에 files를 더한다. 개수·전체 크기 한도를 지키고, 거절된 사유를 errors로 돌려준다. 이미지가 많으면 한 장 한도를 낮춘다 */
export async function addFiles(cur: Draft[], files: Source[]): Promise<{ list: Draft[]; errors: string[]; notes: string[] }> {
  const errors: string[] = []
  const take = files.slice(0, Math.max(0, MAX_ATTACHMENTS - cur.length))
  if (take.length < files.length) errors.push(tr('youCanAttachUpTo2', { MAXATTACHMENTS: MAX_ATTACHMENTS, v: files.length - take.length }))
  const isImage = (f: Source) => 'load' in f || isImageMime(f.type || mimeFromName(f.name))
  const limit = imageLimit(cur.filter((d) => d.kind === 'image').length + take.filter(isImage).length)
  const list: Draft[] = []
  for (const d of cur) list.push(take.length ? await refit(d, limit).catch(() => d) : d)
  let total = list.reduce((n, d) => n + d.size, 0)
  const shrunk: Draft[] = []
  for (const f of take) {
    try {
      const d = await processFile('load' in f ? await f.load() : f, limit)
      if (total + d.size > MAX_TOTAL_BYTES) {
        errors.push(tr('goesOverTheTotalAttachment', { name: d.name, formatSize: formatSize(MAX_TOTAL_BYTES) }))
        continue
      }
      total += d.size
      list.push(d)
      if (d.resizedFrom) shrunk.push(d)
    } catch (e) {
      errors.push((e as Error).message)
    }
  }
  const notes = shrunk.length > 3 ? [tr('resizedForSending', { n: shrunk.length })] : shrunk.map((d) => tr('resizedFromTo', { name: d.name, formatSize: formatSize(d.resizedFrom!), formatSize2: formatSize(d.size) }))
  return { list, errors, notes }
}

export function base64ToFile(name: string, b64: string): File {
  const bin = atob(b64)
  const u = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
  return new File([u], name, { type: mimeFromName(name) })
}
