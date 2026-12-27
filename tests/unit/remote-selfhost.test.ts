import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import https from 'node:https'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { GlobalLimiter, RateLimiter } from '../../src/main/remote/auth'
import { DeviceStore, PairingCodes, normalizePairCode, formatPairCode } from '../../src/main/remote/devices'
import { TlsManager, fileCaKeyStore, mobileConfig } from '../../src/main/remote/tls'
import { RemoteServer } from '../../src/main/remote/server'
import type { RemoteServerOptions } from '../../src/main/remote/server'
import { modePolicy } from '../../src/main/remote/modes'
import { AccessLog } from '../../src/main/remote/access-log'
import { isAllowedPeer } from '../../src/main/remote/net'
import { caPageHtml } from '../../src/main/remote/ca-page'
import { RemoteService } from '../../src/main/remote/service'
import type { RemoteBackend } from '../../src/main/remote/service'
import { DEFAULT_REMOTE_CONFIG, normalizeRemoteConfig } from '../../src/shared/remote-config'
import type { RemoteConfig } from '../../src/shared/remote-config'
import { freePort, openServer } from './helpers/port'

const tmp = () => mkdtempSync(join(tmpdir(), 'maero-selfhost-'))
const LO = [{ address: '127.0.0.1', kind: 'lan' as const, iface: 'lo0' }]
const HOST = 'test-mac.local'

const backend: RemoteBackend = {
  chatList: () => [],
  chatHistory: () => [],
  chatSend: () => {},
  chatEnqueue: () => {},
  chatStop: () => {},
  chatClose: () => {},
  chatQueue: () => [],
  permPending: () => [],
  permRespond: () => {}
}

/** 한 번 만든 CA·인증서를 여러 테스트가 같이 쓴다 (키 생성 시간 절약) */
const tlsDir = tmp()
const tm = new TlsManager(tlsDir, fileCaKeyStore(tlsDir))

interface Res {
  status: number
  headers: http.IncomingHttpHeaders
  body: string
}

function req(o: { port: number; path: string; method?: string; headers?: Record<string, string>; body?: string; tls?: boolean; ca?: string; servername?: string }): Promise<Res> {
  return new Promise((resolve, reject) => {
    const headers = { ...(o.headers ?? {}), ...(o.body ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(o.body)) } : {}) }
    const opts = { host: '127.0.0.1', port: o.port, path: o.path, method: o.method ?? 'GET', headers }
    const cb = (res: http.IncomingMessage) => {
      let b = ''
      res.on('data', (c) => (b += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: b }))
    }
    const r = o.tls ? https.request({ ...opts, ca: o.ca, servername: o.servername ?? HOST }, cb) : http.request(opts, cb)
    r.on('error', reject)
    r.end(o.body)
  })
}

async function withSelf(mode: 'lan', fn: (h: { port: number; srv: RemoteServer; pairing: PairingCodes; devices: DeviceStore; ca: string; log: AccessLog; get: (path: string, headers?: Record<string, string>, method?: string, body?: string) => Promise<Res> }) => Promise<void>, extra: Partial<RemoteServerOptions> = {}) {
  const p = freePort()
  const dir = tmp()
  const pairing = new PairingCodes()
  const devices = new DeviceStore(join(dir, 'devices.json'))
  const log = new AccessLog(join(dir, 'access.jsonl'))
  const ca = (await tm.ensureCa()).pem
  const srv = new RemoteServer({
    port: p,
    token: () => 'ab'.repeat(32),
    call: async (m) => (m === 'ping' ? 'pong' : null),
    listAddrs: () => LO,
    isPeerAllowed: () => true,
    policy: modePolicy(mode),
    tls: (names) => tm.serverFor(names),
    hostNames: () => [{ name: HOST, kind: 'mdns' }],
    devices,
    pairing,
    log,
    bootstrap: { page: (h) => caPageHtml({ fingerprint: tm.caInfo()!.fingerprint, hostLabel: 'test', httpsUrl: `https://${h}` }), pem: () => tm.caInfo()!.pem, der: () => tm.caInfo()!.der, mobileconfig: () => mobileConfig(tm.caInfo()!, 'test') },
    ...extra
  })
  await openServer(srv)
  const origin = `https://${HOST}:${p}`
  const get = (path: string, headers: Record<string, string> = {}, method = 'GET', body?: string) => req({ port: p, path, method, body, tls: true, ca, headers: { Host: `${HOST}:${p}`, ...(method === 'POST' ? { Origin: origin } : {}), ...headers } })
  try {
    await fn({ port: p, srv, pairing, devices, ca, log, get })
  } finally {
    await srv.stop()
  }
}

