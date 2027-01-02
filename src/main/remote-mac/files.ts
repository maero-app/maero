// 상대 맥의 파일 보기와 내려받기 (읽기만). 상대가 준 형식을 믿지 않고 내용으로 다시 정한다. HTML과 SVG는 글로만 준다.
import type { MacDir, MacFileView } from '@shared/mac-remote'
import { sniffImage } from '../attachments'
import { cleanDir, cleanText } from './clean'
import { MacLost, MacRefused } from './errors'
import { pdfPage } from './pdf'

const PART = 512 * 1024
const MAX_TEXT = 1024 * 1024
/** 이보다 크면 크기를 먼저 보이고 눌러야 받는다 */
const ASK = 5 * 1024 * 1024
const MAX_IMAGE = 30 * 1024 * 1024
const MAX_PDF = 50 * 1024 * 1024
/** 끊겼을 때 이어 받으려고 기다리는 시간 */
const RESUME_MS = 60_000

/** 파일을 받는 데 쓰는 연결 (connection.ts) */
export interface FileLink {
  call(m: string, a: unknown[]): Promise<unknown>
  online(ms: number): Promise<boolean>
}
interface Part {
  size: number
  mtime: number
  v: string
  data: Buffer
}
const broken = () => new MacRefused('파일을 받지 못했어요')

async function part(c: FileLink, at: [string, string], offset: number, len: number, v?: string): Promise<Part> {
  const r = (await c.call('files.read', [...at, offset, len, v ?? null])) as { size?: unknown; mtime?: unknown; v?: unknown; data?: unknown } | null
  if (!r || !Number.isSafeInteger(r.size) || (r.size as number) < 0 || typeof r.v !== 'string' || r.v.length > 200 || typeof r.data !== 'string') throw broken()
  const data = Buffer.from(r.data, 'base64')
  if (data.length > len) throw broken()
  return { size: r.size as number, mtime: typeof r.mtime === 'number' ? r.mtime : 0, v: r.v, data }
}

/** 처음부터 끝까지 나눠 받는다. 끊기면 다시 붙기를 기다려 받던 자리부터 잇는다. 그사이 파일이 바뀌었으면 상대가 거절한다 */
export async function* parts(c: FileLink, at: [string, string], first: Part, stop: () => boolean): AsyncGenerator<Buffer> {
  let off = 0
  let lost = 0
  while (off < first.size) {
    if (stop()) return
    let p: Part
    try {
      p = await part(c, at, off, PART, first.v)
      lost = 0
    } catch (e) {
      if (!(e instanceof MacLost) || ++lost > 5 || !(await c.online(RESUME_MS))) throw e
      continue
    }
    if (!p.data.length) throw broken()
    off += p.data.length
    if (off > first.size) throw broken()
    yield p.data
  }
}

export const head = (c: FileLink, project: string, path: string): Promise<Part> => part(c, [project, path], 0, 0)

async function whole(c: FileLink, at: [string, string], first: Part): Promise<Buffer> {
  const all: Buffer[] = []
  for await (const b of parts(c, at, first, () => false)) all.push(b)
  return Buffer.concat(all)
}

export const listDir = async (c: FileLink, project: string, path: string): Promise<MacDir> => cleanDir(await c.call('files.list', [project, path]))

/** UTF-8이 아니면 옛 한글(EUC-KR)로 읽어 본다. 잘린 끝 글자는 버린다 */
function decode(b: Buffer): string | null {
  if (b.subarray(0, 8000).includes(0)) return null
  for (const enc of ['utf-8', 'euc-kr']) {
    try {
      return new TextDecoder(enc, { fatal: true }).decode(b, { stream: true })
    } catch {
      /* 다음 것 */
    }
  }
  return null
}

/** 마지막에 연 PDF 하나만 메모리에 둔다 (쪽을 넘길 때마다 다시 받지 않게) */
let pdf: { key: string; body: Buffer } | null = null
export const forgetPdf = (mac: string): void => {
  if (pdf?.key.startsWith(mac)) pdf = null
}

export async function openFile(c: FileLink, mac: string, project: string, path: string, big: boolean, render = pdfPage): Promise<MacFileView> {
  const at: [string, string] = [project, path]
  const first = await part(c, at, 0, PART)
  const info = { size: first.size, mtime: first.mtime }
  const image = sniffImage(first.data.subarray(0, 16))
  const isPdf = first.data.subarray(0, 5).toString('latin1') === '%PDF-'
  if (image || isPdf) {
    if (first.size > (image ? MAX_IMAGE : MAX_PDF)) return { ...info, as: 'none' }
    if (first.size > ASK && !big) return { ...info, as: 'big' }
    const body = first.data.length === first.size ? first.data : await whole(c, at, first)
    if (image) return { ...info, as: 'image', url: `data:${image};base64,${body.toString('base64')}` }
    const r = await render(body, 0)
    if (!r) return { ...info, as: 'none' }
    pdf = { key: `${mac}\n${project}\n${path}`, body }
    return { ...info, as: 'pdf', pages: r.pages }
  }
  const more = first.size > first.data.length ? (await part(c, at, first.data.length, MAX_TEXT - first.data.length, first.v)).data : null
  const body = more ? Buffer.concat([first.data, more]) : first.data
  const text = decode(body)
  if (text === null) return { ...info, as: 'none' }
  return { ...info, as: 'text', text: cleanText(text, MAX_TEXT), markdown: /\.(?:md|markdown)$/i.test(path), cut: first.size > body.length }
}

export async function openPdfPage(c: FileLink, mac: string, project: string, path: string, page: number, render = pdfPage): Promise<string | null> {
  const key = `${mac}\n${project}\n${path}`
  if (pdf?.key !== key) {
    const first = await head(c, project, path)
    if (first.size > MAX_PDF) return null
    pdf = { key, body: await whole(c, [project, path], first) }
  }
  const r = await render(pdf.body, page)
  return r?.png ? `data:image/png;base64,${r.png}` : null
}
