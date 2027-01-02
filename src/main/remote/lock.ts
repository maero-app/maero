// 폰 앱 잠금(Face ID): 잠긴 기기의 연결에는 맥 서버가 아무 내용도 보내지 않는다. 화면만 가리는 것이 아니다.
// - 잠겨 있어도 되는 것은 LOCK_OPEN뿐이다: 승인 카드 보기와 거부·이번만 허용, 비밀값 요청 보기와 취소. 채팅·세션·화면·저장소·이미지는 모두 막는다.
// - 위험한 승인(결제·전송·삭제·게시·시스템 설정·비밀값)을 허용하거나 권한 무시를 켜거나 절대 규칙을 저장하거나 Claude 계정을 바꿀 때는 풀려 있어도 매번 Face ID로 확인한다 (op 'approve', 요청 하나에 묶인 1회용 증명).
// - 잠금은 기기마다 따로다. 짝 맺은 기기는 기기 id, 공용 토큰으로 붙은 폰은 모두 'shared' 하나로 본다 (다른 브라우저로 바꿔 피해 가지 못하게).
// - 풀림은 임의 키 하나로, 폰에는 스크립트가 못 읽는 쿠키로만 있고 맥에서는 메모리에만 있다. 앱을 쓰는 동안 이어지고, 나간 뒤 간격(바로·5분·1시간)이 지나면 사라진다.
// - 파일에는 공개키와 간격만 둔다 (데이터 폴더의 remote-lock.json, 0600). 파일이 깨졌으면 모두 잠근 것으로 보고 PC에서만 풀 수 있다.
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import type { ChatInfo, PermissionRequest } from '@shared/types'
import type { PushPending } from './push'
import { writeSealed } from '../sealed'
import { b64u, verifyAssertion, verifyRegistration, type LockCredential } from './webauthn'

/** 앱을 나간 뒤 다시 잠글 때까지: 바로·5분·1시간 */
export const LOCK_GAPS = [0, 5 * 60_000, 60 * 60_000] as const
export const DEFAULT_LOCK_GAP = 5 * 60_000
/** 연결이 끊긴 것만으로는 바로 잠그지 않는다 (지하철에서 잠깐 끊김). 나갔다는 신호가 오면 간격대로 */
export const LOCK_DROP_MS = 30_000
/** 위험 승인 증명을 쓸 수 있는 시간 */
const PROOF_TTL_MS = 60_000
const CHALLENGE_TTL_MS = 2 * 60_000
const MAX_PENDING = 50
export const SHARED_KEY = 'shared'
export const LOCKED_MESSAGE = '잠겨 있어요. Face ID로 열어 주세요'

/** 폰이 이 코드를 받으면 Face ID로 확인한 뒤 증명을 붙여 다시 보낸다 */
export const PROOF_MESSAGE = 'Face ID로 확인해야 허용할 수 있어요'

export type LockOp = 'enable' | 'unlock' | 'disable' | 'approve'
const OPS: LockOp[] = ['enable', 'unlock', 'disable', 'approve']

export class LockError extends Error {
  constructor(public code: 'locked' | 'proof', message = code === 'locked' ? LOCKED_MESSAGE : PROOF_MESSAGE) {
    super(message)
  }
}

export interface LockState {
  on: boolean
  open: boolean
  /** 앱을 나간 뒤 다시 잠글 때까지(ms): 0·5분·1시간 */
  gap: number
  /** 지금 주소에서 Face ID를 쓸 수 있는가 */
  can: boolean
  /** 등록한 주소 이름 (다른 주소로 들어왔을 때 안내용) */
  host?: string
  broken?: boolean
}

/** 폰이 지금 쓰는 주소 */
export interface LockSite {
  /** 요청의 출처 (https://이름[:포트]) */
  origin: string
  /** 호스트 이름 전체 = rpId */
  host: string
  secure: boolean
}

const canUse = (s: LockSite): boolean => s.secure && !!s.host && !isIP(s.host) && !s.host.includes(':') && s.host.includes('.')

export class PhoneLock {
  onChange?: () => void
  private creds = new Map<string, LockCredential>()
  private broken = false
  private gaps = new Map<string, number>()
  /** live: 이 풀림을 쓰고 있는(앱이 앞에 있는) 연결들. 비면 until까지만 유효하다 */
  private open = new Map<string, { key: string; live: Set<object>; until: number }>()
  private asked = new Map<string, { key: string; op: LockOp; ref: string; origin: string; rpId: string; until: number }>()
  private proofs = new Map<string, { key: string; ref: string; until: number }>()