// ── 인증서 ──

test('CA·서버 인증서: 자체 서명 CA가 서버 인증서를 발급하고 이름(DNS·IP)이 맞는다, 이름이 바뀌면 다시 발급', async () => {
  const ca = await tm.ensureCa()
  const caX = new X509Certificate(ca.pem)
  assert.equal(caX.ca, true)
  assert.match(ca.fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)
  const s1 = await tm.serverFor(['127.0.0.1', HOST])
  const x = new X509Certificate(s1.cert)
  assert.equal(x.checkIssued(caX), true)
  assert.equal(x.verify(caX.publicKey), true)
  assert.equal(x.checkHost(HOST), HOST)
  assert.equal(x.checkIP('127.0.0.1'), '127.0.0.1')
  assert.equal(x.checkHost('evil.example'), undefined)
  // iOS 상한(398일) 안
  assert.ok(Date.parse(x.validTo) - Date.now() < 398 * 86_400_000)
  const again = await tm.serverFor([HOST, '127.0.0.1'])
  assert.equal(again.cert, s1.cert, '같은 이름이면 재사용')
  const other = await tm.serverFor(['127.0.0.1', HOST, 'mac.example.com'])
  assert.notEqual(other.cert, s1.cert)
  assert.equal(new X509Certificate(other.cert).checkHost('mac.example.com'), 'mac.example.com')
  // 개인키 파일 권한
  assert.equal(statSync(join(tlsDir, 'ca-key.pem')).mode & 0o777, 0o600)
  assert.equal(statSync(join(tlsDir, 'server-key.pem')).mode & 0o777, 0o600)
  assert.equal(statSync(tlsDir).mode & 0o777, 0o700)
  // 다시 읽어도 같은 CA
  const tm2 = new TlsManager(tlsDir, fileCaKeyStore(tlsDir))
  assert.equal((await tm2.ensureCa()).fingerprint, ca.fingerprint)
})

test('.mobileconfig: 루트 인증서 페이로드 하나, DER가 CA와 같고 지문이 설명에 있다', async () => {
  const ca = await tm.ensureCa()
  const xml = mobileConfig(ca, 'mac<mini>')
  assert.match(xml, /<string>com\.apple\.security\.root<\/string>/)
  assert.match(xml, /<string>Configuration<\/string>/)
  assert.ok(!xml.includes('<mini>'), '이름은 이스케이프')
  const b64 = /<data>([\s\S]*?)<\/data>/.exec(xml)![1].replace(/\s/g, '')
  assert.deepEqual(Buffer.from(b64, 'base64'), ca.der)
  assert.ok(xml.includes(ca.fingerprint))
  assert.ok(!/PRIVATE KEY/.test(xml))
  assert.equal(mobileConfig(ca, 'x').match(/PayloadUUID<\/key>\s*<string>([^<]+)/)![1], xml.match(/PayloadUUID<\/key>\s*<string>([^<]+)/)![1], '같은 CA면 같은 UUID')
})

// ── 짝 코드·기기 토큰·잠금 ──

