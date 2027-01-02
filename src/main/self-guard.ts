/**
 * AI가 computer_*로 화면을 조작하는 동안 마에로의 보호된 일을 막는다 (electron 비의존).
 *
 * 화면의 단추를 잠그는 것만으로는 좌표·단축키·Tab+Return·메뉴·명령 팔레트로 돌아오는 길이 남는다. 어느 길로 누르든 끝은 메인이 받는 IPC라
 * 여기서 막는다. 목록에 없는 채널은 모두 막으므로 새 기능을 넣고 잊어도 열리지 않는다 (tests/unit/self-guard.test.ts가 빠진 채널을 찾는다).
 * - 켜지는 때: 동작 도구는 어느 앱이 대상이든(좌표 클릭·전역 키·Dock 메뉴가 마에로에 닿을 수 있다), 읽기 도구는 마에로가 대상일 때만.
 * - 꺼지는 때: 도구가 끝나고 화면이 밀린 입력을 처리한 뒤(settle)에도 잠깐(GRACE) 더 있다가.
 * - 마에로가 대상이면 먼저 화면을 잠근다(lock). 잠갔다는 답이 없으면 조작하지 않는다.
 */
import { redactSecrets } from './session-store'

type Args = readonly unknown[]
type Rule = true | ((a: Args) => boolean)

const only = (keys: readonly string[]) => (a: Args): boolean => {
  const p = a[0]
  return !!p && typeof p === 'object' && !Array.isArray(p) && Object.keys(p).every((k) => keys.includes(k))
}
/** 화면 모양과 편의만 바꾸는 설정. 규칙, 알림, 기본 폴더, 단축키, AI 켜기, 새 버전 확인은 넣지 않는다 */
export const FREE_SETTINGS = ['zoomFactor', 'graphSplit', 'chatScale', 'toolDisplay', 'autoDeliveryDisplay', 'language', 'autoSendQueue', 'autoCloseWorkers', 'autoCloseGraceSec', 'voiceProgress', 'voicePhoneBarge', 'dictationEngine'] as const
const deny = (at: number): Rule => (a) => a[at] === 'deny'

/** 막는 동안에도 되는 일. 여기 없는 채널은 막는다 */
export const FREE: Readonly<Record<string, Rule>> = Object.fromEntries<Rule>([
  // 터미널: AI는 이미 셸을 쓴다
  ...['spawn', 'write', 'resize', 'take-size', 'shared', 'foreground', 'list', 'screen', 'kill'].map((n) => ['pty:' + n, true] as [string, Rule]),
  // 대화 열기·보내기·멈추기. 보낸 글은 AI가 쓴 글로 표시한다 (index.ts chat:send). 프로젝트로 옮기기는 신뢰 폴더가 바뀌어 막는다
  ...['open', 'send', 'enqueue', 'image-data', 'copy-image', 'queue', 'queue-remove', 'queue-move', 'set-model', 'ai-choices', 'rename', 'stop', 'close', 'close-worker', 'close-finished', 'closed-workers', 'worker-notify', 'subagents', 'slash', 'commands', 'reopen-worker', 'presence', 'list', 'history', 'page'].map((n) => ['chat:' + n, true] as [string, Rule]),
  ...['chats:list', 'chats:open', 'chats:rename', 'chats:favorite', 'history:list', 'history:restore', 'history:patch'].map((n) => [n, true] as [string, Rule]),
  // 승인은 거부만
  ['perm:respond', deny(1)],
  ['mac:respond', deny(2)],
  ...['perm:modes', 'perm:pending', 'perm:secret-uses', 'perm:secret-sites', 'pin:pending', 'pin:cancel', 'show:pending', 'show:close'].map((n) => [n, true] as [string, Rule]),
  // 읽기
  ...['snippets:list', 'snippets:touch', 'rules:get', 'usage:get', 'usage:refresh', 'usage:gemini-recheck', 'resource:get', 'resource:watch', 'profiles:list', 'profiles:names', 'projects:list', 'models:list', 'settings:get', 'acp:status', 'start-notice', 'update:get', 'first-run:get', 'voice-chat:info', 'voice:engines', 'shortcuts:status'].map((n) => [n, true] as [string, Rule]),
  ...['status', 'devices', 'ca-info', 'access-log'].map((n) => ['remote:' + n, true] as [string, Rule]),
  ['projects:update', (a) => only(['name', 'pinned', 'models', 'instructions'])([a[1]]) && (a[1] as Record<string, unknown>).models === undefined && (a[1] as Record<string, unknown>).instructions === undefined],
  ['settings:set', only(FREE_SETTINGS)],
  // 상대 맥: 보기만. 보내기는 그 맥에서 사용자의 말이 되므로 막는다 (AI끼리는 일 맡기기를 쓴다)
  ...['views', 'data', 'retry', 'work', 'page', 'slash', 'queue', 'past', 'open', 'new-options', 'image', 'files', 'file-open', 'pdf-page', 'file-cancel', 'terms', 'term-show', 'term-hide', 'term-drawn', 'term-size'].map((n) => ['mac:' + n, true] as [string, Rule]),
  ...['conv:stop', 'conv:state', 'conv:hotkey-status', 'conv:view', 'voice:stop'].map((n) => [n, true] as [string, Rule]),
  // 내장 브라우저: 탭 이동. 주소 넣기는 browser_* 도구의 검사를 거치게 막는다
  ...['bounds', 'back', 'forward', 'reload', 'select-tab', 'new-tab', 'stop', 'zoom', 'find', 'stop-find', 'hold', 'freeze', 'library', 'suggest', 'close-tab'].map((n) => ['browser:' + n, true] as [string, Rule]),
  ['guard:ack', true]
])

