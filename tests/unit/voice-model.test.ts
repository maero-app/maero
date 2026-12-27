import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MODEL_LICENSE, ModelStore, unpack, type ModelError, type ModelProgress, type ModelSpec, type ModelStoreOptions } from '../../src/main/voice/voice-model'

const tmp = mkdtempSync(join(tmpdir(), 'model-test-'))
after(() => rmSync(tmp, { recursive: true, force: true }))
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const yes = { licenseSha256: MODEL_LICENSE.sha256, at: '2026-12-25T00:00:00Z' }

type Entry = { path: string; data?: Buffer; type?: string; link?: string }
/** 시험용 tar.bz2 */
function pack(entries: Entry[], cut = false): Buffer {
  const parts: Buffer[] = []
  for (const e of entries) {
    const d = e.data ?? Buffer.alloc(0)
    const h = Buffer.alloc(512)
    h.write(e.path, 0, 100)
    h.write('0000644\0', 100)
    h.write(`${d.length.toString(8).padStart(11, '0')}\0`, 124)
    h.write('        ', 148)
    h.write(e.type ?? '0', 156)
    h.write(e.link ?? '', 157, 100)
    h.write('ustar\0', 257)
    h.write(`${h.reduce((a, x) => a + x, 0).toString(8).padStart(6, '0')}\0 `, 148)
    parts.push(h, d, Buffer.alloc((512 - (d.length % 512)) % 512))
  }
  if (!cut) parts.push(Buffer.alloc(1024))
  return spawnSync('/usr/bin/bzip2', ['-c'], { input: Buffer.concat(parts), maxBuffer: 1 << 28 }).stdout
}

/** 압축되지 않는 내용이어야 "중간에 끊김"이 실제로 중간이 된다 */
const A = randomBytes(300_000)
const B = Buffer.from('설정')
const files = { 'a.onnx': { bytes: A.length, sha256: sha(A) }, 'b.json': { bytes: B.length, sha256: sha(B) } }
const GOOD: Entry[] = [{ path: 'm1/', type: '5' }, { path: 'm1/a.onnx', data: A }, { path: 'm1/b.json', data: B }]
const good = pack(GOOD)
assert.ok(good.length > 100_000)

