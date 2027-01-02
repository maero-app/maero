import { appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { canWrite } from './write-guard'
import { logText, sanitizeRef } from './chat-log'
import { isRecordId } from './session-store'
import { messageSource } from '@shared/message-source'
import type { AttachmentRef, ChatEvent, ChatMark, MessageSource } from '@shared/types'

// 오케스트레이션(지휘자·작업자) 대화 본문. 재시작 뒤 폰·PC에 지난 대화를 다시 보여 주는 데만 쓴다 (모델에는 보내지 않는다).
// 데이터 폴더의 transcripts/<기록 id>/ 아래에 대화 하나당
//   <이름>.jsonl      지금 덧붙이는 파일 (사용자 말·답이 끝날 때마다 한 줄: 강제 종료해도 남는다)
//   <이름>.1.jsonl    상한을 넘어 넘긴 앞부분
//   <이름>.old.jsonl  그보다 앞부분, 또는 이 기능 이전 대화를 CLI 기록에서 가져온 것 (transcript-import.ts)
//   <이름>.part       쓰는 중이던 답 (약 1초마다 바꿔 쓴다)
// 이름은 지휘자 main, 작업자 w-<첫 chatId>. 요약(sessions/<id>.json)의 형식은 그대로라 옛 버전은 이 폴더를 무시할 뿐이다.
// 도구 호출·결과·생각은 담지 않고(기록의 대부분을 차지한다), 비밀값 모양은 일반 채팅처럼 가린다.

export interface TranscriptLimits {
  /** 파일 하나의 바이트 상한 (파일은 셋까지) */
  bytes: number
  /** 불러올 때 남기는 최근 메시지 수 */
  messages: number
}
export const MAIN_LIMITS: TranscriptLimits = { bytes: 4 * 1024 * 1024, messages: 3000 }
export const WORKER_LIMITS: TranscriptLimits = { bytes: 512 * 1024, messages: 1000 }
/** 본문을 남기는 오케스트레이션 수 (열린 것·고정한 것은 세지 않고 남긴다) */
export const MAX_TRANSCRIPTS = 300
const PART_DELAY_MS = 1000
/** 주인(sessions 기록)이 없는 본문 폴더는 하루 지나면 지운다 */
const ORPHAN_MS = 86_400_000

export const CUT_NOTICE = '답변이 여기서 끊겼습니다'

/** 파일 한 줄 */
export type TranscriptLine =
  | { t: 'h'; v: 1; full?: true }
  | { t: 'u'; at: number; text: string; src?: MessageSource; steered?: true; atts?: AttachmentRef[] }
  | { t: 'a'; at: number; key?: string; text: string }
  /** 턴 시작·끝. 끝 없이 파일이 끝나면 답변이 끊긴 것이다 */
  | { t: 'run'; at: number }
  | { t: 'end'; at: number }
  /** 여기서 끊겼다 (가져온 기록, 또는 끊긴 뒤 다시 연 자리) */
  | { t: 'cut'; at: number }
  /** 새로 시작·요약한 자리 */
  | { t: 'mark'; at: number; kind: ChatMark; text: string }

const NAME_RE = /^(main|w-[0-9a-f-]{36})$/i
export const workerTranscript = (firstId: string): string => `w-${firstId}`

function parseLine(l: string): TranscriptLine | null {
  if (!l) return null
  try {
    const o = JSON.parse(l) as TranscriptLine
    if (!o || typeof o !== 'object') return null
    if ((o.t === 'u' || o.t === 'a' || o.t === 'mark') && typeof o.text !== 'string') return null
    return o
  } catch {
    return null // 쓰다 끊긴 줄
  }
}

/** 줄들을 화면 이벤트로. 모델에 보내는 기록이 아니라 표시용이다 */
export function transcriptEvents(lines: Iterable<TranscriptLine>, max: number): ChatEvent[] {
  const out: ChatEvent[] = []
  let running = false
  let lastKey = ''
  const cut = (): void => {
    const last = out[out.length - 1]
    if (last && !(last.type === 'notice' && !last.mark)) out.push({ type: 'notice', text: CUT_NOTICE })
    running = false
    lastKey = ''
  }
  for (const o of lines) {
    if (o.t === 'run') {
      if (running) cut()
      running = true
    } else if (o.t === 'end') running = false
    else if (o.t === 'cut') cut()
    else if (o.t === 'mark') {
      out.push({ type: 'notice', text: o.text, mark: o.kind === 'clear' ? 'clear' : 'compact', ...(o.at ? { at: o.at } : {}) })
      lastKey = ''
    }
    else if (o.t === 'u') {
      const atts = (Array.isArray(o.atts) ? o.atts : []).map(sanitizeRef).filter((a): a is AttachmentRef => !!a)
      const source = messageSource({ text: o.text, source: o.src })
      out.push({ type: 'user', text: o.text, prepended: false, ...(o.at ? { at: o.at } : {}), ...(source ? { source } : {}), ...(o.steered ? { steered: true as const } : {}), ...(atts.length ? { attachments: atts } : {}) })
      lastKey = ''
    } else if (o.t === 'a') {
      const last = out[out.length - 1]
      const ev = { type: 'text' as const, msgId: '', key: '', text: o.text, ...(o.at ? { at: o.at } : {}) }
      if (o.key && o.key === lastKey && last?.type === 'text') out[out.length - 1] = ev
      else out.push(ev)
      lastKey = o.key ?? ''
    }
  }
  if (running) cut()
  const kept = out.slice(-max)
  kept.forEach((e, i) => e.type === 'text' && (e.msgId = e.key = `past-${i}`))
  return kept
}

function writePrivate(file: string, body: string): void {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, body, { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, file)
}

const sizeOf = (f: string): number => {
  try {
    return statSync(f).size
  } catch {
    return 0
  }
}

/** 열린 대화 하나의 본문 기록 */
export class TranscriptLog {
  private readonly live: string
  private readonly prev: string
  private readonly old: string
  private readonly partFile: string
  /** 열 때 이미 있던 앞부분의 끝. 그 뒤는 세션의 transcript에도 있으므로 past()에 넣지 않는다 */
  private boundary = 0
  private pastCache: ChatEvent[] | null = null
  private part: { key: string; text: string; at: number } | null = null
  private partTimer: NodeJS.Timeout | null = null
  private running = false
  /** 아직 파일로 쓰지 않는 줄 (지휘자는 이어 갈 세션 id가 생기기 전에는 기록이 없다) */
  private held: TranscriptLine[] | null
  private header = false
  private closed = false
  /** 가져온 옛 대화를 어디까지로 자를지: 이번에 연 뒤 첫 메시지 시각 */
  firstLiveAt = 0

  constructor(readonly dir: string, readonly name: string, readonly limits: TranscriptLimits, private opts: { fresh: boolean; hold: boolean }) {
    if (!NAME_RE.test(name)) throw new Error('잘못된 세션 id')
    this.live = join(dir, `${name}.jsonl`)
    this.prev = join(dir, `${name}.1.jsonl`)
    this.old = join(dir, `${name}.old.jsonl`)
    this.partFile = join(dir, `${name}.part`)
    this.held = opts.hold ? [] : null
    if (!opts.fresh) this.recover()
  }

  /** 지난번에 쓰다 끊긴 것을 정리한다: 반쪽 줄을 닫고, 쓰는 중이던 답을 본문에 옮기고, 끝나지 않은 턴에 끊김 표시를 남긴다 */
  private recover(): void {
    try {
      const body = existsSync(this.live) ? readFileSync(this.live, 'utf8') : ''
      this.header = body.length > 0
      if (body && !body.endsWith('\n')) this.append('\n')
      if (existsSync(this.partFile)) {
        const p = parseLine(readFileSync(this.partFile, 'utf8').trim())
        const last = body.slice(-256 * 1024).split('\n').map(parseLine).filter((x) => x?.t === 'a' || x?.t === 'u').pop()
        // 최종본을 쓴 직후에 끊겼으면 조각은 필요 없다
        if (p?.t === 'a' && p.text.trim() && !(last?.t === 'a' && last.key === p.key)) this.line(p)
        if (canWrite()) rmSync(this.partFile, { force: true })
      }
      // 글 안의 따옴표는 이스케이프되므로 이 모양은 줄 머리에만 나온다
      const at = (t: string): number => body.lastIndexOf(`{"t":"${t}"`)
      if (at('run') > Math.max(at('end'), at('cut'))) this.line({ t: 'cut', at: Date.now() })
    } catch (e) {
      console.error('[transcript]', (e as Error).message)
    }
    this.boundary = sizeOf(this.live)
  }

  private append(s: string): void {
    if (!canWrite()) return
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const isNew = !existsSync(this.live)
    appendFileSync(this.live, s, { mode: 0o600 })
    if (isNew) chmodSync(this.live, 0o600)
  }

  private line(o: TranscriptLine): void {
    if (this.closed) return
    if (this.held) {
      this.held.push(o)
      return
    }
    try {
      if (!this.header) {
        this.append(JSON.stringify({ t: 'h', v: 1, ...(this.opts.fresh ? { full: true } : {}) }) + '\n')
        this.header = true
      }
      this.append(JSON.stringify(o) + '\n')
      if (sizeOf(this.live) > this.limits.bytes) this.rotate()
    } catch (e) {
      console.error('[transcript]', (e as Error).message)
    }
  }

  private rotate(): void {
    if (!canWrite()) return
    this.past() // 파일을 넘기기 전에 앞부분을 읽어 둔다
    if (existsSync(this.prev)) renameSync(this.prev, this.old)
    renameSync(this.live, this.prev)
    this.header = false
    this.boundary = 0
    // 넘긴 뒤에도 "턴이 도는 중"은 이어진다
    if (this.running) this.line({ t: 'run', at: Date.now() })
  }

  /** 이어 갈 수 있게 됐다(세션 id가 생김): 모아 둔 줄을 쓴다 */
  activate(): void {
    const h = this.held
    if (!h) return
    this.held = null
    for (const o of h) this.line(o)
    this.flushPart()
  }

  event(ev: ChatEvent): void {
    if (ev.type === 'text-delta') {
      if (this.part && this.part.key !== ev.key) this.settle()
      if (this.part) this.part.text += ev.text
      else this.part = { key: ev.key, text: ev.text, at: Date.now() }
      if (!this.partTimer) this.partTimer = setTimeout(() => this.flushPart(), PART_DELAY_MS)
      this.partTimer.unref?.()
      return
    }
    if (ev.type === 'notice' && ev.mark) {
      this.settle()
      return this.line({ t: 'mark', at: ev.at ?? Date.now(), kind: ev.mark, text: ev.text })
    }
    const text = ev.type === 'user' || ev.type === 'text' ? logText(ev.text) : ''
    if (ev.type === 'user') {
      this.settle()
      const atts = ev.attachments?.map(({ thumb: _t, ...a }) => a) ?? []
      if (!text.trim() && !atts.length) return
      const src = messageSource(ev)
      const at = ev.at ?? Date.now()
      this.firstLiveAt ||= at
      return this.line({ t: 'u', at, text, ...(src ? { src } : {}), ...(ev.steered ? { steered: true } : {}), ...(atts.length ? { atts } : {}) })
    }
    if (!text.trim()) return
    const at = (ev.type === 'text' && ev.at) || Date.now()
    this.firstLiveAt ||= at
    const key = ev.type === 'text' ? ev.key : undefined
    if (this.part && this.part.key !== key) this.settle()
    this.line({ t: 'a', at, ...(key ? { key } : {}), text })
    this.dropPart()
  }

  /** 턴 시작·끝 */
  status(running: boolean): void {
    if (running === this.running) return
    this.running = running
    if (!running) this.settle()
    this.line({ t: running ? 'run' : 'end', at: Date.now() })
  }

  /** 최종본 없이 끝난 답 조각을 본문으로 확정한다 */
  private settle(): void {
    const p = this.part
    if (!p) return
    if (p.text.trim()) this.line({ t: 'a', at: p.at, key: p.key, text: logText(p.text) })
    this.dropPart()
  }

  private dropPart(): void {
    if (this.partTimer) clearTimeout(this.partTimer)
    this.partTimer = null
    this.part = null
    if (!this.held && canWrite() && existsSync(this.partFile)) rmSync(this.partFile, { force: true })
  }

  /** 쓰는 중인 답을 지금 파일에 남긴다 */
  flushPart(): void {
    if (this.partTimer) clearTimeout(this.partTimer)
    this.partTimer = null
    if (!this.part || this.held || this.closed || !canWrite()) return
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 })
      writePrivate(this.partFile, JSON.stringify({ t: 'a', at: this.part.at, key: this.part.key, text: logText(this.part.text) }))
    } catch (e) {
      console.error('[transcript]', (e as Error).message)
    }
  }

  /** 대화를 닫는다. 도는 중이었으면 "끝" 표시가 없어 다음에 열 때 끊긴 것으로 보인다 */
  close(): void {
    this.flushPart()
    this.closed = true
  }

  /** 이 기능 이전 대화라 CLI 기록에서 앞부분을 가져와야 하는가 */
  get needsImport(): boolean {
    if (this.opts.fresh || existsSync(this.old)) return false
    const first = existsSync(this.prev) ? this.prev : this.live
    if (!existsSync(first)) return true
    const fd = openSync(first, 'r')
    try {
      const b = Buffer.alloc(64)
      const h = parseLine(b.toString('utf8', 0, readSync(fd, b, 0, 64, 0)).split('\n')[0])
      return !(h?.t === 'h' && h.full)
    } finally {
      closeSync(fd)
    }
  }

  /** 가져온 앞부분을 저장한다 (비어 있어도 다시 가져오지 않게 파일은 만든다) */
  saveImported(lines: TranscriptLine[]): void {
    // 가져오는 사이에 새로 보낸 말은 이미 본문에 있다
    const kept = lines.filter((l) => !this.firstLiveAt || (l.t !== 'u' && l.t !== 'a') || l.at < this.firstLiveAt).slice(-this.limits.messages)
    if (canWrite()) {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 })
      writePrivate(this.old, [{ t: 'h', v: 1 }, ...kept].map((o) => JSON.stringify(o) + '\n').join(''))
    }
    this.pastCache = null
  }

  /** 이번에 열기 전까지의 대화 (표시용, 오래된 것부터) */
  past(): ChatEvent[] {
    if (this.pastCache) return this.pastCache
    const lines: TranscriptLine[] = []
    const add = (f: string, end?: number): void => {
      try {
        const buf = readFileSync(f)
        for (const l of buf.toString('utf8', 0, end ?? buf.length).split('\n')) {
          const o = parseLine(l)
          if (o) lines.push(o)
        }
      } catch {
        /* 없는 조각 */
      }
    }
    if (!this.opts.fresh) {
      add(this.old)
      add(this.prev)
      if (this.boundary) add(this.live, this.boundary)
    }
    return (this.pastCache = transcriptEvents(lines, this.limits.messages))
  }
}