  constructor(private file: string, private now = () => Date.now()) {
    if (!existsSync(file)) return
    try {
      const j = JSON.parse(readFileSync(file, 'utf8')) as { locks: Record<string, LockCredential & { gap?: number }> }
      for (const [k, c] of Object.entries(j.locks)) {
        if (![c.id, c.x, c.y, c.rpId].every((s) => typeof s === 'string' && s) || !Number.isInteger(c.count)) throw new Error('bad')
        this.creds.set(k, { id: c.id, x: c.x, y: c.y, count: c.count, rpId: c.rpId })
        // 간격이 없으면(예전 파일) 기본 5분
        if (LOCK_GAPS.includes(c.gap as 0)) this.gaps.set(k, c.gap!)
      }
    } catch {
      this.broken = true
    }
  }

  private save(): void {
    writeSealed(this.file, { version: 1, locks: Object.fromEntries([...this.creds].map(([k, c]) => [k, this.gaps.has(k) ? { ...c, gap: this.gaps.get(k) } : c])) }, true)
  }

  enabled(key: string): boolean {
    return this.broken || this.creds.has(key)
  }

  /** 잠긴 기기 수 (PC 화면용) */
  get size(): number {
    return this.broken ? Math.max(1, this.creds.size) : this.creds.size
  }

  gap(key: string): number {
    return this.gaps.get(key) ?? DEFAULT_LOCK_GAP
  }

  private valid(key: string, k: unknown): boolean {
    const o = typeof k === 'string' ? this.open.get(k) : undefined
    return !!o && o.key === key && (o.live.size > 0 || o.until > this.now())
  }

  /** 이 기기의 이 연결·요청에 내용을 보내면 안 되는가 */
  blocked(key: string, k: unknown): boolean {
    return this.enabled(key) && !this.valid(key, k)
  }

  state(key: string, k: unknown, site: LockSite): LockState {
    const host = this.creds.get(key)?.rpId
    return { on: this.enabled(key), open: this.valid(key, k), gap: this.gap(key), can: canUse(site), ...(host ? { host } : {}), ...(this.broken ? { broken: true } : {}) }
  }

  /** 앱이 앞에 있다: 풀림이 아직 유효하면 이 연결이 쓰는 동안 이어진다 */
  use(key: string, k: unknown, conn: object): void {
    if (this.valid(key, k)) this.open.get(k as string)!.live.add(conn)
  }

  /** 앱을 나갔다(또는 연결이 끊겼다): 이 연결을 빼고, 쓰는 연결이 없으면 간격 뒤에 잠근다 */
  leave(k: unknown, conn: object, dropped = false): void {
    const o = typeof k === 'string' ? this.open.get(k) : undefined
    if (!o) return
    const was = o.live.delete(conn)
    const gap = this.gap(o.key)
    if (!dropped && gap === 0) this.open.delete(k as string)
    else if (was && !o.live.size) o.until = this.now() + (dropped ? Math.max(gap, LOCK_DROP_MS) : gap)
  }

  /** 간격을 바꾼다. 부르는 쪽이 풀린 상태인지 먼저 본다 */
  setGap(key: string, gap: unknown): void {
    if (!LOCK_GAPS.includes(gap as 0) || !this.creds.has(key)) throw new Error('bad argument')
    this.commit(() => this.gaps.set(key, gap as number))
  }

  /** 1회용 도전값. 기기·동작·주소에 묶이고 2분 뒤 사라진다 */
  begin(key: string, op: unknown, site: LockSite, ref?: unknown): { challenge: string; rpId: string; user: string; cred?: string } {
    if (!OPS.includes(op as LockOp)) throw new Error('bad argument')
    if (op === 'approve' && (typeof ref !== 'string' || !ref || ref.length > 200)) throw new Error('bad argument')
    if (!canUse(site)) throw new Error('이 주소에서는 Face ID를 쓸 수 없어요')
    const cred = this.creds.get(key)
    if (op === 'enable' ? this.enabled(key) : !cred) throw new Error(this.broken ? '등록 정보가 깨졌어요. 맥의 설정 › 폰 연결에서 폰 잠금을 해제해 주세요' : op === 'enable' ? '이미 잠금이 켜져 있어요' : '잠금이 꺼져 있어요')
    if (cred && cred.rpId !== site.host) throw new Error(`Face ID를 등록한 주소(${cred.rpId})로 접속해 주세요`)
    for (const [c, a] of this.asked) if (a.until <= this.now()) this.asked.delete(c)
    while (this.asked.size >= MAX_PENDING) this.asked.delete(this.asked.keys().next().value as string)
    const challenge = b64u(randomBytes(32))
    this.asked.set(challenge, { key, op: op as LockOp, ref: op === 'approve' ? (ref as string) : '', origin: site.origin, rpId: site.host, until: this.now() + CHALLENGE_TTL_MS })
    // 같은 기기가 다시 등록하면 폰의 옛 항목을 덮게 사용자 id를 고정한다 (기기 id 자체는 싣지 않는다)
    const user = b64u(createHash('sha256').update('maero-lock\0' + key).digest().subarray(0, 16))
    return { challenge, rpId: site.host, user, ...(cred ? { cred: cred.id } : {}) }
  }

