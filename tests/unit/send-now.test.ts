// "지금 보내기": 가짜 claude가 실제 CLI(2.1.354 실측)의 priority 'now' 규칙을 흉내 낸다.
// 옮길 수 있는 일은 백그라운드로 옮기고 바로 읽고, 답을 쓰는 중이면 그 턴만 끊고, 못 옮기는 일이면 끝날 때까지 기다린다(그때 control interrupt로 끊을 수 있다).
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { ClaudeSession } from '../../src/main/agents/claude'
import { PermissionBroker } from '../../src/main/permissions'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { MessageQueue } from '../../src/main/queue'
import { chatSessionPort } from '../../src/main/voice/conversation/ide-ports'
import { BIN } from '../../src/main/paths'
import { loadState, saveState } from '../../src/main/state'
import type { ChatEvent, PermissionRequest } from '../../src/shared/types'

const FAKE = `#!/usr/bin/env node
const fs = require('node:fs')
const { join } = require('node:path')
const flag = (f) => fs.existsSync(join(__dirname, f))
const log = (o) => fs.appendFileSync(join(__dirname, 'got.jsonl'), JSON.stringify({ pid: process.pid, ...o }) + '\\n')
const out = (m) => console.log(JSON.stringify(m))
const life = (u, state) => out({ type: 'command_lifecycle', command_uuid: u, state })
const VERSION = flag('v-old') ? '2.1.285' : '2.1.354'
let pending = [], turn = null, n = 0, bg = [], dead = false
const tasks = () => out({ type: 'system', subtype: 'background_tasks_changed', tasks: bg.map((t) => ({ task_id: t, task_type: 'local_bash' })) })
const background = (id, ms) => { bg.push(id); tasks(); setTimeout(() => { if (dead) return; log({ bgdone: id }); bg = bg.filter((x) => x !== id); tasks() }, ms) }
// 읽은 것을 먼저 적고 알린다: 앱은 알림을 받자마자 다음으로 가고, 시험은 그때 이 파일을 읽는다
const take = (m) => { log({ text: m.text, now: m.now }); life(m.uuid, 'started'); turn.uuids.push(m.uuid); return m.text }
const result = (o) => out({ type: 'result', session_id: 's', usage: {}, subtype: 'success', is_error: false, result: '', user_message_uuids: turn.uuids, ...o })
function next() {
  if (turn || !pending.length || dead) return
  pending.sort((a, b) => (b.now ? 1 : 0) - (a.now ? 1 : 0)) // now가 먼저, 나머지는 온 순서
  n++
  turn = { uuids: [], id: n }
  out({ type: 'system', subtype: 'init', session_id: 's', claude_code_version: VERSION })
  const first = take(pending.shift())
  if (first.includes('BG')) { background('old' + n, 700); out({ type: 'system', subtype: 'task_started', task_id: 'old' + n, tool_use_id: 'x' + n, task_type: 'local_bash', is_backgrounded: true }) }
  if (first.includes('TEXT')) {
    turn.kind = 'text'
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: 'a' + n } } })
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'partial' } } })
    turn.timer = setTimeout(() => end('full'), 5000)
  } else if (first.includes('MOVE') || first.includes('STUCK')) {
    turn.kind = first.includes('MOVE') ? 'move' : 'stuck'
    out({ type: 'assistant', message: { id: 't' + n, content: [{ type: 'tool_use', id: 'tu' + n, name: 'Bash', input: {} }] } })
    if (turn.kind === 'move') out({ type: 'system', subtype: 'task_started', task_id: 'fg' + n, tool_use_id: 'tu' + n, task_type: 'local_bash', is_backgrounded: false })
    turn.timer = setTimeout(() => { tool('ok'); end('answer') }, 5000)
  } else if (first.includes('PERM')) {
    turn.kind = 'perm'
    out({ type: 'assistant', message: { id: 't' + n, content: [{ type: 'tool_use', id: 'tu' + n, name: 'Bash', input: {} }] } })
    out({ type: 'control_request', request_id: 'r' + n, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'make' } } })
  } else turn.timer = setTimeout(() => end('answer:' + first), 40)
}
const tool = (content, is_error) => out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu' + turn.id, content, is_error }] } })
function end(text, o) {
  clearTimeout(turn.timer)
  if (text) out({ type: 'assistant', message: { id: 'a' + turn.id, content: [{ type: 'text', text }] } })
  result({ result: text, ...o })
  turn = null
  setTimeout(next, 5)
}
function yieldTurn() {
  if (!turn || flag('deaf')) return
  if (turn.kind === 'move') {
    const id = 'fg' + turn.id
    background(id, 500)
    tool('Command was moved to the background')
    end('', { terminal_reason: 'aborted_tools' })
  } else if (turn.kind === 'text') end('partial', { terminal_reason: 'aborted_streaming' })
  else if (turn.kind === 'perm') { out({ type: 'control_cancel_request', request_id: 'r' + turn.id }); tool('aborted', true); end('', { terminal_reason: 'aborted_tools' }) }
}
process.on('SIGINT', () => { dead = true; log({ sigint: true }); if (turn) result({ subtype: 'error_during_execution', is_error: true }); setTimeout(() => process.exit(0), 50) })
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type === 'control_response') {
    log({ perm: m.response.response.behavior })
    if (turn && turn.kind === 'perm') { tool('ran'); end('answer') }
    return
  }
  if (m.type === 'control_request' && m.request.subtype === 'cancel_async_message') {
    const i = pending.findIndex((x) => x.uuid === m.request.message_uuid)
    if (i >= 0) { life(pending[i].uuid, 'cancelled'); pending.splice(i, 1) }
    return
  }
  if (m.type === 'control_request' && m.request.subtype === 'interrupt') {
    log({ interrupt: true })
    if (turn && !flag('deaf')) { if (turn.kind !== 'text') tool('stopped', true); end('', { subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_tools' }) }
    return
  }
  if (m.type !== 'user') return
  const text = m.message.content.map((c) => c.text || '').join('').split('[/Maero 승인 규칙]\\n\\n').pop()
  life(m.uuid, 'queued')
  const now = m.priority === 'now' && m.origin && m.origin.kind === 'human'
  pending.push({ uuid: m.uuid, text, now })
  if (now) yieldTurn()
  next()
}).on('close', () => process.exit(0))
`

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, what = '', ms = 4000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과: ' + what)
    await wait(5)
  }
}

