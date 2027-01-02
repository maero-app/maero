import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import vm from 'node:vm'
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { DEFAULT_LOCK_GAP, LOCK_DROP_MS, LockGate, needsProof, permRef, PhoneLock, secretRef, SHARED_KEY, type LockSite } from '../../src/main/remote/lock'
import { cbor, verifyRegistration } from '../../src/main/remote/webauthn'
import { LockReportLog, parseLockReport } from '../../src/main/remote/lock-report'
import { LOCK_CSS, LOCK_JS } from '../../src/main/remote/lock-client'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { RemoteServer } from '../../src/main/remote/server'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { freePort, openServer } from './helpers/port'

const HOST = 'mac.tail0000.ts.net'
const SITE: LockSite = { origin: `https://${HOST}`, host: HOST, secure: true }
const sha = (b: string | Buffer) => createHash('sha256').update(b).digest()
const u = (b: Buffer) => b.toString('base64url')

/** 시험용 인증기: 등록과 확인 응답을 실제 형식으로 만든다 */
class Phone {
  id = randomBytes(32)
  pub: KeyObject
  key: KeyObject
  count = 0
  constructor() {
    const k = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    this.pub = k.publicKey
    this.key = k.privateKey
  }
  private auth(rp: string, flags: number): Buffer {
    const c = Buffer.alloc(4)
    c.writeUInt32BE(this.count)
    return Buffer.concat([sha(rp), Buffer.from([flags]), c])
  }
  private client(type: string, challenge: string, origin: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }))
  }
  create(challenge: string, o: { origin?: string; rp?: string; flags?: number; tail?: Buffer; fmt?: string } = {}) {
    const j = this.pub.export({ format: 'jwk' })
    const cose = Buffer.concat([Buffer.from([0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, 0x58, 32]), Buffer.from(j.x!, 'base64url'), Buffer.from([0x22, 0x58, 32]), Buffer.from(j.y!, 'base64url')])
    const auth = Buffer.concat([this.auth(o.rp ?? HOST, o.flags ?? 0x45), Buffer.alloc(16), Buffer.from([0, 32]), this.id, cose, o.tail ?? Buffer.alloc(0)])
    const t = (s: string) => Buffer.concat([Buffer.from([0x60 + s.length]), Buffer.from(s)])
    const att = Buffer.concat([Buffer.from([0xa3]), t('fmt'), t(o.fmt ?? 'none'), t('attStmt'), Buffer.from([0xa0]), t('authData'), Buffer.from([0x58, auth.length]), auth])
    return { id: u(this.id), client: u(this.client('webauthn.create', challenge, o.origin ?? SITE.origin)), attestation: u(att) }
  }
  get(challenge: string, o: { origin?: string; rp?: string; flags?: number; type?: string; key?: KeyObject } = {}) {
    const client = this.client(o.type ?? 'webauthn.get', challenge, o.origin ?? SITE.origin)
    const auth = this.auth(o.rp ?? HOST, o.flags ?? 5)
    return { id: u(this.id), client: u(client), auth: u(auth), sig: u(sign('sha256', Buffer.concat([auth, sha(client)]), o.key ?? this.key)) }
  }
}

const dir = () => mkdtempSync(join(TMP_HOME, 'lock-'))
function setup() {
  let t = 1_000_000
  const file = join(dir(), 'remote-lock.json')
  const lock = new PhoneLock(file, () => t)
  const phone = new Phone()
  const enable = (key = 'd1', site = SITE) => {
    const c = lock.begin(key, 'enable', site)
    return lock.finish(key, { op: 'enable', challenge: c.challenge, ...phone.create(c.challenge) }, site)
  }
  const unlock = (o: Parameters<Phone['get']>[1] = {}, key = 'd1') => {
    const c = lock.begin(key, 'unlock', SITE)
    return lock.finish(key, { op: 'unlock', challenge: c.challenge, ...phone.get(c.challenge, o) }, SITE)
  }
  const approve = (ref: string, key = 'd1') => {
    const c = lock.begin(key, 'approve', SITE, ref)
    return lock.finish(key, { op: 'approve', challenge: c.challenge, ...phone.get(c.challenge) }, SITE).proof
  }
  return { file, lock, phone, enable, unlock, approve, tick: (ms: number) => void (t += ms) }
}

test('등록 → 풀림 → 나간 뒤 간격이 지나 잠김 → 확인 → 끄기. 파일에는 공개키만 0600으로 남는다', () => {
  const s = setup()
  assert.equal(s.lock.blocked('d1', undefined), false)
  const on = s.enable()
  assert.equal(s.lock.blocked('d1', on.k), false)
  assert.equal(s.lock.blocked('d1', undefined), true)
  // 다른 기기는 이 풀림 키를 쓸 수 없고, 잠금도 영향받지 않는다
  assert.equal(s.lock.blocked('d2', undefined), false)
  assert.equal(statSync(s.file).mode & 0o777, 0o600)
  const saved = JSON.parse(readFileSync(s.file, 'utf8'))
  assert.deepEqual(Object.keys(saved.locks.d1).sort(), ['count', 'id', 'rpId', 'x', 'y'])
  const conn = {}
  s.lock.use('d1', on.k, conn)
  // 앱을 쓰는 동안은 오래 지나도 잠기지 않고, 나간 때부터 5분을 센다
  s.tick(10 * 60 * 60_000)
  assert.equal(s.lock.blocked('d1', on.k), false)
  s.lock.leave(on.k, conn)
  s.tick(DEFAULT_LOCK_GAP - 1)
  assert.equal(s.lock.blocked('d1', on.k), false)
  s.tick(1)
  assert.equal(s.lock.blocked('d1', on.k), true)
  // 늦게 돌아온 연결이 죽은 키를 되살리지 못한다
  s.lock.use('d1', on.k, conn)
  assert.equal(s.lock.blocked('d1', on.k), true)
  const k = s.unlock().k
  assert.equal(s.lock.blocked('d1', k), false)
  s.lock.lock(k)
  assert.equal(s.lock.blocked('d1', k), true)
  // 맥이 다시 켜지면 등록은 남고 풀림은 사라진다
  const k2 = s.unlock().k
  assert.equal(new PhoneLock(s.file).blocked('d1', k2), true)
  const c = s.lock.begin('d1', 'disable', SITE)
  assert.deepEqual(s.lock.finish('d1', { op: 'disable', challenge: c.challenge, ...s.phone.get(c.challenge) }, SITE), { on: false })
  assert.equal(s.lock.blocked('d1', undefined), false)
})