  /** 폰의 응답을 검증한다. 도전값은 결과와 상관없이 한 번만 쓰인다. 켜기·풀기면 풀림 키를, 위험 승인이면 그 요청 하나에만 쓰는 증명을 돌려준다 */
  finish(key: string, body: Record<string, unknown>, site: LockSite): { on: boolean; k?: string; proof?: string } {
    const ch = typeof body.challenge === 'string' ? body.challenge : ''
    const a = this.asked.get(ch)
    this.asked.delete(ch)
    if (!a || a.until <= this.now() || a.key !== key || a.op !== body.op || a.origin !== site.origin || a.rpId !== site.host) throw new Error('확인 시간이 지났어요. 다시 시도해 주세요')
    const e = { challenge: ch, origin: a.origin, rpId: a.rpId }
    if (a.op === 'enable') {
      if (this.enabled(key)) throw new Error('이미 잠금이 켜져 있어요')
      const cred = this.check(() => verifyRegistration({ id: body.id, client: body.client, attestation: body.attestation }, e))
      this.commit(() => this.creds.set(key, cred))
      return this.unlock(key)
    }
    const cred = this.creds.get(key)
    if (!cred) throw new Error('잠금이 꺼져 있어요')
    const count = this.check(() => verifyAssertion({ id: body.id, client: body.client, auth: body.auth, sig: body.sig }, e, cred))
    if (a.op === 'disable') {
      this.commit(() => this.forget(key))
      this.closeAll(key)
      return { on: false }
    }
    if (count !== cred.count) this.commit(() => this.creds.set(key, { ...cred, count }), true)
    if (a.op === 'approve') {
      for (const [p, o] of this.proofs) if (o.until <= this.now()) this.proofs.delete(p)
      const proof = b64u(randomBytes(32))
      this.proofs.set(proof, { key, ref: a.ref, until: this.now() + PROOF_TTL_MS })
      return { on: true, proof }
    }
    return this.unlock(key)
  }

  /** 증명을 쓴다. 맞든 틀리든 한 번이면 끝이다 */
  spend(key: string, ref: string, proof: unknown): boolean {
    const o = typeof proof === 'string' ? this.proofs.get(proof) : undefined
    if (typeof proof === 'string') this.proofs.delete(proof)
    return !!o && o.key === key && o.ref === ref && o.until > this.now()
  }

  private forget(key: string): void {
    this.creds.delete(key)
    this.gaps.delete(key)
  }

  private check<T>(fn: () => T): T {
    try {
      return fn()
    } catch {
      // 어느 검사에서 걸렸는지는 폰에 알리지 않는다
      throw new Error('Face ID 확인에 실패했어요. 다시 시도해 주세요')
    }
  }

  /** 저장에 실패하면 메모리도 되돌린다 */
  private commit(change: () => void, quiet = false): void {
    const before = new Map(this.creds)
    const gaps = new Map(this.gaps)
    change()
    try {
      this.save()
    } catch {
      this.creds = before
      this.gaps = gaps
      throw new Error('잠금 설정을 저장하지 못했어요')
    }
    // 확인 횟수만 바뀐 것은 다른 화면에 알릴 일이 아니다
    if (!quiet) this.onChange?.()
  }

  private unlock(key: string): { on: true; k: string } {
    for (const [k, o] of this.open) if (!o.live.size && o.until <= this.now()) this.open.delete(k)
    const k = b64u(randomBytes(32))
    // 폰의 연결이 lock.use로 이 키를 쓰기 시작할 때까지의 여유
    this.open.set(k, { key, live: new Set(), until: this.now() + LOCK_DROP_MS })
    return { on: true, k }
  }

