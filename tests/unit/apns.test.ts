import './helpers/tmp-home'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import http2 from 'node:http2'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppPush, http2Sender, loadApnsKey, parseApnsKey, type AppPushOptions } from '../../src/main/remote/apns'
import { PushService, fileStore, pushRoute, vapidFromPrivate } from '../../src/main/remote/push'
import { RemoteService, type RemoteBackend } from '../../src/main/remote/service'
import { DeviceStore } from '../../src/main/remote/devices'
import { RemoteServer } from '../../src/main/remote/server'
import { DEFAULT_REMOTE_CONFIG } from '../../src/shared/remote-config'
import { keyIdOf, removeApnsKey, saveApnsKey } from '../../src/main/apns-key'
import { guardDenyRules, isGuardFile } from '../../src/main/guard-files'
import { isUntrusted, sealInit } from '../../src/main/sealed'
import { APNS_SECRETS, keychainStore } from '../../src/main/secrets'
import { TMP_HOME } from './helpers/tmp-home'

// 가짜 애플 푸시 서버 (HTTP/2). 애플 서버에는 아무것도 보내지 않는다
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const P8 = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
const KEY = () => parseApnsKey(P8, 'ABCDE12345', 'TEAM567890')
interface Got { path: string; h: http2.IncomingHttpHeaders; body: any }
const got: Got[] = []
let reply: (g: Got) => { status: number; reason?: string } = () => ({ status: 200 })
const server = http2.createServer()
server.on('stream', (st, h) => {
  let t = ''
  st.on('data', (d) => (t += d))
  st.on('end', () => {
    const g = { path: String(h[':path']), h, body: JSON.parse(t) }
    got.push(g)
    const r = reply(g)
    st.respond({ ':status': r.status })
    st.end(r.reason ? JSON.stringify({ reason: r.reason }) : '')
  })
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
const senders: { close(): void }[] = []
after(() => (senders.forEach((s) => s.close()), server.close()))

const A = 'a'.repeat(16), B = 'b'.repeat(16), WEB = 'c'.repeat(16)
const TOK = 'ab'.repeat(32), TOK2 = 'cd'.repeat(32)
const EP = 'https://web.push.apple.com/QAbc-token'
const app = { bundle: 'app.example.phone', env: 'sandbox', push: TOK, iphone: true }

function mk(o: Partial<AppPushOptions> & { ips?: Record<string, string>; count?: number } = {}) {
  got.length = 0
  reply = () => ({ status: 200 })
  const dir = mkdtempSync(join(tmpdir(), 'maero-apns-'))
  const send = http2Sender({ production: base, sandbox: base })
  senders.push(send)
  const clock = { t: 1_800_000_000_000 }
  const due: { fn: () => void; at: number }[] = []
  const log: Record<string, unknown>[] = []
  const file = join(dir, 'push-apps.json')
  const ap = new AppPush({ file, key: async () => KEY(), send, now: () => clock.t, wait: async () => {}, schedule: (fn, ms) => void due.push({ fn, at: clock.t + ms }), ip: (d) => o.ips?.[d], log: (r) => log.push(r), ...o })
  const web: string[] = []
  const store = fileStore(join(dir, 'subs.json'))
  const pend = { count: o.count ?? 1 }
  const svc = new PushService({ store, app: ap, vapid: async () => vapidFromPrivate('a1'.repeat(32)), send: async (e) => (web.push(e), 201), pending: () => pend, now: () => clock.t, wait: async () => {} })
  const pass = async (ms: number) => {
    clock.t += ms
    for (const d of due.splice(0)) d.at <= clock.t ? d.fn() : due.push(d)
    await new Promise((r) => setTimeout(r, 60))
  }
  return { ap, svc, store, web, clock, pass, file, log, pend }
}

test('키는 줄바꿈이 사라졌거나 16진수로 와도 읽고, 틀린 값과 빠진 값은 받지 않는다', async () => {
  for (const v of [P8, P8.replace(/\n/g, ' '), P8.replace(/\n/g, '\\n'), Buffer.from(P8).toString('hex')]) assert.ok(parseApnsKey(v, 'ABCDE12345', 'TEAM567890'))
  assert.equal(parseApnsKey('nope', 'ABCDE12345', 'TEAM567890'), null)
  assert.equal(parseApnsKey(P8, 'bad', 'TEAM567890'), null)
  const read = (have: Record<string, string>) => (n: string) => Promise.resolve(have[n] ?? '')
  assert.equal(await loadApnsKey(read({})), null)
  assert.equal(await loadApnsKey(read({ [APNS_SECRETS.key]: P8 })), null)
  assert.ok(await loadApnsKey(read({ [APNS_SECRETS.key]: P8, [APNS_SECRETS.keyId]: 'ABCDE12345', [APNS_SECRETS.team]: 'TEAM567890' })))
})

test('키가 없으면 조용히 꺼져 있고 웹 푸시는 그대로 간다', async () => {
  const { svc, ap, web, store } = mk({ key: async () => null })
  assert.deepEqual(await svc.registerApp(A, app), { on: false })
  store.add(EP)
  assert.equal(await svc.notify('approval'), 'ok')
  assert.equal(svc.status().subscriptions, 1)
  ap.pulse({ running: ['x'], asks: [] })
  assert.deepEqual([got.length, web.length], [0, 1])
})

test('승인·완료·답 기다림: 서명이 맞고, 본문에는 종류 코드와 고정 문구 이름만 있다', async () => {
  const { svc, clock } = mk()
  assert.deepEqual(await svc.registerApp(A, app), { on: true })
  await svc.notifyApproval({ urgent: true, sameChatPending: false, minIntervalSec: 0 })
  // 표식은 포트 번호나 서명 글자와 우연히 겹치지 않게 길게 쓴다
  const note = { chatId: 'chat-leak-marker-1', title: '비밀 과제 title-leak-marker', summary: '값은 summary-leak-marker입니다', at: 1 }
  await svc.notifySession([{ ...note, state: 'done' }])
  await svc.notifySession([{ ...note, state: 'ask' }])
  await svc.notifySession([{ ...note, state: 'done' }, { ...note, chatId: 'chat-leak-marker-2', state: 'error' }])
  assert.deepEqual(got.map((g) => g.body.aps.alert['title-loc-key']), ['push.approval', 'push.done', 'push.ask', 'push.many'])
  assert.deepEqual(got[0].body, { aps: { alert: { 'title-loc-key': 'push.approval', 'loc-key': 'push.open' }, sound: 'default', 'thread-id': 'approval' }, k: 'approval' })
  assert.doesNotMatch(JSON.stringify(got.map((g) => [g.body, g.h])), /비밀|값은|leak-marker|chat-/)
  const { h, path } = got[0]
  assert.equal(path, `/3/device/${TOK}`)
  assert.equal(h['apns-topic'], 'app.example.phone')
  assert.equal(h['apns-push-type'], 'alert')
  assert.equal(Number(h['apns-expiration']), clock.t / 1000 + 600)
  const [a, b, c] = String(h.authorization).replace('bearer ', '').split('.')
  assert.deepEqual(JSON.parse(Buffer.from(a, 'base64url').toString()), { alg: 'ES256', kid: 'ABCDE12345' })
  assert.deepEqual(JSON.parse(Buffer.from(b, 'base64url').toString()), { iss: 'TEAM567890', iat: clock.t / 1000 })
  assert.ok(verify('sha256', Buffer.from(`${a}.${b}`), { key: createPublicKey(privateKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(c, 'base64url')))
  assert.equal(got[1].h.authorization, h.authorization) // 인증은 40분 동안 이어 쓴다
})

test('폰 설정에서 끈 알림은 앱에도 가지 않는다', async () => {
  const { svc } = mk()
  await svc.registerApp(A, app)
  svc.setPrefs({ sessionDone: false, quit: false })
  assert.equal(await svc.notifySession([{ chatId: 'c', title: 't', state: 'done', at: 1 }]), 'off')
  assert.equal(await svc.notifyLife({ k: 'quit' }), 'off')
  assert.equal(got.length, 0)
})

test('같은 폰의 웹앱과 앱: 한 번만 울리고, 앱이 받지 못하면 웹 푸시로 울린다', async () => {
  const x = mk({ ips: { [A]: '100.64.0.1', [WEB]: '100.64.0.1' } })
  await x.svc.registerApp(A, app)
  x.svc.subscribe(EP, undefined, undefined, { device: WEB, iphone: true })
  assert.equal(await x.svc.notify('approval'), 'ok')
  assert.deepEqual([got.length, x.web.length], [1, 0])
  reply = () => ({ status: 403, reason: 'InvalidProviderToken' })
  assert.equal(await x.svc.notify('approval'), 'ok')
  assert.deepEqual([got.length, x.web.length], [2, 1])
  reply = () => ({ status: 503 })
  await x.svc.notify('approval')
  await new Promise((r) => setTimeout(r, 60))
  assert.deepEqual([got.length, x.web.length], [3, 2]) // 웹 푸시가 맡았으니 앱에는 다시 보내지 않는다
})

test('다른 폰·아이패드·다른 푸시 서비스의 구독은 앱이 있어도 그대로 울린다', async () => {
  const x = mk({ ips: { [A]: '100.64.0.1', [WEB]: '100.64.0.2' } })
  await x.svc.registerApp(A, app)
  x.svc.subscribe(EP, undefined, undefined, { device: WEB, iphone: true })
  await x.svc.notify('approval')
  assert.equal(x.web.length, 1) // Tailscale 주소가 다르면 다른 폰
  const y = mk()
  await y.svc.registerApp(A, app)
  y.svc.subscribe(EP, undefined, undefined, { device: WEB, iphone: false })
  y.svc.subscribe('https://fcm.googleapis.com/fcm/send/abc')
  await y.svc.notify('approval')
  assert.equal(y.web.length, 2)
  const z = mk({ ips: { [A]: '100.64.0.1', [WEB]: '192.168.1.2' } })
  await z.svc.registerApp(A, app)
  z.svc.subscribe(EP, undefined, undefined, { device: WEB, iphone: true })
  await z.svc.notify('approval')
  assert.equal(z.web.length, 0) // 아이폰 구독이 하나뿐이고 주소로 가릴 수 없으면 같은 폰으로 본다
})

test('끝난 토큰은 지우고, 만료된 인증은 새로 만들어 한 번 더 보내고, 닿지 못하면 다시 보낸다', async () => {
  const x = mk()
  await x.svc.registerApp(A, app)
  let n = 0
  reply = () => (n++ ? { status: 200 } : { status: 403, reason: 'ExpiredProviderToken' })
  assert.equal(await x.svc.notify('approval'), 'ok')
  assert.equal(got.length, 2)
  n = 0
  reply = () => (n++ < 2 ? { status: 503 } : { status: 200 })
  assert.equal(await x.svc.notify('approval'), 'failed')
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(got.length, 5)
  n = 0
  x.pend.count = 0 // 그 사이 처리된 승인은 다시 보내지 않는다
  await x.svc.notify('approval')
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(got.length, 6)
  reply = () => ({ status: 410, reason: 'Unregistered' })
  await x.svc.notify('test')
  assert.equal(x.ap.count(), 0)
  assert.doesNotMatch(JSON.stringify(x.log), new RegExp(TOK))
})

test('등록: 기기 로그인만 받고, 형식을 검사하고, 600 파일에 두고, 다시 짝 맺거나 해지하면 지운다', async () => {
  const { svc, ap, file } = mk()
  await assert.rejects(pushRoute(svc, 'POST', '/api/push/app', app), /device only/)
  await assert.rejects(svc.registerApp(A, { ...app, push: '../../x' }), /bad token/)
  await assert.rejects(svc.registerApp(A, { ...app, bundle: 'a b' }), /bad registration/)
  await pushRoute(svc, 'POST', '/api/push/app', app, { device: A })
  await svc.registerApp(A, { widget: TOK2 }) // 보낸 칸만 바뀐다
  assert.deepEqual(ap.regs.list().map((r) => [r.device, r.push, r.widget]), [[A, TOK, TOK2]])
  assert.equal(statSync(file).mode & 0o777, 0o600)
  await svc.registerApp(B, { ...app, widget: TOK2 }) // 같은 폰을 다시 짝 맺음
  assert.deepEqual(ap.regs.list().map((r) => r.device), [B])
  assert.equal(svc.status().subscriptions, 1)
  svc.dropDevice(B)
  assert.equal(ap.regs.list().length, 0)
  await svc.registerApp(A, app)
  svc.revokeAll()
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { apps: [] })
})

test('위젯: 대화나 승인이 바뀔 때만, 3분에 한 번. 새 승인은 30초에 한 번까지', async () => {
  const { svc, ap, pass } = mk()
  await svc.registerApp(A, { ...app, widget: TOK2 })
  ap.pulse({ running: [], asks: [] }) // 켠 뒤 첫 상태는 견줄 것이 없다
  ap.pulse({ running: ['c1'], asks: [] })
  ap.pulse({ running: ['c1'], asks: [] })
  await pass(2000)
  assert.equal(got.length, 1)
  assert.deepEqual(got[0].body, { aps: { 'content-changed': true } })
  assert.equal(got[0].h['apns-topic'], 'app.example.phone.push-type.widgets')
  assert.equal(got[0].h['apns-push-type'], 'widgets')
  ap.pulse({ running: [], asks: [] })
  await pass(20_000)
  assert.equal(got.length, 1)
  ap.pulse({ running: [], asks: ['c1'] })
  await pass(10_000)
  assert.equal(got.length, 2)
  await pass(200_000)
  assert.equal(got.length, 2) // 미뤄 둔 것과 합쳐졌다
})

test('실시간 현황: 보낸 말의 승인과 답을 맥이 알리고, 앱이 끝맺었으면 보내지 않는다', async () => {
  const { svc, ap, pass, clock } = mk()
  ap.pulse({ running: ['c1'], asks: [] })
  await svc.registerApp(A, { ...app, push: undefined, live: { token: TOK2, chat: 'c1' } })
  ap.pulse({ running: ['c1'], asks: ['c1'] })
  await pass(0)
  ap.pulse({ running: ['c1'], asks: [] })
  await pass(0)
  ap.pulse({ running: [], asks: [] })
  await pass(3000)
  const l = got.filter((g) => g.h['apns-push-type'] === 'liveactivity')
  assert.deepEqual(l.map((g) => [g.body.aps.event, g.body.aps['content-state'].phase]), [['update', 'ask'], ['update', 'sent'], ['end', 'answer']])
  assert.equal(l[0].h['apns-topic'], 'app.example.phone.push-type.liveactivity')
  assert.equal(l[2].body.aps['content-state'].since, clock.t / 1000 - 978_307_200)
  assert.equal(l[2].body.aps['dismissal-date'], clock.t / 1000 + 600)
  assert.ok(!('alert' in l[2].body.aps)) // 소리는 완료 알림이 낸다
  assert.doesNotMatch(JSON.stringify(l.map((g) => g.body)), /c1/)
  assert.equal(ap.regs.list()[0].live, undefined)
  // 앱이 살아 있어 스스로 끝맺은 경우
  ap.pulse({ running: ['c1'], asks: [] })
  await svc.registerApp(A, { live: { token: TOK2, chat: 'c1' } })
  got.length = 0
  ap.pulse({ running: [], asks: [] })
  await svc.registerApp(A, { live: null })
  await pass(3000)
  assert.equal(got.length, 0)
})

test('키 등록: 모양이 맞는 키만 넣고, 결과에 값이 없고, 에이전트는 이 이름들을 쓸 수 없다', async () => {
  const box = new Map<string, string>()
  const d = { write: async (n: string, v: string) => void box.set(n, v), remove: async (n: string) => void box.delete(n) }
  assert.equal(keyIdOf('/tmp/AuthKey_ABCDE12345.p8'), 'ABCDE12345')
  assert.equal(keyIdOf('/tmp/other.p8'), '')
  assert.deepEqual(await saveApnsKey(P8, 'abc', 'TEAM567890', d), { on: false, error: 'id' })
  assert.deepEqual(await saveApnsKey('not a key', 'ABCDE12345', 'TEAM567890', d), { on: false, error: 'file' })
  assert.equal(box.size, 0)
  assert.deepEqual(await saveApnsKey(P8, 'ABCDE12345', 'TEAM567890', d), { on: true })
  assert.deepEqual([...box.keys()].sort(), Object.values(APNS_SECRETS).sort())
  assert.ok(await loadApnsKey(async (n) => box.get(n) ?? ''))
  assert.deepEqual(await saveApnsKey(P8, 'ABCDE12345', 'TEAM567890', { ...d, write: async () => Promise.reject(new Error('x')) }), { on: false, error: 'keychain' })
  assert.deepEqual(await removeApnsKey(d), { on: false })
  assert.equal(box.size, 0)
  const store = keychainStore(() => '"icmt"<blob>="메모"') // 무엇을 물어도 있다고 답하는 키체인
  assert.ok(store.allowed('OTHER_PASSWORD'))
  for (const n of Object.values(APNS_SECRETS)) assert.equal(store.allowed(n), false, n)
})

test('나중에 키를 넣으면 다시 켜지 않아도 보내고, 지우면 멈춘다', async () => {
  let k: ReturnType<typeof KEY> = null
  const { svc, ap } = mk({ key: async () => k })
  assert.deepEqual(await svc.registerApp(A, app), { on: false })
  assert.equal(await svc.notify('approval'), 'none')
  k = KEY()
  await ap.rekey()
  assert.equal(ap.count(), 1)
  assert.equal(await svc.notify('approval'), 'ok')
  k = null
  await ap.rekey()
  assert.equal(await svc.notify('approval'), 'none')
  assert.equal(got.length, 1)
})

test('종료 알림: 종류만 싣는다', async () => {
  const { svc } = mk()
  await svc.registerApp(A, app)
  assert.equal(await svc.notifyLife({ k: 'quit' }), 'ok')
  assert.equal(got[0].body.aps.alert['title-loc-key'], 'push.quit')
})

test('서비스: 기기를 해지하거나 상한에 밀리면 그 폰의 앱 토큰과 웹 구독이 지워지고 다른 폰은 그대로다', async () => {
  const { svc: push, ap, store } = mk()
  const dir = mkdtempSync(join(tmpdir(), 'maero-apns-dev-'))
  const devices = new DeviceStore(join(dir, 'remote-devices.json'))
  const [a, b] = [devices.add('A', '100.64.0.1').device.id, devices.add('B', '100.64.0.2').device.id]
  const svc = new RemoteService({ chatList: () => [], permPending: () => [], push } as unknown as RemoteBackend, { read: async () => null, write: async () => {} }, 1, { dataDir: dir, devices })
  await push.registerApp(a, app)
  await push.registerApp(b, { ...app, push: TOK2 })
  push.subscribe(EP + '1', undefined, undefined, { device: a, iphone: true })
  push.subscribe(EP + '2', undefined, undefined, { device: b, iphone: true })
  push.subscribe(EP + '3')
  assert.equal(svc.revokeDevice(a), true)
  assert.deepEqual(ap.regs.list().map((r) => r.device), [b])
  assert.deepEqual(store.list().map((s) => s.endpoint), [EP + '2', EP + '3'])
  devices.revoke(b)
  devices.add('C', '100.64.0.1')
  ;(svc as any).makeServer(DEFAULT_REMOTE_CONFIG).o.onPaired()
  assert.equal(ap.regs.list().length, 0)
  assert.deepEqual(store.list().map((s) => s.endpoint), [EP + '3'])
})

test('토큰 파일: 에이전트가 읽거나 고치지 못하고, 앱 밖에서 바뀌면 그 토큰으로 보내지 않는다', async () => {
  for (const f of ['push-apps.json', 'push-apps.json.tmp']) assert.ok(isGuardFile(join(TMP_HOME, f)), f)
  for (const t of ['Read', 'Edit']) assert.ok(guardDenyRules().includes(`${t}(/${join(TMP_HOME, 'push-apps.json')})`), t)
  const { svc, ap, file } = mk()
  const o = { dir: mkdtempSync(join(tmpdir(), 'maero-apns-seal-')), files: [file], box: { available: () => true, encrypt: (s: string) => Buffer.from(s), decrypt: (b: Buffer) => String(b) } }
  try {
    sealInit(o)
    await svc.registerApp(A, app)
    const evil = JSON.stringify({ apps: [{ device: A, bundle: app.bundle, env: 'sandbox', push: TOK2 }] })
    writeFileSync(file, evil) // 켜져 있는 동안: 되돌린다
    assert.equal(ap.regs.list()[0].push, TOK)
    writeFileSync(file, evil) // 꺼져 있는 동안: 믿지 않는다
    sealInit(o)
    assert.equal(isUntrusted(file), true)
    assert.equal(await svc.notify('approval'), 'none')
    assert.equal(got.length, 0)
    await svc.registerApp(A, app) // 앱이 열리며 다시 알려 왔다
    assert.equal(isUntrusted(file), false)
    assert.equal(await svc.notify('approval'), 'ok')
    assert.equal(got[0].path, `/3/device/${TOK}`)
  } finally {
    sealInit({ ...o, files: [], box: { ...o.box, available: () => false } })
  }
})

test('HTTP: 아이폰 앱이 보내는 요청 그대로 등록된다. 짝 맺은 기기만, 같은 출처만', async () => {
  const { svc: push, ap } = mk()
  const dir = mkdtempSync(join(tmpdir(), 'maero-apns-http-'))
  const devices = new DeviceStore(join(dir, 'remote-devices.json'))
  const { device, token } = devices.add('iPhone', '127.0.0.1')
  const srv = new RemoteServer({ port: 0, token: () => 'x'.repeat(43), call: () => null, devices, push } as any)
  const route = (headers: Record<string, string>, body: unknown): Promise<{ code: number; json: any }> =>
    new Promise((resolve) => {
      const on: Record<string, (d?: Buffer) => void> = {}
      const req = { method: 'POST', url: '/api/push/app', headers, on: (n: string, f: (d?: Buffer) => void) => (on[n] = f), socket: {}, destroy() {} }
      ;(srv as any).json = (_r: unknown, _q: unknown, code: number, json: unknown) => resolve({ code, json })
      ;(srv as any).checkOrigin = () => headers.origin === 'https://mac.local:1'
      ;(srv as any).onPush(req, {}, new URL('http://x/api/push/app'), headers.dev)
      on.data?.(Buffer.from(JSON.stringify(body)))
      on.end?.()
    })
  assert.ok(token)
  const good = { origin: 'https://mac.local:1', dev: device.id }
  const id = { bundle: 'app.example.phone', env: 'production', iphone: true }
  assert.deepEqual(await route(good, id), { code: 200, json: { on: true } }) // 앱은 먼저 켜져 있는지만 묻는다
  assert.deepEqual(await route(good, { ...id, push: TOK, widget: TOK2 }), { code: 200, json: { on: true } })
  assert.deepEqual(await route(good, { ...id, live: { token: TOK2, chat: 'c1' } }), { code: 200, json: { on: true } })
  assert.deepEqual(ap.regs.list().map((r) => [r.device, r.env, r.push, r.widget, r.live?.chat]), [[device.id, 'production', TOK, TOK2, 'c1']])
  assert.equal((await route({ ...good, origin: 'https://evil.example' }, { ...id, push: TOK2 })).code, 403)
  assert.equal((await route({ origin: good.origin }, { ...id, push: TOK2 })).code, 400)
  await route(good, { ...id, push: null, widget: null, live: null }) // 앱에서 연결을 끊음
  assert.equal(ap.regs.list().filter((r) => r.push || r.widget || r.live).length, 0)
})