type Handler = (req: IncomingMessage, res: ServerResponse, n: number) => void
/** Range를 지키는 서버. 앞의 요청은 handlers로 바꿔 끼운다 */
async function serve(body: Buffer, handlers: (Handler | null)[] = [], etag = '"v1"') {
  const seen: { range?: string; ifRange?: string }[] = []
  const s = createServer((req, res) => {
    const n = seen.push({ range: req.headers.range, ifRange: req.headers['if-range'] as string }) - 1
    const h = handlers[n]
    if (h) return h(req, res, n)
    const m = /^bytes=(\d+)-$/.exec(req.headers.range ?? '')
    if (m && req.headers['if-range'] === etag) {
      const at = Number(m[1])
      res.writeHead(206, { etag, 'content-length': body.length - at, 'content-range': `bytes ${at}-${body.length - 1}/${body.length}` })
      return res.end(body.subarray(at))
    }
    res.writeHead(200, { etag, 'content-length': body.length })
    res.end(body)
  })
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  after(() => (s.closeAllConnections(), s.close()))
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/m.tar.bz2`, seen }
}
/** 앞 n바이트만 보내고 끊는다 */
const cutAt = (body: Buffer, n: number): Handler => (_q, res) => {
  res.writeHead(200, { etag: '"v1"', 'content-length': body.length })
  res.write(body.subarray(0, n), () => setTimeout(() => res.destroy(), 30))
}
const hang = (body: Buffer, n: number): Handler => (_q, res) => {
  res.writeHead(200, { etag: '"v1"', 'content-length': body.length })
  res.write(body.subarray(0, n))
}

function store(url: string, archive = good, o: Partial<ModelStoreOptions> = {}) {
  const spec: ModelSpec = { name: 'm1', urls: [url], bytes: archive.length, sha256: sha(archive), files }
  const root = mkdtempSync(join(tmp, 'root-'))
  return { s: new ModelStore({ root, spec, licenseText: () => 'OpenRAIL-M 전문', allowUrl: () => true, retryMs: [10, 10], ...o }), root }
}
const code = (c: string) => (e: ModelError) => (assert.equal(e.code, c, e.message), true)

test('동의 없이는 받지 않는다 (옛 라이선스 글에 한 동의도)', async () => {
  const { url, seen } = await serve(good)
  const { s } = store(url)
  await assert.rejects(s.install(null), code('consent'))
  await assert.rejects(s.install({ licenseSha256: 'old', at: '' }), code('consent'))
  assert.equal(seen.length, 0)
})

test('받고 확인하고 푼다. 라이선스 사본을 두고 임시 파일은 남기지 않는다. 두 번째는 받지 않는다', async () => {
  const { url, seen } = await serve(good)
  const { s, root } = store(url)
  assert.deepEqual(s.status(), { state: 'absent' })
  const ev: ModelProgress[] = []
  const dir = await s.install(yes, { onProgress: (p) => ev.push(p) })
  assert.deepEqual(readFileSync(join(dir, 'a.onnx')), A)
  assert.deepEqual(readdirSync(dir).sort(), ['OpenRAIL-M.txt', 'a.onnx', 'b.json'])
  assert.deepEqual(readdirSync(root), ['m1'])
  assert.deepEqual(s.status(), { state: 'ready', dir })
  assert.equal(await s.verify(), true)
  assert.deepEqual([...new Set(ev.map((e) => e.phase))], ['download', 'verify', 'extract'])
  const last = ev.filter((e) => e.phase === 'download').at(-1)!
  assert.ok(last.phase === 'download' && last.received === good.length && last.total === good.length)
  await s.install(yes)
  assert.equal(seen.length, 1)
})

test('끊기면 스스로 이어받는다', async () => {
  const { url, seen } = await serve(good, [cutAt(good, 5000)])
  const { s } = store(url)
  await s.install(yes)
  assert.equal(seen.length, 2)
  assert.match(seen[1].range!, /^bytes=[1-9]\d*-$/)
  assert.equal(seen[1].ifRange, '"v1"')
})

test('계속 실패하면 network로 끝나고 받은 데까지 남는다. 다시 누르면 이어받는다', async () => {
  const no: Handler = (_q, res) => res.destroy()
  const { url, seen } = await serve(good, [cutAt(good, 5000), no, no])
  const { s } = store(url)
  await assert.rejects(s.install(yes), code('network'))
  const st = s.status()
  assert.ok(st.state === 'partial' && st.received > 0)
  await s.install(yes)
  assert.match(seen.at(-1)!.range!, /^bytes=/)
  assert.equal(s.status().state, 'ready')
})

test('이어받는 사이 서버 파일이 바뀌면 처음부터 받는다', async () => {
  const { url } = await serve(good, [cutAt(Buffer.alloc(good.length, 7), 5000)], '"v2"')
  const { s } = store(url)
  await s.install(yes)
  assert.equal(s.status().state, 'ready')
})

test('없는 주소(404)는 다시 시도하지 않고, 일시 오류(503)는 다시 시도한다', async () => {
  const st = (n: number): Handler => (_q, res) => (res.writeHead(n), res.end())
  const a = await serve(good, [st(404)])
  await assert.rejects(store(a.url).s.install(yes), code('http'))
  assert.equal(a.seen.length, 1)
  const b = await serve(good, [st(503)])
  await store(b.url).s.install(yes)
  assert.equal(b.seen.length, 2)
})

test('응답이 멈추면 끊고 다시 잇는다', async () => {
  const { url, seen } = await serve(good, [hang(good, 3000)])
  await store(url, good, { stallMs: 120 }).s.install(yes)
  assert.equal(seen.length, 2)
})

test('변조: 크기가 같아도 내용이 다르면 지우고 쓰지 않는다', async () => {
  const bad = Buffer.from(good)
  bad[bad.length >> 1] ^= 1
  const { url } = await serve(bad)
  const { s, root } = store(url)
  await assert.rejects(s.install(yes), code('hash'))
  assert.deepEqual(s.status(), { state: 'absent' })
  assert.ok(!existsSync(join(root, 'm1')))
})

test('변조: 크기가 다르거나 정해진 것보다 많이 보내면 받지 않는다', async () => {
  const big = Buffer.concat([good, Buffer.alloc(10)])
  const a = await serve(big)
  await assert.rejects(store(a.url).s.install(yes), code('hash'))
  const chunked: Handler = (_q, res) => (res.writeHead(200), res.write(good), res.end(Buffer.alloc(99_999)))
  const b = await serve(good, [chunked])
  const { s } = store(b.url)
  await assert.rejects(s.install(yes), code('hash'))
  assert.deepEqual(s.status(), { state: 'absent' })
})

test('다른 곳으로 넘기면 받지 않는다', async () => {
  const other = await serve(good)
  const a = await serve(good, [(_q, res) => (res.writeHead(302, { location: other.url }), res.end())])
  const { s } = store(a.url, good, { allowUrl: (u) => u.port === new URL(a.url).port })
  await assert.rejects(s.install(yes), code('http'))
  assert.deepEqual(s.status(), { state: 'absent' })
})

test('취소: 바로 멈추고 받은 데까지 남는다. 그동안 두 번째 요청은 거절한다', async () => {
  const { url, seen } = await serve(good, [hang(good, 4000)])
  const { s } = store(url)
  const p = s.install(yes, { onProgress: (e) => e.phase === 'download' && e.received > 0 && s.cancel() })
  await assert.rejects(s.install(yes), code('busy'))
  assert.equal(s.status().state, 'downloading')
  await assert.rejects(p, code('cancelled'))
  assert.equal(s.status().state, 'partial')
  await s.install(yes)
  assert.match(seen[1].range!, /^bytes=/)
})

test('확인·풀기 단계에서 취소해도 반쯤 풀린 모델이 남지 않는다', async () => {
  for (const phase of ['verify', 'extract']) {
    const { url } = await serve(good)
    const { s, root } = store(url)
    await assert.rejects(s.install(yes, { onProgress: (e) => e.phase === phase && s.cancel() }), code('cancelled'))
    assert.ok(!existsSync(join(root, 'm1')), phase)
    assert.ok(!readdirSync(join(root, '.download')).some((f) => f.startsWith('x-')), phase)
    await s.install(yes)
    assert.equal(s.status().state, 'ready', phase)
  }
})

test('망가진 설치는 준비되지 않은 것으로 보고, 다시 받으면 고쳐진다', async () => {
  const { url } = await serve(good)
  const { s } = store(url)
  const dir = await s.install(yes)
  writeFileSync(join(dir, 'a.onnx'), Buffer.alloc(A.length)) // 크기는 같고 내용이 다름
  assert.equal(s.status().state, 'ready')
  assert.equal(await s.verify(), false)
  await s.install(yes, { fresh: true })
  assert.equal(await s.verify(), true)
  rmSync(join(dir, 'b.json'))
  assert.equal(s.status().state, 'absent')
  await s.install(yes)
  assert.equal(s.status().state, 'ready')
  await s.remove()
  assert.deepEqual(s.status(), { state: 'absent' })
})

test('묶음 속 경로 탈출·링크·모르는 파일·중복·잘림·크기 다름은 거절하고 밖에 아무것도 쓰지 않는다', async () => {
  const evil: Record<string, Buffer> = {
    'm1/../../evil': pack([{ path: 'm1/../../evil', data: B }]),
    '절대 경로': pack([{ path: join(tmp, 'evil'), data: B }]),
    '심볼릭 링크': pack([{ path: 'm1/a.onnx', type: '2', link: '/etc/hosts' }]),
    '하드 링크': pack([{ path: 'm1/a.onnx', type: '1', link: '/etc/hosts' }]),
    '모르는 파일': pack([...GOOD, { path: 'm1/run.sh', data: B }]),
    '다른 폴더': pack([{ path: 'm2/b.json', data: B }]),
    중복: pack([...GOOD, GOOD[2]]),
    '빠진 파일': pack(GOOD.slice(0, 2)),
    잘림: pack(GOOD, true),
    '크기 다름': pack([{ path: 'm1/b.json', data: Buffer.concat([B, B]) }]),
    '이름 __proto__': pack([{ path: 'm1/__proto__', data: B }]),
    'bzip2 아님': Buffer.from('hello')
  }
  for (const [name, archive] of Object.entries(evil)) {
    const base = mkdtempSync(join(tmp, 'evil-'))
    const out = join(base, 'x', 'y')
    mkdirSync(out, { recursive: true })
    const f = join(base, 'a.bz2')
    writeFileSync(f, archive)
    await assert.rejects(unpack(f, out, { name: 'm1', urls: [], bytes: 0, sha256: '', files }), code('archive'), name)
    assert.deepEqual(readdirSync(base).sort(), ['a.bz2', 'x'], name)
    assert.deepEqual(readdirSync(join(base, 'x')), ['y'], name)
  }
  assert.ok(!existsSync(join(tmp, 'evil')))
})

test('저장 공간이 모자라면 받기 전에 알린다', async () => {
  const { url, seen } = await serve(good)
  const root = mkdtempSync(join(tmp, 'root-'))
  const s = new ModelStore({ root, licenseText: () => '', allowUrl: () => true, spec: { name: 'm1', urls: [url], bytes: 1e18, sha256: '', files } })
  await assert.rejects(s.install(yes), code('disk'))
  assert.equal(seen.length, 0)
})

test('보여 줄 라이선스 글이 고정한 해시와 같다', () => {
  assert.equal(sha(readFileSync(join('licenses', MODEL_LICENSE.file))), MODEL_LICENSE.sha256)
})
