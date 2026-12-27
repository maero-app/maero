import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_PUSH_PREFS, PushService, cleanPrefs, encryptPayload, fileStore, prefsFile, pushRoute, validKeys, vapidFromPrivate } from '../../src/main/remote/push'
import { PUSH_JS, SW_JS } from '../../src/main/remote/push-client'

const EP = 'https://web.push.apple.com/QLife_token'
const EP2 = 'https://fcm.googleapis.com/fcm/send/old'
const tmp = () => mkdtempSync(join(tmpdir(), 'maero-life-'))

/** 브라우저(UA) 쪽 키 한 벌 */
function uaKeys() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const auth = randomBytes(16)
  return { ecdh, auth, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } }
}

/** RFC 8291 복호화 (테스트용 UA 구현) */
function decrypt(ua: ReturnType<typeof uaKeys>, body: Buffer): string {
  const salt = body.subarray(0, 16)
  const idlen = body[20]
  const asPublic = body.subarray(21, 21 + idlen)
  const ct = body.subarray(21 + idlen)
  const h = (k: Buffer, d: Buffer) => createHmac('sha256', k).update(d).digest()
  const shared = ua.ecdh.computeSecret(asPublic)
  const ikm = h(h(ua.auth, shared), Buffer.concat([Buffer.from('WebPush: info\0'), ua.ecdh.getPublicKey(), asPublic, Buffer.from([1])]))
  const prk = h(salt, ikm)
  const cek = h(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16)
  const nonce = h(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12)
  const d = createDecipheriv('aes-128-gcm', cek, nonce)
  d.setAuthTag(ct.subarray(ct.length - 16))
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()])
  assert.equal(plain[plain.length - 1], 2) // 마지막 레코드 구분자
  return plain.subarray(0, plain.length - 1).toString()
}

test('구독 키 검사와 aes128gcm 암호화는 UA가 풀 수 있다', () => {
  const ua = uaKeys()
  assert.equal(validKeys(ua.keys), true)
  assert.equal(validKeys({ p256dh: ua.keys.p256dh, auth: 'short' }), false)
  assert.equal(validKeys({ p256dh: 'A'.repeat(87), auth: ua.keys.auth }), false)
  assert.equal(validKeys(null), false)
  const body = encryptPayload(ua.keys, Buffer.from('{"k":"quit"}'))
  assert.equal(body.readUInt32BE(16), 4096)
  assert.equal(decrypt(ua, body), '{"k":"quit"}')
  assert.ok(!body.includes(Buffer.from('quit')))
})

test('생명주기 알림: 키 있는 구독은 종류 코드만 암호화, 키 없는 구독은 본문 없음.', async () => {
  const ua = uaKeys()
  const sent: { e: string; h: Record<string, string>; b?: Buffer }[] = []
  const dir = tmp()
  const svc = new PushService({ store: fileStore(join(dir, 's.json')), prefs: prefsFile(join(dir, 'p.json')), vapid: async () => vapidFromPrivate('b2'.repeat(32)), send: async (e, h, b) => (sent.push({ e, h, b }), 201), pending: () => ({ count: 0 }) })
  svc.subscribe(EP, ua.keys)
  svc.subscribe(EP2)
  assert.equal(await svc.notifyLife({ k: 'quit' }), 'ok')
  const enc = sent.find((x) => x.e === EP)!
  const plain = sent.find((x) => x.e === EP2)!
  assert.equal(enc.h['Content-Encoding'], 'aes128gcm')
  assert.deepEqual(JSON.parse(decrypt(ua, enc.b!)), { k: 'quit' })
  assert.equal(plain.b, undefined)
  assert.ok(!('Content-Encoding' in plain.h))
  const p = svc.pending()
  assert.equal(p.life?.k, 'quit')
  // 승인 푸시는 여전히 본문 없음
  sent.length = 0
  await svc.notify('approval')
  assert.ok(sent.every((x) => x.b === undefined && !('Content-Type' in x.h)))
})

