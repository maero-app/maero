import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RemoteServer } from '../../src/main/remote/server'
import { sanitizeEvent } from '../../src/main/remote/service'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { addImageRoot, checkImage, imagePathsInText } from '../../src/main/gen-images'
import { CodexSession } from '../../src/main/agents/codex'
import type { ChatEvent, ChatInfo } from '../../src/shared/types'
import { freePort, openServer } from './helpers/port'

const TOKEN = 'cd'.repeat(32)
const bearer = { Authorization: `Bearer ${TOKEN}` }
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)])

// <홈>/generated_images/<thread>/x.png 구조의 임시 CODEX_HOME
const home = mkdtempSync(join(tmpdir(), 'genimg-'))
const root = join(home, 'generated_images')
const dir = join(root, 'thread1')
mkdirSync(dir, { recursive: true })
const png = join(dir, 'exec-1.png')
writeFileSync(png, PNG)
const outside = mkdtempSync(join(tmpdir(), 'genimg-out-'))
writeFileSync(join(outside, 'secret.png'), PNG)
writeFileSync(join(dir, 'fake.png'), 'not an image at all, just text')
writeFileSync(join(dir, 'note.txt'), PNG)
symlinkSync(join(outside, 'secret.png'), join(dir, 'link.png'))
addImageRoot(root)

test('허용 폴더 안의 진짜 이미지만 통과: 폴더 밖·".."·심볼릭 링크·가짜 확장자·이미지 아닌 파일은 거부', () => {
  assert.ok(checkImage(png))
  assert.equal(checkImage(join(outside, 'secret.png')), null)
  assert.equal(checkImage(join(dir, '..', '..', '..', outside.split('/').pop() as string, 'secret.png')), null)
  assert.equal(checkImage(join(dir, 'link.png')), null)
  assert.equal(checkImage(join(dir, 'fake.png')), null)
  assert.equal(checkImage(join(dir, 'note.txt')), null)
  assert.equal(checkImage(join(dir, 'missing.png')), null)
  assert.equal(checkImage(''), null)
})

test('응답 글에 적힌 generated_images 경로만 이미지로 뽑는다', () => {
  assert.deepEqual(imagePathsInText(`저장했어요: \`${png}\` 입니다`).map((p) => p.endsWith('exec-1.png')), [true])
  assert.deepEqual(imagePathsInText(`/etc/passwd 와 ${join(outside, 'secret.png')}`), [])
  assert.deepEqual(imagePathsInText(`${join(root, 'x', 'nope.png')}`), [])
})

function codex(env: Record<string, string>) {
  const info = { id: 'chat-img', agent: 'codex', status: 'idle', sessionId: 'thread1' } as unknown as ChatInfo
  const s = new CodexSession({ info, env, permissionMode: 'auto', sandbox: 'workspace-write', systemText: '' })
  const events: ChatEvent[] = []
  s.onEvent((e) => events.push(e))
  return { s, events, feed: (m: unknown) => (s as unknown as { handle(m: unknown): void }).handle(m) }
}

test('Codex 이미지 생성 항목(Extension/image_gen)을 image 이벤트로, 같은 파일은 한 번만', () => {
  const { events, feed } = codex({ CODEX_HOME: home })
  const item = { type: 'Extension', kind: 'image_gen.generation', id: 'exec-1', status: 'completed', revisedPrompt: '로고', result: 'AAAA' }
  feed({ type: 'item.started', item: { ...item, status: 'running' } })
  assert.equal(events.length, 0)
  feed({ type: 'item.completed', item })
  feed({ type: 'item.completed', item })
  const imgs = events.filter((e) => e.type === 'image') as Extract<ChatEvent, { type: 'image' }>[]
  assert.equal(imgs.length, 1)
  assert.equal(imgs[0].name, 'exec-1.png')
  assert.equal(imgs[0].prompt, '로고')
  assert.ok(imgs[0].path.endsWith('/thread1/exec-1.png'))
})

test('Codex: 항목이 허용 폴더 밖 경로를 주면 무시하고, 글 속 경로는 글 뒤에 이미지로', () => {
  const { events, feed } = codex({ CODEX_HOME: home })
  feed({ type: 'item.completed', item: { type: 'image_generation', id: 'zzz', path: join(outside, 'secret.png') } })
  assert.equal(events.length, 0)
  feed({ type: 'item.completed', item: { type: 'agent_message', id: 'm1', text: `완료: ${png}` } })
  assert.deepEqual(events.map((e) => e.type), ['text', 'image'])
})

