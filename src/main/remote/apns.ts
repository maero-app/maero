import { createPrivateKey, sign, type KeyObject } from 'node:crypto'
import http2 from 'node:http2'
import { dirname } from 'node:path'
import { ensureDir } from '../paths'
import { isUntrusted, readSealed, writeSealed } from '../sealed'
import { APNS_SECRETS, keychainStore } from '../secrets'
import { isTailscaleIp } from './net'

/**
 * 아이폰 앱으로 보내는 애플 푸시(APNs): 알림, 실시간 현황, 위젯 다시 읽기.
 *
 * - 무엇을 알릴지는 여기서 정하지 않는다. PushService.notify()가 웹 푸시와 함께 부른다.
 * - 웹 푸시와 달리 본문이 애플 서버에 그대로 보인다. 그래서 종류 코드와 앱 안의 고정 문구 이름(loc-key)만 싣는다.
 *   제목·답·대화 이름·대화 id는 싣지 않는다. 앱은 알림을 누르면 인증된 /api/push/pending에서 열 곳을 읽는다.
 * - 인증 키(.p8)·키 ID·팀 ID는 키체인(SECRETS_SERVICE)에서 읽는다. 등록은 설정 › 고급(apns-key.ts). 하나라도 없으면 꺼져 있고 웹 푸시만 간다.
 * - 푸시 토큰은 기기별로 봉인한 600 파일(sealed.ts)에 두고, 기기를 해지하거나 토큰을 재발급하면 함께 지운다. 로그에는 기기 id 앞부분만 남긴다.
 */

// ── 인증 ──

export interface ApnsKey {
  key: KeyObject
  keyId: string
  team: string
}

/** 키체인에 넣은 .p8을 읽는다. 팝업에 붙여 넣으며 줄바꿈이 사라지거나, 줄바꿈 때문에 security가 16진수로 돌려준 것도 받는다 */
export function parseApnsKey(raw: string, keyId: string, team: string): ApnsKey | null {
  let t = raw.trim()
  if (/^([0-9a-f]{2})+$/i.test(t)) t = Buffer.from(t, 'hex').toString('utf8')
  const b64 = t.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\\n|\s/g, '')
  if (!/^[A-Za-z0-9+/]{100,}={0,2}$/.test(b64) || !/^[A-Z0-9]{10}$/.test(keyId.trim()) || !/^[A-Z0-9]{10}$/.test(team.trim())) return null
  try {
    const key = createPrivateKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'pkcs8' })
    return key.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? { key, keyId: keyId.trim(), team: team.trim() } : null
  } catch {
    return null
  }
}

const readSecret = (name: string): Promise<string> => keychainStore().read(name).then((v) => v.trim(), () => '')

/** 키체인에서 읽는다. 등록하지 않았으면 null */
export async function loadApnsKey(read: (name: string) => Promise<string> = readSecret): Promise<ApnsKey | null> {
  const key = await read(APNS_SECRETS.key)
  return key ? parseApnsKey(key, await read(APNS_SECRETS.keyId), await read(APNS_SECRETS.team)) : null
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url')

export function apnsJwt(k: ApnsKey, nowMs: number): string {
  const head = `${b64u(JSON.stringify({ alg: 'ES256', kid: k.keyId }))}.${b64u(JSON.stringify({ iss: k.team, iat: Math.floor(nowMs / 1000) }))}`
  return `${head}.${b64u(sign('sha256', Buffer.from(head), { key: k.key, dsaEncoding: 'ieee-p1363' }))}`
}

// ── 전송 ──

export type ApnsEnv = 'production' | 'sandbox'
export interface ApnsReply {
  status: number
  reason?: string
}
export type ApnsSender = (env: ApnsEnv, token: string, headers: Record<string, string>, body: string) => Promise<ApnsReply>

const HOSTS: Record<ApnsEnv, string> = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' }

/** 연결 하나를 이어 쓴다. 잠자고 일어난 뒤 끊긴 연결에 매달리지 않게 5분 놀면 닫는다. hosts는 시험에서만 바꾼다 */
export function http2Sender(hosts: Record<ApnsEnv, string> = HOSTS, timeoutMs = 8000): ApnsSender & { close(): void } {
  const open = new Map<ApnsEnv, http2.ClientHttp2Session>()
  const session = (env: ApnsEnv): http2.ClientHttp2Session => {
    const had = open.get(env)
    if (had && !had.closed && !had.destroyed) return had
    const s = http2.connect(hosts[env])
    const drop = () => void (open.get(env) === s && open.delete(env))
    s.on('error', drop).on('goaway', drop).on('close', drop)
    s.setTimeout(5 * 60_000, () => s.close())
    s.unref()
    open.set(env, s)
    return s
  }
  const send: ApnsSender = (env, token, headers, body) =>
    new Promise((resolve, reject) => {
      const s = session(env)
      const fail = (e: Error) => {
        clearTimeout(t)
        s.off('error', fail)
        reject(e)
      }
      const t = setTimeout(() => {
        s.destroy()
        fail(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))
      }, timeoutMs)
      s.once('error', fail)
      const r = s.request({ ':method': 'POST', ':path': `/3/device/${token}`, 'content-type': 'application/json', ...headers })
      let status = 0
      let text = ''
      r.setEncoding('utf8')
      r.on('response', (h) => void (status = Number(h[':status']) || 0))
      r.on('data', (d: string) => void (text = (text + d).slice(0, 2000)))
      r.on('error', fail)
      r.on('end', () => {
        clearTimeout(t)
        s.off('error', fail)
        let reason: string | undefined
        try {
          reason = text ? String(JSON.parse(text).reason ?? '').replace(/[^A-Za-z]/g, '').slice(0, 60) || undefined : undefined
        } catch {
          /* 이유 없음 */
        }
        resolve({ status, reason })
      })
      r.end(body)
    })
  return Object.assign(send, { close: () => open.forEach((s) => s.destroy()) })
}

