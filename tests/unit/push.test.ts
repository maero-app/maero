import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, statSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPublicKey, verify, generateKeyPairSync } from 'node:crypto'
import { PushService, allowedEndpoint, fileStore, vapidFromPrivate, loadVapid, pushRoute } from '../../src/main/remote/push'
import { SW_JS } from '../../src/main/remote/push-client'

const EP = 'https://web.push.apple.com/QAbc123_-token'
const HEX = 'a1'.repeat(32)
const mk = (send: (e: string, h: Record<string, string>) => Promise<number>, pend = { count: 1 }) => {
  const dir = mkdtempSync(join(tmpdir(), 'maero-push-'))
  const file = join(dir, 'subs.json')
  const store = fileStore(file)
  const svc = new PushService({ store, vapid: async () => vapidFromPrivate(HEX), send, pending: () => pend })
  return { svc, store, file }
}

test('endpoint는 알려진 푸시 서비스 https 주소만 받는다', () => {
  assert.equal(allowedEndpoint(EP), true)
  assert.equal(allowedEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true)
  for (const bad of ['http://web.push.apple.com/x', 'https://evil.example.com/x', 'https://127.0.0.1/x', 'https://web.push.apple.com.evil.com/x', 'https://u:p@web.push.apple.com/x', 'https://web.push.apple.com:8443/x', 123, null]) assert.equal(allowedEndpoint(bad), false, String(bad))
})

test('구독 저장은 권한 600이고 폐기하면 비워진다', () => {
  const { svc, file } = mk(async () => 201)
  svc.subscribe(EP)
  svc.subscribe(EP) // 중복 없음
  assert.equal(svc.status().subscriptions, 1)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.throws(() => svc.subscribe('https://evil.example.com/x'))
  svc.unsubscribe(EP)
  assert.equal(svc.status().subscriptions, 0)
  svc.subscribe(EP)
  svc.revokeAll() // 토큰 재발급
  assert.equal(svc.status().subscriptions, 0)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).subs.length, 0)
})

test('푸시 요청은 본문이 없고 VAPID 서명이 맞다. 비밀이 어디에도 없다', async () => {
  let seen: { e: string; h: Record<string, string> } | null = null
  const { svc } = mk(async (e, h) => ((seen = { e, h }), 201))
  svc.subscribe(EP)
  assert.equal(await svc.notify('approval'), 'ok')
  const { e, h } = seen!
  assert.equal(e, EP)
  assert.ok(!('body' in h) && !('Content-Type' in h)) // 본문·내용 헤더 없음 → 내용 없는 푸시
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(h.Authorization)!
  assert.ok(m)
  const claims = JSON.parse(Buffer.from(m[2], 'base64url').toString())
  assert.equal(claims.aud, 'https://web.push.apple.com')
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp - Date.now() / 1000 <= 13 * 3600)
  assert.match(claims.sub, /^mailto:/)
  // 서명 검증 (공개키 = k)
  const raw = Buffer.from(m[4], 'base64url')
  assert.equal(raw.length, 65)
  const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' })
  assert.equal(verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')), true)
  // 개인키(hex)가 어떤 헤더·상태에도 안 나온다
  assert.ok(!JSON.stringify(h).includes(HEX))
  assert.ok(!JSON.stringify(svc.status()).includes(HEX))
  assert.ok(!JSON.stringify(svc.pending()).includes(HEX))
})

test('서비스 워커가 읽는 상태에는 건수·종류뿐 (명령·요소 이름 없음)', () => {
  const { svc } = mk(async () => 201, { count: 2 })
  assert.deepEqual(Object.keys(svc.pending()).sort(), ['attention', 'count', 'life', 'test', 'worker'])
  // 알림 문구는 서비스 워커 안의 고정 문구
  assert.match(SW_JS, /탭하면 열림/)
  assert.ok(!/p\.summary|\.computer|element/.test(SW_JS))
})

test('구독이 없거나 전송이 실패하면 none/failed로 알린다 (데스크톱 폴백)', async () => {
  const { svc } = mk(async () => 500)
  assert.equal(await svc.notify('approval'), 'none')
  assert.equal(svc.status().lastResult, 'none')
  svc.subscribe(EP)
  assert.equal(await svc.notify('approval'), 'failed')
  assert.equal(svc.status().lastResult, 'failed')
  const t = mk(async () => { throw new Error('net') })
  t.svc.subscribe(EP)
  assert.equal(await t.svc.notify('approval'), 'failed')
})

test('만료된 구독(404/410)은 지운다', async () => {
  const { svc } = mk(async () => 410)
  svc.subscribe(EP)
  await svc.notify('approval')
  assert.equal(svc.status().subscriptions, 0)
})

test('테스트 알림은 10초에 한 번, 알림 상태는 시간이 지나면 꺼진다', async () => {
  let t = 1_000_000
  const dir = mkdtempSync(join(tmpdir(), 'maero-push-'))
  const svc = new PushService({ store: fileStore(join(dir, 's.json')), vapid: async () => vapidFromPrivate(HEX), send: async () => 201, pending: () => ({ count: 0 }), now: () => t })
  svc.subscribe(EP)
  assert.equal(svc.canTest(), true)
  await svc.notify('test')
  assert.equal(svc.pending().test, true)
  assert.equal(svc.canTest(), false)
  t += 3 * 60_000
  assert.equal(svc.pending().test, false)
  assert.equal(svc.canTest(), true)
})

test('HTTP 경로: 알 수 없는 경로는 거부, 잘못된 endpoint는 거부', async () => {
  const { svc } = mk(async () => 201)
  await assert.rejects(() => pushRoute(svc, 'GET', '/api/push/nope', null), /not found/)
  await assert.rejects(() => pushRoute(svc, 'POST', '/api/push/subscribe', { endpoint: 'https://evil.example.com/x' }), /bad endpoint/)
  assert.deepEqual(await pushRoute(svc, 'POST', '/api/push/subscribe', { endpoint: EP }), { ok: true })
  const key: any = await pushRoute(svc, 'GET', '/api/push/key', null)
  assert.equal(Buffer.from(key.key, 'base64url').length, 65)
})

test('VAPID 키는 슬롯(키체인)에만 저장하고 평문 파일을 만들지 않는다', async () => {
  let stored: string | null = null
  const slot = { read: async () => stored, write: async (h: string) => void (stored = h) }
  const a = await loadVapid(slot)
  assert.match(stored!, /^[0-9a-f]{64}$/)
  const b = await loadVapid(slot) // 같은 키 재사용
  assert.equal(a.publicKey, b.publicKey)
  assert.ok(!a.authorization('https://web.push.apple.com').includes(stored!))
  assert.equal(existsSync(join(process.env.MAERO_HOME!, 'vapid.json')), false)
  generateKeyPairSync // 사용 표시
})
