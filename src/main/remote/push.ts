import { execFile } from 'node:child_process'
import { createCipheriv, createECDH, createHash, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs'
import https from 'node:https'
import { dirname } from 'node:path'
import { KEYCHAIN_SERVICE as SERVICE } from '@shared/identity'
import { ensureDir } from '../paths'
import type { RemotePushStatus } from '@shared/types'
import type { AlertCode, AppPush } from './apns'
import { cleanNotes, wanted, type SessNote } from './session-push'

/**
 * 폰 승인 알림 (Web Push, 내용 없는 푸시).
 *
 * - 푸시 서비스(Apple·Google 등)에는 본문 없는 푸시만 보낸다. 승인 내용·명령·요소 이름은 외부 서버를 거치지 않는다.
 *   서비스 워커가 깨어나 같은 출처의 인증된 /api/push/pending에서 "몇 건·종류"만 읽어 고정 문구 알림을 띄운다.
 * - VAPID 비밀키는 키체인(account vapid-private)에만 둔다. 파일·로그에 남기지 않는다.
 * - 구독 endpoint는 푸시를 보낼 수 있는 URL이라 600 파일에 두고, 토큰 재발급 때 모두 폐기한다.
 * - endpoint는 알려진 푸시 서비스 호스트만 받는다 (서버가 그 주소로 요청을 보내므로 SSRF를 막는다).
 * - 앱 종료 알림은 앱이 꺼진 순간에도 문구가 맞아야 하므로, 구독 키(p256dh·auth)가 있으면
 *   종류 코드만 든 아주 작은 본문({"k":"quit"})을 RFC 8291(aes128gcm)로 종단 암호화해 보낸다. 푸시 서비스는 내용을 읽을 수 없다. 승인 푸시는 그대로 본문 없음.
 */

export interface PushSub {
  id: string
  endpoint: string
  createdAt: number
  /** 구독 공개키 (base64url, 65바이트 비압축 P-256). 있으면 생명주기 알림에 암호화 본문을 싣는다 */
  p256dh?: string
  /** 구독 인증 비밀 (base64url, 16바이트) */
  auth?: string
  /** 구독한 짝 맺은 기기와 아이폰인지 (아이폰 앱과 같은 폰인지 견주고, 기기를 해지하면 함께 지운다) */
  device?: string
  iphone?: boolean
}
export type SubOwner = Pick<PushSub, 'device' | 'iphone'>

export interface PushKeys {
  p256dh: string
  auth: string
}

export interface PushStore {
  list(): PushSub[]
  add(endpoint: string, keys?: PushKeys, owner?: SubOwner): PushSub
  remove(id: string): void
  clear(): void
}

/** 구독 키 형식 검사: p256dh는 0x04로 시작하는 65바이트, auth는 16바이트 (base64url) */
export function validKeys(v: unknown): v is PushKeys {
  if (!v || typeof v !== 'object') return false
  const { p256dh, auth } = v as Record<string, unknown>
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || !/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{20,24}$/.test(auth)) return false
  const pk = Buffer.from(p256dh, 'base64url')
  return pk.length === 65 && pk[0] === 4 && Buffer.from(auth, 'base64url').length === 16
}

/** 푸시 서비스 호스트 허용 목록 */
const PUSH_HOSTS = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/]

export function allowedEndpoint(raw: unknown): boolean {
  if (typeof raw !== 'string' || raw.length > 2000) return false
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443') && PUSH_HOSTS.some((re) => re.test(u.hostname))
  } catch {
    return false
  }
}

const subId = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex').slice(0, 16)