// ── 등록 ──

/** 받아쓰기로 보낸 답을 기다리는 실시간 현황. 앱이 멈춘 뒤에도 맥이 끝맺는다 */
interface LiveReg {
  token: string
  /** ChatInfo.id */
  chat: string
  at: number
}
interface AppReg {
  device: string
  bundle: string
  env: ApnsEnv
  /** 알림 토큰 */
  push?: string
  /** 위젯 토큰 */
  widget?: string
  live?: LiveReg
  /** 아이폰인가 (아이패드와 웹앱 구독을 견주지 않게) */
  iphone?: boolean
}

const TOKEN = /^[0-9a-f]{32,400}$/
const BUNDLE = /^[A-Za-z0-9][A-Za-z0-9.-]{2,120}$/
const LIVE_MAX_MS = 8 * 3600_000

function cleanReg(v: any): AppReg | null {
  if (!v || !/^[0-9a-f]{16}$/.test(v.device) || typeof v.bundle !== 'string' || !BUNDLE.test(v.bundle)) return null
  const tok = (t: unknown) => (typeof t === 'string' && TOKEN.test(t) ? t : undefined)
  const live = v.live && tok(v.live.token) && typeof v.live.chat === 'string' && /^[\w-]{1,80}$/.test(v.live.chat) ? { token: v.live.token, chat: v.live.chat, at: Number(v.live.at) || 0 } : undefined
  return { device: v.device, bundle: v.bundle, env: v.env === 'sandbox' ? 'sandbox' : 'production', push: tok(v.push), widget: tok(v.widget), live, iphone: v.iphone === true }
}

/** 등록 목록 (기기마다 하나, 파일 권한 600). 앱 밖에서 바뀐 파일의 토큰으로는 보내지 않는다: 앱이 다음에 열릴 때 다시 알려 온다 */
export class AppRegs {
  constructor(private file: string) {}
  list(): AppReg[] {
    const j = readSealed(this.file)
    return !isUntrusted(this.file) && Array.isArray(j?.apps) ? j.apps.map(cleanReg).filter((r: AppReg | null): r is AppReg => !!r) : []
  }
  write(apps: AppReg[]): void {
    ensureDir(dirname(this.file))
    writeSealed(this.file, { apps: apps.slice(-20) })
  }
  patch(device: string, p: Partial<AppReg>): void {
    this.write(this.list().map((r) => (r.device === device ? { ...r, ...p } : r)))
  }
}

// ── 보내기 ──

/** 알림의 고정 문구 이름. 앱의 문구 표에 push.<코드>가 있다 */
export type AlertCode = 'approval' | 'secret' | 'attention' | 'test' | 'worker' | 'start' | 'done' | 'error' | 'ask' | 'many' | 'quit'

/** 지금 맥의 상태. 바뀐 것만 위젯과 실시간 현황에 알린다 */
export interface PhonePulse {
  /** 실행 중인 대화 (ChatInfo.id) */
  running: string[]
  /** 승인을 기다리는 대화. 작업자의 승인은 지휘자 것으로 센다 */
  asks: string[]
}