const { nowMs, cutMs } = ClaudeSession
let open: ChatManager[] = []
afterEach(() => {
  for (const c of open) c.disposeAll()
  open = []
  Object.assign(ClaudeSession, { nowMs, cutMs })
})

type Got = { pid: number; text?: string; now?: boolean; bgdone?: string; sigint?: true; interrupt?: true; perm?: string }
const MOVED = /백그라운드로 옮겨/

async function setup(first: string, flags: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'sendnow-'))
  process.env.MAERO_CLAUDE_BIN = join(dir, 'claude')
  writeFileSync(BIN.claude, FAKE)
  chmodSync(BIN.claude, 0o755)
  for (const f of flags) writeFileSync(join(dir, f), '')
  const events: ChatEvent[] = []
  const statuses: string[] = []
  const cm = new ChatManager({ event: (_i, e) => events.push(e), info: (i) => statuses.push(i.status), queue: () => {} })
  open.push(cm)
  const cards: PermissionRequest[] = []
  const broker = new PermissionBroker({ request: (r) => cards.push(r), resolved: () => {} })
  cm.permissions = broker
  const { id } = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'chat' })
  const got = () => (existsSync(join(dir, 'got.jsonl')) ? readFileSync(join(dir, 'got.jsonl'), 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []) as Got[]
  const h = {
    cm, id, events, statuses, broker, cards, got,
    texts: () => got().filter((g) => g.text !== undefined).map((g) => g.text),
    users: () => events.filter((e) => e.type === 'user').map((e) => (e as { text: string }).text),
    notices: () => events.filter((e) => e.type === 'notice').map((e) => (e as { text: string }).text),
    errors: () => events.filter((e) => e.type === 'error'),
    pids: () => new Set(got().map((g) => g.pid)).size,
    status: () => cm.get(id)!.info.status,
    now: (text: string) => cm.queueSendNow(id, cm.queueOf(id).find((q) => q.text === text)!.id)
  }
  cm.enqueue(id, first)
  await until(() => h.texts().length === 1 && events.some((e) => e.type === 'tool' || e.type === 'text-delta'), 'first')
  return h
}

test('옮길 수 있는 일이 돌면 백그라운드로 옮겨 계속 돌리고, 메시지는 한 번만 바로 전달된다', async () => {
  const h = await setup('MOVE one')
  h.cm.enqueue(h.id, 'two')
  await h.now('two')
  assert.deepEqual(h.texts(), ['MOVE one', 'two'])
  assert.deepEqual(h.cm.queueOf(h.id), [])
  assert.equal(h.notices().filter((t) => MOVED.test(t)).length, 1, '옮겼다는 안내가 한 번 보인다')
  await until(() => h.got().some((g) => g.bgdone === 'fg1'), '옮긴 일이 끝까지 돈다')
  assert.equal(h.status(), 'done')
  assert.deepEqual(h.users(), ['MOVE one', 'two'])
  assert.equal(h.pids(), 1)
  assert.ok(!h.got().some((g) => g.sigint || g.interrupt))
  assert.ok(!h.statuses.includes('stopped'))
  assert.deepEqual(h.errors(), [])
})