test('간격: 바로·5분·1시간만 받고 파일에 남는다. 바로는 나간 즉시, 끊김은 30초 여유', () => {
  const s = setup()
  const k = s.enable().k!
  const a = {}, b = {}
  for (const bad of [1, -1, 60_000, '0', null, undefined, NaN]) assert.throws(() => s.lock.setGap('d1', bad))
  assert.throws(() => s.lock.setGap('d2', 0))
  s.lock.setGap('d1', 60 * 60_000)
  assert.equal(new PhoneLock(s.file).gap('d1'), 60 * 60_000)
  s.lock.use('d1', k, a)
  s.lock.use('d1', k, b)
  // 같은 풀림을 쓰는 화면이 하나라도 앞에 있으면 이어진다
  s.lock.leave(k, a)
  s.tick(2 * 60 * 60_000)
  assert.equal(s.lock.blocked('d1', k), false)
  s.lock.setGap('d1', 0)
  // 신호 없이 끊긴 것은 잠깐 봐준다
  s.lock.leave(k, b, true)
  s.tick(LOCK_DROP_MS - 1)
  assert.equal(s.lock.blocked('d1', k), false)
  s.lock.use('d1', k, b)
  s.tick(LOCK_DROP_MS)
  assert.equal(s.lock.blocked('d1', k), false)
  s.lock.leave(k, b)
  assert.equal(s.lock.blocked('d1', k), true)
  // 연 직후 폰의 연결이 쓰지 않으면 저절로 닫힌다
  const k2 = s.unlock().k
  s.tick(LOCK_DROP_MS)
  assert.equal(s.lock.blocked('d1', k2), true)
})

test('예전 파일: 켜 둔 기기는 등록과 켜짐이 그대로고 간격은 5분, 꺼 둔 기기는 켜지지 않는다', () => {
  const s = setup()
  s.enable()
  const j = JSON.parse(readFileSync(s.file, 'utf8'))
  assert.equal('gap' in j.locks.d1, false)
  const old = new PhoneLock(s.file)
  assert.equal(old.enabled('d1'), true)
  assert.equal(old.enabled('d2'), false)
  assert.equal(old.gap('d1'), DEFAULT_LOCK_GAP)
  const c = old.begin('d1', 'unlock', SITE)
  assert.ok(old.finish('d1', { op: 'unlock', challenge: c.challenge, ...s.phone.get(c.challenge) }, SITE).k)
})

test('위험 승인 증명: 요청·답·기기 하나에 묶이고 한 번, 1분 안에만 쓴다', () => {
  const s = setup()
  s.enable()
  const ref = permRef('p1', 'once')
  for (const bad of [undefined, '', 1, 'x'.repeat(201)]) assert.throws(() => s.lock.begin('d1', 'approve', SITE, bad))
  const p = s.approve(ref)
  assert.equal(s.lock.spend('d1', ref, p), true)
  assert.equal(s.lock.spend('d1', ref, p), false)
  // 다른 요청·답·기기에 내면 그것으로 버려진다
  for (const [key, wrong] of [['d1', permRef('p2', 'once')], ['d1', permRef('p1', 'session')], ['d1', secretRef('p1')], ['d2', ref]]) {
    const q = s.approve(ref)
    assert.equal(s.lock.spend(key, wrong, q), false)
    assert.equal(s.lock.spend('d1', ref, q), false)
  }
  const late = s.approve(ref)
  s.tick(60_000)
  assert.equal(s.lock.spend('d1', ref, late), false)
  for (const x of [undefined, null, '', 1, {}]) assert.equal(s.lock.spend('d1', ref, x), false)
  // 풀기용 도전값으로는 증명을 받지 못한다
  const c = s.lock.begin('d1', 'unlock', SITE)
  assert.throws(() => s.lock.finish('d1', { op: 'approve', challenge: c.challenge, ...s.phone.get(c.challenge) }, SITE), /지났/)
})

test('매번 확인할 승인: 에이전트가 부른 승인과 되돌리기 어려운 명령', () => {
  const yes = [{ summary: 'x', approval: { kind: 'payment', title: 'x', items: [] } }, { summary: 'rm -rf build' }, { summary: 'git push origin main' }, { summary: 'sudo ls' }]
  const no = [{ summary: 'npm test' }, { summary: 'x' }]
  for (const p of yes) assert.equal(needsProof(p as never), true, JSON.stringify(p))
  for (const p of no) assert.equal(needsProof(p as never), false, JSON.stringify(p))
})

test('확인 거부: 틀린 서명·출처·rpId·종류·UV 없음·모르는 등록', () => {
  const s = setup()
  s.enable()
  const other = new Phone()
  for (const o of [{ key: other.key }, { origin: 'https://evil.example' }, { rp: 'evil.example' }, { flags: 1 }, { flags: 4 }, { type: 'webauthn.create' }]) assert.throws(() => s.unlock(o), /실패/)
  const c = s.lock.begin('d1', 'unlock', SITE)
  assert.throws(() => s.lock.finish('d1', { op: 'unlock', challenge: c.challenge, ...other.get(c.challenge) }, SITE), /실패/)
  assert.ok(s.unlock().k)
})

test('도전값: 한 번만, 2분 안에, 같은 기기·동작·주소에서만', () => {
  const s = setup()
  s.enable()
  const c = s.lock.begin('d1', 'unlock', SITE)
  const body = { op: 'unlock', challenge: c.challenge, ...s.phone.get(c.challenge) }
  assert.ok(s.lock.finish('d1', body, SITE).k)
  assert.throws(() => s.lock.finish('d1', body, SITE), /지났/)
  // 실패한 도전값도 다시 쓸 수 없다
  const f = s.lock.begin('d1', 'unlock', SITE)
  assert.throws(() => s.lock.finish('d1', { op: 'unlock', challenge: f.challenge, ...s.phone.get(f.challenge, { flags: 1 }) }, SITE))
  assert.throws(() => s.lock.finish('d1', { op: 'unlock', challenge: f.challenge, ...s.phone.get(f.challenge) }, SITE), /지났/)
  const old = s.lock.begin('d1', 'unlock', SITE)
  s.tick(2 * 60_000)
  assert.throws(() => s.lock.finish('d1', { op: 'unlock', challenge: old.challenge, ...s.phone.get(old.challenge) }, SITE), /지났/)
  // 풀기용 도전값으로 끄지 못하고, 다른 기기가 쓰지 못한다
  const a = s.lock.begin('d1', 'unlock', SITE)
  assert.throws(() => s.lock.finish('d1', { op: 'disable', challenge: a.challenge, ...s.phone.get(a.challenge) }, SITE), /지났/)
  const b = s.lock.begin('d1', 'unlock', SITE)
  assert.throws(() => s.lock.finish('d2', { op: 'unlock', challenge: b.challenge, ...s.phone.get(b.challenge) }, SITE), /지났/)
})