export interface AppPushOptions {
  file: string
  key: () => Promise<ApnsKey | null>
  send?: ApnsSender
  now?: () => number
  wait?: (ms: number) => Promise<void>
  schedule?: (fn: () => void, ms: number) => void
  /** 기기가 마지막으로 접속한 주소 */
  ip?: (device: string) => string | undefined
  onChange?: () => void
  log?: (rec: Record<string, unknown>) => void
}

const DEAD = new Set(['BadDeviceToken', 'Unregistered', 'ExpiredToken', 'DeviceTokenNotForTopic'])
const NOT_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'ENETDOWN', 'EHOSTUNREACH', 'EHOSTDOWN', 'EADDRNOTAVAIL'])
const RETRY_MS = [3000, 15_000, 60_000]
/** 애플은 20분보다 자주 바꾸거나 60분 넘은 인증을 거절한다 */
const JWT_MS = 40 * 60_000
const KEY_RECHECK_MS = 10 * 60_000
/** 위젯 푸시 간격: 애플이 하루 몫을 정해 두므로 승인이 새로 생겼을 때 말고는 뜸하게 보낸다 */
const WIDGET_GAP_MS = 3 * 60_000
const WIDGET_ASK_GAP_MS = 30_000
/** 앱이 살아 있으면 스스로 끝맺고 등록을 지운다. 그만큼 기다렸다 보낸다 */
const LIVE_GRACE_MS = 3000

type Sent = 'ok' | 'later' | 'no'
const KIND = { push: '', widget: '.push-type.widgets', live: '.push-type.liveactivity' } as const

export class AppPush {
  readonly regs: AppRegs
  private send: ApnsSender
  private now: () => number
  private jwt: { t: string; at: number } | null = null
  private key: { k: ApnsKey | null; at: number } | null = null
  private last: PhonePulse | null = null
  private widgetAt = 0
  private widgetDue: number | null = null
  /** 등록한 뒤 실행 중인 것을 본 실시간 현황 */
  private worked = new Set<string>()
  private shown = new Map<string, 'sent' | 'ask'>()

  constructor(private o: AppPushOptions) {
    this.regs = new AppRegs(o.file)
    this.send = o.send ?? http2Sender()
    this.now = o.now ?? Date.now
  }

  private async auth(): Promise<ApnsKey | null> {
    const t = this.now()
    if (!this.key || (!this.key.k && t - this.key.at > KEY_RECHECK_MS)) this.key = { k: await this.o.key().catch(() => null), at: t }
    return this.key.k
  }

  /** 알림을 받을 앱 수. 키가 없으면 0 */
  count(): number {
    return this.key?.k ? this.regs.list().filter((r) => r.push).length : 0
  }

  /** 설정에서 키를 넣거나 지웠다: 다음에 보낼 때 다시 읽는다 */
  async rekey(): Promise<void> {
    this.key = null
    this.jwt = null
    await this.auth()
    this.o.onChange?.()
  }

  /** 켤 때 한 번 키를 읽어 둔다 */
  async warm(): Promise<void> {
    if (this.regs.list().length) await this.auth()
  }

  /** 앱이 알려 온 토큰. 보낸 칸만 바꾸고 null이면 지운다. on: 맥이 애플 푸시를 보낼 수 있는가 */
  async register(device: string | undefined, b: any): Promise<{ on: boolean }> {
    if (!device) throw new Error('device only')
    const had = this.regs.list().find((r) => r.device === device)
    const next = cleanReg({ ...had, ...b, device, ...(b?.live ? { live: { token: b.live.token, chat: b.live.chat, at: this.now() } } : {}) })
    if (!next) throw new Error('bad registration')
    for (const k of ['push', 'widget', 'live'] as const) if (b[k] && !next[k]) throw new Error('bad token')
    // 같은 앱을 다시 짝 맺었으면 옛 기기의 같은 토큰을 뺀다: 한 폰에 두 번 보내지 않는다
    const rest = this.regs.list().filter((r) => r.device !== device).map((r) => ({ ...r, push: r.push === next.push ? undefined : r.push, widget: r.widget === next.widget ? undefined : r.widget }))
    this.regs.write([...rest.filter((r) => r.push || r.widget || r.live), next])
    if (b?.live !== undefined) {
      this.worked.delete(device)
      this.shown.delete(device)
      if (next.live && this.last?.running.includes(next.live.chat)) this.worked.add(device)
    }
    if (this.key && !this.key.k) this.key = null
    const on = !!(await this.auth())
    this.o.onChange?.()
    return { on }
  }

