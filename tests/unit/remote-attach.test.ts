import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import { existsSync, readdirSync } from 'node:fs'
import { RemoteServer } from '../../src/main/remote/server'
import { makeCall, sanitizeEvent } from '../../src/main/remote/service'
import { AttachStore, BLOCKED_EXT, toPhone } from '../../src/main/remote/attach'
import { ATTACH_JS, ATTACH_CSS } from '../../src/main/remote/attach-client'
import { attachDir } from '../../src/main/attachments'
import { MAX_ATTACHMENTS, MAX_FILE_BYTES } from '../../src/shared/attachments'
import type { RemoteBackend } from '../../src/main/remote/service'
import type { AttachmentRef, ChatEvent } from '../../src/shared/types'
import { freePort, openServer } from './helpers/port'

const TOKEN = 'ab'.repeat(32)
const bearer = { Authorization: `Bearer ${TOKEN}` }
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)])
let uniq = 0
const chat = () => `attach-test-${process.pid}-${uniq++}`

interface Sent {
  send: [string, string, AttachmentRef[] | undefined][]
  enqueue: [string, string, AttachmentRef[] | undefined][]
}

function setup(chats: string[], now?: () => number, ttlMs?: number) {
  const sent: Sent = { send: [], enqueue: [] }
  const backend = {
    chatList: () => chats.map((id) => ({ id })),
    chatSend: (id: string, t: string, r?: AttachmentRef[]) => void sent.send.push([id, t, r]),
    chatEnqueue: (id: string, t: string, r?: AttachmentRef[]) => void sent.enqueue.push([id, t, r])
  } as unknown as RemoteBackend
  const store = new AttachStore({ hasChat: (id) => chats.includes(id), now, ttlMs, thumb: () => 'data:image/jpeg;base64,AAAA' })
  return { sent, backend, store, call: makeCall(backend, store) }
}

async function withServer(store: AttachStore, fn: (port: number) => Promise<void>) {
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call: async () => null, attach: store, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true })
  await openServer(srv)
  try {
    await fn(port)
  } finally {
    await srv.stop()
  }
}

function req(port: number, method: string, path: string, headers: Record<string, string>, body?: Buffer): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path, headers: { ...headers, ...(body ? { 'Content-Length': String(body.length) } : {}) } }, (res) => {
      const b: Buffer[] = []
      res.on('data', (c) => b.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(b) }))
    })
    r.on('error', reject)
    r.end(body)
  })
}
const upload = (port: number, c: string, name: string, body: Buffer, mime = 'image/png', h = bearer) =>
  req(port, 'POST', `/api/attach?chat=${encodeURIComponent(c)}&name=${encodeURIComponent(name)}`, { ...h, 'Content-Type': mime }, body)

function rawStatus(port: number, c: string, length: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write(`POST /api/attach?chat=${c}&name=a.bin HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${TOKEN}\r\nContent-Type: application/octet-stream\r\nContent-Length: ${length}\r\n\r\n`))
    sock.once('data', (d) => (sock.destroy(), resolve(d.toString().split('\r\n')[0])))
    sock.on('error', reject)
  })
}

test('인증 없이는 업로드·내려받기 모두 401, 저장되지 않는다', async () => {
  const c = chat()
  const { store } = setup([c])
  await withServer(store, async (port) => {
    assert.equal((await upload(port, c, 'a.png', PNG, 'image/png', {} as typeof bearer)).status, 401)
    assert.equal((await upload(port, c, 'a.png', PNG, 'image/png', { Authorization: 'Bearer ' + 'cd'.repeat(32) })).status, 401)
    assert.equal((await req(port, 'GET', `/api/attach/${c}/x.png`, {})).status, 401)
    assert.equal(store.pendingCount(), 0)
  })
})

test('다른 출처(Origin)에서 온 업로드는 403', async () => {
  const c = chat()
  const { store } = setup([c])
  await withServer(store, async (port) => {
    const r = await req(port, 'POST', `/api/attach?chat=${c}&name=a.png`, { ...bearer, 'Content-Type': 'image/png', Origin: 'http://evil.example' }, PNG)
    assert.equal(r.status, 403)
    assert.equal(store.pendingCount(), 0)
  })
})