test('폰으로 가는 image 이벤트는 경로를 빼고 URL만 준다', () => {
  const ev: ChatEvent = { type: 'image', id: 'i1', name: 'exec-1.png', path: png }
  const out = sanitizeEvent(ev, 'chat-img') as Extract<ChatEvent, { type: 'image' }>
  assert.equal(out.path, '')
  assert.match(out.url ?? '', /^\/api\/image\/chat-img\/[0-9a-f]{24}$/)
  assert.ok(!JSON.stringify(out).includes(home))
  const bad = sanitizeEvent({ type: 'image', id: 'i2', name: 'x.png', path: join(outside, 'secret.png') }, 'chat-img') as Extract<ChatEvent, { type: 'image' }>
  assert.equal(bad.url, undefined)
  assert.equal(bad.path, '')
})

function get(port: number, path: string, headers: Record<string, string>): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path, headers }, (res) => {
      const b: Buffer[] = []
      res.on('data', (c) => b.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(b) }))
    }).on('error', reject)
  })
}

test('GET /api/image: 인증 필요, 등록된 파일만, 대화가 다르면 404, ?dl=1은 내려받기', async () => {
  const out = sanitizeEvent({ type: 'image', id: 'i1', name: 'exec-1.png', path: png }, 'chat-img') as Extract<ChatEvent, { type: 'image' }>
  const url = out.url as string
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call: async () => null, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true })
  await openServer(srv)
  try {
    assert.equal((await get(port, url, {})).status, 401)
    const ok = await get(port, url, bearer)
    assert.equal(ok.status, 200)
    assert.equal(ok.headers['content-type'], 'image/png')
    assert.ok(ok.body.equals(PNG))
    assert.match(String(ok.headers['content-disposition']), /^inline/)
    assert.equal(ok.headers['x-content-type-options'], 'nosniff')
    assert.match(String((await get(port, url + '?dl=1', bearer)).headers['content-disposition']), /^attachment/)
    assert.equal((await get(port, url.replace('chat-img', 'other-chat'), bearer)).status, 404)
    assert.equal((await get(port, '/api/image/chat-img/' + '0'.repeat(24), bearer)).status, 404)
    assert.equal((await get(port, '/api/image/chat-img/..%2F..%2Fetc%2Fpasswd', bearer)).status, 404)
    assert.equal((await get(port, `/api/image/chat-img/${encodeURIComponent(png)}`, bearer)).status, 404)
  } finally {
    await srv.stop()
  }
})

test('폰 화면: image 항목을 <img>(길게 눌러 저장)와 저장 버튼으로 그린다', () => {
  const js = String(ASSETS['/app.js'].body)
  assert.match(js, /case 'image':/)
  assert.match(js, /genImage/)
  assert.match(js, /길게 눌러 저장/)
  assert.match(js, /\?dl=1/)
  assert.match(String(ASSETS['/app.css'].body), /\.genimg img/)
  assert.doesNotMatch(String(ASSETS['/app.css'].body), /touch-callout:none/)
})

test('Codex: 항목이 끝날 때 이번 턴에 새로 생긴 이미지 파일을 경로 없이도 내보낸다 (이전 파일·중복 제외)', () => {
  const tdir = join(root, 'thread2')
  mkdirSync(tdir, { recursive: true })
  const oldF = join(tdir, 'old.png')
  writeFileSync(oldF, PNG)
  const past = new Date(Date.now() - 3600_000)
  utimesSync(oldF, past, past)
  const { s, events, feed } = codex({ CODEX_HOME: home })
  ;(s as unknown as { info: ChatInfo }).info.sessionId = 'thread2'
  ;(s as unknown as { turnStartedAt: number }).turnStartedAt = Date.now()
  writeFileSync(join(tdir, 'fresh.png'), PNG)
  feed({ type: 'item.completed', item: { type: 'agent_message', id: 'm1', text: '만들었어요' } })
  feed({ type: 'item.completed', item: { type: 'agent_message', id: 'm2', text: '끝' } })
  assert.deepEqual(events.filter((e) => e.type === 'image').map((e) => (e as { name: string }).name), ['fresh.png'])
})
