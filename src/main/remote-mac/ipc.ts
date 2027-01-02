// 화면 ↔ 메인 (mac:*). 입력은 모두 여기서 형식을 본다. 창 말고 다른 곳에서 온 요청은 받지 않는다.
import { isAcpAgent } from '@shared/acp-agents'
import type { MacNewChat } from '@shared/mac-remote'
import type { MacWork } from '@shared/mac-work'
import type { AttachmentUpload } from '@shared/types'
import { isId } from './clean'
import { MacLost } from './errors'
import type { MacHub } from './hub'

const bad = (): never => {
  throw new Error('bad argument')
}
const mac = (v: unknown): string => (typeof v === 'string' && /^[0-9a-f]{16}$/.test(v) ? v : bad())
const id = (v: unknown): string => (isId(v) ? v : bad())
const int = (v: unknown, min: number, max: number): number => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : bad())
const str = (v: unknown, max: number): string => (typeof v === 'string' && v.length <= max ? v : bad())

const files = (v: unknown): AttachmentUpload[] =>
  Array.isArray(v) && v.length <= 50 ? v.map((f) => ({ name: str(f?.name, 1000), mime: str(f?.mime, 200), data: str(f?.data, 40_000_000) })) : bad()

function newChat(v: unknown): MacNewChat {
  const o = v as Record<string, unknown> | null
  if (!o || typeof o !== 'object') return bad()
  const agent = o.agent
  if (agent !== 'claude' && agent !== 'codex' && agent !== 'gemini' && !isAcpAgent(agent)) return bad()
  if (o.kind !== 'chat' && o.kind !== 'orchestrator') return bad()
  return { projectId: o.projectId === null ? null : id(o.projectId), kind: o.kind, agent, profile: str(o.profile, 40) }
}

export type Handle = (channel: string, fn: (e: never, ...a: unknown[]) => unknown) => void

export function registerMacIpc(handle: Handle, allowed: (e: never) => boolean, hub: MacHub, work?: { view(): MacWork[]; stop(id: string): Promise<void> }): void {
  const on = (name: string, fn: (...a: unknown[]) => unknown) =>
    handle(`mac:${name}`, async (e, ...a) => {
      if (!allowed(e)) throw new Error('forbidden')
      try {
        return await fn(...a)
      } catch (x) {
        throw x instanceof MacLost ? new Error('상대 맥과 연결이 끊겨 하지 못했어요. 다시 연결되면 한 번 더 해 주세요') : x
      }
    })
  on('views', () => hub.views())
  on('data', (m) => hub.data(mac(m)))
  on('preview', (l) => hub.preview(str(l, 10_000)))
  on('connect', (l) => hub.connect(str(l, 10_000)))
  on('remove', (m) => hub.remove(mac(m)))
  on('retry', (m) => hub.retry(mac(m)))
  on('set-work', (m, v) => hub.setWork(mac(m), typeof v === 'boolean' ? v : bad()))
  on('work', () => work?.view() ?? [])
  on('work-stop', (w) => work?.stop(id(w)))
  on('page', (m, c, before) => hub.page(mac(m), id(c), before === undefined ? undefined : Number.isInteger(before) && (before as number) > 0 ? (before as number) : bad()))
  on('slash', (m, c) => hub.slash(mac(m), id(c)))
  on('send', (m, c, text, f, queue) => hub.send(mac(m), id(c), str(text, 1_000_000), files(f), queue === true))
  on('stop', (m, c) => hub.stop(mac(m), id(c)))
  on('close', (m, c) => hub.close(mac(m), id(c)))
  on('queue', (m, c) => hub.queue(mac(m), id(c)))
  on('queue-remove', (m, c, i) => hub.queueRemove(mac(m), id(c), id(i)))
  on('past', (m) => hub.past(mac(m)))
  on('open', (m, k, r) => hub.open(mac(m), k === 'chat' || k === 'orchestrator' ? k : bad(), id(r)))
  on('new-options', (m) => hub.newOptions(mac(m)))
  on('create', (m, r) => hub.create(mac(m), newChat(r)))
  on('respond', (m, p, d) => hub.respond(mac(m), id(p), d === 'once' || d === 'deny' ? d : bad()))
  on('image', (m, u) => hub.image(mac(m), str(u, 4000)))
  on('save-file', (m, u, n) => hub.saveFile(mac(m), str(u, 4000), str(n, 1000)))
  on('files', (m, p, path) => hub.files(mac(m), id(p), str(path, 2000)))
  on('file-open', (m, p, path, big) => hub.fileOpen(mac(m), id(p), str(path, 2000), big === true))
  on('pdf-page', (m, p, path, n) => hub.pdfPage(mac(m), id(p), str(path, 2000), int(n, 1, 100_000)))
  on('file-save', (m, p, path, job) => hub.fileSave(mac(m), id(p), str(path, 2000), id(job)))
  on('file-cancel', (job) => hub.fileCancel(id(job)))
  on('terms', (m) => hub.terms(mac(m)))
  on('term-open', (m, p, c, r) => hub.termOpen(mac(m), id(p), int(c, 2, 1000), int(r, 2, 500)))
  on('term-show', (m, t) => hub.termShow(mac(m), id(t)))
  on('term-hide', (m, t) => hub.termHide(mac(m), id(t)))
  on('term-write', (m, t, d) => hub.termWrite(mac(m), id(t), str(d, 10_000_000)))
  on('term-drawn', (m, t, n) => hub.termDrawn(mac(m), id(t), int(n, 1, 100_000_000)))
  on('term-size', (m, t, c, r) => hub.termSize(mac(m), id(t), int(c, 2, 1000), int(r, 2, 500)))
  on('term-end', (m, t) => hub.termEnd(mac(m), id(t)))
}
