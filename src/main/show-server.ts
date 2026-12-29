import { createHash } from 'node:crypto'
import { chmodSync, closeSync, constants as C, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, unlinkSync, watch, writeSync, type FSWatcher } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DATA_DIR } from './paths'
import { registerHint, type SecretStore } from './secrets'
import { SHOW_MAX_BYTES, SHOW_TTL_MS, clipText, isInternalSecret, showOk, showText, type ShowHub, type ShowRequest } from './show-card'

/**
 * 카드 요청을 받는 곳: 브리지 도구(show_phone_pairing·show_secret)와 에이전트 셸의 실행 파일(bin/maero-show).
 *
 * 실행 파일은 로컬 유닉스 소켓(run/show-card.sock, 0600)으로 JSON 한 줄을 보내고 상태 한 줄을 받는다. 명령은 에이전트의 셸에서 돌고 마에로는 출력만 받는다.
 * Codex의 샌드박스는 셸의 소켓 접속을 막는다. 그때는 임시 폴더의 이름 있는 파이프(FIFO)로 같은 글을 주고받는다: 내용은 커널 버퍼만 지나고 디스크에 남지 않는다.
 */
export const SHOW_SOCKET = join(DATA_DIR, 'run', 'show-card.sock')
/** bin/maero-show와 같은 규칙 */
export const showPipeDir = (home = DATA_DIR, tmp = tmpdir()): string => join(tmp, `maero-show-${createHash('sha1').update(home).digest('hex').slice(0, 8)}`)

/** base64로 싼 출력 둘과 제목·명령 */
const MAX_LINE = Math.ceil((SHOW_MAX_BYTES + 8) / 3) * 8 + 16 * 1024
/** 셸 명령의 제한 시간(보통 2분)보다 먼저 돌려준다. 카드는 그대로 떠 있다 */
export const SHELL_WAIT_MS = 90_000

export interface ShowReply {
  ok: boolean
  text: string
}

export interface ShowSources {
  hub: ShowHub
  store: SecretStore
  /** 짝 코드 (remote/service.ts pairCard). 지금 할 수 없으면 이유 */
  pair(): Pick<ShowRequest, 'via' | 'load' | 'end'> | { blocked: string }
}

const no = (text: string): ShowReply => ({ ok: false, text: `거부됨: ${text}` })

export class ShowCards {
  constructor(private s: ShowSources) {}

  private async show(r: ShowRequest, ms: number, stop?: Promise<unknown>): Promise<ShowReply> {
    const c = this.s.hub.request(r)
    const state = 'id' in c ? await this.s.hub.wait(c.id, ms, stop) : c.state
    return { ok: showOk(state), text: showText(state) }
  }

  pair(o: { chatId?: string; ms?: number; stop?: Promise<unknown> } = {}): Promise<ShowReply> | ShowReply {
    const p = this.s.pair()
    if ('blocked' in p) return no(p.blocked)
    return this.show({ kind: 'pair', chatId: o.chatId, ...p }, o.ms ?? 2 * SHOW_TTL_MS + 5000, o.stop)
  }

  secret(name: unknown, o: { chatId?: string; ms?: number; stop?: Promise<unknown> } = {}): Promise<ShowReply> | ShowReply {
    if (typeof name !== 'string' || !/^[A-Z0-9_]{1,100}$/.test(name)) return no('변수명은 영문 대문자, 숫자, 밑줄로 적으세요')
    if (isInternalSecret(name)) return no('마에로가 스스로 쓰는 키는 보여 주지 않습니다')
    if (!this.s.store.allowed(name)) return no(`키체인에 등록된 이름이 아닙니다. ${registerHint(name)}`)
    return this.show({ kind: 'secret', source: name, chatId: o.chatId, load: async () => ({ expiresAt: 0, text: clipText(Buffer.from(await this.s.store.read(name))) }) }, o.ms ?? SHOW_TTL_MS + 5000, o.stop)
  }

  /** 셸에서 온 요청 한 줄 */
  async line(raw: string): Promise<ShowReply> {
    let m: Record<string, unknown>
    try {
      m = JSON.parse(raw)
    } catch {
      return no('요청 형식이 맞지 않습니다')
    }
    if (m?.op === 'pair') return this.pair({ ms: SHELL_WAIT_MS })
    if (m?.op === 'secret') return this.secret(m.name, { ms: SHELL_WAIT_MS })
    if (m?.op !== 'output' || typeof m.title !== 'string' || typeof m.out !== 'string' || typeof m.err !== 'string') return no('요청 형식이 맞지 않습니다')
    const text = clipText(Buffer.from(m.out, 'base64'), m.outCut === true)
    const err = clipText(Buffer.from(m.err, 'base64'), m.errCut === true)
    if (!text.body && !err.body) return { ok: false, text: '보여 줄 출력이 없어 카드를 띄우지 않았습니다.' }
    const value = { expiresAt: 0, text, ...(err.body ? { err } : {}) }
    return this.show(
      { kind: 'output', title: m.title, source: typeof m.cmd === 'string' ? m.cmd : '', exit: Number.isInteger(m.exit) ? (m.exit as number) : 0, load: async () => value },
      SHELL_WAIT_MS
    )
  }
}

