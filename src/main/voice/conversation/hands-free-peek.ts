/**
 * 화면 미리 읽기: 사용자가 말하는 동안 맨 앞 앱의 접근성 글을 읽어 두었다가, 조작 요청이면 실행 담당의 첫 글에 붙인다 (첫 읽기 왕복을 없앤다).
 *
 * - 핸즈프리가 켜져 있을 때만 service가 부른다. 조작이 아닌 말이면 drop으로 버리고, 읽은 글은 모델·로그·파일 어디에도 보내지 않는다.
 * - 조작 금지 앱과 인증창은 읽지 않는다. 읽기는 실행 담당의 호출과 같은 길(Orchestrator.handsFreeCall)로 가므로 정책·비밀값 가림·<app-data> 표시가 똑같다.
 * - 붙이기 직전에 맨 앞 앱과 창 목록이 읽을 때와 같은지 본다. 다르거나 오래됐으면 다시 읽는다. 붙인 뒤 첫 동작 때도 한 번 더 본다(stale).
 * - 다른 세션이 화면을 쓰는 중이면 읽지 않는다: 엔진의 요소 번호를 함께 써서 그쪽 번호가 바뀔 수 있다.
 */
import { execFile } from 'node:child_process'
import { isAuthDialogApp } from '../../computer-policy'
import { parseBundleId } from '../../computer-auth'
import { isNeverApp } from './hands-free'

export interface Front {
  bundle: string
  pid: string
}
export type ToolCall = (method: string, args: Record<string, unknown>) => Promise<unknown>

/** 읽어 둔 화면. text는 도구 결과 그대로(<app-data>로 감싼 글)이고 길면 줄였다 */
export interface Peek {
  front: Front
  windows: string
  text: string
  at: number
}
/** 붙이기의 결과 (기록용): used=읽어 둔 것을 씀, reread=바뀌었거나 오래돼 다시 읽음, late=제때 못 읽음, none=읽지 않음 */
export type PeekUse = 'used' | 'reread' | 'late' | 'none'

/** 붙이는 화면 글의 한도 */
export const PEEK_CHARS = 12_000
const PEEK_NODES = 500
/** 이보다 오래된 글은 창이 같아도 다시 읽는다 */
const MAX_AGE_MS = 5000
/** 말이 끝났을 때 이보다 오래됐으면 앞단이 답하는 사이에 다시 읽어 둔다 */
const REFRESH_MS = 1200
/** 붙이기를 기다리는 한도. 넘으면 붙이지 않고 보낸다 */
const TAKE_MS = 1200
/** 쓰이지 않은 글을 지우는 때 */
const KEEP_MS = 20_000

const run = (args: string[]) => new Promise<string>((res) => execFile('/usr/bin/lsappinfo', args, { timeout: 3000 }, (e, out) => res(e ? '' : String(out).trim())))
/** 맨 앞 앱. 모르면 null */
export async function frontApp(): Promise<Front | null> {
  const asn = await run(['front'])
  if (!asn) return null
  const [b, p] = await Promise.all([run(['info', '-only', 'bundleid', asn]), run(['info', '-only', 'pid', asn])])
  const bundle = parseBundleId(b)
  const pid = /\bpid"?\s*=\s*(\d+)/.exec(p)?.[1]
  return bundle && pid ? { bundle, pid } : null
}

/** 도구 결과의 글. 실패한 결과면 null */
export function resultText(r: unknown): string | null {
  const x = r as { isError?: boolean; content?: { type?: string; text?: unknown }[] } | null
  if (!x || x.isError) return null
  return (x.content ?? []).filter((c) => c.type === 'text').map((c) => String(c.text)).join('\n')
}

const END = '\n</app-data>'
/** 표시(<app-data>)는 그대로 두고 안의 글만 줄 단위로 줄인다. 맨 끝의 초점 줄은 남긴다 */
export function trimScreen(text: string, max = PEEK_CHARS): string {
  if (text.length <= max) return text
  const end = text.lastIndexOf(END)
  if (end < 0) return ''
  const body = text.slice(0, end)
  const focus = /\n(The focused UI element is [^\n]{0,300})[^\n]*\s*$/.exec(body)?.[1] ?? ''
  const cut = body.slice(0, max)
  return `${cut.slice(0, cut.lastIndexOf('\n'))}\n(길어서 여기까지만 붙였다. 아래쪽은 읽지 않았다)${focus ? `\n${focus}` : ''}${END}`
}

/** 실행 담당에게 가는 글에 붙일 묶음 */
export function peekBlock(p: Peek, now: number): string {
  return [
    `[미리 읽은 화면] 맨 앞 앱 ${p.front.bundle}, ${((now - p.at) / 1000).toFixed(1)}초 전에 computer_get_app_state로 읽음. 이 앱의 일이면 다시 읽지 말고 아래 element_index를 바로 쓴다. 다른 앱의 일이면 무시한다.`,
    p.text
  ].join('\n')
}

export class ScreenPeek {
  private shot: Peek | null = null
  private reading: Promise<Peek | null> | null = null
  private timer: NodeJS.Timeout | null = null
  /** drop 뒤에 늦게 끝난 읽기를 버리려고 센다 */
  private gen = 0
  /** 붙여 보낸 화면: 첫 동작 전에 그대로인지 한 번 본다 */
  private sent: Peek | null = null