/** 구독 저장소: 파일 권한 600 */
export function fileStore(file: string): PushStore {
  const read = (): PushSub[] => {
    try {
      if (!existsSync(file)) return []
      const j = JSON.parse(readFileSync(file, 'utf8'))
      if (!Array.isArray(j.subs)) return []
      return j.subs
        .filter((s: any) => s && typeof s.id === 'string' && allowedEndpoint(s.endpoint))
        .map((s: any) => ({ id: s.id, endpoint: s.endpoint, createdAt: Number(s.createdAt) || 0, ...(validKeys(s) ? { p256dh: s.p256dh, auth: s.auth } : {}), ...(/^[0-9a-f]{16}$/.test(s.device) ? { device: s.device } : {}), ...(typeof s.iphone === 'boolean' ? { iphone: s.iphone } : {}) }))
    } catch {
      return []
    }
  }
  const write = (subs: PushSub[]) => {
    ensureDir(dirname(file))
    writeFileSync(file, JSON.stringify({ subs }, null, 2), { mode: 0o600 })
    chmodSync(file, 0o600)
  }
  return {
    list: read,
    add(endpoint, keys, owner) {
      const subs = read()
      const id = subId(endpoint)
      const k: Partial<PushSub> = { ...(validKeys(keys) ? { p256dh: keys.p256dh, auth: keys.auth } : {}), ...(owner?.device ? { device: owner.device } : {}), ...(owner?.iphone !== undefined ? { iphone: owner.iphone } : {}) }
      const found = subs.find((s) => s.id === id)
      if (found) {
        // 예전 구독이 다시 등록하면 빠진 것(키, 기기)만 채운다
        if ((Object.keys(k) as (keyof PushSub)[]).some((x) => found[x] !== k[x])) {
          Object.assign(found, k)
          write(subs)
        }
        return found
      }
      const s: PushSub = { id, endpoint, createdAt: Date.now(), ...k }
      write([...subs, s].slice(-8))
      return s
    },
    remove: (id) => write(read().filter((s) => s.id !== id)),
    clear: () => write([])
  }
}

// ── VAPID ──

export interface Vapid {
  /** 브라우저 applicationServerKey (base64url, 65바이트 비압축 P-256 점) */
  publicKey: string
  /** endpoint 출처(aud)에 맞는 Authorization 헤더 값 */
  authorization(aud: string, nowMs?: number): string
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url')
const ACCOUNT = 'vapid-private'

export interface SecretSlot {
  read(): Promise<string | null>
  write(hex: string): Promise<void>
}

function sec(args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = execFile('security', args, { timeout: 10000 }, (err, stdout) => (err ? reject(new Error('keychain')) : resolve(stdout.trim())))
    if (input !== undefined) p.stdin?.end(input)
  })
}

/** 키체인 슬롯. 쓸 때는 `security -i`의 stdin으로 넘겨 ps에 값이 보이지 않게 한다 */
export function keychainSlot(): SecretSlot {
  return {
    async read() {
      try {
        return (await sec(['find-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w'])) || null
      } catch {
        return null
      }
    },
    async write(hex) {
      if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('bad key')
      await sec(['-i'], `add-generic-password -U -s ${SERVICE} -a ${ACCOUNT} -w ${hex}\n`)
    }
  }
}

/** 개인키(32바이트 hex)에서 VAPID 서명기를 만든다 */
export function vapidFromPrivate(hex: string, sub = 'mailto:push@example.com'): Vapid {
  const ecdh = createECDH('prime256v1')
  ecdh.setPrivateKey(Buffer.from(hex, 'hex'))
  const pub = ecdh.getPublicKey()
  const key = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64u(Buffer.from(hex, 'hex')), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: 'jwk' })
  const publicKey = b64u(pub)
  return {
    publicKey,
    authorization(aud, nowMs = Date.now()) {
      const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
      const body = b64u(JSON.stringify({ aud, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub }))
      const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' })
      return `vapid t=${head}.${body}.${b64u(sig)}, k=${publicKey}`
    }
  }
}

export async function loadVapid(slot: SecretSlot = keychainSlot()): Promise<Vapid> {
  let hex = await slot.read()
  if (!hex || !/^[0-9a-f]{64}$/.test(hex)) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    hex = Buffer.from(privateKey.export({ format: 'jwk' }).d as string, 'base64url').toString('hex').padStart(64, '0')
    await slot.write(hex)
  }
  return vapidFromPrivate(hex)
}

// ── 전송 ──

/** 푸시 서비스에 POST를 보내고 상태 코드를 돌려준다. body가 없으면 본문 없는 푸시, 있으면 이미 암호화된 aes128gcm 본문 */
export type PushSender = (endpoint: string, headers: Record<string, string>, body?: Buffer) => Promise<number>