test('등록 거부: UV 없음·다른 출처·rpId·남는 바이트·none이 아닌 형식, 켜진 잠금 덮어쓰기', () => {
  for (const o of [{ flags: 0x41 }, { flags: 5 }, { origin: 'https://evil.example' }, { rp: 'evil.example' }, { tail: Buffer.from([0]) }, { fmt: 'packed' }]) {
    const s = setup()
    const c = s.lock.begin('d1', 'enable', SITE)
    assert.throws(() => s.lock.finish('d1', { op: 'enable', challenge: c.challenge, ...s.phone.create(c.challenge, o) }, SITE), /실패/)
    assert.equal(s.lock.enabled('d1'), false)
    assert.equal(existsSync(s.file), false)
  }
  const s = setup()
  s.enable()
  assert.throws(() => s.lock.begin('d1', 'enable', SITE), /이미/)
  assert.throws(() => cbor(Buffer.from([0x9f, 0xff])))
  assert.throws(() => cbor(Buffer.from([0x5a, 0xff, 0xff, 0xff, 0xff])))
  assert.throws(() => verifyRegistration({ id: 'AA', client: '한글', attestation: 'AA' }, { challenge: 'x', origin: 'x', rpId: 'x' }))
})

test('카운터: 0이면 비교하지 않고, 쓰이기 시작하면 커져야 한다', () => {
  const s = setup()
  s.enable()
  assert.ok(s.unlock().k)
  assert.ok(s.unlock().k)
  s.phone.count = 5
  assert.ok(s.unlock().k)
  assert.throws(() => s.unlock(), /실패/)
  s.phone.count = 0
  assert.throws(() => s.unlock(), /실패/)
  s.phone.count = 6
  assert.ok(s.unlock().k)
})

test('IP·http·다른 주소에서는 열 수 없고 잠금은 유지된다', () => {
  const s = setup()
  for (const site of [{ origin: `http://${HOST}`, host: HOST, secure: false }, { origin: 'https://100.64.0.1', host: '100.64.0.1', secure: true }, { origin: 'https://[::1]', host: '[::1]', secure: true }]) assert.throws(() => s.lock.begin('d1', 'enable', site), /주소/)
  s.enable()
  const ip = { origin: 'http://100.64.0.1', host: '100.64.0.1', secure: false }
  assert.throws(() => s.lock.begin('d1', 'unlock', ip), /주소/)
  assert.deepEqual(s.lock.state('d1', undefined, ip), { on: true, open: false, gap: DEFAULT_LOCK_GAP, can: false, host: HOST })
  assert.throws(() => s.lock.begin('d1', 'unlock', { origin: 'https://other.ts.net', host: 'other.ts.net', secure: true }), /등록한 주소/)
})

test('PC 해제·기기 해지·깨진 파일', () => {
  const s = setup()
  let changed = 0
  s.lock.onChange = () => void changed++
  s.enable()
  assert.equal(s.lock.size, 1)
  s.lock.clear()
  assert.equal(s.lock.size, 0)
  assert.equal(s.lock.blocked('d1', undefined), false)
  assert.equal(changed, 2)
  s.enable()
  s.lock.drop('d1')
  assert.equal(s.lock.size, 0)
  // 깨졌으면 모두 잠근 것으로 보고, 폰에서는 켜지도 풀지도 못한다
  writeFileSync(s.file, '{')
  const b = new PhoneLock(s.file)
  assert.equal(b.blocked('any', undefined), true)
  assert.equal(b.size, 1)
  for (const op of ['enable', 'unlock', 'disable']) assert.throws(() => b.begin('any', op, SITE), /맥의 설정 › 폰 연결/)
  b.clear()
  assert.equal(new PhoneLock(s.file).blocked('any', undefined), false)
})

// ── 서버: 잠긴 연결에 무엇이 나가는가 ──
const TOKEN = 'cd'.repeat(32)
const CHAT = '11111111-1111-4111-8111-111111111111'
const LOG = '22222222-2222-4222-8222-222222222222'
const SECRET = '비밀 채팅 제목'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