test('알림 종류 설정: 끄면 보내지 않고, 알려진 boolean만 저장(600). 승인은 끌 수 없다', async () => {
  const dir = tmp()
  let n = 0
  const pf = join(dir, 'p.json')
  const svc = new PushService({ store: fileStore(join(dir, 's.json')), prefs: prefsFile(pf), vapid: async () => vapidFromPrivate('b2'.repeat(32)), send: async () => (n++, 201), pending: () => ({ count: 1 }) })
  svc.subscribe(EP)
  assert.deepEqual(svc.prefs(), DEFAULT_PUSH_PREFS)
  const r: any = await pushRoute(svc, 'POST', '/api/push/prefs', { quit: false, worker: false, approval: false, sessionStart: 'no', evil: true })
  assert.deepEqual(r, { ...DEFAULT_PUSH_PREFS, quit: false, worker: false })
  assert.equal(statSync(pf).mode & 0o777, 0o600)
  assert.deepEqual(JSON.parse(readFileSync(pf, 'utf8')), r)
  assert.equal(await svc.notifyLife({ k: 'quit' }), 'off')
  assert.equal(await svc.notifyWorker(), 'off')
  assert.equal(n, 0)
  assert.equal(await svc.notifyApproval({ urgent: true, sameChatPending: false, minIntervalSec: 0 }), 'sent')
  assert.equal(n, 1)
  assert.deepEqual(await pushRoute(svc, 'GET', '/api/push/prefs', null), r)
  assert.deepEqual(cleanPrefs(DEFAULT_PUSH_PREFS, 'x'), DEFAULT_PUSH_PREFS)
  // 없어진 종류가 파일에 남아 있어도 나머지 설정을 그대로 읽고, 다시 쓸 때 버린다
  writeFileSync(pf, JSON.stringify({ ...DEFAULT_PUSH_PREFS, quit: false, old: true }))
  assert.deepEqual(prefsFile(pf).read(), { ...DEFAULT_PUSH_PREFS, quit: false })
  prefsFile(pf).write(prefsFile(pf).read())
  assert.ok(!('old' in JSON.parse(readFileSync(pf, 'utf8'))))
  // 깨진 파일은 기본값
  writeFileSync(pf, '{bad')
  assert.deepEqual(prefsFile(pf).read(), DEFAULT_PUSH_PREFS)
})

test('예전 구독이 키와 함께 다시 등록하면 키만 채운다', () => {
  const ua = uaKeys()
  const st = fileStore(join(tmp(), 's.json'))
  st.add(EP)
  assert.equal(st.list()[0].p256dh, undefined)
  st.add(EP, ua.keys)
  assert.equal(st.list().length, 1)
  assert.equal(st.list()[0].p256dh, ua.keys.p256dh)
  st.add(EP, { p256dh: 'bad', auth: 'bad' } as any)
  assert.equal(st.list()[0].p256dh, ua.keys.p256dh)
})

test('서비스 워커: 암호화 본문의 종류 코드로 생명주기 문구를 고르고, 맥에 못 닿으면 그 사실을 알린다', () => {
  for (const t of ['맥의 마에로가 정상 종료', '맥의 마에로에 연결하지 못했어요']) assert.ok(SW_JS.includes(t), t)
  assert.match(SW_JS, /e\.data \? e\.data\.json\(\)/)
  assert.match(SW_JS, /tag: 'maero-life'/)
})