export const httpsSender: PushSender = (endpoint, headers, body) =>
  new Promise((resolve, reject) => {
    const u = new URL(endpoint)
    const req = https.request({ method: 'POST', hostname: u.hostname, path: u.pathname + u.search, headers: { ...headers, 'Content-Length': String(body?.length ?? 0) }, timeout: 10_000 }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    req.end(body)
  })

// ── 본문 암호화 (RFC 8291 + RFC 8188 aes128gcm, 레코드 하나) ──

const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest()

/**
 * 구독 키로 본문을 암호화한다. 결과는 aes128gcm 헤더(salt·rs·keyid=서버 임시 공개키) + 암호문.
 * salt·임시 키는 테스트에서만 넘긴다.
 */
export function encryptPayload(keys: PushKeys, plain: Buffer, fixed?: { salt: Buffer; ephemeralPrivate: Buffer }): Buffer {
  const uaPublic = Buffer.from(keys.p256dh, 'base64url')
  const authSecret = Buffer.from(keys.auth, 'base64url')
  const ecdh = createECDH('prime256v1')
  if (fixed) ecdh.setPrivateKey(fixed.ephemeralPrivate)
  else ecdh.generateKeys()
  const asPublic = ecdh.getPublicKey()
  const shared = ecdh.computeSecret(uaPublic)
  const salt = fixed?.salt ?? randomBytes(16)
  // IKM = HKDF(auth, ecdh, "WebPush: info\0" || ua_public || as_public, 32)
  const prkKey = hmac(authSecret, shared)
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]))
  const prk = hmac(salt, ikm)
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16)
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12)
  const c = createCipheriv('aes-128-gcm', cek, nonce)
  // 마지막 레코드 구분자 0x02, 덧붙임 없음
  const body = Buffer.concat([c.update(Buffer.concat([plain, Buffer.from([2])])), c.final(), c.getAuthTag()])
  const rs = Buffer.alloc(4)
  rs.writeUInt32BE(4096)
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body])
}

// ── 알림 종류별 켜고 끄기 (폰 설정) ──

/** 폰 설정에서 켜고 끄는 알림 종류. 승인 요청 알림은 보안 경로라 끌 수 없다 */
export interface PushPrefs {
  /** 앱 정상 종료 */
  quit: boolean
  /** 지휘자가 처리하지 못한 작업자 실패·완료 */
  worker: boolean
  /** 작업자·채팅 세션이 진행 중이 됨 (기본 끔: 자주 울린다) */
  sessionStart: boolean
  /** 작업이 끝났을 때: 채팅·오케스트레이션의 완료·오류와 답을 기다리는 질문. 옛 "채팅·작업 완료"와 같은 열쇠라 꺼 둔 사람은 그대로 꺼져 있다 */
  sessionDone: boolean
  /** 작업자가 끝날 때마다 (기본 끔. 옛 파일에는 없으므로 켜 두었던 사람도 꺼진 채 시작한다) */
  workerDone: boolean
}

export const DEFAULT_PUSH_PREFS: PushPrefs = { quit: true, worker: true, sessionStart: false, sessionDone: true, workerDone: false }
const PREF_KEYS = Object.keys(DEFAULT_PUSH_PREFS) as (keyof PushPrefs)[]

/** 알려진 키의 boolean만 받는다. 모르는 키·다른 타입은 버린다 */
export function cleanPrefs(base: PushPrefs, patch: unknown): PushPrefs {
  const out = { ...base }
  if (!patch || typeof patch !== 'object') return out
  for (const k of PREF_KEYS) {
    const v = (patch as Record<string, unknown>)[k]
    if (typeof v === 'boolean') out[k] = v
  }
  return out
}

export interface PrefsStore {
  read(): PushPrefs
  write(p: PushPrefs): void
}

/** 알림 종류 설정 파일 (권한 600) */
export function prefsFile(file: string): PrefsStore {
  return {
    read() {
      try {
        return existsSync(file) ? cleanPrefs(DEFAULT_PUSH_PREFS, JSON.parse(readFileSync(file, 'utf8'))) : { ...DEFAULT_PUSH_PREFS }
      } catch {
        return { ...DEFAULT_PUSH_PREFS }
      }
    },
    write(p) {
      ensureDir(dirname(file))
      writeFileSync(file, JSON.stringify(cleanPrefs(DEFAULT_PUSH_PREFS, p), null, 2), { mode: 0o600 })
      chmodSync(file, 0o600)
    }
  }
}

export function memoryPrefs(init: Partial<PushPrefs> = {}): PrefsStore {
  let p = cleanPrefs(DEFAULT_PUSH_PREFS, init)
  return { read: () => ({ ...p }), write: (n) => void (p = cleanPrefs(DEFAULT_PUSH_PREFS, n)) }
}

// ── 앱 종료 알림 ──

export interface LifeEvent {
  k: 'quit'
}

/** 푸시 본문(암호화 전): 종류 코드만 */
export const lifePayload = (e: LifeEvent): Buffer => Buffer.from(JSON.stringify({ k: e.k }))