async function world(fn: (w: { port: number; srv: RemoteServer; lock: PhoneLock; phone: Phone; perms: any[]; done: any[]; api(path: string, o?: { method?: string; body?: unknown; origin?: string | null; k?: string }): Promise<{ status: number; json: any; headers: http.IncomingHttpHeaders }>; ws(k?: string): Promise<{ call(m: string, a?: unknown[]): Promise<any>; events: { e: string; a: any[] }[]; raw: string[]; close(): void }>; auth(op: string, ref?: string): Promise<any> }) => Promise<void>, on = true) {
  const base = { agent: 'claude', profile: 'default', cwd: '/tmp', status: 'idle' }
  const chats: any[] = [
    { ...base, id: 'orch', title: '지휘자', role: 'orchestrator' },
    { ...base, id: 'work', title: '작업자 하나', role: 'worker', parentId: 'orch' },
    { ...base, id: 'sub', title: '작업자 둘', role: 'chat', parentId: 'orch' },
    { ...base, id: CHAT, title: SECRET, role: 'chat' }
  ]
  const calls: string[] = []
  const perms: any[] = [{ id: 'p1', chatId: CHAT, chatTitle: SECRET, agent: 'claude', tool: 'Bash', summary: 'npm test', input: {} }, { id: 'p2', chatId: 'work', chatTitle: '작업자 하나', agent: 'claude', tool: 'Bash', summary: 'rm -rf build', input: {} }]
  const done: any[] = []
  const backend = {
    chatList: () => chats,
    chatHistory: () => [{ type: 'user', text: 'hi', prepended: false, attachments: [] }],
    chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [],
    chatQueueSendNow: async () => void calls.push('sendNow'),
    permPending: () => perms,
    permRespond: (...a: unknown[]) => void done.push(['perm', ...a]),
    secret: {
      pending: () => [{ id: 's1', name: 'API_KEY', token: 't' }],
      submit: (...a: unknown[]) => (done.push(['secret', ...a]), { ok: true }),
      cancel: (...a: unknown[]) => void done.push(['cancel', ...a])
    },
    setPermMode: (...a: unknown[]) => (done.push(['mode', ...a]), {}),
    pastSessions: () => [],
    chatLogs: () => [{ id: LOG, title: SECRET, lastText: '미리보기' }],
    chatLogDelete: () => (calls.push('delete'), { ok: true }),
    chatLogRestore: () => (calls.push('restore'), { ok: true }),
    chatLogDeleteMany: () => (calls.push('many'), [])
  } as unknown as RemoteBackend
  const PUSH_SESSION = { notes: [{ chatId: CHAT, title: SECRET, state: 'done', at: 1 }] }
  const port = freePort()
  const lock = new PhoneLock(join(dir(), 'remote-lock.json'))
  const srv = new RemoteServer({
    port, token: () => TOKEN, call: makeCall(backend), listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true, ...(on ? { lock: { store: lock, gate: new LockGate(backend) } } : {}),
    push: { pending: () => ({ count: 1, session: { ...PUSH_SESSION }, life: { k: 'quit', at: 1 } }) } as never,
    permHistory: () => [{ id: 'h1', chatTitle: SECRET }, { id: 'h2', chatTitle: '작업자 하나' }] as never
  })
  // 시험은 http 루프백이라 https 이름 주소로 온 요청처럼 보이게 한다
  ;(srv as any).lockSite = () => SITE
  await openServer(srv)
  const phone = new Phone()
  const socks: WebSocket[] = []
  const api = (path: string, o: { method?: string; body?: unknown; origin?: string | null; k?: string } = {}) =>
    new Promise<any>((resolve, reject) => {
      const body = o.body === undefined ? undefined : Buffer.isBuffer(o.body) ? o.body : Buffer.from(JSON.stringify(o.body))
      const origin = o.origin === undefined ? `http://127.0.0.1:${port}` : o.origin
      const r = http.request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: { Authorization: `Bearer ${TOKEN}`, ...(o.k ? { Cookie: `ride_lk=${o.k}` } : {}), ...(origin ? { Origin: origin } : {}), 'Content-Type': Buffer.isBuffer(o.body) ? 'application/octet-stream' : 'application/json', ...(body ? { 'Content-Length': body.length } : {}) } }, (res) => {
        const bs: Buffer[] = []
        res.on('data', (c) => bs.push(c))
        res.on('end', () => {
          let json: any = null
          try { json = JSON.parse(Buffer.concat(bs).toString()) } catch { /* 그림 */ }
          resolve({ status: res.statusCode, json, headers: res.headers })
        })
      })
      r.on('error', reject)
      r.end(body)
    })
  const auth = async (op: string, ref?: string) => {
    const c = await api('/api/lock/begin', { method: 'POST', body: { op, ref } })
    assert.equal(c.status, 200, JSON.stringify(c.json))
    const r = await api('/api/lock/finish', { method: 'POST', body: { op, challenge: c.json.challenge, ...(op === 'enable' ? phone.create(c.json.challenge) : phone.get(c.json.challenge)) } })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    return { ...r.json, headers: r.headers }
  }
  const ws = async (k?: string) => {
    const s = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Authorization: `Bearer ${TOKEN}`, ...(k ? { Cookie: `ride_lk=${k}` } : {}), Origin: `http://127.0.0.1:${port}` } })
    socks.push(s)
    const pend = new Map<number, (v: any) => void>()
    const events: any[] = []
    const raw: string[] = []
    let n = 0
    s.on('message', (m) => {
      raw.push(String(m))
      const d = JSON.parse(String(m))
      if (d.id) pend.get(d.id)?.(d)
      else events.push(d)
    })
    await new Promise((res, rej) => { s.once('open', res); s.once('error', rej) })
    const call = (m: string, a: unknown[] = []) => new Promise<any>((res) => { pend.set(++n, res); s.send(JSON.stringify({ id: n, m, a })) })
    return { call, events, raw, close: () => s.close() }
  }
  try {
    await fn({ port, srv, lock, phone, perms, done, api, ws, auth, calls } as never)
    assert.deepEqual(calls, [], '잠긴 동안 삭제·복원이 실행됐다')
  } finally {
    socks.forEach((s) => s.terminate())
    await srv.stop()
  }
}