test('짝 코드: 12자, 5분 뒤 만료, 1회용, 새 코드가 이전 코드를 무효화', () => {
  let t = 1_000_000
  const p = new PairingCodes(() => t)
  const a = p.create()
  assert.equal(a.code.length, 12)
  assert.equal(normalizePairCode(formatPairCode(a.code).toLowerCase()), a.code)
  assert.equal(p.consume('WRONGWRONG12'), false)
  assert.equal(p.consume(a.code), true)
  assert.equal(p.consume(a.code), false, '1회용')
  const b = p.create()
  const c = p.create()
  assert.equal(p.consume(b.code), false, '이전 코드 무효')
  assert.equal(p.consume(c.code), true)
  const d = p.create()
  t += 5 * 60_000
  assert.equal(p.active(), null)
  assert.equal(p.consume(d.code), false, '만료')
})

test('기기 토큰: 해시만 저장(600), 검증·해지, 다시 읽어도 유지, 형식이 틀리면 거부', () => {
  const dir = tmp()
  const f = join(dir, 'devices.json')
  const s = new DeviceStore(f)
  const { device, token } = s.add('내 <폰>\u0001', '192.168.1.2')
  assert.equal(device.name, '내 폰')
  assert.match(token, /^d1\.[0-9a-f]{16}\.[0-9a-f]{64}$/)
  assert.equal(s.verify(token), device.id)
  const raw = readFileSync(f, 'utf8')
  assert.ok(!raw.includes(token.split('.')[2]), '비밀 원문 없음')
  assert.equal(statSync(f).mode & 0o777, 0o600)
  assert.equal(new DeviceStore(f).verify(token), device.id)
  assert.equal(s.verify(token.slice(0, -1) + (token.endsWith('0') ? '1' : '0')), null)
  assert.equal(s.verify('d1.zz'), null)
  assert.equal(s.verify(42), null)
  assert.equal(s.revoke(device.id), true)
  assert.equal(s.verify(token), null)
  assert.equal(new DeviceStore(f).verify(token), null)
})

test('잠금: IP별 5회 실패 → 잠금, 전체 실패 한도 → 새 로그인 잠금, 시간이 지나면 풀린다', () => {
  let t = 0
  const r = new RateLimiter(5, 60_000, 300_000, () => t)
  for (let i = 0; i < 4; i++) r.fail('1.2.3.4')
  assert.equal(r.blocked('1.2.3.4'), 0)
  r.fail('1.2.3.4')
  assert.ok(r.blocked('1.2.3.4') > 0)
  assert.equal(r.blocked('5.6.7.8'), 0)
  t += 300_001
  assert.equal(r.blocked('1.2.3.4'), 0)
  const g = new GlobalLimiter(30, 600_000, 900_000, () => t)
  for (let i = 0; i < 29; i++) g.fail()
  assert.equal(g.blocked(), 0)
  g.fail()
  assert.ok(g.blocked() > 0)
  t += 900_001
  assert.equal(g.blocked(), 0)
})

// ── 서버: 자체 HTTPS (LAN 모드) ──