  /** 지금 잠근다: 이 풀림 키를 버린다 */
  lock(k: unknown): void {
    if (typeof k === 'string') this.open.delete(k)
  }

  private closeAll(key: string): void {
    for (const [k, o] of this.open) if (o.key === key) this.open.delete(k)
  }

  /** 기기를 해지했을 때 */
  drop(key: string): void {
    this.closeAll(key)
    if (this.creds.has(key)) this.commit(() => this.forget(key))
  }

  /** PC에서 해제: 모든 폰의 잠금을 끈다. 깨진 파일도 새로 쓴다 */
  clear(): void {
    const was = this.broken
    this.broken = false
    try {
      this.commit(() => {
        this.creds.clear()
        this.gaps.clear()
      })
    } catch (e) {
      this.broken = was
      throw e
    }
    this.open.clear()
    this.asked.clear()
    this.proofs.clear()
  }
}

// ── 잠긴 연결에 받고 보내는 것 ──

/** 잠겨 있어도 받는 요청. 여기 없는 것은 모두 막는다 (새 RPC를 만들면 저절로 막힌다) */
const LOCK_OPEN = new Set(['perm.pending', 'perm.respond', 'secret.pending', 'secret.cancel', 'secret.submit', 'ui.metrics', 'app.boot'])
/** 잠겨 있어도 보내는 이벤트. 나머지는 풀릴 때 폰이 다시 읽는다 */
const LOCK_EVENTS = new Set(['perm:request', 'perm:resolved', 'secret:request', 'secret:resolved', 'lock:changed', 'app:restarting'])
/** CLI가 물은 것 가운데 되돌리기 어려운 명령 (폰 화면 RISKY와 같은 뜻). 카드를 띄울지는 정하지 않고, 폰에서 허용할 때 Face ID를 부를지만 정한다 */
const RISKY_CMD = /\brm\s+-\w*[rf]|--force|\bgit\s+push\b|\bsudo\b|\bmkfs|\bdd\s+if=|drop\s+(table|database)|reset\s+--hard|chmod\s+-R|chown\s+-R|\|\s*(ba|z)?sh\b|>\s*\/dev\/|\bkill(all)?\s+-9|\bshutdown\b|\breboot\b|\btruncate\b/i

/** 허용할 때 매번 Face ID가 필요한 승인인가: 에이전트가 부른 승인(결제·전송·삭제·게시 등)과 되돌리기 어려운 명령 */
export function needsProof(p: Pick<PermissionRequest, 'summary' | 'approval'>): boolean {
  return !!p.approval || RISKY_CMD.test(p.summary)
}

/** 증명이 묶이는 대상: 요청 하나와 답 하나 */
export const permRef = (id: string, decision: string): string => `perm:${id}:${decision}`
export const secretRef = (id: string): string => `secret:${id}`
export const showRef = (id: string): string => `show:${id}`
/** 권한 무시 켜기: 대화 하나 또는 기본 모드 */
export const bypassRef = (chatId: unknown): string => `mode:bypass:${chatId === null ? 'default' : String(chatId)}`
/** 절대 규칙 저장: 고칠 규칙·읽은 버전·저장할 글 전체에 묶는다 (다른 글에는 못 쓴다). 폰도 같은 방법으로 만든다 (rules-client.ts) */
export const rulesRef = (args: unknown[]): string => `rules:${createHash('sha256').update(JSON.stringify([args[0], args[1], args[2]])).digest('hex')}`
/** 메시지마다 규칙 켜기·끄기 */
export const everyRef = (on: unknown): string => `rules:every:${on === true}`

/** 앱 전체의 계정 바꾸기: AI와 고른 계정 이름에 묶는다 */
export const accountRef = (agent: unknown, name: unknown): string => `account:${String(agent)}:${String(name)}`

/** 명령을 멈추고 지금 계정 바꾸기: 대화 id에 묶는다 */
export const moveRef = (chatId: unknown): string => `move:${String(chatId)}`

/** 하던 대화의 AI 바꾸기: 대화 id와 고른 AI에 묶는다 */
export const providerRef = (chatId: unknown, agent: unknown): string => `provider:${String(chatId)}:${String(agent)}`

/** 맥의 마에로 다시 시작: 지금 켜져 있는 앱의 번호에 묶는다 */
export const restartRef = (boot: string): string => `restart:${boot}`

const WHO: Record<ChatInfo['role'], string> = { orchestrator: '오케스트레이터', worker: '작업자', chat: '대화' }