export interface DeliverOptions {
  store: PushStore
  vapid: Vapid
  send: PushSender
  now: () => number
  kind: string
  /** 있으면 키가 있는 구독에만 암호화해 싣는다. 키 없는 구독은 본문 없이 */
  payload?: Buffer
  ttl?: number
  /** 보내지 못한 구독에 다시 시도하는 간격(ms). 없으면 한 번만 보낸다 */
  retryMs?: readonly number[]
  /** 다시 보낼 이유가 남아 있는가 (그 사이 처리된 승인은 다시 보내지 않는다) */
  still?: () => boolean
  /** 보내지 않을 구독 (같은 폰의 앱이 이미 받았다) */
  skip?: (s: PushSub) => boolean
  wait?: (ms: number) => Promise<void>
  /** 푸시 서비스가 끝난 구독이라고 알려 왔다 */
  onGone?: (id: string) => void
  log?: (rec: Record<string, unknown>) => void
}

/** 푸시 서비스에 닿기 전에 실패한 것이 확실한 오류. 시간 초과나 도중에 끊긴 것은 이미 받았을 수 있어 다시 보내지 않는다 (같은 알림이 두 번 울린다) */
const NOT_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'ENETDOWN', 'EHOSTUNREACH', 'EHOSTDOWN', 'EADDRNOTAVAIL'])
const canRetry = (code: number): boolean => code === 429 || code >= 500
const sleep = (ms: number): Promise<void> => new Promise((r) => void setTimeout(r, ms).unref?.())

/** 모든 구독에 보낸다. 404/410 구독은 지운다. 닿지 못한 구독만 retryMs 간격으로 다시 보낸다 */
export async function deliver(o: DeliverOptions): Promise<'ok' | 'failed' | 'none'> {
  let subs = o.store.list().filter((s) => !o.skip?.(s))
  if (!subs.length) return 'none'
  let result: 'ok' | 'failed' = 'failed'
  for (let turn = 0; ; turn++) {
    const again: PushSub[] = []
    for (const s of subs) {
      const rec = { event: 'push', kind: o.kind, sub: s.id, ...(turn ? { retry: turn } : {}) }
      try {
        const aud = new URL(s.endpoint).origin
        const headers: Record<string, string> = { Authorization: o.vapid.authorization(aud, o.now()), TTL: String(o.ttl ?? 120), Urgency: 'high' }
        let body: Buffer | undefined
        if (o.payload && s.p256dh && s.auth) {
          body = encryptPayload({ p256dh: s.p256dh, auth: s.auth }, o.payload)
          headers['Content-Encoding'] = 'aes128gcm'
          headers['Content-Type'] = 'application/octet-stream'
        }
        const code = await o.send(s.endpoint, headers, body)
        if (code >= 200 && code < 300) result = 'ok'
        else if (code === 404 || code === 410) {
          o.store.remove(s.id) // 만료된 구독
          o.onGone?.(s.id)
        } else if (canRetry(code)) again.push(s)
        o.log?.({ ts: new Date(o.now()).toISOString(), ...rec, status: code, enc: !!body })
      } catch (e) {
        // 여러 주소를 시도하다 실패한 오류(AggregateError)는 문구가 비어 있다: 코드를 적는다
        const { code, message } = e as NodeJS.ErrnoException
        if (code && NOT_SENT.has(code)) again.push(s)
        o.log?.({ ts: new Date(o.now()).toISOString(), ...rec, error: String(message || code || 'error').slice(0, 80) })
      }
    }
    const ms = o.retryMs?.[turn]
    if (!again.length || ms === undefined) return result
    await (o.wait ?? sleep)(ms)
    if (o.still && !o.still()) return result
    subs = again
  }
}

/** 서비스 워커가 알림 문구를 정하려고 읽는 상태 (비밀·명령 전문 없음) */
export interface ApprovalFrom {
  chatId: string
  thread?: string
}