test('LAN 모드: 실제 TLS 핸드셰이크(자체 CA), 공용 토큰은 받지 않고 짝 맺은 기기만 받는다', async () => {
  await withSelf('lan', async ({ port: p, get, ca, pairing, srv }) => {
    // CA를 모르면 핸드셰이크 실패
    await assert.rejects(req({ port: p, path: '/api/status', tls: true, headers: { Host: `${HOST}:${p}` } }))
    // 다른 이름으로는 인증서가 맞지 않는다
    await assert.rejects(req({ port: p, path: '/api/status', tls: true, ca, servername: 'evil.example', headers: { Host: `${HOST}:${p}` } }))
    const r0 = await get('/api/status')
    assert.equal(r0.status, 401)
    assert.match(String(r0.headers['strict-transport-security']), /max-age/)
    assert.equal((await get('/api/status', { Host: `evil.example:${p}` })).status, 421)
    // 공용 토큰(Tailscale 모드용)은 자체 모드에서 거부
    assert.equal((await get('/api/status', { Authorization: `Bearer ${'ab'.repeat(32)}` })).status, 401)
    assert.equal((await get('/auth', {}, 'POST', JSON.stringify({ token: 'ab'.repeat(32) }))).status, 401)
    // 짝 맺기
    assert.equal((await get('/pair', {}, 'POST', JSON.stringify({ code: 'AAAABBBBCCCC' }))).status, 401)
    const { code } = pairing.create()
    assert.equal((await get('/pair', { Origin: 'https://evil.example' }, 'POST', JSON.stringify({ code }))).status, 403)
    const r = await get('/pair', {}, 'POST', JSON.stringify({ code: formatPairCode(code), name: '아이폰' }))
    assert.equal(r.status, 200)
    const j = JSON.parse(r.body)
    assert.match(j.token, /^d1\./)
    const cookie = String(r.headers['set-cookie'])
    assert.match(cookie, /ride_dev=d1\./)
    assert.match(cookie, /HttpOnly/)
    assert.match(cookie, /Secure/)
    assert.match(cookie, /SameSite=Strict/)
    assert.equal((await get('/pair', {}, 'POST', JSON.stringify({ code }))).status, 401, '코드는 1회용')
    const c = `ride_dev=${j.token}`
    const st = await get('/api/status', { Cookie: c })
    assert.equal(st.status, 200)
    const sj = JSON.parse(st.body)
    assert.equal(sj.mode, 'self')
    assert.equal(sj.device.name, '아이폰')
    assert.ok(sj.urls.includes(`https://${HOST}:${p}`))
    assert.equal((await get('/api/status', { Authorization: `Bearer ${j.token}` })).status, 200)
    // 다른 주소로 옮긴 기기: /auth {device} → 쿠키
    const a = await get('/auth', {}, 'POST', JSON.stringify({ device: j.token }))
    assert.equal(a.status, 200)
    assert.match(String(a.headers['set-cookie']), /ride_dev=d1\./)
    // WebSocket: 기기 쿠키로 연결, 해지하면 끊긴다
    const ws = new WebSocket(`wss://127.0.0.1:${p}/ws`, { ca, servername: HOST, headers: { Host: `${HOST}:${p}`, Origin: `https://${HOST}:${p}`, Cookie: c } })
    await new Promise((res, rej) => (ws.once('open', res), ws.once('error', rej)))
    assert.deepEqual(srv.connectedDevices(), [j.device.id])
    const closed = new Promise((res) => ws.once('close', res))
    srv.disconnectDevice(j.device.id)
    await closed
  })
})

test('CA 받기 페이지(HTTP port+1): 공개 인증서·안내만, 허용되지 않은 Host는 421', async () => {
  await withSelf('lan', async ({ port: p }) => {
    const b = p + 1
    const page = await req({ port: b, path: '/', headers: { Host: `127.0.0.1:${b}` } })
    assert.equal(page.status, 200)
    assert.ok(page.body.includes(tm.caInfo()!.fingerprint))
    assert.ok(!/<script/i.test(page.body))
    assert.match(String(page.headers['content-security-policy']), /default-src 'none'/)
    const mc = await req({ port: b, path: '/ca.mobileconfig', headers: { Host: `${HOST}:${b}` } })
    assert.equal(mc.status, 200)
    assert.equal(mc.headers['content-type'], 'application/x-apple-aspen-config')
    const pem = await req({ port: b, path: '/ca.pem', headers: { Host: `127.0.0.1:${b}` } })
    assert.ok(pem.body.includes('BEGIN CERTIFICATE') && !pem.body.includes('PRIVATE'))
    assert.equal((await req({ port: b, path: '/', headers: { Host: `evil.example:${b}` } })).status, 421)
    assert.equal((await req({ port: b, path: '/ca.pem', method: 'POST', headers: { Host: `127.0.0.1:${b}` } })).status, 405)
  })
})

