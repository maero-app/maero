import http from 'node:http'
import https from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { createReadStream } from 'node:fs'
import { isIP } from 'node:net'
import { WebSocketServer, WebSocket } from 'ws'
import { RateLimiter, safeEqual, sessionCookieValue } from './auth'
import type { GlobalLimiter } from './auth'
import { detectAddresses, detectMagicDnsNames, isAllowedPeer, isTailscaleIp, normalizeIp } from './net'
import { modePolicy } from './modes'
import type { ModePolicy } from './modes'
import type { DeviceStore, PairingCodes } from './devices'
import type { AccessLog } from './access-log'
import type { MacGrant, PermissionRequest, RemoteAccessEntry, RemoteAddress, RemoteDevice, WidgetSummary, WidgetTokenInfo, WidgetTokenIssued } from '@shared/types'
import type { ServerInfo } from '@shared/mac-remote'
import type { LocalAddress } from './net'
import { ASSETS_BY_LANG, ASSET_VERSION } from './mobile-ui'
import { MacFileError } from './mac-files'
import { MacApproveError, MacGrantError, MacScopeError, checkMacRpc, grantOf, macEvent, macHttp, macResult } from './mac-scope'
import type { TermClient, TermPeer } from './mac-terminals'
import { langCookie, localizeArgs, localizeHttp, localizeResult, phoneLang } from './phone-lang'
import { isLanguageSetting } from '@shared/i18n/core'
import type { Lang, LanguageSetting } from '@shared/i18n/core'
import { wire } from '@shared/i18n/wire'
import { MAX_AUDIO_BYTES, VoiceError, audioExt } from './voice'
import { SecretGone } from '../secret-input'
import { handleAttach } from './attach'
import { LOCKED_MESSAGE, LockError, SHARED_KEY } from './lock'
import type { LockGate, LockSite, PhoneLock } from './lock'
import { parseLockReport } from './lock-report'
import type { LockAddr, LockReportLog } from './lock-report'
import { parseLinkReports, parseTapReports } from './link-log'
import type { LinkLog } from './link-log'
import { SendUnsure } from './send-once'
import { handleImage } from './genimage'
import { artifacts } from './artifacts'
import type { ArtifactStore } from './artifacts'
import type { AttachCtx, AttachStore } from './attach'
import { pushRoute } from './push'
import type { PushService } from './push'
import { SELF_MESSAGE, isApproval, peerBlock } from './self-peer'
import type { Peer } from './self-peer'
import type { ConvClient } from './conversation'
import { isWidgetToken } from './widget'
import type { WidgetTokenStore } from './widget'

export interface RemoteServerOptions {
  port: number
  /** 지금 유효한 접속 토큰 (없으면 모든 요청 거부) */
  token(): string | null
  /** 폰이 부르는 메서드. 허용 목록 검사는 여기서 한다 */
  /** open: 이 연결의 잠금이 지금 풀려 있는가. mac: 부른 쪽이 연결한 맥이면 그 기기 id */
  call(method: string, args: unknown[], open?: () => boolean, mac?: string): Promise<unknown>
  listAddrs?: () => LocalAddress[]
  /** Tailscale Serve(HTTPS)로 들어올 때 쓰는 이 기기의 MagicDNS 이름 */
  listNames?: () => Promise<string[]> | string[]
  isPeerAllowed?: (ip: string | undefined) => boolean
  /** 폰 음성 입력: 녹음을 글자로. 없으면 /api/voice는 404 */
  voice?: (audio: Buffer, contentType: string | undefined) => Promise<{ text: string; audioMs: number }>
  /** 폰 첨부 업로드·썸네일(/api/attach). 없으면 404 */
  attach?: AttachStore
  /** 폰 잠금(Face ID): 잠긴 연결에는 채팅 탭 목록을 보내지 않는다 (lock.ts). 없으면 잠금이 없다 */
  lock?: { store: PhoneLock; gate: LockGate; report?: Pick<LockReportLog, 'write'> }
  /** 폰 승인 알림(Web Push): /api/push/*. 없으면 404 */
  push?: PushService
  /** 승인 처리 내역(/api/perms/history, GET). 없으면 404 */
  permHistory?: () => unknown[]
  /** 폰 음성 대화. conv.* 메시지와 바이너리(마이크 조각)는 이 허브가 받는다. 없으면 conv.*는 unknown method */
  conv?: { handle(client: ConvClient, method: string, args: unknown[]): unknown; audio(client: ConvClient, data: Buffer): void; drop(client: ConvClient): void }
  /** 폰이 지금 보고 있는 대화 (ui.visible). 연결마다 기억하고 끊기면 지운다. 없으면 ui.visible은 unknown method */
  views?: { handle(client: object, args: unknown[]): unknown; drop(client: object): void }
  /** 상대가 이 맥의 프로그램인가 (self-peer.ts). 그러면 보기와 거부만 받는다. 없으면 보지 않는다 */
  selfPeer?: (req: IncomingMessage) => Promise<Peer>
  /** 폰 승인을 받지 않을 이유 (기기·잠금 파일이 앱 밖에서 바뀐 때). 접속과 나머지는 그대로다 */
  approvalBlock?: () => string | null
  rescanMs?: number
  /** 폰에 핑을 보내는 간격 (시험에서 줄인다) */
  pingMs?: number
  /** 폰이 붙고 끊긴 기록 */
  linkLog?: Pick<LinkLog, 'write'>
  onChange?: () => void
  /** 언어를 고른 적이 없는 폰의 기본값 (없으면 한국어) */
  language?: () => LanguageSetting
  /** 접속 모드 정책 (없으면 Tailscale 모드: 기존 동작 그대로) */
  policy?: ModePolicy
  /** policy.tls일 때 이름(IP·호스트명) 목록에 맞는 서버 인증서 (TlsManager.serverFor) */
  tls?: (names: string[]) => Promise<{ key: string; cert: string }>
  /** IP 말고 받는 호스트 이름: mDNS(<이름>.local). Host 검사와 인증서 이름에 들어간다 */
  hostNames?: () => HostName[]
  /** 짝 맺은 기기 토큰 저장소. 있으면 기기 토큰(쿠키 ride_dev·Bearer d1.*)을 받는다 */
  devices?: DeviceStore
  /** 1회용 짝 코드 (POST /pair). 집 LAN·Tailscale 출발지만 */
  pairing?: PairingCodes
  /** 출발지와 상관없는 전체 실패 한도 (넘으면 새 로그인·짝 맺기를 잠근다) */
  global?: GlobalLimiter
  /** CA 받기 페이지 (HTTP, port+1, LAN 출발지·LAN 주소에만 연다) */
  bootstrap?: BootstrapPages
  /** 접속 로그 (짝 맺기·로그인 시도) */
  log?: AccessLog
  /** 붙은 쪽에 알리는 이 맥의 이름·판·기능 (server.info). 없으면 unknown method */
  info?: (device?: string) => ServerInfo
  /** 연결한 다른 맥의 파일 보기와 터미널. 권한은 부르기 전후로 여기서 본다. 없으면 unknown method */
  mac?: { handle(client: TermClient, peer: TermPeer, method: string, args: unknown[]): unknown; drop(client: TermClient): void }
  /** 이 승인 요청이 위험한가 (mac-approval.ts). id로 물으면 지금 기다리는 카드에서 찾는다. 없으면 모두 위험으로 본다 */
  macRisk?: (req: PermissionRequest | string) => boolean
  /** 연결한 맥이 스스로 등록을 지운다 (device.leave). 그 기기의 연결은 부른 쪽이 끊는다 */
  leave?: (device: string) => void
  /**
   * 폰 위젯(읽기 전용). w1. 토큰은 GET /api/widget/summary 하나만 받고 다른 모든 경로·WebSocket은 거부한다.
   * 토큰 발급·폐기(/api/widget/tokens*)는 기기 인증(쿠키·d1, Tailscale 모드의 공용 토큰)으로만 한다. 없으면 404
   */
  widget?: { tokens: WidgetTokenStore; summary(locked: boolean): WidgetSummary; issue(name: unknown, device?: string): WidgetTokenIssued; list(): WidgetTokenInfo[]; revoke(id: unknown): boolean }
  onPaired?: (d: RemoteDevice) => void
  /** 작업 결과물 뷰어(/av/<서명 토큰>/…). 기본은 공용 저장소(artifacts.ts). 토큰은 로그인된 RPC로만 나간다 */
  artifacts?: ArtifactStore
}

export interface HostName {
  name: string
  kind: 'mdns'
}