export interface PushPending {
  /** 대기 중인 승인 요청 수 */
  count: number
  /** 대기 중인 1회 승인(결제·전송 등)의 잠금화면 문구 ("결제 승인 요청: <제목> <금액>"). 비밀값은 들어오지 않는다 */
  approval?: string
  /** 승인을 부른 대화 (id와 기록 id만). 대기 중인 승인이 여러 대화의 것이면 null. 이미 처리됐으면 마지막으로 알린 승인의 대화 */
  from?: ApprovalFrom | null
  /** 대기 중인 비밀값 입력 요청의 잠금화면 문구 ("변수명 · 설명"). 값은 들어오지 않는다 */
  secret?: string
  /** 맥에서 Touch ID/비밀번호 입력이 필요한 상태 */
  attention: boolean
  /** 방금 보낸 테스트 알림 */
  test: boolean
  /** 작업자 실패 또는 지휘자에게 전달하지 못한 완료가 있다 */
  worker: boolean
  /** 최근 10분 안의 앱 종료 알림 */
  life: (LifeEvent & { at: number }) | null
  /** 최근(SESSION_WINDOW_MS) 묶어 보낸 세션 상태 알림 (제목·상태·결과 첫 줄 요약만). 없으면 생략 */
  session?: { at: number; notes: SessNote[] }
}

export type PushKind = 'approval' | 'attention' | 'test' | 'worker' | 'life' | 'session' | 'secret'

/** 비밀값 입력 요청 푸시 본문(암호화 전): 종류 코드만. 변수명·설명은 인증된 pending으로만 읽는다 */
export const SECRET_PAYLOAD = Buffer.from(JSON.stringify({ k: 'secret' }))

/** 세션 알림 푸시 본문(암호화 전): 종류 코드만. 제목·요약은 인증된 pending으로만 읽는다 */
export const SESSION_PAYLOAD = Buffer.from(JSON.stringify({ k: 'sess' }))

/** 간격·묶기 없이 바로 알려야 하는 승인인가: 에이전트가 부른 request_user_approval. CLI의 물음은 최소 간격으로 묶는다 */
export const isUrgentApproval = (r: { approval?: unknown }): boolean => !!r.approval

export type ApprovalPushResult = 'sent' | 'coalesced' | 'deferred'

export interface PushOptions {
  store: PushStore
  vapid: () => Promise<Vapid>
  send?: PushSender
  pending: () => Omit<PushPending, 'attention' | 'test' | 'worker' | 'life' | 'session'>
  /** 알림 종류별 켜고 끄기 (없으면 메모리, 모두 켬) */
  prefs?: PrefsStore
  now?: () => number
  /** 지연 푸시 예약 (테스트에서 바꾼다) */
  schedule?: (fn: () => void, ms: number) => void
  onChange?: () => void
  /** 다시 보내기까지 기다리기 (테스트에서 바꾼다) */
  wait?: (ms: number) => Promise<void>
  log?: (rec: Record<string, unknown>) => void
  /** 아이폰 앱으로 보내는 애플 푸시. 키가 없으면 아무것도 보내지 않는다 */
  app?: AppPush
}

const TEST_WINDOW_MS = 2 * 60_000
const ATTENTION_WINDOW_MS = 5 * 60_000
const WORKER_WINDOW_MS = 5 * 60_000
const LIFE_WINDOW_MS = 10 * 60_000
/** 세션 알림을 폰이 늦게 받아도 문구가 맞게 두는 시간 (푸시 서비스가 맡아 두는 시간과 같다) */
const SESSION_WINDOW_MS = 4 * 60 * 60_000
/**
 * 폰이 잠깐 꺼져 있거나 망에 없을 때 푸시 서비스가 맡아 두는 시간(초). 넘으면 버려진다.
 * 완료·실패는 늦게라도 알아야 하고, 승인·비밀값은 요청이 살아 있을 동안만 뜻이 있다
 */
const TTL_SEC: Record<PushKind, number> = { approval: 600, secret: 300, attention: 300, session: SESSION_WINDOW_MS / 1000, worker: SESSION_WINDOW_MS / 1000, life: 3600, test: 120 }
/** 맥의 망이 잠깐 끊겨 못 보냈을 때. 종료 알림은 앱이 곧 꺼지고 시험 알림은 결과를 바로 보여야 하므로 다시 보내지 않는다 */
const RETRY_MS = [3000, 15_000, 60_000] as const
const RETRY_KINDS: readonly PushKind[] = ['approval', 'secret', 'attention', 'session', 'worker']
/** 작업자 푸시 최소 간격: 여러 작업자가 한꺼번에 실패해도 한 번만 울린다 */
const WORKER_GAP_MS = 60_000