export class LockGate {
  constructor(private b: { chatList(): Pick<ChatInfo, 'id' | 'role'>[]; permPending(): PermissionRequest[]; restart?: { boot: string } }) {}

  /** 잠긴 연결의 요청 검사 */
  check(method: string): void {
    if (!LOCK_OPEN.has(method)) throw new LockError('locked')
  }

  /**
   * 잠금을 켠 기기의 승인·비밀값·승인 모드·절대 규칙·계정·AI 바꾸기·다시 시작 요청 검사 (풀려 있어도 부른다). 위험한 허용이면 증명을 쓰고, 증명 칸을 뺀 인자를 돌려준다.
   * 거부·취소는 증명 없이 바로 된다.
   */
  guard(method: string, args: unknown[], locked: boolean, spend: (ref: string, proof: unknown) => boolean): unknown[] {
    if (method === 'perm.respond') {
      const [id, d, proof] = args
      if (d === 'deny') return [id, d]
      const p = this.b.permPending().find((x) => x.id === id)
      // 이미 처리된 요청은 원래 경로가 알아서 무시한다
      if (p && needsProof(p) && !spend(permRef(p.id, String(d)), proof)) throw new LockError('proof')
      return [id, d]
    }
    if (method === 'secret.submit') {
      if (!spend(secretRef(String(args[0])), args[3])) throw new LockError('proof')
      return args.slice(0, 3)
    }
    if (method === 'show.reveal') {
      if (!spend(showRef(String(args[0])), args[2])) throw new LockError('proof')
      return args.slice(0, 2)
    }
    // 권한 무시를 켤 때만 확인한다. 자동·수동으로 바꾸는 것은 바로 된다
    if (method === 'perm.setMode') {
      if (args[0] === 'bypass' && !spend(bypassRef(args[1]), args[2])) throw new LockError('proof')
      return args.slice(0, 2)
    }
    if (method === 'rules.save') {
      if (!spend(rulesRef(args), args[3])) throw new LockError('proof')
      return args.slice(0, 3)
    }
    if (method === 'rules.setEvery') {
      if (!spend(everyRef(args[0]), args[1])) throw new LockError('proof')
      return args.slice(0, 1)
    }
    if (method === 'account.switch') {
      if (!spend(accountRef(args[0], args[1]), args[2])) throw new LockError('proof')
      return args.slice(0, 2)
    }
    if (method === 'chat.moveNow') {
      if (!spend(moveRef(args[0]), args[2])) throw new LockError('proof')
      return args.slice(0, 2)
    }
    if (method === 'chat.switchAgent') {
      if (!spend(providerRef(args[0], args[1]), args[4])) throw new LockError('proof')
      return args.slice(0, 4)
    }
    if (method === 'app.restart') {
      if (!this.b.restart || !spend(restartRef(this.b.restart.boot), args[0])) throw new LockError('proof')
      return []
    }
    return args
  }

  /** 잠금을 켠 기기에 보낼 승인 카드: 허용 버튼이 Face ID를 부를지 표시하고, 잠겨 있으면 대화 제목을 가린다 */
  perm(p: PermissionRequest, locked: boolean): PermissionRequest & { proof?: boolean } {
    const out = needsProof(p) ? { ...p, proof: true } : p
    if (!locked) return out
    const who = WHO[this.b.chatList().find((c) => c.id === p.chatId)?.role ?? 'chat']
    return { ...out, chatTitle: who }
  }

  /** 잠금을 켠 기기에 보낼 응답 */
  result(method: string, r: unknown, locked: boolean): unknown {
    return method === 'perm.pending' ? (r as PermissionRequest[]).map((p) => this.perm(p, locked)) : r
  }

  /** 잠금을 켠 기기에 보낼 이벤트. null이면 보내지 않는다 */
  event(channel: string, args: unknown[], locked: boolean): unknown[] | null {
    if (channel === 'perm:request') return [this.perm(args[0] as PermissionRequest, locked)]
    if (!locked) return args
    if (!LOCK_EVENTS.has(channel)) return null
    return args
  }

  /** 잠긴 기기의 서비스 워커에 줄 알림 내용: 승인·비밀값 요청은 카드와 같게, 대화 제목·결과는 뺀다 */
  push(p: PushPending): PushPending {
    const { session, from, ...rest } = p
    return { ...rest, ...(from ? { from: { chatId: from.chatId } } : {}), ...(session ? { session: { ...session, notes: session.notes.map((n) => ({ chatId: n.chatId, state: n.state, at: n.at, title: '대화' })) } } : {}) }
  }
}