export interface BootstrapPages {
  /** 안내 HTML (host는 요청 Host 헤더, 링크를 만들 때 쓴다) */
  page(host: string, lang?: Lang): string
  pem(): string
  der(): Buffer
  mobileconfig(): string
}

export interface RemoteServerStatus {
  running: boolean
  port: number
  addresses: RemoteAddress[]
  /** CA 받기 페이지 주소 (LAN 전용 HTTP) */
  bootstrap: string[]
  /** 붙어 있는 폰 (연결한 다른 맥은 빼고) */
  devices: number
  /** 붙어 있는 다른 맥 */
  macs: number
  error?: string
}

type Srv = http.Server | https.Server
/** _front: 앱이 앞에 있다고 알려 온 연결, _pong: 지난 핑에 답했는가. _missed: 답하지 않은 핑 수, _seen: 화면에 보인다고 알려 왔는가, _n·_at·_why: 기록용 순번·붙은 시각·맥이 끊은 이유. _k: 이 연결이 가진 잠금 풀림 키, _quit: 잠기면 이 연결의 보는 중 표시를 끝낸다 */
type Client = WebSocket & { _srv?: Srv; _dev?: string; /** 연결한 다른 맥이다 (mac-scope.ts) */ _mac?: boolean; _k?: string; _quit?: () => void; /** 이 연결의 터미널 구독을 끊는다 */ _ungrant?: () => void; _front?: boolean; _pong?: boolean; _lang?: Lang; _n?: number; _at?: number; _missed?: number; _seen?: boolean; _why?: 'dead' | 'full' | 'mac' }

const LOOPBACK = '127.0.0.1'
const COOKIE = 'ride_remote'
/** 짝 맺은 기기 쿠키 (값은 기기 토큰 원문, HttpOnly) */
const DEV_COOKIE = 'ride_dev'
const DEV_MAX_AGE = 60 * 60 * 24 * 400
/** 앱 잠금 풀림 키 쿠키 (HttpOnly). 유효한지는 맥의 메모리가 정한다: 맥이 다시 켜지거나 간격이 지나면 쓸모없다 */
const LOCK_COOKIE = 'ride_lk'
/** 잠겨 있어도 받는 HTTP 경로. 나머지(이미지·첨부·음성·승인 내역·알림 설정)는 423 */
const LOCK_HTTP = new Set(['/api/push/pending', '/api/push/key', '/api/push/subscribe', '/api/push/app', '/api/logout'])
const MAX_BODY = 4096
const MAX_CLIENTS = 8
/** 이만큼 잇따라 핑에 답하지 않으면 죽은 연결로 본다 (30초마다이므로 2분) */
const DEAD_PINGS = 4
const VOICE_PER_MIN = 12

function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (h ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  return out
}

/** 음성 허브가 직접 보내는 이벤트(JSON 글) */
function hubText(lang: Lang, d: string): string {
  if (lang === 'ko' || !/[가-힣]/.test(d)) return d
  const o = JSON.parse(d) as { e: string; a: unknown[] }
  return JSON.stringify({ ...o, a: localizeArgs(lang, o.e, o.a) })
}

/** Range: bytes=a-b | a- | -n 하나만. 없으면 null, 맞지 않으면 'bad' (416) */
export function parseRange(h: string | undefined, size: number): [number, number] | null | 'bad' {
  if (!h) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(h.trim())
  if (!m || (!m[1] && !m[2])) return null
  let start: number
  let end: number
  if (!m[1]) {
    const n = Number(m[2])
    if (!n) return 'bad'
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  }
  if (start >= size || start > end) return 'bad'
  return [start, end]
}

/**
 * 맥의 마에로에 붙는 원격 접속 서버. 모드 정책(policy)에 따라
 * - tailscale: Tailscale 주소와 127.0.0.1(Tailscale Serve)에만 HTTP, 공용 토큰 쿠키(+짝 맺은 기기)
 * - lan: 같은 주소에 자체 HTTPS, 짝 맺은 기기만
 */