test('잠긴 연결: 승인·비밀값 말고는 모든 요청과 주소를 거부하고, 풀면 쿠키와 연결 모두 열린다', async () => {
  await world(async (w) => {
    const on = await w.auth('enable')
    const k = on.k
    const cookie = String(on.headers['set-cookie'])
    for (const x of ['ride_lk=' + k, 'HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(cookie.includes(x), x)
    assert.equal(on.headers['clear-site-data'], '"cache"')
    const c = await w.ws()
    assert.equal((await c.call('lock.use')).r.open, false)
    const all: [string, unknown[]][] = [['chat.list', []], ['chat.list', [CHAT]], ['chat.history', [CHAT]], ['chat.history', ['orch']], ['chat.page', ['orch']], ['chat.page', ['orch', 60]], ['chat.send', [CHAT, 'x']], ['chat.queue', ['orch']], ['chat.queueRemove', ['orch', 'q1']], ['chat.queueSendNow', ['orch', 'q1']], ['chat.create', [{}]], ['chats.list', []], ['chats.open', [LOG]], ['chat.rename', [CHAT, '새 이름']], ['chats.rename', [LOG, '새 이름']], ['history.rename', [LOG, '새 이름']], ['chat.move', [CHAT, 'general']], ['chats.move', [LOG, null]], ['history.move', [LOG, 'general']], ['chats.delete', [LOG]], ['chats.restore', [LOG]], ['chats.deleteMany', [[LOG]]], ['history.delete', [LOG]], ['history.restore', [LOG]], ['history.list', []], ['usage.get', []], ['snippets.list', []], ['conv.start', []], ['conv.handsFree', [true, true]], ['perm.windowEnd', ['w']], ['lock.gap', [0]], ['없는.요청', []]]
    for (const [m, a] of all) {
      const r = await c.call(m, a)
      assert.match(r.err ?? '', /잠겨/, m)
      assert.equal(r.code, 'locked', m)
    }
    for (const [p, o] of [['/api/perms/history', {}], ['/api/perms/history?k=' + k, {}], ['/api/image/x', {}], ['/api/attach/' + CHAT + '/x.png', {}], ['/api/voice', { method: 'POST', body: PNG }], ['/api/widget/tokens', {}], ['/api/widget/summary', {}], ['/api/새경로', {}]] as [string, any][]) assert.equal((await w.api(encodeURI(p), o)).status, 423, p)
    assert.equal((await w.api('/api/status')).status, 200)
    // 알림 내용: 건수와 상태는 남기고 제목·이유는 뺀다
    const n = await w.api('/api/push/pending')
    assert.equal(n.status, 200)
    assert.equal(n.json.count, 1)
    assert.equal(n.json.session.notes[0].title, '대화')
    assert.ok(!JSON.stringify(n.json).includes(SECRET))
    assert.deepEqual((await c.call('perm.pending')).r.map((x: any) => x.chatTitle), ['대화', '작업자'])
    assert.ok(!c.raw.join('').includes(SECRET))
    // 풀림: 연결에는 키를 건네고, 주소에는 쿠키로 간다
    assert.equal((await c.call('lock.use', [k])).r.open, true)
    assert.equal((await c.call('chats.list')).r.length, 1)
    assert.equal((await c.call('chat.list')).r.length, 4)
    assert.equal((await w.api('/api/perms/history', { k })).json.items[0].chatTitle, SECRET)
    const t = await w.api('/api/perms/history', { k })
    assert.equal(t.headers['cache-control'], 'no-store')
    assert.equal((await c.call('lock.gap', [0])).r.gap, 0)
    assert.match((await c.call('lock.gap', [7])).err, /bad/)
    // 쿠키 없이 새로 붙은 연결은 잠겨 있고, 쿠키가 있으면 이어진다
    const d = await w.ws(), e = await w.ws(k)
    assert.match((await d.call('chats.list')).err, /잠겨/)
    assert.equal((await e.call('chats.list')).r.length, 1)
    // 간격이 '바로'면 나가는 즉시 이 키가 모두 죽는다
    await c.call('lock.leave')
    for (const x of [c, e]) assert.match((await x.call('chats.list')).err, /잠겨/)
    assert.equal((await d.call('lock.use', [k])).r.open, false)
    assert.equal((await w.api('/api/perms/history', { k })).status, 423)
  })
})

test('이벤트: 잠기면 이미 연 채팅도 끊기고 승인·비밀값만 온다', async () => {
  await world(async (w) => {
    const { k } = await w.auth('enable')
    const c = await w.ws(k)
    await c.call('lock.use')
    assert.equal((await c.call('chat.history', [CHAT])).r.length, 1)
    const fire = () => {
      for (const ch of ['chat:info', 'chat:event', 'chat:queue', 'chats:changed', 'history:changed', 'snippets:changed', 'usage:update', 'session:unread', 'perm:windows']) w.srv.broadcast(ch, [{ id: CHAT, title: SECRET }])
      w.srv.broadcast('perm:request', [{ ...w.perms[0] }])
      w.srv.broadcast('perm:resolved', ['p1'])
      w.srv.broadcast('secret:request', [{ id: 's1', name: 'API_KEY' }])
      w.srv.broadcast('lock:changed', [])
    }
    fire()
    await c.call('perm.pending')
    assert.equal(c.events.length, 13)
    c.events.length = 0
    c.raw.length = 0
    await c.call('lock.lock')
    fire()
    await c.call('perm.pending')
    assert.deepEqual(c.events.map((e) => e.e), ['perm:request', 'perm:resolved', 'secret:request', 'lock:changed'])
    assert.ok(!c.raw.join('').includes(SECRET))
  })
})

test('승인: 잠긴 채 보통 요청은 이번만 허용·거부가 되고, 위험한 허용은 풀려 있어도 증명이 있어야 한다', async () => {
  await world(async (w) => {
    const { k } = await w.auth('enable')
    const c = await w.ws()
    const cards = (await c.call('perm.pending')).r
    assert.deepEqual(cards.map((p: any) => !!p.proof), [false, true])
    assert.equal(cards[1].summary, 'rm -rf build') // 무엇을 허용하는지는 잠겨 있어도 보인다
    for (const d of ['session', 'trust']) assert.ok((await c.call('perm.respond', ['p1', d])).err, d)
    assert.equal((await c.call('perm.respond', ['p2', 'once'])).code, 'proof')
    assert.equal((await c.call('perm.respond', ['p2', 'once', 'x'])).code, 'proof')
    assert.deepEqual(w.done, [])
    await c.call('perm.respond', ['p1', 'once'])
    await c.call('perm.respond', ['p2', 'deny'])
    assert.deepEqual(w.done.map((x) => x.slice(0, 3)), [['perm', 'p1', 'once'], ['perm', 'p2', 'deny']])
    // 풀려 있어도 위험한 것은 매번
    await c.call('lock.use', [k])
    assert.equal((await c.call('perm.respond', ['p2', 'once'])).code, 'proof')
    const { proof } = await w.auth('approve', 'perm:p2:once')
    assert.equal((await c.call('perm.respond', ['p2', 'once', proof])).err, undefined)
    assert.equal((await c.call('perm.respond', ['p2', 'once', proof])).code, 'proof')
    assert.equal(w.done.length, 3)
    assert.ok(!JSON.stringify(w.done).includes(proof))
    // 비밀값: 보기와 취소는 되고 저장은 증명이 있어야 한다
    assert.equal((await c.call('secret.submit', ['s1', 't', 'v'])).code, 'proof')
    const s = await w.auth('approve', 'secret:s1')
    assert.equal((await c.call('secret.submit', ['s1', 't', 'v', s.proof])).err, undefined)
    assert.equal(w.done.at(-1)[0], 'secret')
    assert.ok(!JSON.stringify(w.done.at(-1)).includes(s.proof))
  })
})

test('시간 허용은 없다: 폰에서 설정을 보거나 바꿀 수 없고, 옛 답은 받지 않는다', async () => {
  for (const on of [true, false]) await world(async (w) => {
    const c = await w.ws()
    for (const m of ['ui.timeAllow', 'ui.setTimeAllow']) assert.ok((await c.call(m, [60])).err, m)
    for (const d of ['time', 'session', 'always', 'w10']) assert.ok((await c.call('perm.respond', ['p2', d])).err, d)
    assert.deepEqual(w.done, [])
  }, on)
})

test('잠금을 켜지 않은 폰: 카드·승인·이벤트가 예전과 같다', async () => {
  for (const on of [true, false]) await world(async (w) => {
    const c = await w.ws()
    assert.deepEqual((await c.call('perm.pending')).r, w.perms)
    await c.call('perm.respond', ['p2', 'once'])
    assert.deepEqual(w.done[0].slice(0, 3), ['perm', 'p2', 'once'])
    await c.call('secret.submit', ['s1', 't', 'v'])
    assert.equal(w.done[1][0], 'secret')
    const ev = { ...w.perms[0] }
    w.srv.broadcast('perm:request', [ev])
    await c.call('perm.pending')
    assert.deepEqual(c.events, [{ e: 'perm:request', a: [ev] }])
    assert.equal((await w.api('/api/perms/history')).status, 200)
    assert.equal((await w.api('/api/push/pending')).json.session.notes[0].title, SECRET)
  }, on)
})

test('잠금 HTTP: 출처 없는 요청은 거부하고, PC에서 해제하면 열린다', async () => {
  await world(async (w) => {
    assert.equal((await w.api('/api/lock/begin', { method: 'POST', body: { op: 'enable' }, origin: null })).status, 403)
    assert.equal((await w.api('/api/lock/begin', { method: 'POST', body: { op: 'enable' }, origin: 'https://evil.example' })).status, 403)
    assert.equal((await w.api('/api/lock/begin')).status, 405)
    assert.equal((await w.api('/api/lock/begin', { method: 'POST', body: { op: 'x' } })).status, 400)
    await w.auth('enable')
    assert.equal(w.lock.enabled(SHARED_KEY), true)
    const c = await w.ws()
    assert.match((await c.call('chats.list')).err, /잠겨/)
    w.lock.clear()
    assert.equal((await c.call('chats.list')).r.length, 1)
    assert.equal((await w.api('/api/perms/history')).status, 200)
  })
})

test('폰 스크립트: 실려 있고 자리표시가 남지 않는다', () => {
  new vm.Script(LOCK_JS)
  assert.ok(!/__[A-Z_]+__/.test(LOCK_JS))
  assert.equal(String(ASSETS['/lock.js'].body), LOCK_JS)
  assert.ok(String(ASSETS['/index.html'].body).includes('<script src="/lock.js"></script>'))
  assert.ok(String(ASSETS['/app.css'].body).includes(LOCK_CSS))
})

// ── 실패 기록 ──
test('실패 기록: 알려진 값만 남기고 횟수와 크기를 제한한다', () => {
  const file = join(dir(), 'logs', 'phone-lock.jsonl')
  let t = 1_000_000
  const log = new LockReportLog(file, () => t)
  const r = parseLockReport({ step: 'create', error: 'NotAllowedError', page: 'https-name', standalone: true, pkc: true, uvpaa: false, challenge: 'SECRET', id: 'SECRET', host: HOST })
  assert.deepEqual(Object.keys(r).sort(), ['error', 'page', 'pkc', 'standalone', 'step', 'uvpaa'])
  assert.equal(parseLockReport({ step: 'get', error: 'https://' + HOST, page: 'ip', uvpaa: 'x' }).error, 'Other')
  assert.throws(() => parseLockReport({ step: HOST, page: 'ip' }))
  assert.throws(() => parseLockReport({ step: 'get', page: HOST }))
  for (let i = 0; i < 50; i++) log.write(r, 'https-name')
  const lines = () => readFileSync(file, 'utf8').trim().split('\n')
  assert.equal(lines().length, 20)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.ok(!/SECRET|tail0000/.test(readFileSync(file, 'utf8')))
  t += 10 * 60_000
  writeFileSync(file, 'x'.repeat(129 * 1024))
  log.write(r, 'https-name')
  assert.equal(lines().length, 1)
  assert.ok(existsSync(file + '.1'))
})

test('권한 무시 켜기: 잠기면 막고, 풀려 있어도 그 대화에 묶인 Face ID 증명을 한 번 쓴다. 자동·수동은 바로 된다', async () => {
  await world(async (w) => {
    const { k } = await w.auth('enable')
    const c = await w.ws(k)
    const set = (...a: unknown[]) => c.call('perm.setMode', a)
    await c.call('lock.lock')
    assert.equal((await set('auto', CHAT)).code, 'locked')
    const un = await w.auth('unlock')
    assert.equal((await c.call('lock.use', [un.k])).r.open, true)
    assert.ok((await set('manual', CHAT)).r)
    assert.equal((await set('bypass', CHAT)).code, 'proof')
    assert.equal((await set('bypass', CHAT, 'x'.repeat(43))).code, 'proof')
    // 다른 대화의 증명은 쓸 수 없고, 한 번 내민 증명은 사라진다
    const other = (await w.auth('approve', 'mode:bypass:default')).proof
    assert.equal((await set('bypass', CHAT, other)).code, 'proof')
    assert.equal((await set('bypass', null, other)).code, 'proof')
    const mine = (await w.auth('approve', 'mode:bypass:' + CHAT)).proof
    assert.ok((await set('bypass', CHAT, mine)).r)
    assert.equal((await set('bypass', CHAT, mine)).code, 'proof')
    assert.deepEqual(w.done, [['mode', 'manual', CHAT], ['mode', 'bypass', CHAT]])
  })
})

test('Serve 프록시 뒤: 맥이 본 주소가 폰 주소와 같아 등록되고, 보고와 출처 거부가 기록된다', async () => {
  const got: any[] = []
  const lock = new PhoneLock(join(dir(), 'remote-lock.json'))
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call: async () => null, listAddrs: () => [], listNames: () => [HOST], lock: { store: lock, gate: new LockGate({ chatList: () => [] }), report: { write: (r, site) => void got.push({ ...r, site }) } } })
  await openServer(srv)
  // Tailscale Serve처럼 Host를 그대로 두고 127.0.0.1로 넘긴 요청
  const post = (step: string, body: unknown, origin = `https://${HOST}`) =>
    new Promise<any>((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, path: '/api/lock/' + step, method: 'POST', headers: { Host: HOST, Origin: origin, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' } }, (res) => {
        let s = ''
        res.on('data', (c) => (s += c))
        res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(s) }))
      })
      r.on('error', reject)
      r.end(JSON.stringify(body))
    })
  try {
    const c = await post('begin', { op: 'enable' })
    assert.equal(c.json.rpId, HOST)
    const f = await post('finish', { op: 'enable', challenge: c.json.challenge, ...new Phone().create(c.json.challenge) })
    assert.equal(f.status, 200, JSON.stringify(f.json))
    assert.equal(lock.enabled(SHARED_KEY), true)
    assert.equal((await post('report', { step: 'get', error: 'NotAllowedError', page: 'https-name', standalone: true, pkc: true, uvpaa: true })).status, 200)
    assert.equal((await post('report', { step: 'x' })).status, 400)
    assert.equal((await post('begin', { op: 'unlock' }, `http://${HOST}`)).status, 403)
    assert.deepEqual(got, [
      { step: 'get', error: 'NotAllowedError', page: 'https-name', standalone: true, pkc: true, uvpaa: true, site: 'https-name' },
      { step: 'begin', error: 'BadOrigin', page: null, standalone: null, pkc: null, uvpaa: null, site: 'https-name' }
    ])
  } finally {
    await srv.stop()
  }
})