test('전체 잠금: 여러 번 틀리면 맞는 짝 코드도 429, 이미 짝 맺은 기기는 계속 쓴다', async () => {
  const global = new GlobalLimiter(3)
  await withSelf(
    'lan',
    async ({ get, pairing, devices }) => {
      const { token } = devices.add('기존 폰', '127.0.0.1')
      for (let i = 0; i < 3; i++) await get('/pair', {}, 'POST', JSON.stringify({ code: 'AAAABBBBCCCC' }))
      const { code } = pairing.create()
      const r = await get('/pair', {}, 'POST', JSON.stringify({ code }))
      assert.equal(r.status, 429)
      assert.equal((await get('/api/status', { Cookie: `ride_dev=${token}` })).status, 200)
    },
    { global }
  )
})

// ── 허용하지 않는 출발지 ──

test('LAN 모드: 허용하지 않는 출발지는 맞는 기기 토큰·짝 코드·CA 페이지·WebSocket까지 모두 403, 접속 로그에 토큰이 없다', async () => {
  let outside = true
  await withSelf(
    'lan',
    async ({ port: p, get, pairing, devices, ca, log }) => {
      const { token } = devices.add('폰', '127.0.0.1')
      const { code } = pairing.create()
      const cookie = { Cookie: `ride_dev=${token}` }
      for (const path of ['/', '/app.js', '/api/status', '/api/push/config', '/nope']) assert.equal((await get(path, cookie)).status, 403, path)
      assert.equal((await get('/pair', {}, 'POST', JSON.stringify({ code }))).status, 403)
      assert.equal((await get('/auth', {}, 'POST', JSON.stringify({ device: token }))).status, 403)
      assert.equal((await req({ port: p + 1, path: '/ca.mobileconfig', headers: { Host: `127.0.0.1:${p + 1}` } })).status, 403, 'CA 받기')
      const ws = () =>
        new Promise<number>((res) => {
          const w = new WebSocket(`wss://127.0.0.1:${p}/ws`, { ca, servername: HOST, headers: { Host: `${HOST}:${p}`, Origin: `https://${HOST}:${p}`, ...cookie } })
          w.once('open', () => (res(101), w.terminate()))
          w.once('unexpected-response', (q, s) => (res(s.statusCode ?? 0), q.destroy()))
          w.on('error', () => {})
        })
      assert.equal(await ws(), 403)
      const entries = log.tail(50)
      assert.ok(entries.some((e) => e.status === 403 && e.path === '/api/status'))
      assert.ok(entries.every((e) => !JSON.stringify(e).includes(token) && !JSON.stringify(e).includes(code)), '로그에 비밀 없음')
      // 거부된 짝 맺기가 코드를 써 버리지 않았고, 허용된 출발지에서는 그대로 된다
      outside = false
      assert.equal((await get('/pair', {}, 'POST', JSON.stringify({ code }))).status, 200)
      assert.equal((await get('/api/status', cookie)).status, 200)
      assert.equal(await ws(), 101)
    },
    { isPeerAllowed: () => !outside }
  )
})

test('기본 출발지 판정은 공인 주소를 받지 않는다', () => {
  for (const ip of ['8.8.4.4', '1.1.1.1', '2001:4860:4860::8888', undefined]) assert.equal(isAllowedPeer(ip), false, String(ip))
  for (const ip of ['192.168.1.2', '::ffff:10.0.0.1', '100.64.0.1']) assert.equal(isAllowedPeer(ip), true, ip)
})

test('기기 토큰을 여러 번 틀리면 그 출발지는 맞는 토큰도 429, IP 주소로 들어와도 인증서 SAN이 IP 항목이다', async () => {
  await withSelf('lan', async ({ get, devices }) => {
    const { token } = devices.add('폰', '127.0.0.1')
    const bad = `d1.${'0'.repeat(16)}.${'0'.repeat(64)}`
    for (let i = 0; i < 5; i++) assert.equal((await get('/auth', {}, 'POST', JSON.stringify({ device: bad }))).status, 401)
    assert.equal((await get('/api/status', { Cookie: `ride_dev=${token}` })).status, 429)
  })
  const x = new X509Certificate((await tm.serverFor(['127.0.0.1', '192.168.1.2'])).cert)
  assert.equal(x.checkIP('192.168.1.2'), '192.168.1.2')
  assert.doesNotMatch(x.subjectAltName ?? '', /DNS:192/, 'DNS 항목이면 iOS가 거부한다')
})