export class RemoteServer {
  private servers = new Map<string, Srv>()
  /** Tailscale Serve(같은 맥의 tailscaled)가 붙는 127.0.0.1 리스너. MagicDNS Host만 받는다 */
  private loopback: http.Server | null = null
  /** CA 받기 페이지(HTTP, port+1). LAN 주소마다 */
  private boot = new Map<string, http.Server>()
  private wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 }) // 로그인한 폰만 붙는다. 긴 글과 규칙이 64KB를 넘을 수 있다
  private clients = new Set<Client>()
  private limiter = new RateLimiter()
  /** 위젯 토큰 실패는 따로 센다: 해지된 폰의 위젯이 계속 물어도 같은 IP의 짝 맺기·로그인이 막히지 않는다 */
  private widgetLimiter = new RateLimiter()
  private voiceHits = new Map<string, number[]>()
  private timer: NodeJS.Timeout | null = null
  private ping: NodeJS.Timeout | null = null
  /** 앱을 켠 뒤 붙은 폰 연결 수 (기록의 순번) */
  private count = 0
  private running = false
  private error: string | undefined
  private names = new Set<string>()
  private namesAt = 0
  private policy: ModePolicy
  private tlsKey = ''
  private tlsMat: { key: string; cert: string } | null = null

  constructor(private o: RemoteServerOptions) {
    this.policy = o.policy ?? modePolicy('tailscale')
  }

  private addrs = () => (this.o.listAddrs ?? detectAddresses)().filter((a) => this.policy.bind !== 'tailscale' || a.kind === 'tailscale')
  private hosts = (): HostName[] => this.o.hostNames?.() ?? []
  private hostOf = (req: IncomingMessage) => (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase()
  private srvOf = (req: IncomingMessage) => (req.socket as unknown as { server?: Srv }).server
  private isLoop = (req: IncomingMessage) => !!this.loopback && this.srvOf(req) === this.loopback

  /** 받을 출발지인가 (집 LAN·Tailscale). 소켓 주소만 본다 (X-Forwarded-For 같은 헤더는 믿지 않는다) */
  private peerOk(req: IncomingMessage): boolean {
    const ip = normalizeIp(req.socket.remoteAddress)
    if (this.isLoop(req)) return ip === LOOPBACK
    return (this.o.isPeerAllowed ?? (this.policy.bind === 'tailscale' ? isTailscaleIp : isAllowedPeer))(ip)
  }

  async start(): Promise<void> {
    if (this.running) return
    this.running = true
    await this.rescan()
    this.timer = setInterval(() => void this.rescan(), this.o.rescanMs ?? 10_000)
    this.ping = setInterval(() => {
      for (const c of this.clients) {
        if (c.readyState !== WebSocket.OPEN) continue
        // 답이 없는 연결(전파가 끊긴 폰)이 잠금 풀림을 붙들고 있지 않게 한다. 답이 돌아오면 pong에서 다시 이어진다
        if (c._pong === false) this.o.lock?.store.leave(c._k, c, true)
        if (this.locked(c._dev, c._k)) c._quit?.()
        c._missed = c._pong === false ? (c._missed ?? 0) + 1 : 0
        // 잠깐 느린 폰은 두고, 오래 답이 없는 연결만 정리한다. 폰이 돌아오면 끊긴 것을 바로 알고 새로 붙는다
        if (c._missed >= DEAD_PINGS) {
          this.cut(c, 'dead')
          continue
        }
        c._pong = false
        c.ping()
      }
    }, this.o.pingMs ?? 30_000)
  }

  async stop(): Promise<void> {
    this.running = false
    if (this.timer) clearInterval(this.timer)
    if (this.ping) clearInterval(this.ping)
    this.timer = this.ping = null
    for (const c of this.clients) this.cut(c, 'mac')
    this.clients.clear()
    await Promise.all([...this.servers.keys()].map((a) => this.drop(a)))
    await Promise.all([...this.boot.keys()].map((a) => this.dropBoot(a)))
    await this.dropLoopback()
    this.o.onChange?.()
  }

  private cut(c: Client, why: 'dead' | 'full' | 'mac'): void {
    c._why = why
    c.terminate()
  }

  /** 자리가 다 찼으면 핑에 답하지 않는 연결 가운데 가장 오래된 것을 비운다. 모두 답하고 있으면 false */
  private room(): boolean {
    if (this.clients.size < MAX_CLIENTS) return true
    const dead = [...this.clients].filter((c) => c._missed).sort((a, b) => b._missed! - a._missed!)[0]
    if (!dead) return false
    this.cut(dead, 'full')
    this.clients.delete(dead)
    return true
  }

  /** 토큰을 재발급하면 열려 있는 연결을 모두 끊는다 */
  disconnectAll(): void {
    for (const c of this.clients) this.cut(c, 'mac')
    this.clients.clear()
    this.o.onChange?.()
  }

  /** 기기를 해지하면 그 기기의 연결을 끊는다 */
  disconnectDevice(id: string): void {
    for (const c of [...this.clients]) if (c._dev === id) this.cut(c, 'mac')
  }

  /** 켜 준 것이 바뀌었다: 껐으면 붙어 있던 터미널을 바로 떼고, 지금 권한을 알린다 */
  grantsChanged(id: string): void {
    for (const c of this.clients) {
      if (c._dev !== id || !c._mac) continue
      if (!this.granted(id, 'terminal')) c._ungrant?.()
      if (c.readyState === WebSocket.OPEN) c.send(JSON.stringify({ e: 'mac:grants', a: [this.o.info?.(id).grants ?? {}] }))
    }
  }

  /** 연결한 맥 하나에만 알린다 */
  tellMac(id: string, channel: string): void {
    for (const c of this.clients) if (c._dev === id && c._mac && c.readyState === WebSocket.OPEN) c.send(JSON.stringify({ e: channel, a: [] }))
  }

  private risk = (req: PermissionRequest | string): boolean => this.o.macRisk?.(req) ?? true

  /** 기기 파일이 앱 밖에서 바뀌었으면 켜져 있어도 믿지 않는다 */
  private granted = (id: string | undefined, what: MacGrant): boolean => !!this.o.devices?.can(id, what) && !this.o.approvalBlock?.()

  /** 지금 연결이 하나라도 있는 기기 id */
  connectedDevices(): string[] {
    return [...new Set([...this.clients].map((c) => c._dev).filter((d): d is string => !!d))]
  }

  /** 바인딩할 주소 목록 */
  private wantAddrs(): string[] {
    return this.addrs().map((a) => a.address)
  }

  /** 인증서에 넣을 이름: 감지한 IP + 호스트 이름 */
  private certNames(): string[] {
    return [...new Set([...this.addrs().map((a) => a.address), ...this.hosts().map((h) => h.name)])]
  }

  /** 이름이 바뀌었으면 인증서를 다시 받아 열린 HTTPS 서버에 바로 적용한다 */
  private async refreshTls(): Promise<void> {
    if (!this.policy.tls) return
    if (!this.o.tls) throw new Error('인증서를 만들 수 없습니다')
    const names = this.certNames()
    const key = JSON.stringify(names)
    if (this.tlsMat && key === this.tlsKey) return
    const m = await this.o.tls(names)
    const changed = !this.tlsMat || m.cert !== this.tlsMat.cert
    this.tlsMat = { key: m.key, cert: m.cert }
    this.tlsKey = key
    if (changed) for (const s of this.servers.values()) if (s instanceof https.Server) s.setSecureContext({ key: m.key, cert: m.cert })
  }

  /** 인터페이스를 다시 읽어 새 주소에 열고 사라진 주소는 닫는다 (Tailscale이 켜지거나 IP가 바뀔 때) */
  async rescan(): Promise<void> {
    if (!this.running) return
    await this.refreshNames()
    let err: string | undefined
    try {
      await this.refreshTls()
    } catch (e) {
      err = `인증서를 준비하지 못했습니다: ${(e as Error).message}`.slice(0, 120)
    }
    const want = new Set(err ? [] : this.wantAddrs())
    for (const a of [...this.servers.keys()]) if (!want.has(a)) await this.drop(a)
    for (const a of want) {
      if (this.servers.has(a)) continue
      try {
        await this.listen(a)
      } catch (e) {
        err = (e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `포트 ${this.o.port}번이 이미 사용 중입니다` : `주소 ${a}에 열지 못했습니다`
      }
    }
    // CA 받기 페이지: LAN·Tailscale 주소에만
    const wantBoot = new Set(this.policy.bootstrap && this.o.bootstrap && !err ? this.addrs().map((a) => a.address) : [])
    for (const a of [...this.boot.keys()]) if (!wantBoot.has(a)) await this.dropBoot(a)
    for (const a of wantBoot) {
      if (this.boot.has(a)) continue
      try {
        this.boot.set(a, await this.listenBoot(a))
      } catch {
        err ??= `포트 ${this.o.port + 1}(CA 받기)에 열지 못했습니다`
      }
    }
    // Serve는 자기 Tailscale IP로 되돌아 연결하지 못하므로(hairpin) 루프백으로 받는다. MagicDNS 이름이 있을 때만
    const wantLoop = this.policy.tailscaleServe && this.names.size > 0
    if (!wantLoop) await this.dropLoopback()
    else if (!this.loopback) {
      try {
        this.loopback = (await this.listenOn(LOOPBACK, false)) as http.Server
      } catch {
        err ??= `주소 ${LOOPBACK}에 열지 못했습니다`
      }
    }
    const changed = err !== this.error
    this.error = err
    if (changed) this.o.onChange?.()
  }

  /** MagicDNS 이름을 다시 읽는다 (CLI 호출이라 60초에 한 번만, Tailscale 모드만) */
  private async refreshNames(): Promise<void> {
    if (!this.policy.tailscaleServe) {
      this.names = new Set()
      return
    }
    if (Date.now() - this.namesAt < 60_000) return
    this.namesAt = Date.now()
    try {
      this.names = new Set((await (this.o.listNames ?? detectMagicDnsNames)()).map((n) => n.toLowerCase()))
    } catch {
      this.names = new Set()
    }
  }

  private async listen(address: string): Promise<void> {
    this.servers.set(address, await this.listenOn(address, this.policy.tls))
    this.o.onChange?.()
  }

  private listenOn(address: string, tls: boolean): Promise<Srv> {
    return new Promise((resolve, reject) => {
      const handler = (req: IncomingMessage, res: ServerResponse) => this.onRequest(req, res)
      const s: Srv = tls && this.tlsMat ? https.createServer({ key: this.tlsMat.key, cert: this.tlsMat.cert, minVersion: 'TLSv1.2', maxHeaderSize: 8192 }, handler) : http.createServer({ maxHeaderSize: 8192 }, handler)
      s.headersTimeout = 10_000
      s.requestTimeout = 30_000
      s.on('upgrade', (req, sock, head) => this.onUpgrade(req, sock, head))
      // TLS 핸드셰이크 실패(CA를 아직 신뢰하지 않은 폰 등)는 조용히 닫는다
      s.on('tlsClientError', (_e: Error, sock: Duplex) => sock.destroy())
      s.once('error', reject)
      s.listen({ host: address, port: this.o.port }, () => {
        s.removeListener('error', reject)
        s.on('error', () => {})
        resolve(s)
      })
    })
  }

  private listenBoot(address: string): Promise<http.Server> {
    return new Promise((resolve, reject) => {
      const s = http.createServer({ maxHeaderSize: 8192 }, (req, res) => this.onBoot(req, res))
      s.headersTimeout = 10_000
      s.requestTimeout = 15_000
      s.once('error', reject)
      s.listen({ host: address, port: this.o.port + 1 }, () => {
        s.removeListener('error', reject)
        s.on('error', () => {})
        resolve(s)
      })
    })
  }

  private close(s: Srv): Promise<void> {
    for (const c of [...this.clients]) if (c._srv === s) this.cut(c, 'mac')
    return new Promise((r) => {
      s.close(() => r())
      s.closeAllConnections()
    })
  }

  private dropLoopback(): Promise<void> {
    const s = this.loopback
    this.loopback = null
    return s ? this.close(s) : Promise.resolve()
  }

  private drop(address: string): Promise<void> {
    const s = this.servers.get(address)
    this.servers.delete(address)
    return s ? this.close(s) : Promise.resolve()
  }

  private dropBoot(address: string): Promise<void> {
    const s = this.boot.get(address)
    this.boot.delete(address)
    return s ? this.close(s) : Promise.resolve()
  }

  status(): RemoteServerStatus {
    const p = this.policy
    const port = this.o.port
    const open = this.servers.size > 0
    const scheme = p.tls ? 'https' : 'http'
    const ips = this.addrs().filter((a) => this.servers.has(a.address))
    const hostAddrs: RemoteAddress[] = open ? this.hosts().map((h) => ({ address: h.name, kind: h.kind, url: `${scheme}://${h.name}:${port}` })) : []
    return {
      running: this.running,
      port,
      addresses: [
        ...hostAddrs,
        ...ips.map((a) => ({ address: a.address, kind: a.kind, url: `${scheme}://${a.address}:${port}` })),
        // Tailscale Serve가 443에서 받아 이 서버로 넘기는 HTTPS 주소 (Serve를 켜 둔 경우에만 닿는다)
        ...(open ? [...this.names].map((n) => ({ address: n, kind: 'tailscale' as const, url: `https://${n}` })) : [])
      ],
      bootstrap: [...this.boot.keys()].map((a) => `http://${a}:${port + 1}/`),
      devices: [...this.clients].filter((c) => !c._mac).length,
      macs: [...this.clients].filter((c) => c._mac).length,
      error: this.error
    }
  }

  /** 연결된 모든 폰에 이벤트를 보낸다. 값은 호출하는 쪽이 이미 걸러 둔 것이다 */
  broadcast(channel: string, args: unknown[]): void {
    if (!this.clients.size) return
    const t = this.o.token()
    const pack = (a: unknown[]) => {
      const m = JSON.stringify({ e: channel, a })
      return t ? m.split(t).join('[redacted]') : m
    }
    const same = new Map<Lang, string>()
    for (const c of this.clients) {
      if (c.readyState !== WebSocket.OPEN) continue
      if (c._mac) {
        const a = macEvent(channel, args, this.risk)
        if (a) c.send(pack(localizeArgs(c._lang ?? 'ko', channel, a)))
        continue
      }
      const lk = this.o.lock
      if (lk?.store.enabled(c._dev ?? SHARED_KEY)) {
        const locked = this.locked(c._dev, c._k)
        if (locked) c._quit?.()
        const a = lk.gate.event(channel, args, locked)
        if (a) c.send(pack(localizeArgs(c._lang ?? 'ko', channel, a, locked)))
      } else {
        const lang = c._lang ?? 'ko'
        if (!same.has(lang)) same.set(lang, pack(localizeArgs(lang, channel, args)))
        c.send(same.get(lang)!)
      }
    }
  }

  /** 붙어 있고 잠기지 않은 폰 연결 수 */
  openClients(): number {
    return [...this.clients].filter((c) => c.readyState === WebSocket.OPEN && !c._mac && !c._missed && !this.locked(c._dev, c._k)).length
  }

  /** 이 기기의 연결이 지금 잠겨 있는가 */
  private locked(device: string | undefined, k: unknown): boolean {
    return !!this.o.lock?.store.blocked(device ?? SHARED_KEY, k)
  }

  private lockKey(req: IncomingMessage): string | undefined {
    const k = parseCookies(req.headers.cookie)[LOCK_COOKIE]
    return k && k.length <= 100 ? k : undefined
  }

  private lockCookie(k: string): string {
    // 쓸 수 있는 곳이 https 이름 주소뿐이라 늘 Secure다
    return `${LOCK_COOKIE}=${k}; HttpOnly; SameSite=Strict; Path=/; Secure; Max-Age=${k ? 60 * 60 * 24 * 30 : 0}`
  }

  private lockSite(req: IncomingMessage): LockSite {
    return { origin: `${this.secure(req) ? 'https' : 'http'}://${req.headers.host}`, host: this.hostOf(req), secure: this.secure(req) }
  }

  /** POST /api/lock/begin·finish·report(실패 기록). 인증은 위에서 통과했다. fetch로 받는 이유: 17.4 전 iOS는 사용자 탭의 허락을 fetch 너머로만 이어 준다 */
  private onLock(req: IncomingMessage, res: ServerResponse, url: URL, device: string | undefined): void {
    const store = this.o.lock!.store
    const site = this.lockSite(req)
    const key = device ?? SHARED_KEY
    const step = url.pathname === '/api/lock/begin' ? 'begin' : url.pathname === '/api/lock/finish' ? 'finish' : url.pathname === '/api/lock/report' ? 'report' : null
    const addr: LockAddr = isIP(site.host.replace(/^\[|\]$/g, '')) ? 'ip' : site.secure ? 'https-name' : 'http'
    if (!step) return this.json(res, req, 404, { error: 'not found' })
    if (req.method !== 'POST') return this.json(res, req, 405, { error: 'method not allowed' })
    if (!this.checkOrigin(req) || req.headers.origin === undefined) {
      // 폰의 보고도 같은 이유로 거부되므로 맥이 대신 적는다
      if (step !== 'report') this.o.lock!.report?.write({ step, error: 'BadOrigin', page: null, standalone: null, pkc: null, uvpaa: null }, addr)
      return this.json(res, req, 403, { error: 'bad origin' })
    }
    this.readJson(req, res, (j) => {
      try {
        if (step === 'report') {
          this.o.lock!.report?.write(parseLockReport(j), addr)
          return this.json(res, req, 200, { ok: true })
        }
        if (step === 'begin') return this.json(res, req, 200, store.begin(key, j.op, site, j.ref))
        const r = store.finish(key, j, site)
        const cookie: Record<string, string> = r.k ? { 'Set-Cookie': this.lockCookie(r.k) } : r.on ? {} : { 'Set-Cookie': this.lockCookie('') }
        // 켜기 전에 브라우저가 저장해 둔 이미지로 잠금을 피해 가지 못하게 지운다
        this.json(res, req, 200, r, { ...cookie, ...(j.op === 'enable' ? { 'Clear-Site-Data': '"cache"' } : {}) })
      } catch (e) {
        this.json(res, req, 400, { error: 'rejected', message: String((e as Error).message).slice(0, 200) })
      }
    })
  }

  // ── 공통 검사 ──

  /** Host가 우리가 받는 IP·이름인지 (DNS rebinding 방어) */
  private checkHost(req: IncomingMessage): boolean {
    const host = this.hostOf(req)
    // 루프백 소켓은 MagicDNS 이름으로만 받는다 (브라우저의 127.0.0.1·rebinding 요청 차단)
    if (this.isLoop(req)) return this.isSecureHost(req)
    const named = this.hosts().some((h) => h.name === host)
    return named || this.servers.has(host) || this.isSecureHost(req)
  }

  /** Serve 경유 HTTPS 요청인가. 프록시 헤더는 믿지 않고 Host가 MagicDNS 이름인지로만 판단한다 */
  private isSecureHost(req: IncomingMessage): boolean {
    return this.names.has(this.hostOf(req))
  }

  /** 브라우저 입장에서 https 출처인가 (자체 TLS, Tailscale Serve) */
  private secure(req: IncomingMessage): boolean {
    return this.policy.tls || this.isSecureHost(req)
  }

  /** Origin이 있으면 같은 출처여야 한다 */
  private checkOrigin(req: IncomingMessage): boolean {
    const o = req.headers.origin
    if (o === undefined) return true
    return o === `${this.secure(req) ? 'https' : 'http'}://${req.headers.host}`
  }

  /** 인증: 짝 맺은 기기 토큰(쿠키·Bearer d1.*) 또는 공용 토큰(Tailscale 모드만). 기기면 id를 돌려준다 */
  private auth(req: IncomingMessage, ip: string): { ok: boolean; device?: string } {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    const token = this.policy.legacyToken ? this.o.token() : null
    if (bearer !== undefined) {
      if (bearer.startsWith('d1.')) {
        const id = this.o.devices?.verify(bearer) ?? null
        if (id) return this.seen(id, ip)
      } else if (token && safeEqual(bearer, token)) return { ok: true }
      this.fail(ip)
      return { ok: false }
    }
    const cookies = parseCookies(req.headers.cookie)
    const dev = cookies[DEV_COOKIE]
    if (dev) {
      const id = this.o.devices?.verify(dev) ?? null
      if (id) return this.seen(id, ip)
    }
    const c = cookies[COOKIE]
    return { ok: !!token && !!c && safeEqual(c, sessionCookieValue(token)) }
  }

  private seen(id: string, ip: string): { ok: true; device: string } {
    this.o.devices?.touch(id, ip)
    return { ok: true, device: id }
  }

  private fail(ip: string): void {
    this.limiter.fail(ip)
    this.o.global?.fail()
  }

  /** 로그인·짝 맺기에 성공했다. 위젯 요청은 맞는 토큰이어도 여기를 부르지 않는다 (다른 실패 횟수를 지우지 못하게) */
  private passed(ip: string): void {
    this.limiter.ok(ip)
    this.widgetLimiter.ok(ip)
  }

  private devCookie(req: IncomingMessage, value: string, maxAge: number): string {
    return `${DEV_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${this.secure(req) ? '; Secure' : ''}`
  }

  private headers(extra: Record<string, string | string[]> = {}, host?: string, secure = false): Record<string, string | string[]> {
    const h = host ?? ''
    return {
      ...(secure ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
      'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; manifest-src 'self'; connect-src 'self' ${secure ? 'wss' : 'ws'}://${h}; frame-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cross-Origin-Opener-Policy': 'same-origin',
      ...extra
    }
  }

  private reply(res: ServerResponse, req: IncomingMessage, code: number, body: string | Buffer, type = 'application/json; charset=utf-8', extra: Record<string, string | string[]> = {}): void {
    if (res.headersSent) return
    res.writeHead(code, this.headers({ 'Content-Type': type, ...extra }, req.headers.host, this.secure(req)))
    res.end(body)
  }

  private json = (res: ServerResponse, req: IncomingMessage, code: number, obj: unknown, extra: Record<string, string | string[]> = {}) =>
    this.reply(res, req, code, JSON.stringify(localizeHttp(this.langOf(req).lang, (req.url ?? '').split('?')[0], obj)), undefined, extra)

  private langOf = (req: IncomingMessage) => phoneLang(req.headers, this.o.language?.())

  private logEntry(e: Omit<RemoteAccessEntry, 'ts'>): void {
    this.o.log?.write({ ts: Date.now(), ...e })
  }

  // ── HTTP ──

  private onRequest(req: IncomingMessage, res: ServerResponse): void {
    const ip = normalizeIp(req.socket.remoteAddress)
    // 결과물 뷰어의 서명 토큰은 접속 로그에 남기지 않는다
    const path = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/av\/[^/]+/, '/av/[token]')
    const ctx: { device?: string; note?: string } = {}
    // 받지 않는 출발지와 짝 맺기·로그인 시도를 접속 로그에 남긴다
    const allowed = this.peerOk(req)
    if (this.o.log && (!allowed || path === '/pair' || path === '/auth')) {
      res.on('finish', () => this.logEntry({ ip, method: req.method ?? '', path, status: res.statusCode, device: ctx.device, note: ctx.note }))
    }
    if (!allowed) return this.json(res, req, 403, { error: 'forbidden' })
    this.route(req, res, ip, ctx)
  }

  private tooMany(req: IncomingMessage, res: ServerResponse, wait: number): void {
    this.json(res, req, 429, { error: 'too many attempts' }, { 'Retry-After': String(Math.ceil(wait / 1000)) })
  }

  private route(req: IncomingMessage, res: ServerResponse, ip: string, ctx: { device?: string; note?: string }): void {
    if (!this.checkHost(req)) return this.json(res, req, 421, { error: 'bad host' })
    const wait = this.limiter.blocked(ip)
    if (wait) return this.tooMany(req, res, wait)

    const url = new URL(req.url ?? '/', 'http://x')
    const method = req.method ?? 'GET'

    // 공개 정적 파일: 비밀이 없는 껍데기 (다른 주소에서 기기 토큰을 넘겨받으려면 앱이 먼저 떠야 한다)
    const asset = method === 'GET' && url.pathname !== '/' ? ASSETS_BY_LANG[this.langOf(req).lang][url.pathname] : undefined
    if (asset) return this.reply(res, req, 200, asset.body, asset.type, { 'Cache-Control': 'no-cache' })

    // 작업 결과물 뷰어: sandbox iframe 안 페이지는 쿠키를 못 보내므로 서명 토큰(로그인된 RPC로만 발급, 15분)이 인증이다.
    // 응답 헤더(CSP sandbox·frame-ancestors 등)는 artifacts.ts가 정한다. 앱 공통 헤더(frame-ancestors 'none')는 쓰지 않는다
    if (url.pathname.startsWith('/av/')) return this.onArtifact(req, res, url)

    // 위젯 토큰: 읽기 전용 요약 하나만. 다른 어떤 경로(쓰기·로그인·짝 맺기 포함)에도 쓰이지 않는다
    const wb = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    if (isWidgetToken(wb)) return this.onWidgetToken(req, res, ip, url, wb, ctx)

    // 이 맥의 프로그램이 폰인 척 바꾸는 요청을 보내지 못하게 한다 (읽기·로그인·로그아웃은 받는다)
    if (this.o.selfPeer && method !== 'GET' && method !== 'HEAD' && url.pathname !== '/auth' && url.pathname !== '/api/logout') {
      void this.o.selfPeer(req).then((p) => {
        if (p === 'self' || (p === 'unknown' && (url.pathname === '/api/lock/finish' || url.pathname === '/pair'))) return this.json(res, req, 403, { error: 'same-mac', message: SELF_MESSAGE })
        this.routeAuthed(req, res, ip, ctx, url, method)
      })
      return
    }
    this.routeAuthed(req, res, ip, ctx, url, method)
  }

  private routeAuthed(req: IncomingMessage, res: ServerResponse, ip: string, ctx: { device?: string; note?: string }, url: URL, method: string): void {
    if (method === 'POST' && url.pathname === '/auth') return this.onAuth(req, res, ip, ctx)
    if (method === 'POST' && url.pathname === '/pair') return this.onPair(req, res, ip, ctx)

    const a = this.auth(req, ip)
    ctx.device = a.device
    if (method === 'GET' && url.pathname === '/') {
      const l = this.langOf(req)
      const shell = ASSETS_BY_LANG[l.lang]['/index.html']
      // 앱을 열 때마다 고른 언어의 기한을 늘린다
      return this.reply(res, req, a.ok ? 200 : 401, shell.body, shell.type, l.chosen ? { 'Set-Cookie': langCookie(l.setting, this.secure(req)) } : {})
    }
    if (!a.ok) return this.json(res, req, 401, { error: 'unauthorized' })
    if (this.o.devices?.isMac(a.device) && !macHttp(method, url.pathname)) return this.json(res, req, 403, { error: 'mac-scope' })
    if (method === 'GET' && url.pathname === '/api/status') {
      const d = a.device ? this.o.devices?.list().find((x) => x.id === a.device) : undefined
      return this.json(res, req, 200, { ok: true, devices: this.clients.size, v: ASSET_VERSION, lang: this.langOf(req).setting, mode: this.o.policy ? (this.policy.tls ? 'self' : 'tailscale') : 'tailscale', urls: this.status().addresses.map((x) => x.url), device: d ? { id: d.id, name: d.name } : null })
    }
    if (this.o.lock && url.pathname.startsWith('/api/lock/')) return this.onLock(req, res, url, a.device)
    // 앱 잠금: 여기부터는 모두 내용이다. 새 경로도 저절로 막힌다
    const locked = this.locked(a.device, this.lockKey(req))
    if (locked && !LOCK_HTTP.has(url.pathname)) return this.json(res, req, 423, { error: 'locked', message: LOCKED_MESSAGE })
    // 잠금을 켠 기기에는 이미지·파일을 저장해 두지 않게 한다
    const keep: Record<string, string> = this.o.lock?.store.enabled(a.device ?? SHARED_KEY) ? { 'Cache-Control': 'no-store' } : {}
    const media = {
      req,
      url,
      json: (code: number, obj: unknown, extra?: Record<string, string>) => this.json(res, req, code, obj, extra),
      raw: (code: number, type: string, body: Buffer | string, extra?: Record<string, string>) => {
        res.writeHead(code, this.headers({ 'Content-Type': type, ...extra, ...keep }, req.headers.host, this.secure(req)))
        res.end(body)
      }
    }
    if (method === 'GET' && url.pathname === '/api/perms/history' && this.o.permHistory) return this.json(res, req, 200, { items: this.o.permHistory() })
    if (locked && method === 'GET' && url.pathname === '/api/push/pending' && this.o.push) return this.json(res, req, 200, this.o.lock!.gate.push(this.o.push.pending()))
    if (method === 'POST' && url.pathname === '/api/voice' && this.o.voice) return this.onVoice(req, res, ip)
    if (this.o.push && url.pathname.startsWith('/api/push/')) return this.onPush(req, res, url, a.device)
    if (this.o.widget && url.pathname.startsWith('/api/widget/')) return this.onWidgetDevice(req, res, url, a.device)
    if (url.pathname.startsWith('/api/image/')) return handleImage(media)
    if (this.o.attach && (url.pathname === '/api/attach' || url.pathname.startsWith('/api/attach/'))) return handleAttach(this.o.attach, { ...this.uploadCtx(req, res, ip, url), raw: media.raw })
    // 이 폰의 화면 언어. 열려 있는 연결은 폰이 앱을 다시 불러오며 새 언어로 붙는다
    if (method === 'POST' && url.pathname === '/api/lang') {
      if (!this.checkOrigin(req) || req.headers.origin === undefined) return this.json(res, req, 403, { error: 'bad origin' })
      return this.readJson(req, res, (j) => (isLanguageSetting(j.lang) ? this.json(res, req, 200, { ok: true }, { 'Set-Cookie': langCookie(j.lang, this.secure(req)) }) : this.json(res, req, 400, { error: 'bad request' })))
    }
    if (method === 'POST' && url.pathname === '/api/logout') {
      if (!this.checkOrigin(req)) return this.json(res, req, 403, { error: 'bad origin' })
      return this.json(res, req, 200, { ok: true }, { 'Set-Cookie': [`${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${this.secure(req) ? '; Secure' : ''}`, this.devCookie(req, '', 0), ...(this.lockKey(req) ? [this.lockCookie('')] : [])] })
    }
    this.json(res, req, 404, { error: 'not found' })
  }

  private onArtifact(req: IncomingMessage, res: ServerResponse, url: URL): void {
    const secure = this.secure(req)
    const method = req.method ?? 'GET'
    const dest = String(req.headers['sec-fetch-dest'] ?? '')
    ;(this.o.artifacts ?? artifacts).respond(method, url.pathname, url.searchParams, `${secure ? 'https' : 'http'}://${req.headers.host ?? ''}`, dest).then(
      (r) => {
        if (res.headersSent || res.destroyed) return
        const base = { ...(secure ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}), 'Content-Type': r.type, ...r.headers }
        if (!r.file) {
          res.writeHead(r.code, base)
          return res.end(method === 'HEAD' ? undefined : r.body)
        }
        // 파일은 스트리밍으로 (큰 파일을 한꺼번에 읽어 이벤트 루프·WebSocket 핑을 막지 않는다). 동영상·PDF 이어받기용 Range 하나 지원
        const size = r.size ?? 0
        const rg = parseRange(req.headers.range, size)
        if (rg === 'bad') {
          res.writeHead(416, { ...base, 'Content-Range': `bytes */${size}`, 'Content-Length': '0' })
          return res.end()
        }
        const [start, end] = rg ?? [0, size - 1]
        res.writeHead(rg ? 206 : r.code, { ...base, 'Accept-Ranges': 'bytes', 'Content-Length': String(Math.max(0, end - start + 1)), ...(rg ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) })
        if (method === 'HEAD' || size === 0) return res.end()
        const st = createReadStream(r.file, { start, end })
        st.on('error', () => res.destroy())
        res.on('close', () => st.destroy())
        st.pipe(res)
      },
      () => {
        if (res.headersSent) return
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end('error')
      }
    )
  }

  /** 위젯 토큰 요청: GET /api/widget/summary만 200, 나머지는 토큰이 맞아도 403 */
  private onWidgetToken(req: IncomingMessage, res: ServerResponse, ip: string, url: URL, token: string, ctx: { device?: string; note?: string }): void {
    const wait = this.widgetLimiter.blocked(ip)
    if (wait) return this.tooMany(req, res, wait)
    const id = this.o.widget?.tokens.verify(token) ?? null
    if (!id) {
      this.widgetLimiter.fail(ip)
      ctx.note = 'bad widget token'
      return this.json(res, req, 401, { error: 'unauthorized' })
    }
    ctx.device = `widget:${id}`
    if (req.method !== 'GET' || url.pathname !== '/api/widget/summary') {
      ctx.note = 'widget token write denied'
      return this.json(res, req, 403, { error: 'read-only widget token' })
    }
    this.o.widget!.tokens.touch(id)
    this.json(res, req, 200, this.o.widget!.summary(this.widgetLocked(this.o.widget!.tokens.deviceOf(id))))
  }

  /** 위젯은 Face ID를 받을 수 없다: 그 폰이 앱 잠금을 켰으면 풀려 있어도 제목과 답을 뺀다. 어느 폰의 위젯인지 모르면(공용 토큰) 한 대라도 켰을 때 뺀다 */
  private widgetLocked(device: string | undefined): boolean {
    const s = this.o.lock?.store
    return !!s && (device ? s.enabled(device) : s.size > 0)
  }

  /** 기기 인증으로 부르는 위젯 경로: 요약 보기, 토큰 목록·발급·폐기 (POST는 Origin 필수) */
  private onWidgetDevice(req: IncomingMessage, res: ServerResponse, url: URL, device: string | undefined): void {
    const w = this.o.widget!
    const method = req.method ?? 'GET'
    if (method === 'GET' && url.pathname === '/api/widget/summary') return this.json(res, req, 200, w.summary(this.widgetLocked(device)))
    if (method === 'GET' && url.pathname === '/api/widget/tokens') return this.json(res, req, 200, { tokens: w.list() })
    if (method !== 'POST') return this.json(res, req, url.pathname === '/api/widget/tokens' || url.pathname === '/api/widget/summary' ? 405 : 404, { error: 'not found' })
    if (!this.checkOrigin(req) || req.headers.origin === undefined) return this.json(res, req, 403, { error: 'bad origin' })
    if (url.pathname === '/api/widget/tokens') return this.readJson(req, res, (j) => this.json(res, req, 200, w.issue(j.name, device)))
    if (url.pathname === '/api/widget/tokens/revoke') return this.readJson(req, res, (j) => this.json(res, req, 200, { ok: w.revoke(j.id), tokens: w.list() }))
    this.json(res, req, 404, { error: 'not found' })
  }

  /** 폰 승인 알림 경로: 인증은 위에서 통과했다. POST는 Origin·본문 크기를 여기서 검사한다 */
  private onPush(req: IncomingMessage, res: ServerResponse, url: URL, device: string | undefined): void {
    const method = req.method ?? 'GET'
    const run = (body: unknown) =>
      pushRoute(this.o.push!, method, url.pathname, body, { device, iphone: /iPhone/.test(req.headers['user-agent'] ?? '') }).then(
        (r) => this.json(res, req, 200, r),
        (e) => this.json(res, req, (e as Error).message === 'not found' ? 404 : (e as Error).message === 'too fast' ? 429 : 400, { error: String((e as Error).message).slice(0, 80) })
      )
    if (method === 'GET') return void run(null)
    if (method !== 'POST') return this.json(res, req, 405, { error: 'method not allowed' })
    if (!this.checkOrigin(req) || req.headers.origin === undefined) return this.json(res, req, 403, { error: 'bad origin' })
    let size = 0
    const chunks: Buffer[] = []
    let dead = false
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        dead = true
        this.json(res, req, 413, { error: 'too large' })
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      if (dead) return
      let body: unknown = {}
      try {
        if (chunks.length) body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return this.json(res, req, 400, { error: 'bad request' })
      }
      void run(body)
    })
  }

  /** 업로드 경로(첨부)에 넘기는 요청과 응답 도구 */
  private uploadCtx(req: IncomingMessage, res: ServerResponse, ip: string, url: URL): AttachCtx {
    return {
      req,
      res,
      ip,
      url,
      originOk: this.checkOrigin(req),
      json: (code, obj, extra) => this.json(res, req, code, obj, extra),
      raw: (code, type, body, extra) => {
        res.writeHead(code, this.headers({ 'Content-Type': type, ...extra }, req.headers.host, this.secure(req)))
        res.end(body)
      }
    }
  }

  /** 작은 JSON 본문을 읽는다 (MAX_BODY 넘으면 413, 깨졌으면 400) */
  private readJson(req: IncomingMessage, res: ServerResponse, cb: (j: Record<string, unknown>) => void): void {
    let size = 0
    const chunks: Buffer[] = []
    let dead = false
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        dead = true
        this.json(res, req, 413, { error: 'too large' })
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      if (dead) return
      let j: unknown
      try {
        j = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return this.json(res, req, 400, { error: 'bad request' })
      }
      cb(j && typeof j === 'object' ? (j as Record<string, unknown>) : {})
    })
  }

  /** 전체 잠금 중이면 429를 보내고 true */
  private globalLocked(req: IncomingMessage, res: ServerResponse, ctx: { note?: string }): boolean {
    const g = this.o.global?.blocked() ?? 0
    if (!g) return false
    ctx.note = 'global lock'
    this.json(res, req, 429, { error: 'locked', message: '실패가 많아 잠시 잠겼어요. 맥의 마에로에서 확인해 주세요' }, { 'Retry-After': String(Math.ceil(g / 1000)) })
    return true
  }

  /** 로그인: {device: 기기 토큰}(다른 주소로 넘어온 기기) 또는 {token: 공용 토큰}(Tailscale 모드만) → 쿠키 */
  private onAuth(req: IncomingMessage, res: ServerResponse, ip: string, ctx: { device?: string; note?: string }): void {
    if (!this.checkOrigin(req)) return this.json(res, req, 403, { error: 'bad origin' })
    if (this.globalLocked(req, res, ctx)) return
    this.readJson(req, res, (j) => {
      if (typeof j.device === 'string') {
        const id = this.o.devices?.verify(j.device) ?? null
        if (!id) {
          this.fail(ip)
          ctx.note = 'bad device token'
          return this.json(res, req, 401, { error: 'unauthorized' })
        }
        this.passed(ip)
        ctx.device = this.seen(id, ip).device
        return this.json(res, req, 200, { ok: true }, { 'Set-Cookie': this.devCookie(req, j.device, DEV_MAX_AGE) })
      }
      const given = typeof j.token === 'string' ? j.token : ''
      const token = this.policy.legacyToken ? this.o.token() : null
      if (!token || !safeEqual(given, token)) {
        this.fail(ip)
        ctx.note = 'bad token'
        return this.json(res, req, 401, { error: 'unauthorized' })
      }
      this.passed(ip)
      this.json(res, req, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=${sessionCookieValue(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${60 * 60 * 24 * 90}${this.secure(req) ? '; Secure' : ''}` })
    })
  }

  /** 짝 맺기: PC 화면의 1회용 코드 → 이 폰의 기기 토큰. 집 LAN·Tailscale 출발지만 받는다 */
  private onPair(req: IncomingMessage, res: ServerResponse, ip: string, ctx: { device?: string; note?: string }): void {
    if (!this.o.devices || !this.o.pairing) return this.json(res, req, 404, { error: 'not found' })
    if (!this.checkOrigin(req)) return this.json(res, req, 403, { error: 'bad origin' })
    if (this.globalLocked(req, res, ctx)) return
    this.readJson(req, res, (j) => {
      const made = this.o.pairing!.active()?.kind
      if (!this.o.pairing!.consume(j.code)) {
        this.fail(ip)
        ctx.note = 'bad pair code'
        return this.json(res, req, 401, { error: 'bad code', message: '짝 코드가 틀렸거나 만료됐어요. 맥의 마에로에서 새 코드를 만들어 주세요' })
      }
      this.passed(ip)
      const { device, token } = this.o.devices!.add(j.name, ip, made === 'mac' || j.kind === 'mac' ? 'mac' : 'phone')
      ctx.device = device.id
      ctx.note = 'paired'
      this.o.onPaired?.(device)
      this.o.onChange?.()
      // 토큰은 폰 앱도 받아 둔다: 주소가 바뀌면(.local ↔ IP) 쿠키가 따라가지 않으므로 #d= 조각으로 넘긴다
      this.json(res, req, 200, { ok: true, device: { id: device.id, name: device.name }, token, ...(this.o.info ? { name: this.o.info().name } : {}) }, { 'Set-Cookie': this.devCookie(req, token, DEV_MAX_AGE) })
    })
  }

  /** CA 받기 페이지 (HTTP): 공개 인증서와 안내만. LAN·Tailscale 출발지, 우리가 연 주소·.local Host만 */
  private onBoot(req: IncomingMessage, res: ServerResponse): void {
    const b = this.o.bootstrap
    const ip = normalizeIp(req.socket.remoteAddress)
    const send = (code: number, type: string, body: string | Buffer, extra: Record<string, string> = {}) => {
      res.writeHead(code, { 'Content-Type': type, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', ...extra })
      res.end(body)
    }
    if (!b || !(this.o.isPeerAllowed ?? isAllowedPeer)(ip)) return send(403, 'text/plain; charset=utf-8', 'forbidden')
    const host = this.hostOf(req)
    if (!this.boot.has(host) && !this.hosts().some((h) => h.kind === 'mdns' && h.name === host)) return send(421, 'text/plain; charset=utf-8', 'bad host')
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain; charset=utf-8', 'method not allowed')
    const path = new URL(req.url ?? '/', 'http://x').pathname
    if (path === '/' || path === '/ca') return send(200, 'text/html; charset=utf-8', b.page(req.headers.host ?? host, this.langOf(req).lang))
    if (path === '/ca.mobileconfig') return send(200, 'application/x-apple-aspen-config', b.mobileconfig(), { 'Content-Disposition': 'attachment; filename="maero-ca.mobileconfig"' })
    if (path === '/ca.pem') return send(200, 'application/x-pem-file', b.pem(), { 'Content-Disposition': 'attachment; filename="maero-ca.pem"' })
    if (path === '/ca.cer') return send(200, 'application/pkix-cert', b.der(), { 'Content-Disposition': 'attachment; filename="maero-ca.cer"' })
    send(404, 'text/plain; charset=utf-8', 'not found')
  }

  /** 음성 업로드: 이 엔드포인트만 큰 본문(MAX_AUDIO_BYTES)을 받는다. 인증은 이미 통과했고 Origin·분당 횟수·크기·형식을 여기서 검사한다 */
  private onVoice(req: IncomingMessage, res: ServerResponse, ip: string): void {
    const fail = (code: number, error: string, message: string, extra: Record<string, string> = {}) => this.json(res, req, code, { error, message }, extra)
    if (!this.checkOrigin(req)) return fail(403, 'bad-origin', '허용되지 않은 출처예요')
    const now = Date.now()
    const hits = (this.voiceHits.get(ip) ?? []).filter((t) => now - t < 60_000)
    if (hits.length >= VOICE_PER_MIN) return fail(429, 'rate-limited', '너무 자주 눌렀어요. 잠시 뒤 다시 시도해 주세요', { 'Retry-After': '30' })
    hits.push(now)
    this.voiceHits.set(ip, hits)
    if (this.voiceHits.size > 100) this.voiceHits.clear()
    const type = req.headers['content-type']
    if (!audioExt(type)) return fail(415, 'unsupported-type', '지원하지 않는 녹음 형식이에요')
    const len = Number(req.headers['content-length'])
    if (!Number.isFinite(len) || len <= 0) return fail(411, 'length-required', '녹음 길이를 알 수 없어요')
    // 큰 본문은 일반 요청 제한(15초)을 넘을 수 있다. 업로드 진행은 소켓 활동으로 본다
    req.setTimeout(30_000, () => req.destroy())
    let size = 0
    const chunks: Buffer[] = []
    let dead = false
    // 상한 초과: 응답을 먼저 보내되 소켓은 닫지 않고 본문을 일정량까지 흘려보낸다. 읽지 않은 본문이 남은 채
    // 소켓을 닫으면 클라이언트가 응답 대신 EPIPE·ECONNRESET을 받는다 (흘려보내는 양에도 상한이 있다)
    const reject = () => {
      if (dead) return
      dead = true
      chunks.length = 0
      fail(413, 'too-large', '녹음이 너무 길어요 (최대 60초)')
    }
    if (len > MAX_AUDIO_BYTES) reject()
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_AUDIO_BYTES) reject()
      if (dead) {
        if (size > MAX_AUDIO_BYTES * 4) req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      if (dead) return
      this.o.voice!(Buffer.concat(chunks), type).then(
        (r) => this.json(res, req, 200, { ok: true, text: r.text, audioMs: r.audioMs }),
        (e) => (e instanceof VoiceError ? fail(e.status, e.code, e.message) : fail(500, 'failed', '음성을 변환하지 못했어요'))
      )
    })
  }

  // ── WebSocket ──

  private onUpgrade(req: IncomingMessage, sock: Duplex, head: Buffer): void {
    const deny = (code: number, text: string) => {
      sock.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
      sock.destroy()
    }
    const ip = normalizeIp(req.socket.remoteAddress)
    if (!this.peerOk(req)) return deny(403, 'Forbidden')
    if (!this.checkHost(req)) return deny(421, 'Misdirected Request')
    if (this.limiter.blocked(ip)) return deny(429, 'Too Many Requests')
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/ws') return deny(404, 'Not Found')
    // 브라우저는 항상 Origin을 보낸다. 쿠키 인증은 같은 출처에서만 받는다 (cross-site WebSocket 하이재킹 방지)
    const cookieAuth = !req.headers.authorization
    if (req.headers.origin === undefined ? cookieAuth : !this.checkOrigin(req)) return deny(403, 'Forbidden')
    // 위젯 토큰은 읽기 전용: WebSocket(모든 RPC 쓰기 경로)에는 붙을 수 없다
    if (isWidgetToken(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1])) return deny(403, 'Forbidden')
    const a = this.auth(req, ip)
    if (!a.ok) return deny(401, 'Unauthorized')
    if (!this.room()) return deny(503, 'Service Unavailable')
    const srv = [this.loopback, ...this.servers.values()].find((s) => s === this.srvOf(req)) ?? undefined
    this.wss.handleUpgrade(req, sock, head, (ws) => this.onConnection(ws as Client, srv, a.device, this.lockSite(req), this.lockKey(req), this.o.selfPeer?.(req), this.langOf(req).lang))
    }

  /**
   * lock.use [풀림 키]: 앱이 앞에 있다(이 연결이 풀림을 쓴다). lock.state: 상태만. lock.leave: 앱을 나갔다(간격 뒤 잠김). lock.lock: 지금 잠근다.
   * lock.gap [0|300000|3600000]: 간격 바꾸기(풀린 상태에서만). 모두 상태를 돌려준다
   */
  private lockCall(ws: Client, m: string, args: unknown[], site: LockSite): unknown {
    const store = this.o.lock!.store
    const key = ws._dev ?? SHARED_KEY
    if (m === 'lock.use') {
      if (typeof args[0] === 'string' && args[0].length <= 100) {
        if (ws._k && ws._k !== args[0]) store.leave(ws._k, ws)
        ws._k = args[0]
      }
      ws._front = true
      store.use(key, ws._k, ws)
    } else if (m === 'lock.leave' || m === 'lock.lock') {
      ws._front = false
      if (m === 'lock.leave') store.leave(ws._k, ws)
      else store.lock(ws._k)
    }
    else if (m === 'lock.gap') {
      if (this.locked(ws._dev, ws._k)) throw new LockError('locked')
      store.setGap(key, args[0])
    } else if (m !== 'lock.state') throw new Error('unknown method')
    if (this.locked(ws._dev, ws._k)) ws._quit?.()
    return store.state(key, ws._k, site)
  }

  private onConnection(ws: Client, srv: Srv | undefined, device: string | undefined, site: LockSite, k?: string, peer?: Promise<Peer>, lang: Lang = 'ko'): void {
    ws._srv = srv
    ws._lang = lang
    ws._dev = device
    ws._mac = this.o.devices?.isMac(device)
    ws._k = k
    ws._n = ++this.count
    ws._at = Date.now()
    const shut = () => this.locked(device, ws._k)
    this.clients.add(ws)
    // 공용 토큰으로 붙은 폰도 등록된 폰으로 기억한다. 이 맥에서 연 화면은 폰이 아니다
    if (!device) void Promise.resolve(peer).then((p) => p !== 'self' && this.o.devices?.setShared(true)).catch((e) => console.error('[remote]', (e as Error).message))
    this.o.linkLog?.write({ ev: 'open', c: ws._n, open: this.clients.size })
    this.o.onChange?.()
    // 이 연결의 보기 표시와 음성 대화를 기억하는 열쇠. 잠긴 뒤에는 글·소리를 한 조각도 보내지 않는다
    const viewer: ConvClient = {
      send: (d) => {
        if (ws.readyState !== WebSocket.OPEN) return
        if (shut()) return quit()
        ws.send(typeof d === 'string' ? hubText(lang, d) : d, { binary: typeof d !== 'string' })
      },
      buffered: () => ws.bufferedAmount
    }
    let quitting = false
    const quit = () => {
      if (quitting) return
      quitting = true
      this.o.conv?.drop(viewer)
      this.o.views?.drop(viewer)
      this.o.mac?.drop(viewer)
      quitting = false
    }
    ws._quit = quit
    ws._ungrant = () => this.o.mac?.drop(viewer)
    ws.on('close', (code) => {
      this.o.linkLog?.write({ ev: 'close', c: ws._n!, why: ws._why ?? 'phone', code, secs: Math.round((Date.now() - ws._at!) / 1000), front: ws._seen ?? null, missed: ws._missed ?? 0 })
      quit()
      this.o.lock?.store.leave(ws._k, ws, true)
      this.clients.delete(ws)
      this.o.onChange?.()
    })
    ws.on('error', () => {})
    ws.on('pong', () => {
      ws._pong = true
      if (ws._front) this.o.lock?.store.use(device ?? SHARED_KEY, ws._k, ws)
    })
    ws.on('message', async (data, isBinary) => {
      ws._missed = 0 // 큰 파일 뒤에 핑의 답이 밀려도 말하는 폰은 살아 있다
      if (isBinary) return shut() || ws._mac ? undefined : this.o.conv?.audio(viewer, data as Buffer)
      let id: unknown, m: unknown, a: unknown
      try {
        ;({ id, m, a } = JSON.parse(data.toString()))
      } catch {
        return
      }
      if (typeof id !== 'number' || typeof m !== 'string' || !Array.isArray(a ?? [])) return
      const send = (o: object) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ id, ...o }))
      const lk = this.o.lock
      let args = (a as unknown[]) ?? []
      try {
        const no = (peer && (await peerBlock(peer, m, args))) || (isApproval(m, args) && this.o.approvalBlock?.())
        if (no) return send({ err: wire(lang, no), code: 'same-mac' })
        if (ws._mac) {
          checkMacRpc(m, args, (what) => this.granted(device, what))
          // 위험한 허용은 켜 준 맥에서만. 거부는 언제나 된다. 여기서 call까지 기다리는 자리가 없어 카드가 바뀌지 않는다
          if (m === 'perm.respond' && args[1] !== 'deny' && !this.granted(device, 'approve') && (typeof args[0] !== 'string' || this.risk(args[0]))) throw new MacApproveError()
          const what = grantOf(m)
          if (what && this.o.mac) {
            const r = await this.o.mac.handle(viewer, { device: device!, name: this.o.devices?.list().find((d) => d.id === device)?.name ?? '' }, m, args)
            // 읽는 사이 껐거나 끊었으면 주지 않는다
            if (!this.granted(device, what) || ws.readyState !== WebSocket.OPEN) {
              this.o.mac.drop(viewer)
              throw new MacGrantError()
            }
            return send({ r: r ?? null })
          }
          if (m === 'device.leave' && this.o.leave) {
            // 답이 나간 뒤에 끊는다. 그사이 끊겼어도 등록은 지운다
            return ws.send(JSON.stringify({ id, r: true }), () => this.o.leave!(device!))
          }
        }
        if (m === 'ui.visible') ws._seen = args[0] === true
        // 끊긴 이유 기록은 잠겨 있어도 받는다 (숫자와 정해 둔 낱말뿐)
        if (m === 'ui.link') {
          for (const r of parseLinkReports(args[0])) this.o.linkLog?.write({ ev: 'phone', c: ws._n!, ...r })
          return send({ r: null })
        }
        if (m === 'ui.tap') {
          for (const r of parseTapReports(args[0])) this.o.linkLog?.write({ ev: 'tap', c: ws._n!, ...r })
          return send({ r: null })
        }
        if (m.startsWith('lock.') && lk) return send({ r: this.lockCall(ws, m, args, site) })
        if (m === 'ui.visible' && this.o.views && shut()) {
          this.o.views.drop(viewer)
          return send({ r: null })
        }
        if (shut()) lk!.gate.check(m)
        if (m === 'server.info' && this.o.info) return send({ r: this.o.info(ws._mac ? device : undefined) })
        if (m.startsWith('conv.') && this.o.conv) return send({ r: localizeResult(lang, m, this.o.conv.handle(viewer, m, args)) ?? null })
        if (m === 'ui.visible' && this.o.views) return send({ r: this.o.views.handle(viewer, args) })
        const key = device ?? SHARED_KEY
        if (lk?.store.enabled(key)) args = lk.gate.guard(m, args, shut(), (ref, proof) => lk.store.spend(key, ref, proof))
        const r = await this.o.call(m, args, () => !shut(), ws._mac ? device : undefined)
        // 기다리는 사이 잠겼을 수 있으니 보내기 직전에 다시 본다
        if (shut()) lk!.gate.check(m)
        if (ws._mac) return send({ r: localizeResult(lang, m, macResult(m, r, this.risk)) ?? null })
        const masked = !!lk?.store.enabled(key) && shut()
        send({ r: localizeResult(lang, m, lk?.store.enabled(key) ? lk.gate.result(m, r, masked) : r, masked) ?? null })
      } catch (e) {
        const err = wire(lang, String((e as Error)?.message ?? e)).slice(0, 300)
        send(e instanceof LockError || e instanceof SecretGone || e instanceof SendUnsure || e instanceof MacScopeError || e instanceof MacGrantError || e instanceof MacApproveError || e instanceof MacFileError ? { err, code: e.code } : { err })
      }
    })
  }
}