  drop(device: string): void {
    if (!this.regs.list().some((r) => r.device === device)) return
    this.regs.write(this.regs.list().filter((r) => r.device !== device))
    this.o.onChange?.()
  }

  /** 등록이 남은 기기의 것만 둔다 (기기 수 상한에 밀려 해지된 폰) */
  keep(devices: string[]): void {
    const all = this.regs.list(), left = all.filter((r) => devices.includes(r.device))
    if (left.length !== all.length) this.regs.write(left)
  }

  clear(): void {
    if (!this.regs.list().length) return
    this.regs.write([])
    this.o.onChange?.()
  }

  private async post(r: AppReg, to: 'push' | 'widget' | 'live', payload: object, extra: Record<string, string>, what: string): Promise<Sent> {
    const token = to === 'live' ? r.live?.token : r[to]
    const k = token ? await this.auth() : null
    if (!token || !k) return 'no'
    const rec = { event: 'apns', kind: what, app: r.device.slice(0, 6) }
    const stamp = () => new Date(this.now()).toISOString()
    try {
      for (let turn = 0; ; turn++) {
        if (!this.jwt || this.now() - this.jwt.at > JWT_MS) this.jwt = { t: apnsJwt(k, this.now()), at: this.now() }
        const a = await this.send(r.env, token, { authorization: `bearer ${this.jwt.t}`, 'apns-topic': r.bundle + KIND[to], ...extra }, JSON.stringify(payload))
        this.o.log?.({ ts: stamp(), ...rec, status: a.status, ...(a.reason ? { reason: a.reason } : {}) })
        if (a.status === 200) return 'ok'
        if (a.reason === 'ExpiredProviderToken' && !turn) {
          this.jwt = null
          continue
        }
        if (a.status === 410 || DEAD.has(a.reason ?? '')) {
          // 그 사이 새 토큰으로 바뀌었으면 그대로 둔다
          const now = this.regs.list().find((x) => x.device === r.device)
          if ((to === 'live' ? now?.live?.token : now?.[to]) === token) this.regs.patch(r.device, { [to]: undefined })
          this.o.onChange?.()
          return 'no'
        }
        return a.status === 429 || a.status >= 500 ? 'later' : 'no'
      }
    } catch (e) {
      const { code, message } = e as NodeJS.ErrnoException
      this.o.log?.({ ts: stamp(), ...rec, error: String(code || message || 'error').slice(0, 60) })
      // 시간 초과나 도중에 끊긴 것은 이미 받았을 수 있다: 다시 보내면 두 번 울린다
      return code && NOT_SENT.has(code) ? 'later' : 'no'
    }
  }

  /** 알림 하나. 받은 앱의 기기 목록과, 닿지 못해 다시 보낼 일을 돌려준다 */
  async alert(kind: string, code: AlertCode, ttl: number): Promise<{ got: string[]; retry: ((skip: (device: string) => boolean, still?: () => boolean) => Promise<void>) | null }> {
    const apps = this.regs.list().filter((r) => r.push)
    if (!apps.length || !(await this.auth())) return { got: [], retry: null }
    const expire = String(Math.floor(this.now() / 1000) + ttl)
    const one = (r: AppReg) =>
      this.post(r, 'push', { aps: { alert: { 'title-loc-key': `push.${code}`, 'loc-key': 'push.open' }, sound: 'default', 'thread-id': kind }, k: kind }, { 'apns-push-type': 'alert', 'apns-priority': '10', 'apns-expiration': expire, 'apns-collapse-id': kind }, kind)
    const res = await Promise.all(apps.map(async (r) => ({ r, s: await one(r) })))
    const late = res.filter((x) => x.s === 'later').map((x) => x.r)
    return {
      got: res.filter((x) => x.s === 'ok').map((x) => x.r.device),
      retry: late.length
        ? async (skip, still) => {
            let left = late.filter((r) => !skip(r.device))
            for (const ms of RETRY_MS) {
              if (!left.length) return
              await (this.o.wait ?? ((n) => new Promise((ok) => void setTimeout(ok, n).unref?.())))(ms)
              if (still && !still()) return
              const again = await Promise.all(left.map(async (r) => ({ r, s: await one(r) })))
              left = again.filter((x) => x.s === 'later').map((x) => x.r)
            }
          }
        : null
    }
  }