/** 화면이 스스로 부르는 것이라 막아도 알리지 않는다. 풀리면 화면이 다시 부른다 */
const QUIET = new Set(['show:open', 'pin:open', 'remote:links'])
/** 짧은 안내와 오류 글 (렌더러는 wire로 옮긴다) */
export const BLOCKED_TEXT = 'AI가 화면을 조작하는 중이라 막았어요. 잠시 뒤 다시 눌러 주세요'

export const SELF_GRACE_MS = 1500
export const OTHER_GRACE_MS = 700
const ACK_MS = 1500

export interface GuardDeps {
  /** 화면에 보낸다. 창이 없으면 false */
  send(channel: string, ...a: unknown[]): boolean
  now?(): number
  ackMs?: number
  selfGraceMs?: number
  otherGraceMs?: number
}
/** drawn: 가린 화면이 실제로 그려졌다. 아니면(가려진 창) 옛 그림이 남아 있을 수 있어 스크린샷을 빼야 한다 */
export type LockResult = { ok: boolean; drawn: boolean }

export class SelfGuard {
  private running = 0
  private until = 0
  private selfRunning = 0
  private selfUntil = 0
  private timer: NodeJS.Timeout | undefined
  private locked = false
  private refused = false
  private seq = 0
  private acks = new Map<number, (drawn: boolean | null) => void>()
  /** 마에로를 조작 중이거나 막 조작한 대화 → 끝나는 때 (도는 중이면 Infinity) */
  private callers = new Map<string, { n: number; until: number }>()

  constructor(private d: GuardDeps) {}

  private now(): number {
    return this.d.now?.() ?? performance.now() // 맥의 시각이 맞춰지며 앞으로 뛰어도 유예가 짧아지지 않는다
  }
  /** 보호된 일을 막는 중인가 */
  get on(): boolean {
    return this.running > 0 || this.now() < this.until
  }
  /** 마에로 자신을 조작하는 중이거나 막 조작한 대화들. 이때 화면에서 보낸 글은 이 대화들이 쓴 것으로 본다 */
  typing(): string[] {
    const t = this.now()
    return [...this.callers].filter(([, c]) => c.n > 0 || t < c.until).map(([id]) => id)
  }

  /** 마지막으로 마에로를 조작한 대화 (AI가 써 둔 글을 사용자가 나중에 보냈을 때 쓴다) */
  lastTyping: string[] = []

  /** 도구 하나를 막는 동안 돌린다. self면 화면을 잠근 뒤 돌리고, 잠그지 못하면 null */
  async run<T>(caller: string, self: boolean, fn: (l: LockResult) => Promise<T>): Promise<T | null> {
    this.running++
    const c = this.callers.get(caller) ?? { n: 0, until: 0 }
    if (self) {
      this.selfRunning++
      c.n++
      this.callers.set(caller, c)
      this.lastTyping = [caller]
    }
    try {
      let l: LockResult = { ok: true, drawn: true }
      if (self) {
        this.locked = true
        l = await this.ask('guard:lock')
        if (!l.ok) return null
      }
      return await fn(l)
    } finally {
      // 화면이 밀린 클릭과 키를 다 처리한 다음부터 잰다. 답이 없어도 유예는 그때부터 센다
      await this.ask('guard:settle')
      const t = this.now()
      if (self) {
        this.selfRunning--
        this.selfUntil = t + (this.d.selfGraceMs ?? SELF_GRACE_MS)
        this.until = Math.max(this.until, this.selfUntil)
        c.n--
        c.until = this.selfUntil
      }
      this.until = Math.max(this.until, t + (this.d.otherGraceMs ?? OTHER_GRACE_MS))
      this.running--
      this.tick()
    }
  }

