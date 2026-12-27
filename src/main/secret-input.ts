import { spawn } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, unlinkSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { SECRETS_SERVICE } from '@shared/identity'
import { DATA_DIR } from './paths'

/** 더 쓸 수 없는 요청(처리됨·만료·토큰 틀림). 폰은 글이 아니라 code를 보고 카드를 닫는다 */
export class SecretGone extends Error {
  readonly code = 'gone'
}

/**
 * 이미 등록된 비밀값을 폰에서 바꾸는 입력 요청. 이 앱에는 아직 요청을 시작하는 화면이 없고, 맥의 다른 프로그램이 소켓으로 요청할 때만 쓰인다.
 *
 * - 요청은 맥에서만 시작된다: 맥의 프로그램이 로컬 유닉스 소켓(run/secret-input.sock, 600)에 붙어 요청하고,
 *   연결이 살아 있는 동안만 폰 카드가 유효하다. 폰 RPC는 기존 요청에 답(저장·취소)만 할 수 있고 새 요청을 만들 수 없다.
 * - 요청마다 1회용 토큰(만료 5분). 저장·취소에 한 번 쓰면 끝나고, 맥 팝업이 먼저 입력되면(claim) 폰 카드는 닫힌다.
 * - 폰이 보낸 값은 키체인 쓰기에만 쓴다: `security -i`의 stdin으로 hex를 넘겨 프로세스 목록에 보이지 않게 한다.
 *   로그·이벤트·푸시·오류 메시지에는 변수명·결과·글자 수만 싣는다.
 */

export const SECRET_TTL_MS = 5 * 60_000
/** 값 상한 (UTF-8 바이트). security -i 한 줄 버퍼(약 4KB)에 hex로 들어가는 크기 */
export const MAX_SECRET_BYTES = 1024
export const MAX_SECRET_PENDING = 3
const MAX_DESC = 120
export const SECRET_NAME_RE = /^[A-Z0-9_]{1,64}$/
export const SECRET_SOCKET = join(DATA_DIR, 'run', 'secret-input.sock')

/** 폰에 보내는 요청 (token은 이 요청 하나에만 쓰는 1회용) */
export interface SecretRequestInfo {
  id: string
  token: string
  name: string
  desc: string
  expiresAt: number
}

/** 맥 쪽(소켓 연결)에 알리는 결과 */
export type SecretOutcome = { ev: 'saved'; len: number } | { ev: 'cancelled'; by: 'phone' } | { ev: 'expired' } | { ev: 'error'; reason: string }

export interface SecretHubDeps {
  now?: () => number
  /** 키체인에 저장한다. 실패 메시지에 값이 들어가면 안 된다 */
  store(name: string, value: string): Promise<void>
  /** 폰에 이벤트를 보낸다 (secret:request / secret:resolved) */
  emit(channel: 'secret:request' | 'secret:resolved', args: unknown[]): void
  /** 폰 푸시 (문구는 서비스 워커가 headline()을 읽어 만든다) */
  push?(): void
  /** 원격 접속이 켜져 있고 폰이 붙어 있거나 푸시 구독이 있는가 */
  phoneReady(): boolean
  /** 키체인에 등록된 이름인가 */
  allowed(name: string): boolean
  log?(rec: Record<string, unknown>): void
  newId?(): string
  newToken?(): string
}

interface Entry {
  info: SecretRequestInfo
  notify(o: SecretOutcome): void
  timer?: NodeJS.Timeout
  /** 맥·폰 중 한쪽이 가져갔다 (다른 쪽 입력은 무시) */
  taken: boolean
}

function cleanDesc(v: unknown): string {
  const s = String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return s.length > MAX_DESC ? s.slice(0, MAX_DESC - 1) + '…' : s
}