test('정상 업로드: id·이름·크기·URL만 돌려주고 서버 경로는 없다', async () => {
  const c = chat()
  const { store } = setup([c])
  await withServer(store, async (port) => {
    const r = await upload(port, c, '../../etc/사진 1.png', PNG)
    assert.equal(r.status, 200)
    const a = JSON.parse(r.body.toString()).attachment
    assert.equal(a.name, '사진 1.png')
    assert.equal(a.kind, 'image')
    assert.equal(a.size, PNG.length)
    assert.match(a.id, /^[0-9a-f]{24}$/)
    assert.ok(a.url.startsWith(`/api/attach/${c}/`))
    assert.ok(!JSON.stringify(a).includes('Application Support/Maero') && !JSON.stringify(a).includes(attachDir(c)))
    assert.deepEqual(Object.keys(a).sort(), ['id', 'kind', 'mime', 'name', 'size', 'url'])
    assert.equal(readdirSync(attachDir(c)).length, 1)
  })
})

test('썸네일 GET: 인증 필요, private 캐시, 이미지 형식은 머리 바이트로 정한다', async () => {
  const c = chat()
  const { store } = setup([c])
  await withServer(store, async (port) => {
    const a = JSON.parse((await upload(port, c, 'p.png', PNG)).body.toString()).attachment
    const ok = await req(port, 'GET', a.url, bearer)
    assert.equal(ok.status, 200)
    assert.equal(ok.headers['content-type'], 'image/png')
    assert.match(String(ok.headers['cache-control']), /^private/)
    assert.equal(ok.headers['x-content-type-options'], 'nosniff')
    assert.deepEqual(ok.body, PNG)
    // 텍스트 파일은 인라인이 아니라 내려받기로만
    const t = JSON.parse((await upload(port, c, 'n.txt', Buffer.from('<script>alert(1)</script>'), 'text/html')).body.toString()).attachment
    const g = await req(port, 'GET', t.url, bearer)
    assert.equal(g.headers['content-type'], 'application/octet-stream')
    assert.match(String(g.headers['content-disposition']), /^attachment/)
  })
})

test('경로 조작(..)은 404, 다른 대화의 첨부는 받을 수 없다', async () => {
  const a = chat(), b = chat()
  const { store } = setup([a, b])
  await withServer(store, async (port) => {
    const up = JSON.parse((await upload(port, a, 'p.png', PNG)).body.toString()).attachment
    const file = up.url.split('/').pop()
    for (const p of [`/api/attach/${a}/..%2F..%2Frules.md`, `/api/attach/${a}/%2e%2e%2fx`, `/api/attach/..%2F${a}/${file}`, `/api/attach/${a}%2F..%2F${b}/${file}`, `/api/attach/${a}/`, `/api/attach/${a}/.hidden`, `/api/attach/%00/${file}`])
      assert.equal((await req(port, 'GET', p, bearer)).status, 404, p)
    assert.equal((await req(port, 'GET', `/api/attach/${b}/${file}`, bearer)).status, 404)
    assert.equal((await req(port, 'GET', up.url, bearer)).status, 200)
  })
})

test('상한: 파일당 25MB 초과는 413 (본문 선언만으로도 거부)', async () => {
  const c = chat()
  const { store } = setup([c])
  await withServer(store, async (port) => {
    assert.match(await rawStatus(port, c, MAX_FILE_BYTES + 1), /413/)
    assert.equal(store.pendingCount(), 0)
    // 상한 이하(작은 파일)는 통과
    assert.equal((await upload(port, c, 'ok.bin.txt', Buffer.alloc(2048, 1), 'text/plain')).status, 200)
  })
})

test('상한: 25MB를 넘는 실제 본문도 413이고 저장되지 않는다', async () => {
  const c = chat()
  const { store } = setup([c])
  const { status } = await (async () => {
    let out = { status: 0 }
    await withServer(store, async (port) => {
      out = await upload(port, c, 'big.txt', Buffer.alloc(MAX_FILE_BYTES + 1024, 1), 'text/plain').catch(() => ({ status: 413 }))
    })
    return out
  })()
  assert.equal(status, 413)
  assert.equal(store.pendingCount(), 0)
})

