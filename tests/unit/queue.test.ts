import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageQueue } from '../../src/main/queue'
import { ChatManager } from '../../src/main/chat'
import type { ChatEvent, ChatInfo, QueueItem } from '../../src/shared/types'

test('MessageQueue: 추가·순서 변경·삭제·꺼내기', () => {
  const q = new MessageQueue()
  const a = q.add('c', 'a', [])
  const b = q.add('c', 'b', [])
  const c = q.add('c', 'c', [])
  q.move('c', c.id, -1)
  assert.deepEqual(q.list('c').map((x) => x.text), ['a', 'c', 'b'])
  q.move('c', a.id, -1) // 맨 앞에서 더 못 올라간다
  q.remove('c', c.id)
  assert.equal(q.shift('c')?.text, 'a')
  assert.equal(q.take('c', b.id)?.text, 'b')
  assert.equal(q.shift('c'), undefined)
  assert.deepEqual(q.list('other'), [])
})

// 가짜 claude: 줄마다 400ms 뒤 "<받은 글자>" 답을 하고 result를 낸다. SIGINT를 받으면 끝낸다.
const FAKE = `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGINT', () => process.exit(0))
let n = 0
rl.on('line', (l) => {
  const m = JSON.parse(l)
  const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('').split('[/Maero 승인 규칙]').at(-1).trim()
  const img = m.message.content.filter((c) => c.type === 'image').length
  n++
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'fake-session' }))
  console.log(JSON.stringify({ type: 'assistant', message: { id: 'm' + n, content: [{ type: 'text', text: 'echo:' + text.split('\\n')[0] + ' img=' + img }] } }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', session_id: 'fake-session', is_error: false, usage: {} })), 400)
})
`

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, ms = 6000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과')
    await wait(20)
  }
}

test('ChatManager: 실행 중 Enter는 큐에 쌓이고 턴이 끝나면 자동 전송, 지금 보내기는 중단 후 전송', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-claude-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const events: ChatEvent[] = []
  const queues: QueueItem[][] = []
  const infos: ChatInfo[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: (i) => infos.push(i), queue: (_id, l) => queues.push(l) })
  const info = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false })
  const id = info.id
  const users = () => events.filter((e) => e.type === 'user').map((e) => (e as { text: string }).text)
  const texts = () => events.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text)

  // 유휴 상태의 enqueue는 바로 보낸다
  cm.enqueue(id, 'one')
  assert.deepEqual(users(), ['one'])
  // 실행 중에는 쌓인다 (첨부 포함)
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]).toString('base64')
  cm.enqueue(id, 'two', [{ name: 'a.png', mime: 'image/png', data: png }])
  cm.enqueue(id, 'three')
  assert.deepEqual(cm.queueOf(id).map((q) => q.text), ['two', 'three'])
  assert.equal(cm.queueOf(id)[0].attachments[0].kind, 'image')

  // 첫 턴이 끝나면 two가 자동 전송된다 (이미지 블록 1개 포함)
  await until(() => texts().includes('echo:two img=1'))
  assert.deepEqual(users().slice(0, 2), ['one', 'two'])
  assert.deepEqual(cm.queueOf(id).map((q) => q.text), ['three'])

  // 지금 보내기: three를 큐에서 꺼내 현재 턴을 중단하고 보낸다
  const target = cm.queueOf(id)[0].id
  await cm.queueSendNow(id, target)
  await until(() => texts().includes('echo:three img=0'))
  assert.deepEqual(cm.queueOf(id), [])
  assert.equal(users().at(-1), 'three')

  cm.disposeAll()
})

test('ChatManager: 중지하면 큐는 유지되고 자동 전송하지 않는다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-claude-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const { id } = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false })
  cm.send(id, 'first')
  cm.enqueue(id, 'later')
  cm.stop(id)
  await wait(1200)
  assert.deepEqual(cm.queueOf(id).map((q) => q.text), ['later'])
  assert.equal(events.filter((e) => e.type === 'user').length, 1)
  cm.disposeAll()
})