test('답을 쓰는 중이면 턴만 끊고 이어 보낸다: 프로세스와 이미 백그라운드에 있던 일은 살아남는다', async () => {
  const h = await setup('BG TEXT one')
  h.cm.enqueue(h.id, 'two')
  await h.now('two')
  assert.deepEqual(h.texts(), ['BG TEXT one', 'two'])
  assert.ok(!h.notices().some((t) => MOVED.test(t)), '옮긴 것이 없으면 옮겼다고 하지 않는다')
  assert.ok(h.events.some((e) => e.type === 'turn-done' && e.cut))
  await until(() => h.got().some((g) => g.bgdone === 'old1'), '백그라운드 일')
  assert.equal(h.pids(), 1)
  assert.ok(!h.got().some((g) => g.sigint))
  assert.deepEqual(h.errors(), [])
})

test('고른 말이 먼저 가고 나머지는 원래 순서로 뒤에 간다. 모두 한 번씩만 간다', async () => {
  const h = await setup('MOVE one')
  for (const t of ['a', 'b', 'c']) h.cm.enqueue(h.id, t)
  assert.ok(h.cm.queueOf(h.id).every((q) => q.state === 'sending'))
  await h.now('b')
  await until(() => h.texts().length === 4 && h.status() === 'done')
  await wait(100)
  assert.deepEqual(h.texts(), ['MOVE one', 'b', 'a', 'c'])
  assert.deepEqual(h.got().filter((g) => g.now).map((g) => g.text), ['b'])
  assert.equal(h.pids(), 1)
})

test('같은 항목을 두 번 누르거나 다른 항목을 잇달아 눌러도 한 번씩만 간다', async () => {
  const h = await setup('MOVE one')
  h.cm.enqueue(h.id, 'a')
  h.cm.enqueue(h.id, 'b')
  await Promise.all([h.now('b'), h.now('b'), h.now('a')])
  await until(() => h.texts().length === 3 && h.status() === 'done')
  await wait(100)
  assert.deepEqual(h.texts(), ['MOVE one', 'b', 'a'])
})

test('확인이 제때 안 오면 턴만 끊고, CLI가 들고 있던 메시지를 그대로 읽는다 (오류로 보이지 않는다)', async () => {
  ClaudeSession.nowMs = 150
  const h = await setup('BG STUCK one')
  h.cm.enqueue(h.id, 'two')
  await h.now('two')
  assert.deepEqual(h.texts(), ['BG STUCK one', 'two'])
  assert.equal(h.got().filter((g) => g.interrupt).length, 1)
  await until(() => h.got().some((g) => g.bgdone === 'old1'))
  assert.equal(h.pids(), 1)
  assert.deepEqual(h.errors(), [])
})

test('끊어 달라는 말에도 답이 없으면 전처럼 프로세스를 끝내고 한 번만 보낸다', async () => {
  Object.assign(ClaudeSession, { nowMs: 100, cutMs: 100 })
  const h = await setup('MOVE one', ['deaf'])
  h.cm.enqueue(h.id, 'two')
  await h.now('two')
  await until(() => h.texts().length === 2 && h.status() === 'done')
  await wait(100)
  assert.deepEqual(h.texts(), ['MOVE one', 'two'])
  assert.deepEqual(h.users(), ['MOVE one', 'two'])
  assert.equal(h.pids(), 2)
  assert.ok(h.got().some((g) => g.sigint))
})

test('이 기능을 모르는 옛 CLI는 전처럼 끊고 보낸다', async () => {
  const h = await setup('MOVE one', ['v-old'])
  h.cm.enqueue(h.id, 'two')
  await h.now('two')
  await until(() => h.texts().length === 2 && h.status() === 'done')
  assert.ok(!h.got().some((g) => g.now))
  assert.equal(h.pids(), 2)
})

test('기다리는 사이 사용자가 중지하면 저절로 보내지 않고 큐에 남긴다', async () => {
  const h = await setup('STUCK one')
  h.cm.enqueue(h.id, 'two')
  const p = h.now('two')
  await wait(50)
  h.cm.stop(h.id)
  await p
  await wait(150)
  assert.equal(h.status(), 'stopped')
  assert.deepEqual(h.cm.queueOf(h.id).map((q) => [q.text, q.state]), [['two', undefined]])
  assert.deepEqual(h.texts(), ['STUCK one'])
})