test('개수 상한: 대화당 임시 첨부 20개, 21번째는 409', async () => {
  const c = chat()
  const { store } = setup([c])
  await withServer(store, async (port) => {
    for (let i = 0; i < MAX_ATTACHMENTS; i++) assert.equal((await upload(port, c, `f${i}.txt`, Buffer.from('x' + i), 'text/plain')).status, 200)
    const r = await upload(port, c, 'f21.txt', Buffer.from('x'), 'text/plain')
    assert.equal(r.status, 409)
    assert.match(JSON.parse(r.body.toString()).message, /최대 20개/)
  })
})

test('합계 50MB 초과는 413', () => {
  const c = chat()
  const { store } = setup([c])
  for (let i = 0; i < 2; i++) store.add(c, `big${i}.txt`, 'text/plain', Buffer.alloc(24 * 1024 * 1024, i))
  assert.throws(() => store.add(c, 'more.txt', 'text/plain', Buffer.alloc(3 * 1024 * 1024)), (e: { status: number }) => e.status === 413)
})

test('금지 확장자·빈 파일·이미지 위장·없는 대화를 거부한다', async () => {
  const c = chat()
  const { store } = setup([c])
  await withServer(store, async (port) => {
    for (const n of ['run.sh', 'setup.EXE', 'x.command', 'a.app', 'i.dmg', 'm.pkg']) assert.equal((await upload(port, c, n, Buffer.from('echo'), 'text/plain')).status, 415, n)
    assert.ok(BLOCKED_EXT.has('sh'))
    assert.equal((await upload(port, c, 'a.txt', Buffer.alloc(0), 'text/plain')).status, 411)
    assert.equal((await upload(port, c, 'fake.png', Buffer.from('not an image'), 'image/png')).status, 415)
    assert.equal((await upload(port, 'nope', 'a.txt', Buffer.from('x'), 'text/plain')).status, 404)
    assert.equal((await upload(port, '../x', 'a.txt', Buffer.from('x'), 'text/plain')).status, 404)
    assert.equal(store.pendingCount(), 0)
  })
})

test('분당 횟수 제한: 초과하면 429', async () => {
  const c = chat()
  const { store } = setup([c])
  await withServer(store, async (port) => {
    let last = 0
    for (let i = 0; i < 45; i++) last = (await upload(port, c, 'a.txt', Buffer.alloc(0), 'text/plain')).status
    assert.equal(last, 429)
  })
})

test('chat.send/enqueue: id로 첨부를 연결하고 한 번 쓴 id는 다시 못 쓴다', async () => {
  const c = chat()
  const { store, call, sent } = setup([c])
  const a = store.add(c, 'p.png', 'image/png', PNG)
  const f = store.add(c, 'n.txt', 'text/plain', Buffer.from('hello'))
  await call('chat.send', [c, '이거 봐줘', [a.id, f.id]])
  assert.equal(sent.send.length, 1)
  const refs = sent.send[0][2]!
  assert.deepEqual(refs.map((r) => [r.name, r.kind]), [['p.png', 'image'], ['n.txt', 'file']])
  assert.ok(refs.every((r) => existsSync(r.path) && r.path.startsWith(attachDir(c))))
  assert.equal(refs[0].thumb, 'data:image/jpeg;base64,AAAA')
  assert.equal(store.pendingCount(), 0)
  await assert.rejects(call('chat.send', [c, 'again', [a.id]]), /첨부/)
  assert.equal(sent.send.length, 1)
  // 큐에도 같은 방식, 글자 없이 첨부만 보내기
  const g = store.add(c, 'g.txt', 'text/plain', Buffer.from('q'))
  await call('chat.enqueue', [c, '', [g.id]])
  assert.equal(sent.enqueue[0][2]!.length, 1)
  // 글자도 첨부도 없으면 거부, 첨부 없는 기존 호출은 그대로
  await assert.rejects(call('chat.send', [c, '  ']), /bad text/)
  await call('chat.send', [c, '그냥 글자'])
  assert.equal(sent.send[1][2], undefined)
})