// ── 설정·판별 ──

test('normalizeRemoteConfig: 알려진 키·형식만. 없는 모드는 고를 수 없다', () => {
  const base = DEFAULT_REMOTE_CONFIG
  assert.equal(normalizeRemoteConfig({ mode: 'server' }).mode, 'tailscale')
  assert.equal(normalizeRemoteConfig({ mode: 'lan' }).mode, 'lan')
  assert.equal(normalizeRemoteConfig({ mode: 'evil' }).mode, 'tailscale')
  assert.equal(normalizeRemoteConfig({ port: 80 }).port, base.port)
  assert.equal(normalizeRemoteConfig({ port: 65535 }).port, base.port)
  assert.equal(normalizeRemoteConfig({ port: 5000 }).port, 5000)
  assert.equal(normalizeRemoteConfig({ mdnsName: 'My-Mac.local' }).mdnsName, 'my-mac')
  assert.equal(normalizeRemoteConfig({ mdnsName: 'bad name' }).mdnsName, '')
  assert.ok(!('ddnsName' in normalizeRemoteConfig({ ddnsName: 'home.example.net' })))
  assert.ok(!('evil' in normalizeRemoteConfig({ evil: 1 })))
})

// ── 모드 전환 (서비스) ──

test('모드 전환: tailscale → lan으로 바꾸면 HTTPS로 다시 열고, 짝 맺기·기기 해지가 동작한다', async () => {
  const dir = tmp()
  let cfg: RemoteConfig = { ...DEFAULT_REMOTE_CONFIG, mode: 'tailscale' }
  const p = freePort()
  let mdnsStarted = 0
  const mem: { v: string | null } = { v: null }
  const svc = new RemoteService(backend, { read: async () => mem.v, write: async (t) => void (mem.v = t) }, p, {
    config: () => cfg,
    dataDir: dir,
    tls: tm,
    mdns: { host: () => HOST, start: () => void mdnsStarted++, stop: () => {} }
  })
  try {
    await svc.setEnabled(true)
    let st = svc.status()
    assert.equal(st.tls, false)
    assert.equal(st.config.mode, 'tailscale')
    assert.ok(mem.v, 'Tailscale 모드는 공용 토큰을 만든다')
    assert.equal(mdnsStarted, 0)
    cfg = { ...cfg, mode: 'lan' }
    await svc.configChanged()
    st = svc.status()
    assert.equal(st.tls, true)
    assert.equal(st.mdnsHost, HOST)
    assert.ok(mdnsStarted > 0)
    assert.ok(st.addresses.every((a) => a.url.startsWith('https://')))
    assert.deepEqual(await svc.links(), [], '자체 모드는 토큰 링크 없음')
    const pr = await svc.pairStart()
    assert.match(pr.code, /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/)
    assert.equal(pr.link, `https://${HOST}:${p}/#p=${pr.code.replace(/-/g, '')}`)
    assert.match(pr.qrSvg, /^<svg/)
    assert.ok(svc.status().pairingExpiresAt)
    const ca = await svc.caInfo()
    assert.equal(ca.fingerprint, tm.caInfo()!.fingerprint)
    assert.equal(ca.keyStore, 'file')
    svc.pairCancel()
    assert.equal(svc.status().pairingExpiresAt, null)
    assert.deepEqual(svc.devices(), [])
    assert.equal(svc.revokeDevice('0123456789abcdef'), false)
    cfg = { ...cfg, mode: 'tailscale' }
    await svc.configChanged()
    assert.equal(svc.status().tls, false)
  } finally {
    await svc.dispose()
  }
})