// ── 폰 화면 (작은 DOM 대역) ──
class El {
  children: El[] = []
  className = ''; hidden = false; disabled = false; type = ''; innerHTML = ''
  onclick: (() => void) | null = null
  attrs: Record<string, string> = {}
  private t = ''
  get textContent(): string { return this.t + this.children.map((c) => c.textContent).join('') }
  set textContent(v: string) { this.t = v; this.children = [] }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  contains(e: El | null): boolean { return !!e && this.all().includes(e) }
  focus() {}
  appendChild(e: El) { this.children.push(e); return e }
  all(): El[] { return [this, ...this.children.flatMap((c) => c.all())] }
  cls(c: string): El { return this.all().find((e) => e.className.split(' ').includes(c))! }
  btn(t: string): El { const b = this.all().find((e) => e.onclick && e.textContent === t); assert.ok(b, t); return b }
}

function client(o: { store?: Map<string, string>; state?: any; create?: () => Promise<any>; begin?: () => { ok: boolean; body: any }; waiting?: number; now?: () => number } = {}) {
  const store = o.store ?? new Map<string, string>()
  const root = new El()
  const doc: any = { hidden: false, activeElement: null, documentElement: { classList: { toggle: () => {} } }, getElementById: (id: string) => (id === 'lockview' ? root : null), on: {} as Record<string, () => void>, createElement: () => new El(), contains: () => true, addEventListener(k: string, f: () => void) { this.on[k] = f } }
  let t = 1_000_000
  const sent: { path: string; body: any }[] = []
  const toasts: string[] = []
  const locks: boolean[] = []
  let state = o.state ?? { on: false, open: false, gap: 300000, can: true }
  const buf = new Uint8Array([1, 2, 3]).buffer
  const win: any = { addEventListener: () => {}, PublicKeyCredential: { isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(true) } }
  const fetch = async (path: string, r: any) => {
    const body = JSON.parse(r.body)
    sent.push({ path, body })
    if (path.endsWith('begin')) { const b = o.begin?.() ?? { ok: true, body: { challenge: 'AAAA', rpId: HOST, user: 'AAAA', cred: 'AAAA' } }; return { ok: b.ok, json: async () => b.body } }
    if (path.endsWith('finish')) { const on = body.op !== 'disable'; if (body.op === 'approve') return { ok: true, json: async () => ({ on: true, proof: 'PROOF' }) }; state = { on, open: false, gap: 300000, can: true, host: HOST }; return { ok: true, json: async () => (on ? { on, k: 'KEY' } : { on }) } }
    return { ok: true, json: async () => ({}) }
  }
  const cred = { rawId: buf, response: { clientDataJSON: buf, attestationObject: buf, authenticatorData: buf, signature: buf } }
  const ctx = vm.createContext({
    window: win, document: doc, PublicKeyCredential: win.PublicKeyCredential, fetch, AbortController, atob, btoa, Uint8Array, String,
    Date: { now: () => t }, location: { hostname: HOST, protocol: 'https:' }, setTimeout: () => 0, clearTimeout: () => {},
    navigator: { standalone: true, credentials: { create: o.create ?? (async () => cred), get: async () => cred } },
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
  })
  vm.runInContext(LOCK_JS, ctx)
  const LK = win.RideLock
  const rpcs: any[] = []
  const rpc = async (m: string, a: any[] = []) => {
    rpcs.push([m, ...a])
    if (m === 'lock.lock') state = { ...state, open: false }
    // 맥은 풀림 키를 받은 연결만 연다
    if (m === 'lock.use' && a[0] === 'KEY') state = { ...state, open: true }
    if (m === 'lock.gap') state = { ...state, gap: a[0] }
    return state
  }
  LK.init({ rpc, waiting: () => o.waiting ?? 0, toast: (t: string) => toasts.push(t), onChange: (v: boolean) => locks.push(v) })
  const tick = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)) }
  const go = (hidden: boolean, ms = 0) => { t += ms; doc.hidden = hidden; doc.on.visibilitychange() }
  return { LK, doc, root, go, rpcs, sent, toasts, locks, store, tick, offer: LK.offer() as El, card: LK.card() as El }
}