export class PushService {
  private lastResult: RemotePushStatus['lastResult'] = null
  private lastAt: number | null = null
  private testAt = 0
  private attentionAt = 0
  private workerAt = 0
  private send: PushSender
  private now: () => number
  private lastApprovalAt = 0
  private deferred = false
  private from: (ApprovalFrom & { at: number }) | null = null
  private life: (LifeEvent & { at: number }) | null = null
  private session: { at: number; notes: SessNote[] } | null = null
  private prefsStore: PrefsStore
  /** 푸시 서비스가 끝났다고 한 구독. 폰이 같은 주소를 다시 등록하면 새로 만들라고 답한다 */
  private gone = new Set<string>()

  constructor(private o: PushOptions) {
    this.send = o.send ?? httpsSender
    this.now = o.now ?? Date.now
    this.prefsStore = o.prefs ?? memoryPrefs()
  }

  prefs(): PushPrefs {
    return this.prefsStore.read()
  }

  /** 폰 설정에서 알림 종류를 켜고 끈다 (알려진 키의 boolean만) */
  setPrefs(patch: unknown): PushPrefs {
    const p = cleanPrefs(this.prefsStore.read(), patch)
    this.prefsStore.write(p)
    return p
  }

  status(): RemotePushStatus {
    return { subscriptions: this.o.store.list().length + (this.o.app?.count() ?? 0), lastResult: this.lastResult, lastAt: this.lastAt }
  }

  publicKey = async () => (await this.o.vapid()).publicKey

  /** old: 이 폰이 전에 쓰던 구독. 새 구독으로 바뀌었으면 지워 같은 폰에 두 번 보내지 않는다 */
  subscribe(endpoint: unknown, keys?: unknown, old?: unknown, owner?: SubOwner): { ok: true; gone?: true } {
    if (!allowedEndpoint(endpoint)) throw new Error('bad endpoint')
    if (typeof old === 'string' && old !== endpoint) this.o.store.remove(subId(old))
    if (this.gone.has(subId(endpoint as string))) return { ok: true, gone: true }
    this.o.store.add(endpoint as string, validKeys(keys) ? keys : undefined, owner)
    this.o.onChange?.()
    return { ok: true }
  }

  unsubscribe(endpoint: unknown): { ok: true } {
    if (typeof endpoint === 'string') this.o.store.remove(subId(endpoint))
    this.o.onChange?.()
    return { ok: true }
  }

  /** 토큰 재발급: 구독을 모두 폐기한다 */
  revokeAll(): void {
    this.o.store.clear()
    this.o.app?.clear()
    this.o.onChange?.()
  }

  /** 아이폰 앱이 알림·위젯·실시간 현황 토큰을 알려 온다. on: 이 맥이 애플 푸시를 보낼 수 있는가 */
  async registerApp(device: string | undefined, body: unknown): Promise<{ on: boolean }> {
    if (!this.o.app) throw new Error('not found')
    return this.o.app.register(device, body ?? {})
  }

  /** 기기를 해지했다: 그 폰의 앱 토큰과 웹 구독을 지운다 */
  dropDevice(device: string): void {
    this.o.app?.drop(device)
    for (const s of this.o.store.list()) if (s.device === device) this.o.store.remove(s.id)
    this.o.onChange?.()
  }

  /** 등록이 남은 기기의 것만 둔다. 기기를 모르는 웹 구독은 그대로 둔다 */
  keepDevices(ids: string[]): void {
    this.o.app?.keep(ids)
    for (const s of this.o.store.list()) if (s.device && !ids.includes(s.device)) this.o.store.remove(s.id)
    this.o.onChange?.()
  }

  /** 서비스 워커용: 지금 알림 문구를 정하는 데 필요한 것만 */
  pending(): PushPending {
    const t = this.now()
    const life = this.life && t - this.life.at < LIFE_WINDOW_MS ? this.life : null
    const session = this.session && t - this.session.at < SESSION_WINDOW_MS ? this.session : null
    const base = { ...this.o.pending() }
    // 이미 처리된 승인 알림을 눌러도 그 대화로 가게 한다
    if (!base.count && this.from && t - this.from.at < TTL_SEC.approval * 1000) base.from = { chatId: this.from.chatId, ...(this.from.thread ? { thread: this.from.thread } : {}) }
    return { ...base, attention: t - this.attentionAt < ATTENTION_WINDOW_MS, worker: this.workerAt > 0 && t - this.workerAt < WORKER_WINDOW_MS, test: t - this.testAt < TEST_WINDOW_MS, life, ...(session ? { session } : {}) }
  }