const FAIL: ShowReply = { ok: false, text: '실패: 카드를 띄우지 못했습니다.' }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const again = (e: unknown) => (e as NodeJS.ErrnoException).code === 'EAGAIN'
const drop = (p: string) => {
  try {
    unlinkSync(p)
  } catch {
    /* 이미 없다 */
  }
}

export class ShowServer {
  private server: Server | null = null
  private watcher: FSWatcher | null = null
  private timer: NodeJS.Timeout | null = null
  private ino = 0
  private busy = new Set<string>()

  constructor(private cards: ShowCards, private socketPath = SHOW_SOCKET, private pipeDir = showPipeDir()) {}

  async start(): Promise<void> {
    this.pipes()
    this.timer = setInterval(() => this.pipes(), 60_000)
    this.timer.unref()
    if (existsSync(this.socketPath)) unlinkSync(this.socketPath)
    this.server = createServer((s) => this.serve(s))
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject)
      this.server!.listen(this.socketPath, () => {
        chmodSync(this.socketPath, 0o600)
        resolve()
      })
    })
  }

  stop(): void {
    this.server?.close()
    this.server = null
    this.watcher?.close()
    this.watcher = null
    if (this.timer) clearInterval(this.timer)
    drop(this.socketPath)
  }

  private serve(sock: Socket): void {
    const parts: Buffer[] = []
    let size = 0
    let got = false
    sock.on('error', () => {})
    sock.setTimeout(SHELL_WAIT_MS + 60_000, () => sock.destroy())
    sock.on('data', (b: Buffer) => {
      if (got) return
      size += b.length
      if (size > MAX_LINE) return sock.destroy()
      parts.push(b)
      if (b[b.length - 1] !== 10) return
      got = true
      const line = Buffer.concat(parts).toString('utf8')
      parts.length = 0
      void this.cards.line(line).catch(() => FAIL).then((r) => !sock.destroyed && sock.end(JSON.stringify(r) + '\n'))
    })
  }

  /** 파이프 폴더를 만들고 지켜본다. 맥이 임시 폴더를 비웠으면 다시 만든다 */
  private pipes(): void {
    try {
      mkdirSync(this.pipeDir, { recursive: true, mode: 0o700 })
      const st = lstatSync(this.pipeDir)
      // 다른 사용자가 먼저 만들어 둔 폴더나 링크는 쓰지 않는다
      if (!st.isDirectory() || st.uid !== process.getuid?.()) return
      chmodSync(this.pipeDir, 0o700)
      if (st.ino !== this.ino) {
        this.ino = st.ino
        this.watcher?.close()
        this.watcher = watch(this.pipeDir, () => this.scan())
        this.watcher.on('error', () => {})
        this.watcher.unref()
      }
      this.scan()
    } catch {
      /* 소켓은 그대로 된다 */
    }
  }

  private scan(): void {
    let names: string[] = []
    try {
      names = readdirSync(this.pipeDir)
    } catch {
      return
    }
    for (const n of names) {
      const id = /^([0-9a-f]{24})\.in$/.exec(n)?.[1]
      if (!id || this.busy.has(id)) continue
      this.busy.add(id)
      void this.pipe(join(this.pipeDir, id)).finally(() => this.busy.delete(id))
    }
  }

  private openPipe(path: string, flags: number): number | null {
    try {
      const fd = openSync(path, flags | C.O_NONBLOCK | C.O_NOFOLLOW)
      const st = fstatSync(fd)
      if (st.isFIFO() && st.uid === process.getuid?.()) return fd
      closeSync(fd)
    } catch {
      /* 부른 쪽이 이미 끝났다 */
    }
    return null
  }

  private async pipe(base: string): Promise<void> {
    const fd = this.openPipe(`${base}.in`, C.O_RDONLY)
    drop(`${base}.in`)
    if (fd === null) return
    const parts: Buffer[] = []
    let size = 0
    let line: string | null = null
    const buf = Buffer.alloc(64 * 1024)
    try {
      for (const until = Date.now() + 10_000; line === null && Date.now() < until; ) {
        let n = 0
        try {
          n = readSync(fd, buf)
        } catch (e) {
          if (!again(e)) return
        }
        if (!n) {
          await sleep(10)
          continue
        }
        size += n
        if (size > MAX_LINE) return
        parts.push(Buffer.from(buf.subarray(0, n)))
        if (buf[n - 1] === 10) line = Buffer.concat(parts).toString('utf8')
      }
    } finally {
      buf.fill(0)
      for (const p of parts) p.fill(0)
      closeSync(fd)
    }
    if (line === null) return
    const r = await this.cards.line(line).catch(() => FAIL)
    const out = this.openPipe(`${base}.out`, C.O_WRONLY)
    drop(`${base}.out`)
    if (out === null) return
    try {
      writeSync(out, JSON.stringify(r) + '\n')
    } catch {
      /* 부른 쪽이 이미 끝났다 */
    } finally {
      closeSync(out)
    }
  }
}