  constructor(
    private o: {
      front(): Promise<Front | null>
      /** 읽기 도구를 부른다 (Orchestrator의 핸즈프리 검사를 거친다) */
      call: ToolCall
      /** 다른 세션이 화면을 쓰는 중인가 */
      others(): boolean
      log(m: Record<string, unknown>): void
      now?(): number
      takeMs?: number
    }
  ) {}

  private now(): number {
    return this.o.now?.() ?? Date.now()
  }

  /** 말이 시작됐다 */
  begin(): void {
    if (!this.reading) void this.read()
  }
  /** 말이 끝났다: 말하는 사이 낡았으면 다시 읽는다 */
  refresh(): void {
    if (!this.reading && (!this.shot || this.now() - this.shot.at > REFRESH_MS)) void this.read()
  }
  /** 조작 요청이 아니었다 */
  drop(): void {
    this.gen++
    this.shot = null
    this.reading = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private windows(app: string): Promise<string | null> {
    return this.o.call('computer_list_windows', { app }).then(resultText)
  }

  private read(): Promise<Peek | null> {
    const gen = this.gen
    const t0 = this.now()
    const go = async (): Promise<Peek | null> => {
      const skip = (why: string): null => (this.o.log({ t: 'hands_free_peek', how: 'skip', why }), null)
      if (this.o.others()) return skip('others')
      const front = await this.o.front()
      if (!front) return skip('no_front')
      if (isNeverApp(front.bundle) || isAuthDialogApp(front.bundle)) return skip('blocked')
      const windows = await this.windows(front.bundle)
      if (windows === null || gen !== this.gen) return skip('no_window')
      const at = this.now()
      const raw = resultText(await this.o.call('computer_get_app_state', { app: front.bundle, include_screenshot: false, max_tree_nodes: PEEK_NODES }))
      const text = raw && raw.includes('<app-data') ? trimScreen(raw) : ''
      if (!text || gen !== this.gen) return skip('no_text')
      if ((await this.o.front())?.pid !== front.pid) return skip('moved')
      this.o.log({ t: 'hands_free_peek', how: 'read', ms: this.now() - t0, chars: text.length })
      return { front, windows, text, at }
    }
    const p: Promise<Peek | null> = go()
      .catch(() => null)
      .then((x) => {
        if (gen !== this.gen) return null
        if (this.reading === p) this.reading = null
        this.shot = x
        if (this.timer) clearTimeout(this.timer)
        this.timer = x ? setTimeout(() => this.drop(), KEEP_MS) : null
        this.timer?.unref?.()
        return x
      })
    this.reading = p
    return p
  }

  private async same(p: Peek): Promise<boolean> {
    return (await this.o.front())?.pid === p.front.pid && (await this.windows(p.front.bundle)) === p.windows
  }

  /** 조작 요청에 붙일 화면. 그사이 앱·창이 바뀌었거나 오래됐으면 다시 읽은 것을 준다 */
  async take(): Promise<{ peek: Peek | null; use: PeekUse }> {
    this.sent = null
    const go = async (): Promise<{ peek: Peek | null; use: PeekUse }> => {
      if (this.reading) await this.reading
      const p = this.shot
      if (p && this.now() - p.at <= MAX_AGE_MS && (await this.same(p))) return { peek: p, use: 'used' }
      const again = await this.read()
      return { peek: again, use: again ? 'reread' : 'none' }
    }
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<{ peek: null; use: PeekUse }>((res) => (timer = setTimeout(() => res({ peek: null, use: 'late' }), this.o.takeMs ?? TAKE_MS)))
    const r = await Promise.race([go().catch(() => ({ peek: null, use: 'none' as const })), late])
    clearTimeout(timer)
    this.drop()
    this.sent = r.peek
    return r
  }

  /** 일이 끝났다: 붙여 보낸 화면을 잊는다 */
  done(): void {
    this.sent = null
  }

  /**
   * 붙인 화면의 번호로 하는 첫 동작인데 그사이 창이 바뀌었으면 거부할 이유. 한 번만 본다.
   * 그 앱을 다시 읽었거나 번호 없이 한 동작이 지나가면 모델은 새 글을 갖게 되므로 더 보지 않는다.
   */
  async stale(tool: string, args: Record<string, unknown>, bundles: string[]): Promise<string | null> {
    const p = this.sent
    if (!p || (args.app !== p.front.bundle && !bundles.includes(p.front.bundle)) || tool === 'list_windows') return null
    this.sent = null
    const steps = Array.isArray(args.steps) ? (args.steps as { args?: Record<string, unknown> }[]) : []
    const pointed = [args, ...steps.map((s) => s?.args ?? {})].some((a) => a.element_index !== undefined || a.x !== undefined)
    if (!pointed || tool === 'get_app_state' || tool === 'query') return null
    return (await this.windows(p.front.bundle)) === p.windows ? null : '미리 읽은 뒤 창이 바뀌었습니다. 누르지 않았으니 computer_get_app_state로 다시 읽고 하세요'
  }
}