  /** 끝났으면 화면을 풀고, 막은 것이 있으면 다시 부르라고 알린다 */
  private tick(): void {
    clearTimeout(this.timer)
    const t = this.now()
    if (this.locked && !this.selfRunning && t >= this.selfUntil) {
      this.locked = false
      this.d.send('guard:unlock')
    }
    if (!this.on && this.refused) {
      this.refused = false
      this.d.send('guard:free')
    }
    for (const [id, c] of this.callers) if (!c.n && t >= c.until) this.callers.delete(id)
    // 화면 풀기는 다른 도구가 도는 중에도 기다린다. 타이머는 시각보다 조금 일찍 울릴 수 있어, 남은 것이 있으면 언제나 다시 건다
    const next = this.locked && !this.selfRunning ? this.selfUntil : !this.running && this.on ? this.until : null
    if (next === null) return
    this.timer = setTimeout(() => this.tick(), Math.max(10, next - t))
    this.timer.unref?.()
  }

  private ask(ch: string): Promise<LockResult> {
    const id = ++this.seq
    return new Promise((res) => {
      const done = (drawn: boolean | null) => {
        clearTimeout(timer)
        this.acks.delete(id)
        res({ ok: drawn !== null, drawn: drawn === true })
      }
      const timer = setTimeout(() => done(null), this.d.ackMs ?? ACK_MS)
      this.acks.set(id, done)
      if (!this.d.send(ch, id)) done(null)
    })
  }
  ack(id: unknown, drawn: unknown): void {
    this.acks.get(id as number)?.(drawn === true)
  }

  /** 이 IPC를 지금 받아도 되는가. 막으면 화면에 짧게 알린다 */
  allows(channel: string, args: Args): boolean {
    if (!this.on) return true
    const rule = Object.hasOwn(FREE, channel) ? FREE[channel] : undefined
    if (rule === true || (rule && rule(args))) return true
    this.refuse(channel)
    return false
  }
  /** IPC가 아닌 보호된 일(종료·새로고침·개발자 도구·네이티브 창의 답). 막는 중이면 알리고 true */
  blocks(what: string): boolean {
    if (!this.on) return false
    this.refuse(what)
    return true
  }
  private refuse(what: string): void {
    this.refused = true
    this.d.send('guard:refused', what, QUIET.has(what) ? '' : BLOCKED_TEXT)
    this.tick()
  }
}

type Fn = (e: never, ...a: unknown[]) => unknown
interface Ipc {
  handle(ch: string, fn: Fn): void
  on(ch: string, fn: Fn): unknown
}
/** ipcMain을 감싼다: 이것으로 등록한 채널은 모두 막는지부터 본다 */
export function guardIpc<T extends object>(ipc: T, guard: SelfGuard): Pick<T, 'handle' & keyof T> & Pick<T, 'on' & keyof T> {
  const raw = ipc as unknown as Ipc
  const g: Ipc = {
    handle: (ch, fn) =>
      raw.handle(ch, (e, ...a) => {
        if (!guard.allows(ch, a)) throw new Error(BLOCKED_TEXT)
        return fn(e, ...a)
      }),
    on: (ch, fn) => raw.on(ch, (e, ...a) => (guard.allows(ch, a) ? fn(e, ...a) : undefined))
  }
  return g as never
}

type Shown = (...a: never[]) => Promise<unknown>
/** 네이티브 창(폴더 고르기·확인)의 답을 돌아온 순간에 다시 본다: 막는 중이면 AI가 눌렀을 수 있어 취소로 본다 */
export function guardDialog<T extends Record<'showOpenDialog' | 'showSaveDialog' | 'showMessageBox', Shown>>(dialog: T, guard: SelfGuard): Pick<T, 'showOpenDialog' | 'showSaveDialog' | 'showMessageBox'> {
  const wrap = (k: 'showOpenDialog' | 'showSaveDialog' | 'showMessageBox', none: (a: unknown[]) => unknown) =>
    (async (...a: unknown[]) => {
      const r = await (dialog[k] as (...a: unknown[]) => Promise<unknown>).apply(dialog, a)
      return guard.blocks('dialog') ? none(a) : r
    }) as never
  return {
    showOpenDialog: wrap('showOpenDialog', () => ({ canceled: true, filePaths: [] })),
    showSaveDialog: wrap('showSaveDialog', () => ({ canceled: true, filePath: '' })),
    showMessageBox: wrap('showMessageBox', (a) => ({ response: (a[a.length - 1] as { cancelId?: number })?.cancelId ?? 0, checkboxChecked: false }))
  }
}

/** 마에로 화면을 읽은 글에서 비밀값·연결 링크·짝 코드·토큰을 가린다. 화면에서도 숨기지만(aiControl.ts) 늦게 그려진 것까지 막는다 */
export function maskSelf(text: string): string {
  return redactSecrets(text)
    .replace(/maero-mac:\/\/pair#[^\s"'<>\\]+/gi, '[연결 링크 가림]')
    .replace(/#([tp])=[^\s"'<>\\&]+/g, '#$1=[가림]')
    .replace(/(?<![A-Za-z0-9-])[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){2}(?![A-Za-z0-9-])/g, '[짝 코드 가림]')
    .replace(/\b[a-z]\d\.[0-9a-f]{16}\.[0-9a-f]{64}\b/g, '[토큰 가림]')
}