// ── 닿지 못한 알림 ──
function flaky(results: (number | string)[]) {
  const ttl: string[] = [], waits: number[] = [], log: Record<string, unknown>[] = []
  let count = 1
  const svc = new PushService({
    store: fileStore(join(tmp(), 's.json')), prefs: prefsFile(join(tmp(), 'p.json')), vapid: async () => vapidFromPrivate('c3'.repeat(32)), pending: () => ({ count, attention: false }),
    send: async (_e, h) => { ttl.push(h.TTL); const r = results.shift() ?? 201; if (typeof r === 'string') throw Object.assign(new Error(''), { code: r }); return r },
    wait: async (ms) => void waits.push(ms), log: (r) => log.push(r)
  })
  svc.subscribe(EP)
  return { svc, ttl, waits, log, done: () => { count = 0 } }
}
const NOTE = [{ chatId: 'a', title: 'T', state: 'done' as const, at: 1 }]

test('맥의 망이 잠깐 끊겨 못 보낸 완료 알림은 다시 보내고, 닿았을지 모르는 오류는 다시 보내지 않는다', async () => {
  const h = flaky(['ENOTFOUND', 503, 201])
  assert.equal(await h.svc.notifySession(NOTE), 'ok')
  assert.deepEqual(h.waits, [3000, 15_000])
  assert.equal(h.log[0].error, 'ENOTFOUND', '빈 오류 문구 대신 코드를 남긴다')
  const t = flaky(['ETIMEDOUT', 201])
  await t.svc.notifySession(NOTE)
  assert.equal(t.ttl.length, 1)
  assert.deepEqual(h.ttl, ['14400', '14400', '14400'], '폰이 잠깐 꺼져 있어도 버려지지 않게')
})

test('푸시 서비스가 끝난 구독이라고 하면 지우고, 폰이 같은 주소로 다시 오면 새로 만들라고 답한다', async () => {
  const h = flaky([410])
  await h.svc.notifySession(NOTE)
  assert.deepEqual(h.svc.subscribe(EP), { ok: true, gone: true })
  assert.deepEqual(h.svc.subscribe(EP2, undefined, EP), { ok: true })
  await h.svc.notifySession(NOTE)
  assert.equal(h.ttl.length, 2, '새 구독에만 한 번')
})

test('폰: 허용은 그대로인데 구독이 사라졌으면 앱을 열 때 다시 등록하고, 켠 적 없거나 끈 폰은 건드리지 않는다', async () => {
  const src = PUSH_JS.slice(PUSH_JS.indexOf("  var ON_KEY = 'maero-push-sub'"), PUSH_JS.indexOf('  var listeners = []'))
  assert.ok(src.length > 100)
  const run = async (o: { last?: string; sub?: string; gone?: boolean; permission?: string }) => {
    const ls = new Map<string, string>(o.last ? [['maero-push-sub', o.last]] : [])
    const posts: any[] = []
    let made = 0
    const sub = (e: string) => ({ toJSON: () => ({ endpoint: e, keys: {} }), unsubscribe: async () => true })
    const reg = { pushManager: { getSubscription: async () => (o.sub ? sub(o.sub) : null), subscribe: async () => (made++, sub('new')) } }
    const api = async (_m: string, path: string, body?: any) => (path.endsWith('/key') ? { key: 'k' } : (posts.push(body), { ok: true, gone: o.gone && body.endpoint === o.sub }))
    const renew = new Function('localStorage', 'Notification', 'register', 'api', 'keyBytes', 'changed', 'document', src + '\n;return renew')(
      { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => ls.set(k, v), removeItem: (k: string) => ls.delete(k) }, { permission: o.permission ?? 'granted' }, async () => reg, api, () => null, () => {}, { addEventListener() {} })
    await renew()
    return { made, posts: posts.map((p) => [p.endpoint, p.old]), last: ls.get('maero-push-sub') }
  }
  assert.deepEqual(await run({ last: 'old' }), { made: 1, posts: [['new', 'old']], last: 'new' })
  assert.deepEqual(await run({}), { made: 0, posts: [], last: undefined })
  assert.deepEqual(await run({ last: 'old', permission: 'denied' }), { made: 0, posts: [], last: 'old' })
  const gone = await run({ last: 'dead', sub: 'dead', gone: true })
  assert.deepEqual([gone.made, gone.last], [1, 'new'])
})