/** 데이터 폴더의 transcripts/ */
export class TranscriptStore {
  constructor(readonly dir: string) {}

  private folder(id: string): string {
    if (!isRecordId(id)) throw new Error('잘못된 세션 id')
    return join(this.dir, id)
  }

  open(recordId: string, name: string, opts: { fresh: boolean; hold?: boolean }): TranscriptLog {
    return new TranscriptLog(this.folder(recordId), name, name === 'main' ? MAIN_LIMITS : WORKER_LIMITS, { fresh: opts.fresh, hold: opts.hold === true })
  }

  /** 휴지통으로 옮긴다 (세션 기록 삭제와 함께) */
  trash(id: string): void {
    const f = this.folder(id)
    if (!canWrite() || !existsSync(f)) return
    const bin = join(this.dir, '.trash')
    mkdirSync(bin, { recursive: true, mode: 0o700 })
    rmSync(join(bin, id), { recursive: true, force: true })
    renameSync(f, join(bin, id))
  }

  restore(id: string): void {
    const f = this.folder(id)
    const src = join(this.dir, '.trash', id)
    if (canWrite() && existsSync(src) && !existsSync(f)) renameSync(src, f)
  }

  remove(id: string): void {
    if (canWrite()) rmSync(this.folder(id), { recursive: true, force: true })
  }

  /**
   * 상한 정리 (시작할 때 한 번). records: 남아 있는 세션 기록을 최근 활동 순으로, keep은 지우지 않을 것(열림·고정).
   * 기록이 없는 본문(옛 버전이 기록만 지운 경우)은 하루 지나면 지운다. 지운 수를 돌려준다.
   */
  tidy(records: { id: string; keep: boolean }[], now = Date.now()): number {
    if (!existsSync(this.dir)) return 0
    const rank = new Map(records.map((r, i) => [r.id, r.keep ? -1 : i]))
    let gone = 0
    for (const id of readdirSync(this.dir)) {
      if (!isRecordId(id)) continue
      const at = rank.get(id)
      try {
        if (at === undefined ? now - statSync(join(this.dir, id)).mtimeMs > ORPHAN_MS : at >= MAX_TRANSCRIPTS) {
          this.remove(id)
          gone++
        }
      } catch {
        /* 다음 시작 때 다시 */
      }
    }
    return gone
  }
}