  /**
   * 작업자·채팅 세션 상태 알림 (SessionPushQueue가 묶은 것). 설정에서 그 종류를 껐으면 빼고, 남은 게 없으면 'off'.
   * 푸시 서비스에는 종류 코드만 암호화해 싣고, 제목·요약은 서비스 워커가 인증된 /api/push/pending에서 읽는다.
   */
  async notifySession(notes: SessNote[]): Promise<'ok' | 'failed' | 'none' | 'off'> {
    const p = this.prefs()
    const keep = cleanNotes(notes).filter((n) => wanted(n, p))
    if (!keep.length) {
      this.off('session')
      return 'off'
    }
    this.session = { at: this.now(), notes: keep }
    return this.notify('session', SESSION_PAYLOAD, new Set(keep.map((n) => n.state)).size === 1 ? keep[0].state : 'many')
  }

  /**
   * 앱 종료 알림. 폰 설정에서 껐으면 보내지 않는다 ('off').
   * 키가 있는 구독에는 종류 코드를 암호화해 싣는다 (앱이 꺼져 /api/push/pending을 못 읽어도 문구가 맞다).
   */
  async notifyLife(e: LifeEvent): Promise<'ok' | 'failed' | 'none' | 'off'> {
    const ev = { k: e.k, at: this.now() }
    this.life = ev
    if (!this.prefs().quit) {
      this.o.log?.({ ts: new Date(ev.at).toISOString(), event: 'push-off', kind: 'life', life: e.k })
      return 'off'
    }
    return this.notify('life', lifePayload(ev), ev.k)
  }

  private off(kind: PushKind): void {
    this.o.log?.({ ts: new Date(this.now()).toISOString(), event: 'push-off', kind })
  }

  /** 테스트 알림은 10초에 한 번만 */
  canTest(): boolean {
    return this.now() - this.testAt > 10_000
  }

  clearAttention(): void {
    this.attentionAt = 0
  }

  /**
   * 승인 요청 푸시. 알림 문구는 서비스 워커가 깨어날 때 대기 건수를 읽어 정하고 같은 tag로 갱신되므로, 묶어도 건수는 맞게 보인다.
   * - 긴급(인증창·위험·비가역)은 항상 바로 보낸다.
   * - 같은 세션에 이미 대기 카드가 있으면 새 푸시 없이 기존 카드에 합친다 (폰 승인 탭의 대기 건수만 늘어난다).
   * - 그 밖에는 직전 승인 푸시로부터 minIntervalSec 안이면 보내지 않고, 간격이 지난 뒤 대기가 남아 있으면 한 번만 보낸다.
   */
  async notifyApproval(o: { urgent: boolean; sameChatPending: boolean; minIntervalSec: number; from?: ApprovalFrom }): Promise<ApprovalPushResult> {
    const t = this.now()
    if (o.from) this.from = { ...o.from, at: t }
    const gap = Math.max(0, o.minIntervalSec) * 1000
    if (!o.urgent) {
      if (o.sameChatPending) {
        this.o.log?.({ ts: new Date(t).toISOString(), event: 'push-coalesced', why: 'same-chat-pending' })
        return 'coalesced'
      }
      if (gap > 0 && this.lastApprovalAt && t - this.lastApprovalAt < gap) {
        if (!this.deferred) {
          this.deferred = true
          const wait = this.lastApprovalAt + gap - t
          const run = () => {
            this.deferred = false
            if (this.o.pending().count > 0) void this.sendApproval()
          }
          if (this.o.schedule) this.o.schedule(run, wait)
          else setTimeout(run, wait).unref?.()
        }
        this.o.log?.({ ts: new Date(t).toISOString(), event: 'push-coalesced', why: 'min-interval' })
        return 'deferred'
      }
    }
    await this.sendApproval()
    return 'sent'
  }

  private async sendApproval(): Promise<void> {
    this.lastApprovalAt = this.now()
    await this.notify('approval')
  }

  /** 비밀값 입력 요청 푸시. 묶지 않고 바로 보낸다. 문구는 서비스 워커가 pending.secret에서 만든다 */
  async notifySecret(): Promise<'ok' | 'failed' | 'none'> {
    return this.notify('secret', SECRET_PAYLOAD)
  }

  /** 작업자 실패·미처리 푸시. 직전 푸시로부터 1분 안이면 새로 보내지 않고 기존 알림에 합친다 (내용은 서비스 워커가 고정 문구로 정한다) */
  async notifyWorker(): Promise<'sent' | 'coalesced' | 'off'> {
    const t = this.now()
    if (!this.prefs().worker) {
      this.off('worker')
      return 'off'
    }
    if (this.workerAt && t - this.workerAt < WORKER_GAP_MS) {
      this.o.log?.({ ts: new Date(t).toISOString(), event: 'push-coalesced', why: 'worker-min-interval' })
      return 'coalesced'
    }
    await this.notify('worker')
    return 'sent'
  }