test('안내: 상태를 알기 전에는 숨고, 켜기를 누르면 그 탭에서 등록하고 다시 묻지 않는다', async () => {
  const c = client()
  assert.equal(c.offer.hidden, true)
  await c.LK.refresh()
  assert.equal(c.offer.hidden, false)
  assert.equal(c.LK.locked(), false)
  c.offer.btn('Face ID 켜기').onclick!()
  assert.equal(c.sent[0].path, '/api/lock/begin')
  await c.tick()
  assert.equal(c.offer.hidden, true)
  assert.equal(c.LK.locked(), false)
  assert.deepEqual(c.locks, []) // 켜는 순간 화면이 지워졌다 다시 그려지지 않는다
  assert.deepEqual(c.rpcs.at(-1), ['lock.use', 'KEY'])
  assert.ok(!c.sent.some((s) => s.path.endsWith('report')))
  // 직접 끄면 새로 연 앱에서도 묻지 않는다
  c.card.children[0].onclick!()
  await c.tick()
  assert.equal(c.card.children[0].attrs['aria-checked'], 'false')
  assert.equal(c.offer.hidden, true)
  const again = client({ store: c.store })
  await again.LK.refresh()
  assert.equal(again.offer.hidden, true)
})

test('안내: 나중에를 고르면 설정을 알리고 다시 묻지 않는다. 쓸 수 없는 주소와 켜진 폰에는 묻지 않는다', async () => {
  const c = client()
  await c.LK.refresh()
  c.offer.btn('나중에').onclick!()
  assert.equal(c.offer.hidden, true)
  assert.match(c.toasts[0], /설정/)
  assert.equal(c.sent.length, 0)
  const again = client({ store: c.store })
  await again.LK.refresh()
  assert.equal(again.offer.hidden, true)
  for (const state of [{ on: false, can: false }, { on: true, open: false, can: true, host: HOST }]) {
    const n = client({ state })
    await n.LK.refresh()
    assert.equal(n.offer.hidden, true)
  }
})