test('CLI의 도구 승인 카드가 떠 있을 때: 글은 승인 답이 되지 않고, CLI가 물음을 거두면 카드가 닫힌다', async () => {
  const h = await setup('PERM one')
  await until(() => h.cards.length === 1)
  h.cm.enqueue(h.id, '응 승인해')
  assert.equal(h.cm.queueOf(h.id)[0].state, undefined, '누르기 전에는 큐에서 기다린다')
  await h.now('응 승인해')
  await until(() => h.status() === 'done')
  assert.deepEqual(h.texts(), ['PERM one', '응 승인해'])
  assert.equal(h.broker.pendingList().length, 0)
  assert.ok(!h.got().some((g) => g.perm), '거둔 물음에는 허용도 거부도 보내지 않는다')
  assert.equal(h.pids(), 1)
})

test('request_user_approval 카드가 떠 있을 때: 카드를 거부로 닫고 턴을 끊은 뒤 보낸다 (그 도구를 백그라운드로 옮기지 않는다)', async () => {
  const h = await setup('MOVE one')
  const answer = h.broker.askUser({ id: h.id, title: 't' }, { summary: 's', approval: { kind: 'other', title: 't', items: [] } })
  h.cm.enqueue(h.id, '승인')
  await h.now('승인')
  assert.equal((await answer).allow, false)
  assert.equal(h.broker.pendingList().length, 0)
  assert.deepEqual(h.texts(), ['MOVE one', '승인'])
  assert.ok(h.got().some((g) => g.interrupt))
  assert.ok(!h.notices().some((t) => MOVED.test(t)))
  assert.equal(h.pids(), 1)
})

test('폰: 두 번 누르거나 끊긴 뒤 다시 물어도 한 번만 가고, 하던 일은 맥에서 누른 것처럼 백그라운드로 옮긴다', async () => {
  const h = await setup('MOVE one')
  h.cm.enqueue(h.id, 'two')
  const item = h.cm.queueOf(h.id)[0].id
  const call = makeCall({ chatQueue: (id: string) => h.cm.queueOf(id), chatQueueSendNow: (id: string, q: string) => h.cm.queueSendNow(id, q) } as unknown as RemoteBackend)
  const ask = async () => call('chat.queueSendNow', [h.id, item])
  assert.deepEqual(await Promise.all([ask(), ask()]), [{ ok: true }, { ok: true }])
  assert.deepEqual(await ask(), { ok: true, gone: true })
  await until(() => h.got().some((g) => g.bgdone === 'fg1'), '옮긴 일')
  assert.deepEqual(h.texts(), ['MOVE one', 'two'])
  assert.deepEqual(h.users(), ['MOVE one', 'two'])
  assert.equal(h.pids(), 1)
})

test('자동 전송을 꺼도 고른 항목만 지금 간다', async () => {
  const st = loadState()
  st.settings.autoSendQueue = false
  saveState(st)
  try {
    const h = await setup('MOVE one')
    h.cm.enqueue(h.id, 'a')
    h.cm.enqueue(h.id, 'b')
    await h.now('b')
    await until(() => h.status() === 'done')
    assert.deepEqual(h.texts(), ['MOVE one', 'b'])
    assert.deepEqual(h.cm.queueOf(h.id).map((q) => q.text), ['a'])
  } finally {
    st.settings.autoSendQueue = true
    saveState(st)
  }
})

test('음성: 지금 보내기가 끊은 턴의 쓰다 만 글을 답으로 읽지 않는다', async () => {
  const h = await setup('TEXT zero')
  const out: string[] = []
  const port = chatSessionPort(h.cm)
  const ask = (t: string, tag: string) => port.send(h.id, t, { done: (f) => out.push(`${tag}:done:${f}`), fail: (m) => out.push(`${tag}:fail:${m}`), stopped: () => out.push(`${tag}:stopped`) })
  ask('TEXT one', 'a')
  await h.now('TEXT one')
  ask('two', 'b')
  await h.now('two')
  await until(() => out.length === 2)
  assert.deepEqual(out, ['a:stopped', 'b:done:answer:two'])
})

test('MessageQueue.front: 전달 중 표시를 지키며 맨 앞으로 옮긴다', () => {
  const q = new MessageQueue()
  q.add('c', 'a', [])
  const b = q.add('c', 'b', [])
  q.setSending('c', b.id, true)
  q.front('c', b.id)
  q.front('c', 'none')
  assert.deepEqual(q.list('c').map((x) => [x.text, x.state]), [['b', 'sending'], ['a', undefined]])
})