function sameToken(a: string, b: unknown): boolean {
  if (typeof b !== 'string' || b.length !== a.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

export function secretByteLength(v: string): number {
  return Buffer.byteLength(v, 'utf8')
}

export class SecretInputHub {
  private entries = new Map<string, Entry>()
  private now: () => number

  constructor(private d: SecretHubDeps) {
    this.now = d.now ?? Date.now
  }

  private log(rec: Record<string, unknown>): void {
    try {
      this.d.log?.({ ts: new Date(this.now()).toISOString(), ...rec })
    } catch {
      /* 기록 실패가 입력 흐름을 막지 않는다 */
    }
  }

  /** 맥(소켓)에서 온 요청을 연다. 폰에 띄울 수 없으면 이유를 돌려주고, 호출 쪽은 맥 팝업만 쓴다 */
  open(name: unknown, desc: unknown, notify: (o: SecretOutcome) => void): { ok: true; id: string; expiresAt: number } | { ok: false; reason: string } {
    const n = typeof name === 'string' ? name : ''
    if (!SECRET_NAME_RE.test(n)) return { ok: false, reason: 'bad-name' }
    if (!this.d.allowed(n)) {
      this.log({ event: 'request-rejected', name: n, why: 'not-registered' })
      return { ok: false, reason: 'not-registered' }
    }
    if (!this.d.phoneReady()) return { ok: false, reason: 'no-phone' }
    if (this.entries.size >= MAX_SECRET_PENDING) return { ok: false, reason: 'busy' }
    const id = this.d.newId?.() ?? `sx_${randomBytes(9).toString('base64url')}`
    const token = this.d.newToken?.() ?? randomBytes(32).toString('base64url')
    const info: SecretRequestInfo = { id, token, name: n, desc: cleanDesc(desc) || n, expiresAt: this.now() + SECRET_TTL_MS }
    const e: Entry = { info, notify, taken: false }
    e.timer = setTimeout(() => this.finish(id, 'expired', { ev: 'expired' }), SECRET_TTL_MS)
    e.timer.unref?.()
    this.entries.set(id, e)
    this.log({ event: 'request', id, name: n })
    this.d.emit('secret:request', [{ ...info }])
    try {
      this.d.push?.()
    } catch {
      /* 푸시 실패는 카드에 영향을 주지 않는다 */
    }
    return { ok: true, id, expiresAt: info.expiresAt }
  }

  /** 폰이 앱을 열 때 대기 중인 요청을 읽는다 */
  pending(): SecretRequestInfo[] {
    return [...this.entries.values()].filter((e) => !e.taken && this.now() <= e.info.expiresAt).map((e) => ({ ...e.info }))
  }

  /** 잠금화면 문구용 ("NAME · 설명"). 대기 요청이 없으면 null */
  headline(): string | null {
    const e = this.pending()[0]
    return e ? `${e.name} · ${e.desc}` : null
  }

  private check(id: unknown, token: unknown): Entry {
    const e = typeof id === 'string' ? this.entries.get(id) : undefined
    if (!e || e.taken) throw new SecretGone('이미 처리됐거나 없는 요청이에요')
    if (this.now() > e.info.expiresAt) {
      this.finish(e.info.id, 'expired', { ev: 'expired' })
      throw new SecretGone('요청이 만료됐어요 (5분)')
    }
    if (!sameToken(e.info.token, token)) {
      this.log({ event: 'bad-token', id: e.info.id, name: e.info.name })
      throw new SecretGone('요청 토큰이 맞지 않아요')
    }
    return e
  }

  /** 폰에서 값을 저장한다. 성공하면 글자 수만 돌려준다. 오류 메시지에 값은 들어가지 않는다 */
  async submit(id: unknown, token: unknown, value: unknown): Promise<{ ok: true; len: number }> {
    const e = this.check(id, token)
    if (typeof value !== 'string' || !value) throw new Error('빈 값은 저장하지 않아요')
    const len = [...value].length
    if (secretByteLength(value) > MAX_SECRET_BYTES) {
      this.log({ event: 'too-long', id: e.info.id, name: e.info.name, len })
      throw new Error(`값이 너무 길어요 (최대 ${MAX_SECRET_BYTES}바이트)`)
    }
    // 토큰은 여기서 다 썼다: 저장이 끝나기 전에 맥 팝업이 입력돼도 폰이 이긴다
    e.taken = true
    const { name } = e.info
    try {
      await this.d.store(name, value)
    } catch {
      this.finish(e.info.id, 'error', { ev: 'error', reason: 'keychain' }, { channel: 'phone', len })
      throw new Error('키체인에 저장하지 못했어요')
    }
    value = ''
    this.finish(e.info.id, 'saved', { ev: 'saved', len }, { channel: 'phone', len })
    return { ok: true, len }
  }

  /** 폰의 취소: 요청 전체를 닫는다 (맥 팝업도 닫힌다) */
  cancel(id: unknown, token: unknown): { ok: true } {
    const e = this.check(id, token)
    e.taken = true
    this.finish(e.info.id, 'cancelled', { ev: 'cancelled', by: 'phone' }, { channel: 'phone' })
    return { ok: true }
  }

  /** 맥 팝업이 먼저 입력됐다: 폰보다 먼저면 true (맥이 저장한다), 폰이 이미 가져갔으면 false */
  claim(id: string): boolean {
    const e = this.entries.get(id)
    if (!e || e.taken) return false
    e.taken = true
    this.finish(id, 'mac', null, { channel: 'mac' })
    return true
  }

  /** 맥 팝업 취소·연결 끊김: 폰 카드를 닫는다 */
  abort(id: string, why: 'mac-cancel' | 'disconnect'): void {
    const e = this.entries.get(id)
    if (!e || e.taken) {
      this.entries.delete(id)
      return
    }
    e.taken = true
    this.finish(id, why, null)
  }

  private finish(id: string, result: string, out: SecretOutcome | null, extra: Record<string, unknown> = {}): void {
    const e = this.entries.get(id)
    if (!e) return
    this.entries.delete(id)
    if (e.timer) clearTimeout(e.timer)
    this.log({ event: 'result', id, name: e.info.name, result, ...extra })
    this.d.emit('secret:resolved', [id, result])
    if (out) {
      try {
        e.notify(out)
      } catch {
        /* 맥 쪽이 이미 끊겼다 */
      }
    }
  }
}

/**
 * 맥 쪽 요청 소켓. 한 줄 JSON 프로토콜:
 *   클라이언트 → {"op":"open","name":"X","desc":"..."} · {"op":"claim"} · {"op":"cancel"}
 *   서버 → {"ev":"open","ok":true,"expiresAt":n} | {"ev":"open","ok":false,"reason":"..."} · {"ev":"claim","ok":bool} · SecretOutcome
 * 값은 이 소켓으로 오가지 않는다 (맥 팝업 값은 클라이언트가 직접 키체인에 쓴다).
 */
export class SecretInputServer {
  private server: Server | null = null

  constructor(private hub: SecretInputHub, readonly socketPath = SECRET_SOCKET) {}

  start(): Promise<void> {
    if (existsSync(this.socketPath)) unlinkSync(this.socketPath)
    this.server = createServer((s) => this.serve(s))
    return new Promise((resolve, reject) => {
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
    try {
      if (existsSync(this.socketPath)) unlinkSync(this.socketPath)
    } catch {
      /* 이미 없다 */
    }
  }

  private serve(sock: Socket): void {
    let id: string | null = null
    let done = false
    const write = (o: object) => {
      if (!sock.destroyed) sock.write(JSON.stringify(o) + '\n')
    }
    const rl = createInterface({ input: sock, crlfDelay: Infinity })
    rl.on('line', (line) => {
      if (line.length > 2000) return sock.destroy()
      let m: Record<string, unknown>
      try {
        m = JSON.parse(line)
      } catch {
        return sock.destroy()
      }
      if (m.op === 'open' && !id && !done) {
        const r = this.hub.open(m.name, m.desc, (o) => {
          done = true
          write(o)
          sock.end()
        })
        if (r.ok) {
          id = r.id
          write({ ev: 'open', ok: true, expiresAt: r.expiresAt })
        } else {
          done = true
          write({ ev: 'open', ok: false, reason: r.reason })
          sock.end()
        }
      } else if (m.op === 'claim' && id && !done) {
        const ok = this.hub.claim(id)
        done = ok
        write({ ev: 'claim', ok })
        if (ok) sock.end()
      } else if (m.op === 'cancel' && id && !done) {
        done = true
        this.hub.abort(id, 'mac-cancel')
        sock.end()
      }
    })
    sock.on('close', () => {
      if (id && !done) this.hub.abort(id, 'disconnect')
    })
    sock.on('error', () => {})
    sock.setTimeout(SECRET_TTL_MS + 60_000, () => sock.destroy())
  }
}

/**
 * 키체인 쓰기 (서비스 SECRETS_SERVICE, 계정=이름). 값은 인자로 넘기지 않고 `security -i`의 stdin에 hex(-X)로 준다.
 * stderr·종료 코드만 보고, 오류 메시지에 값을 싣지 않는다.
 */
export function keychainWrite(name: string, value: string, bin = 'security'): Promise<void> {
  if (!SECRET_NAME_RE.test(name)) return Promise.reject(new Error('bad name'))
  const buf = Buffer.from(value, 'utf8')
  if (!buf.length || buf.length > MAX_SECRET_BYTES) {
    buf.fill(0)
    return Promise.reject(new Error('bad length'))
  }
  const line = Buffer.from(`add-generic-password -U -s ${SECRETS_SERVICE} -a ${name} -X ${buf.toString('hex')}\n`, 'utf8')
  buf.fill(0)
  return new Promise((resolve, reject) => {
    const p = spawn(bin, ['-i'], { stdio: ['pipe', 'ignore', 'pipe'] })
    let err = 0
    p.stderr.on('data', (d: Buffer) => (err += d.length))
    p.on('error', () => reject(new Error('security 실행 실패')))
    p.on('close', (code) => {
      line.fill(0)
      // security -i는 명령이 실패해도 0으로 끝날 수 있어 stderr 출력도 실패로 본다
      if (code === 0 && err === 0) resolve()
      else reject(new Error('키체인 저장 실패'))
    })
    p.stdin.on('error', () => {})
    p.stdin.end(line)
  })
}