test('다른 대화에 올린 id·모르는 id·형식 오류는 거부하고 아무것도 보내지 않는다', async () => {
  const a = chat(), b = chat()
  const { store, call, sent } = setup([a, b])
  const up = store.add(a, 'p.png', 'image/png', PNG)
  await assert.rejects(call('chat.send', [b, 'x', [up.id]]), /첨부/)
  await assert.rejects(call('chat.send', [a, 'x', ['0'.repeat(24)]]), /첨부/)
  await assert.rejects(call('chat.send', [a, 'x', 'notarray']), /형식|첨부/)
  await assert.rejects(call('chat.send', [a, 'x', [{ id: up.id }]]), /첨부/)
  await assert.rejects(call('chat.send', [a, 'x', Array.from({ length: MAX_ATTACHMENTS + 1 }, () => up.id)]), /첨부/)
  assert.equal(sent.send.length, 0)
  assert.equal(store.pendingCount(a), 1)
  // 첨부 기능이 없는 서버는 id가 있는 요청을 거부
  await assert.rejects(makeCall(setup([a]).backend)('chat.send', [a, 'x', ['abc']]), /첨부/)
})

test('보내지 않은 임시 업로드는 TTL 뒤 파일째 정리되고, 칩의 x로 즉시 지울 수도 있다', async () => {
  const c = chat()
  let t = 1_000_000
  const { store } = setup([c], () => t, 60_000)
  const a = store.add(c, 'a.txt', 'text/plain', Buffer.from('a'))
  t += 30_000
  const b = store.add(c, 'b.txt', 'text/plain', Buffer.from('b'))
  const before = readdirSync(attachDir(c)).length
  assert.equal(store.sweep(), 0)
  t += 40_000 // a는 70초 경과, b는 40초
  assert.equal(store.sweep(), 1)
  assert.equal(readdirSync(attachDir(c)).length, before - 1)
  assert.equal(store.pendingCount(c), 1)
  assert.throws(() => store.take(c, [a.id]))
  assert.equal(store.discard('다른-대화', b.id), false)
  assert.equal(store.discard(c, b.id), true)
  assert.equal(store.pendingCount(), 0)
  assert.equal(readdirSync(attachDir(c)).length, before - 2)
})

test('폰으로 가는 user 이벤트에는 서버 경로·썸네일 본문이 없고 이름·종류·크기·URL만 있다', () => {
  const c = chat()
  const ref: AttachmentRef = { name: 'p.png', mime: 'image/png', size: 9, kind: 'image', path: '/Users/me/Library/Application Support/Maero/attachments/x/1-0-p.png', thumb: 'data:image/jpeg;base64,AAAA' }
  const ev: ChatEvent = { type: 'user', text: 'hi', prepended: false, attachments: [ref] }
  const out = sanitizeEvent(ev, c) as Extract<ChatEvent, { type: 'user' }>
  const s = JSON.stringify(out)
  assert.ok(!s.includes('/Users/me') && !s.includes('data:image') && !s.includes('Maero'))
  assert.deepEqual(out.attachments, [toPhone(ref, c)])
  assert.equal(toPhone(ref, c).url, `/api/attach/${c}/1-0-p.png`)
  // 대화 id를 모르면 첨부는 통째로 뺀다
  assert.equal((sanitizeEvent(ev) as typeof out).attachments, undefined)
})

test('데스크톱과 같은 저장 위치를 쓴다 (데스크톱 채팅이 같은 참조로 본다)', () => {
  const c = chat()
  const { store } = setup([c])
  const a = store.add(c, 'p.png', 'image/png', PNG)
  const [ref] = store.take(c, [a.id])
  assert.equal(ref.path.startsWith(attachDir(c)), true)
  assert.equal(ref.kind, 'image')
  assert.equal(ref.size, PNG.length)
  assert.ok(existsSync(ref.path))
})

test('클라이언트 스크립트 규칙: 백틱·템플릿 없음, 인라인 style 속성 없음, 이모지 없음', () => {
  for (const s of [ATTACH_JS, ATTACH_CSS]) {
    assert.ok(!s.includes('`') && !s.includes('${'))
    assert.ok(!/\.setAttribute\('style'/.test(s) && !/\.style\.cssText/.test(s))
    assert.ok(!/\p{Extended_Pictographic}/u.test(s))
  }
})