test('실패: 이유가 앱을 나갔다 와도 화면에 남고, 단계와 오류 이름만 보낸다', async () => {
  const c = client({ create: async () => { throw Object.assign(new Error('원문 문구'), { name: 'NotAllowedError' }) } })
  await c.LK.refresh()
  await c.tick()
  c.offer.btn('Face ID 켜기').onclick!()
  await c.tick()
  c.doc.hidden = true
  c.doc.on.visibilitychange()
  c.doc.hidden = false
  c.doc.on.visibilitychange()
  assert.equal(c.offer.hidden, false)
  assert.match(c.offer.cls('bad').textContent, /취소됐거나/)
  assert.match(c.card.cls('bad').textContent, /취소됐거나/)
  c.offer.btn('다시 시도')
  assert.deepEqual(c.sent.filter((s) => s.path.endsWith('report')).map((s) => ({ ...s.body })), [{ step: 'create', error: 'NotAllowedError', page: 'https-name', standalone: true, pkc: true, uvpaa: true }])
  const b = client({ begin: () => ({ ok: false, body: { message: '맥이 거부' } }) })
  await b.LK.refresh()
  b.offer.btn('Face ID 켜기').onclick!()
  await b.tick()
  assert.equal(b.offer.cls('bad').textContent, '맥이 거부')
  assert.deepEqual([b.sent[1].body.step, b.sent[1].body.error], ['begin', 'Rejected'])
})

test('Face ID 창 때문에 잠깐 가려졌다 돌아오면 등록되고, 나간 채로 끝나면 켜진 뒤 잠긴다', async () => {
  for (const back of [true, false]) {
    let done!: (v: any) => void
    const c = client({ create: () => new Promise((r) => (done = r)) })
    await c.LK.refresh()
    c.offer.btn('Face ID 켜기').onclick!()
    await c.tick()
    c.doc.hidden = true
    c.doc.on.visibilitychange()
    if (back) { c.doc.hidden = false; c.doc.on.visibilitychange() }
    const buf = new Uint8Array([1]).buffer
    done({ rawId: buf, response: { clientDataJSON: buf, attestationObject: buf } })
    await c.tick()
    assert.equal(c.card.children[0].attrs['aria-checked'], 'true')
    assert.equal(c.LK.locked(), false)
    // 나간 채로 끝났으면 맥이 그때부터 간격을 세게 하고, 화면은 덮어 둔다
    assert.equal(c.rpcs.at(-1)[0] === 'lock.leave', !back)
    assert.equal(c.root.className, back ? '' : 'cover')
  }
})

test('잠금 화면: 나가는 순간 덮고, 간격 안에 돌아오면 그대로, 지나면 잠긴다. 열면 다시 읽게 알린다', async () => {
  const c = client({ state: { on: true, open: true, gap: 300000, can: true, host: HOST }, waiting: 2 })
  await c.LK.refresh()
  assert.equal(c.root.hidden, true)
  c.go(true)
  assert.deepEqual([c.root.hidden, c.root.className], [false, 'cover'])
  assert.equal(c.rpcs.at(-1)[0], 'lock.leave')
  c.go(false, 299_000)
  assert.equal(c.root.hidden, true)
  assert.deepEqual(c.locks, [])
  await c.tick()
  c.go(true)
  c.go(false, 300_000)
  assert.deepEqual(c.locks, [true])
  assert.ok(c.rpcs.some((x) => x[0] === 'lock.lock'))
  await c.tick()
  c.root.btn('승인 요청 2건 보기')
  c.root.btn('Face ID로 열기').onclick!()
  await c.tick()
  assert.deepEqual(c.locks, [true, false])
  assert.equal(c.root.hidden, true)
  // '바로'면 나가는 즉시 잠근다
  c.card.all().find((e) => e.textContent === '바로')!.onclick!()
  await c.tick()
  c.go(true)
  assert.deepEqual(c.locks, [true, false, true])
  assert.equal(c.LK.status(), '나가면 바로')
})

test('Face ID를 못 쓰는 접속: 이유와 맥에서 해제하는 길을 보여 주고, 승인 카드는 볼 수 있다', async () => {
  for (const [state, text] of [[{ on: true, open: false, gap: 300000, can: false, host: 'other.ts.net' }, /other\.ts\.net/], [{ on: true, open: false, gap: 300000, can: false }, /https/], [{ on: true, open: false, gap: 300000, can: true, broken: true }, /깨졌어요/]] as [any, RegExp][]) {
    const c = client({ state, waiting: 1 })
    await c.LK.refresh()
    assert.match(c.root.textContent, text)
    assert.match(c.root.textContent, /맥의 설정 › 폰 연결에서 폰 잠금을 해제/)
    c.root.btn('승인 요청 1건 보기')
    assert.ok(!c.root.textContent.includes('Face ID로 열기'))
  }
})

test('위험한 승인: 잠금을 켠 폰만 확인하고 증명을 붙인다. 맥이 요구하면 한 번 더 보낸다', async () => {
  const off = client()
  await off.LK.refresh()
  const got: any[] = []
  await off.LK.prove('perm:p:once', true, async (p?: string) => void got.push(p))
  assert.deepEqual(got, [undefined])
  assert.equal(off.sent.length, 0)
  const c = client({ state: { on: true, open: true, gap: 300000, can: true, host: HOST } })
  await c.LK.refresh()
  await c.LK.prove('perm:p:once', true, async (p?: string) => void got.push(p))
  assert.deepEqual(c.sent[0].body, { op: 'approve', ref: 'perm:p:once' })
  assert.equal(got[1], 'PROOF')
  await c.LK.prove('perm:q:once', false, async (p?: string) => { got.push(p); if (!p) throw Object.assign(new Error('x'), { code: 'proof' }) })
  assert.deepEqual(got.slice(2), [undefined, 'PROOF'])
  await assert.rejects(c.LK.prove('perm:q:once', false, async () => { throw new Error('다른 오류') }), /다른 오류/)
  assert.equal(c.LK.locked(), false)
})

test('안내는 첫 화면에 끼워져 있고, 잠금 화면 자리가 있다', () => {
  assert.ok(String(ASSETS['/app.js'].body).includes('LK.offer()'))
  assert.ok(String(ASSETS['/index.html'].body).includes('id="lockview"'))
})