  /**
   * 이 웹앱 구독이 앱 알림을 이미 받은 폰의 것인가. 웹앱과 앱은 따로 짝을 맺어 기기 id가 다르므로 마지막 주소로 견준다.
   * 주소가 같으면 같은 폰, 둘 다 Tailscale 주소인데 다르면 다른 폰이다. 그 밖에는 아이폰 구독이 하나뿐일 때만 같은 폰으로 본다.
   */
  samePhone(got: string[], sub: { device?: string; iphone?: boolean; endpoint: string }, iphoneSubs: number): boolean {
    if (!sub.endpoint.startsWith('https://web.push.apple.com/') || sub.iphone === false) return false
    const theirs = sub.device ? this.o.ip?.(sub.device) : undefined
    return this.regs.list().some((r) => {
      if (!r.iphone || !got.includes(r.device)) return false
      if (r.device === sub.device) return true
      const mine = this.o.ip?.(r.device)
      if (mine && mine === theirs) return true
      if (mine && theirs && isTailscaleIp(mine) && isTailscaleIp(theirs)) return false
      return iphoneSubs === 1
    })
  }

  // ── 위젯과 실시간 현황 ──

  /** 대화나 승인이 바뀔 때마다 부른다. 달라진 것이 없으면 아무 일도 하지 않는다 */
  pulse(p: PhonePulse): void {
    const was = this.last
    const now = { running: [...p.running].sort(), asks: [...p.asks].sort() }
    if (was && was.running.join() === now.running.join() && was.asks.join() === now.asks.join()) return
    this.last = now
    if (!this.regs.list().length) return
    if (was) this.widgets(now.asks.length > was.asks.length)
    this.lives(now)
  }

  private later(fn: () => void, ms: number): void {
    if (this.o.schedule) this.o.schedule(fn, ms)
    else setTimeout(fn, ms).unref?.()
  }

  private widgets(ask: boolean): void {
    const at = Math.max(this.now() + 2000, this.widgetAt + (ask ? WIDGET_ASK_GAP_MS : WIDGET_GAP_MS))
    if (this.widgetDue !== null && this.widgetDue <= at) return
    this.widgetDue = at
    this.later(() => {
      if (this.widgetDue !== at) return
      this.widgetDue = null
      this.widgetAt = this.now()
      for (const r of this.regs.list()) if (r.widget) void this.post(r, 'widget', { aps: { 'content-changed': true } }, { 'apns-push-type': 'widgets' }, 'widget')
    }, at - this.now())
  }

  private lives(p: PhonePulse): void {
    for (const r of this.regs.list()) {
      const l = r.live
      if (!l) continue
      if (this.now() - l.at > LIVE_MAX_MS) {
        this.regs.patch(r.device, { live: undefined })
        continue
      }
      const run = p.running.includes(l.chat)
      if (run) this.worked.add(r.device)
      const next = p.asks.includes(l.chat) ? 'ask' : run ? 'sent' : this.worked.has(r.device) ? 'answer' : null
      if (!next || next === (this.shown.get(r.device) ?? 'sent')) continue
      if (next !== 'answer') this.shown.set(r.device, next)
      this.later(() => void this.live(r.device, l.token, next), next === 'answer' ? LIVE_GRACE_MS : 0)
    }
  }

  private async live(device: string, token: string, phase: 'sent' | 'ask' | 'answer'): Promise<void> {
    const r = this.regs.list().find((x) => x.device === device)
    // 앱이 스스로 끝맺었거나 새 받아쓰기로 바뀌었다
    if (!r?.live || r.live.token !== token) return
    const t = Math.floor(this.now() / 1000)
    const end = phase === 'answer'
    if (end) {
      // 그 사이 다시 일을 시작했거나 승인을 기다린다
      if (this.last?.running.includes(r.live.chat) || this.last?.asks.includes(r.live.chat)) return
      this.worked.delete(device)
      this.shown.delete(device)
    }
    // Date는 2001-01-01부터 센 초다 (Swift JSONDecoder의 기본). 소리는 내지 않는다: 알림이 따로 울린다
    const aps = { timestamp: t, event: end ? 'end' : 'update', 'content-state': { phase, since: t - 978_307_200 }, ...(end ? { 'dismissal-date': t + 600 } : { 'stale-date': t + 1800 }) }
    await this.post(r, 'live', { aps }, { 'apns-push-type': 'liveactivity', 'apns-priority': phase === 'sent' ? '5' : '10', 'apns-expiration': String(t + 1800) }, `live:${phase}`)
    if (end && this.regs.list().find((x) => x.device === device)?.live?.token === token) this.regs.patch(device, { live: undefined })
  }
}