  /** 모든 구독에 푸시를 보낸다. 구독이 없거나 모두 실패하면 'none'/'failed'로 돌려 호출 쪽이 데스크톱 폴백을 알리게 한다 */
  async notify(kind: PushKind, payload?: Buffer, code: AlertCode = kind === 'session' ? 'many' : kind === 'life' ? 'quit' : kind): Promise<'ok' | 'failed' | 'none'> {
    if (kind === 'test') this.testAt = this.now()
    if (kind === 'attention') this.attentionAt = this.now()
    if (kind === 'worker') this.workerAt = this.now()
    const subs = this.o.store.list()
    const still = kind === 'approval' ? () => this.o.pending().count > 0 : kind === 'secret' ? () => !!this.o.pending().secret : undefined
    // 앱이 먼저다. 같은 폰의 웹앱 구독은 앱이 실제로 받았을 때만 건너뛴다: 앱 쪽이 실패하면 웹 푸시로 울린다
    const app = await this.o.app?.alert(kind, code, TTL_SEC[kind]).catch(() => null)
    const phones = subs.filter((s) => s.iphone !== false && s.endpoint.startsWith('https://web.push.apple.com/')).length
    const same = new Set(app?.got.length ? subs.filter((s) => this.o.app!.samePhone(app.got, s, phones)).map((s) => s.id) : [])
    const skip = (s: PushSub) => same.has(s.id)
    let result: 'ok' | 'failed' | 'none' = app?.got.length ? 'ok' : app?.retry ? 'failed' : 'none'
    // 앱에 닿지 못했으면 다시 보낸다. 같은 폰의 웹앱 구독이 있으면 그쪽이 맡는다
    if (app?.retry && RETRY_KINDS.includes(kind)) void app.retry((d) => subs.some((s) => this.o.app!.samePhone([d], s, phones)), still)
    if (subs.some((s) => !skip(s))) {
      let vapid: Vapid | null = null
      try {
        vapid = await this.o.vapid()
      } catch {
        if (result !== 'ok') {
          this.record('failed', kind, 0, 'vapid')
          return 'failed'
        }
      }
      if (vapid) {
        const web = await deliver({
          store: this.o.store, vapid, send: this.send, now: this.now, kind, payload, ttl: TTL_SEC[kind], log: this.o.log, skip,
          onGone: (id) => this.gone.add(id),
          wait: this.o.wait,
          retryMs: RETRY_KINDS.includes(kind) ? RETRY_MS : undefined,
          still
        })
        if (result !== 'ok') result = web
      }
    }
    this.record(result, kind, subs.length + (app?.got.length ?? 0))
    return result
  }

  private record(result: 'ok' | 'failed' | 'none', kind: PushKind, subs: number, why?: string): void {
    this.lastResult = result
    this.lastAt = this.now()
    this.o.log?.({ ts: new Date(this.lastAt).toISOString(), event: 'push-result', kind, result, subs, ...(why ? { why } : {}) })
    this.o.onChange?.()
  }
}

// ── HTTP 경로 (server.ts가 인증·Origin·본문 크기를 검사한 뒤 부른다) ──

export async function pushRoute(svc: PushService, method: string, path: string, body: any, who: SubOwner = {}): Promise<unknown> {
  if (method === 'POST' && path === '/api/push/app') return svc.registerApp(who.device, body)
  if (method === 'GET' && path === '/api/push/key') return { key: await svc.publicKey() }
  if (method === 'GET' && path === '/api/push/pending') return svc.pending()
  if (method === 'GET' && path === '/api/push/status') return svc.status()
  if (method === 'GET' && path === '/api/push/prefs') return svc.prefs()
  if (method === 'POST' && path === '/api/push/prefs') return svc.setPrefs(body)
  if (method === 'POST' && path === '/api/push/subscribe') return svc.subscribe(body?.endpoint, body?.keys, body?.old, who)
  if (method === 'POST' && path === '/api/push/unsubscribe') return svc.unsubscribe(body?.endpoint)
  if (method === 'POST' && path === '/api/push/test') {
    if (!svc.canTest()) throw new Error('too fast')
    return { result: await svc.notify('test') }
  }
  throw new Error('not found')
}
