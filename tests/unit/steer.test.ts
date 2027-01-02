// 실행 중 끼워 넣기: 가짜 claude가 실제 CLI(2.1.354 실측)의 규칙을 흉내 낸다.
// 도구 호출 사이에 대기 메시지를 받고(started), 턴이 먼저 끝나면 그 메시지로 다음 턴을 스스로 시작하고, SIGINT면 못 받은 메시지를 버린다.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { ClaudeSession } from '../../src/main/agents/claude'
import { MessageQueue } from '../../src/main/queue'
import { PermissionBroker } from '../../src/main/permissions'
import { Orchestrator } from '../../src/main/orchestrator'
import { loadState, saveState } from '../../src/main/state'
import { sanitizeEvent } from '../../src/main/remote/service'
import { applyEvent, type Item } from '../../src/renderer/src/chatModel'
import type { ChatEvent, ChatInfo, PermissionRequest, QueueItem } from '../../src/shared/types'

const FAKE = `#!/usr/bin/env node
const { appendFileSync } = require('node:fs')
const { join } = require('node:path')
const LOG = join(__dirname, 'got.jsonl')
const OLD = require('node:fs').existsSync(join(__dirname, 'old-cli'))
const MUTE = require('node:fs').existsSync(join(__dirname, 'mute'))
const out = (m) => console.log(JSON.stringify(m))
const life = (u, state) => { if (!OLD) out({ type: 'command_lifecycle', command_uuid: u, state }) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let pending = [], busy = false, n = 0, permDone = null, cur = [], stopped = false
const NOTE = require('node:fs').existsSync(join(__dirname, 'note'))
// 읽은 것을 먼저 적고 알린다 (알림을 받은 시험이 바로 이 파일을 읽는다)
const take = (m) => { appendFileSync(LOG, JSON.stringify({ pid: process.pid, text: m.text, turn: n }) + '\\n'); life(m.uuid, 'started'); cur.push(m.uuid); return m.text }
process.on('SIGINT', () => { stopped = true; out({ type: 'result', session_id: 's', is_error: true, subtype: 'error_during_execution', user_message_uuids: cur }); setTimeout(() => process.exit(0), 150) })
async function run() {
  busy = true
  while (pending.length && !stopped) {
    n++; cur = []
    let texts = pending.splice(0).map(take)
    const first = texts[0]
    out({ type: 'system', subtype: 'init', session_id: 's' })
    if (first.includes('CRASH')) process.exit(3)
    if (first.includes('GEN')) await sleep(300)
    if (first.includes('PERM')) {
      out({ type: 'assistant', message: { id: 'p' + n, content: [{ type: 'tool_use', id: 'tp' + n, name: 'Bash', input: { command: 'rm -rf x' } }] } })
      out({ type: 'control_request', request_id: 'r' + n, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'rm -rf x' } } })
      const r = await new Promise((r) => (permDone = r))
      appendFileSync(LOG, JSON.stringify({ perm: r }) + '\\n')
      await sleep(100)
      out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tp' + n, content: 'ok' }] } })
      texts.push(...pending.splice(0).map(take))
    }
    if (first.includes('TOOL')) for (let k = 0; k < 2; k++) {
      out({ type: 'assistant', message: { id: 't' + n + k, content: [{ type: 'tool_use', id: 'tu' + n + k, name: 'Bash', input: {} }] } })
      await sleep(250)
      if (stopped) return
      out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu' + n + k, content: 'ok' }] } })
      if (!MUTE) texts.push(...pending.splice(0).map(take))
    }
    await sleep(60)
    if (stopped) return
    const fail = first.includes('FAIL')
    if (!fail) out({ type: 'assistant', message: { id: 'a' + n + process.pid, content: [{ type: 'text', text: 'answer:' + texts.map((t) => t.split('\\n')[0]).join('+') }] } })
    out({ type: 'result', session_id: 's', is_error: fail, result: fail ? 'boom' : 'x', usage: {}, ...(OLD ? {} : { user_message_uuids: cur }) })
    if (MUTE) { pending = []; break }
    if (first.includes('BGTASK')) {
      // 백그라운드 작업 완료로 CLI가 스스로 도는 턴: 그 사이 온 메시지는 이 턴에 들어가지 않는다
      await sleep(150)
      out({ type: 'assistant', message: { id: 'auto' + n, content: [{ type: 'text', text: 'auto turn' }] } })
      await sleep(250)
      out({ type: 'result', session_id: 's', is_error: false, result: 'auto turn', usage: {}, user_message_uuids: [] })
    }
  }
  busy = false
}
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type === 'control_response') return permDone && permDone(m.response.response.behavior)
  if (m.type === 'control_request') {
    const u = m.request.message_uuid, i = pending.findIndex((x) => x.uuid === u)
    if (i >= 0) { pending.splice(i, 1); life(u, 'cancelled') }
    return
  }
  const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('').split('[/Maero 승인 규칙]\\n\\n').pop()
  // --resume 직후: 죽은 백그라운드 작업의 알림으로 도는 빈 턴이 첫 전달 신호보다 먼저 끝난다
  if (NOTE && !n) out({ type: 'result', session_id: 's', is_error: false, result: '', num_turns: 0, usage: {}, origin: { kind: 'task-notification' } })
  life(m.uuid, 'queued')
  pending.push({ uuid: m.uuid, text })
  if (!busy) run()
}).on('close', () => process.exit(0))
`

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, what = '', ms = 6000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과: ' + what)
    await wait(10)
  }
}

let open: ChatManager[] = []
afterEach(() => {
  for (const c of open) c.disposeAll()
  open = []
})

function setup(o: { role?: 'orchestrator' | 'chat'; flag?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'steer-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  if (o.flag) writeFileSync(join(dir, o.flag), '')
  process.env.MAERO_CLAUDE_BIN = bin
  const events: ChatEvent[] = []
  const infos: string[] = []
  const queues: QueueItem[][] = []
  const cm = new ChatManager({ event: (_i, e) => events.push(e), info: (i: ChatInfo) => infos.push(i.status), queue: (_i, q) => queues.push(q) })
  open.push(cm)
  const { id } = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: o.role ?? 'chat' })
  // 가짜 CLI가 쓰는 중인 마지막 줄은 빼고, 줄바꿈까지 끝난 줄만 읽는다
  const got = () => (existsSync(join(dir, 'got.jsonl')) ? readFileSync(join(dir, 'got.jsonl'), 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []) as { text?: string; turn?: number; pid?: number; perm?: string }[]
  const users = () => events.filter((e) => e.type === 'user') as Extract<ChatEvent, { type: 'user' }>[]
  return {
    cm, id, events, infos, queues, got, users,
    texts: () => got().filter((g) => g.text !== undefined).map((g) => g.text),
    answers: () => events.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text),
    status: () => cm.get(id)!.info.status,
    turns: () => events.filter((e) => e.type === 'turn-done').length,
    tool: () => events.some((e) => e.type === 'tool')
  }
}

test('실행 중에 보낸 말은 턴을 끊지 않고 도구 사이에 들어가고, 순서대로 한 번씩만 전달된다', async () => {
  const h = setup()
  h.cm.enqueue(h.id, 'TOOL one')
  await until(h.tool)
  h.cm.enqueue(h.id, 'two')
  h.cm.submit(h.id, 'three') // 화면이 쉬는 줄 알고 보내도 같은 길로 간다
  assert.deepEqual(h.cm.queueOf(h.id).map((q) => [q.text, q.state]), [['two', 'sending'], ['three', 'sending']])
  assert.equal(h.users().length, 1, '모델이 받기 전에는 말풍선이 아니라 큐에 보인다')
  await until(() => h.status() === 'done')
  assert.deepEqual(h.texts(), ['TOOL one', 'two', 'three'])
  assert.deepEqual(h.answers(), ['answer:TOOL one+two+three'])
  assert.deepEqual(h.users().map((u) => [u.text, !!u.steered]), [['TOOL one', false], ['two', true], ['three', true]])
  assert.deepEqual(h.cm.queueOf(h.id), [])
  assert.equal(new Set(h.got().map((g) => g.pid)).size, 1, '프로세스를 끊지 않았다')
  assert.ok(!h.infos.includes('stopped'))
  await wait(300)
  assert.equal(h.texts().length, 3)
})

test('턴이 막 끝나는 순간: CLI가 다음 턴으로 이어 받고, 큐가 같은 말을 또 보내지 않는다', async () => {
  const h = setup()
  h.cm.enqueue(h.id, 'GEN one')
  await until(() => h.texts().length === 1)
  await until(() => h.cm.get(h.id)!.info.sessionId === 's')
  h.cm.enqueue(h.id, 'two')
  h.cm.enqueue(h.id, 'three')
  await until(() => h.turns() === 1)
  assert.equal(h.status(), 'running', '이어질 턴이 있으면 끝난 것으로 알리지 않는다')
  await until(() => h.status() === 'done')
  await wait(300)
  assert.deepEqual(h.texts(), ['GEN one', 'two', 'three'])
  assert.deepEqual(h.answers(), ['answer:GEN one', 'answer:two+three'])
  assert.deepEqual(h.users().map((u) => !!u.steered), [false, false, false], '새 턴으로 처리된 말에는 끼워 넣음 표시가 없다')
  assert.equal(h.turns(), 2)
})

test('결과 직전·직후 여러 시점에 보내도 잃거나 두 번 가지 않는다', async () => {
  await Promise.all([330, 345, 355, 360, 365, 375, 390].map(async (ms) => {
    const h = setup()
    h.cm.enqueue(h.id, 'GEN a')
    await until(() => h.texts().length === 1)
    await wait(ms)
    h.cm.enqueue(h.id, 'b')
    await until(() => h.texts().includes('b') && h.status() === 'done')
    await wait(200)
    assert.deepEqual(h.texts(), ['GEN a', 'b'], `${ms}ms`)
    assert.equal(h.users().length, 2)
    assert.deepEqual(h.cm.queueOf(h.id), [])
  }))
})

test('CLI가 메시지를 받았다는 신호 없이 멈추면 프로세스를 내보낸 뒤 다음 턴으로 한 번만 보낸다', async (t) => {
  const ms = ClaudeSession.confirmMs
  ClaudeSession.confirmMs = 500
  t.after(() => void (ClaudeSession.confirmMs = ms))
  const h = setup({ flag: 'mute' })
  h.cm.enqueue(h.id, 'TOOL one')
  await until(h.tool)
  h.cm.enqueue(h.id, 'two')
  await until(() => h.turns() === 1)
  assert.equal(h.status(), 'running')
  assert.deepEqual(h.texts(), ['TOOL one'])
  await until(() => h.texts().includes('two') && h.status() === 'done', 'two')
  assert.deepEqual(h.texts(), ['TOOL one', 'two'])
  assert.equal(new Set(h.got().map((g) => g.pid)).size, 2)
  assert.equal(h.users().length, 2)
})

test('전달 확인 신호가 없는 CLI에서는 끼워 넣지 않고 턴이 끝난 뒤 보낸다', async () => {
  const h = setup({ flag: 'old-cli' })
  h.cm.enqueue(h.id, 'TOOL one')
  await until(h.tool)
  h.cm.enqueue(h.id, 'two')
  assert.deepEqual(h.cm.queueOf(h.id).map((q) => q.state), [undefined])
  await until(() => h.answers().length === 2)
  assert.deepEqual(h.texts(), ['TOOL one', 'two'])
})

test('승인 대기 중에는 끼워 넣지 않는다: 글은 승인 답이 되지 않고, 카드가 닫힌 뒤 전달된다', async () => {
  const h = setup()
  const reqs: PermissionRequest[] = []
  const broker = new PermissionBroker({ request: (r) => reqs.push(r), resolved: () => {} })
  h.cm.permissions = broker
  const { id } = h.cm.open({ agent: 'claude', profile: 'default', cwd: tmpdir(), injectRules: false })
  h.cm.enqueue(id, 'PERM one')
  await until(() => reqs.length === 1)
  h.cm.enqueue(id, '응 승인해')
  await wait(200)
  assert.deepEqual(h.cm.queueOf(id).map((q) => [q.text, q.state]), [['응 승인해', undefined]])
  assert.equal(broker.pendingList().length, 1, '카드는 그대로 남아 있다')
  assert.deepEqual(h.texts(), ['PERM one'])
  broker.respond(reqs[0].id, 'deny')
  await until(() => h.cm.get(id)!.info.status === 'done')
  assert.equal(h.got().find((g) => g.perm)?.perm, 'deny', '카드의 답만 승인 결과가 된다')
  assert.deepEqual(h.texts(), ['PERM one', '응 승인해'])
})

test('도구가 띄운 승인 카드(request_user_approval 등)가 떠 있는 동안에도 끼워 넣지 않는다', async () => {
  const h = setup()
  const reqs: PermissionRequest[] = []
  const broker = new PermissionBroker({ request: (r) => reqs.push(r), resolved: () => {} })
  h.cm.permissions = broker
  h.cm.enqueue(h.id, 'TOOL one')
  await until(h.tool)
  void broker.askUser({ id: h.id, title: 't' }, { summary: 's', approval: { kind: 'other', title: 't', items: [] } })
  h.cm.enqueue(h.id, '승인')
  assert.equal(h.cm.queueOf(h.id)[0].state, undefined)
  broker.respond(reqs[0].id, 'once')
  await until(() => h.cm.queueOf(h.id)[0]?.state === 'sending' || h.texts().includes('승인'))
  await until(() => h.status() === 'done')
  assert.deepEqual(h.texts(), ['TOOL one', '승인'])
})

test('사용자가 멈추면 못 전한 말은 큐에 남고, 다시 말하면 쌓인 순서대로 한 번씩 나간다', async () => {
  const h = setup()
  h.cm.enqueue(h.id, 'TOOL one')
  await until(h.tool)
  h.cm.enqueue(h.id, 'two')
  h.cm.stop(h.id)
  await wait(500)
  assert.deepEqual(h.cm.queueOf(h.id).map((q) => [q.text, q.state]), [['two', undefined]])
  assert.deepEqual(h.texts(), ['TOOL one'], '멈춘 뒤 저절로 이어 가지 않는다')
  h.cm.submit(h.id, 'three')
  await until(() => h.texts().includes('three') && h.status() === 'done')
  assert.deepEqual(h.texts(), ['TOOL one', 'two', 'three'])
  assert.deepEqual(h.users().map((u) => u.text), ['TOOL one', 'two', 'three'])
})

test('멈춘 직후 프로세스가 끝나기 전에 보낸 말도 잃지 않는다', async () => {
  const h = setup()
  h.cm.enqueue(h.id, 'TOOL one')
  await until(h.tool)
  h.cm.stop(h.id)
  h.cm.submit(h.id, 'two')
  await until(() => h.texts().includes('two') && h.status() === 'done')
  assert.deepEqual(h.texts(), ['TOOL one', 'two'])
  assert.ok(!h.events.some((e) => e.type === 'error'))
})

test('실패로 끝난 턴 뒤에도 큐가 이어지지만, 연달아 실패하면 남은 말을 태우지 않고 멈춘다', async () => {
  const h = setup({ flag: 'old-cli' })
  h.cm.enqueue(h.id, 'FAIL one')
  h.cm.enqueue(h.id, 'two')
  await until(() => h.answers().length === 1)
  assert.deepEqual(h.texts(), ['FAIL one', 'two'])
  await until(() => h.status() === 'done')
  h.cm.enqueue(h.id, 'FAIL a')
  h.cm.enqueue(h.id, 'FAIL b')
  h.cm.enqueue(h.id, 'c')
  await until(() => h.texts().includes('FAIL b') && h.status() === 'failed')
  await wait(250)
  assert.deepEqual(h.cm.queueOf(h.id).map((q) => q.text), ['c'])
  h.cm.enqueue(h.id, 'd')
  await until(() => h.texts().includes('d') && h.status() === 'done')
  assert.deepEqual(h.texts().slice(-2), ['c', 'd'])
})

test('프로세스가 죽으면 끼워 넣는 중이던 말은 새 프로세스로 한 번만 간다', async () => {
  const h = setup()
  h.cm.enqueue(h.id, 'TOOL one')
  await until(h.tool)
  h.cm.enqueue(h.id, 'two')
  assert.equal(h.cm.queueOf(h.id)[0].state, 'sending')
  ;(h.cm.get(h.id) as unknown as { proc: { kill(s: string): void } }).proc.kill('SIGKILL')
  await until(() => h.texts().includes('two') && h.status() === 'done')
  assert.deepEqual(h.texts(), ['TOOL one', 'two'])
})

test('끼워 넣는 중인 말 취소와 지금 보내기', async () => {
  const h = setup()
  h.cm.enqueue(h.id, 'TOOL one')
  await until(h.tool)
  h.cm.enqueue(h.id, 'cancel me')
  h.cm.queueRemove(h.id, h.cm.queueOf(h.id)[0].id)
  await until(() => h.cm.queueOf(h.id).length === 0)
  h.cm.enqueue(h.id, 'x')
  h.cm.enqueue(h.id, 'now')
  const now = h.cm.queueOf(h.id)[1]
  await h.cm.queueSendNow(h.id, now.id)
  await until(() => h.texts().includes('now') && h.texts().includes('x') && h.status() === 'done')
  assert.deepEqual(h.texts(), ['TOOL one', 'now', 'x'])
})

test('자동 전송을 끄면 끼워 넣지 않고 큐에 둔다', async () => {
  const st = loadState()
  st.settings.autoSendQueue = false
  saveState(st)
  try {
    const h = setup()
    h.cm.enqueue(h.id, 'TOOL one')
    await until(h.tool)
    h.cm.enqueue(h.id, 'two')
    await until(() => h.status() === 'done')
    assert.deepEqual(h.cm.queueOf(h.id).map((q) => [q.text, q.state]), [['two', undefined]])
    assert.deepEqual(h.texts(), ['TOOL one'])
  } finally {
    st.settings.autoSendQueue = true
    saveState(st)
  }
})

test('자동 전달은 끼워 넣지 않는다', async () => {
  const h = setup({ role: 'orchestrator' })
  h.cm.enqueue(h.id, 'TOOL one')
  await until(h.tool)
  h.cm.enqueueRefs(h.id, '[마에로 자동 전달] x', [], undefined, 'auto-delivery')
  assert.equal(h.cm.queueOf(h.id)[0].state, undefined)
})

test('onSteering: 끼워 넣는 말이 생기면 기다리던 wait_worker를 깨운다', async () => {
  const h = setup({ role: 'orchestrator' })
  let woke = 0
  h.cm.enqueue(h.id, 'TOOL one')
  await until(h.tool)
  h.cm.onSteering(h.id, () => woke++)
  const off = h.cm.onSteering(h.id, () => (woke += 100))
  off()
  assert.equal(woke, 0)
  h.cm.enqueue(h.id, 'two')
  assert.equal(woke, 1)
  h.cm.onSteering(h.id, () => woke++) // 이미 전달 중이면 바로
  assert.equal(woke, 2)
})

test('MessageQueue: 전달 중인 항목은 꺼내거나 순서를 바꿀 수 없다', () => {
  const q = new MessageQueue()
  const a = q.add('c', 'a', [])
  const b = q.add('c', 'b', [])
  q.setSending('c', a.id, true)
  q.move('c', b.id, -1)
  assert.deepEqual(q.list('c').map((x) => x.text), ['a', 'b'])
  assert.equal(q.shift('c'), undefined)
  q.setSending('c', a.id, false)
  assert.equal(q.shift('c')?.text, 'a')
})

test('화면: 끼워 넣은 말은 steered로 표시되고 폰에도 전해진다', () => {
  const ev: ChatEvent = { type: 'user', text: 'x', prepended: false, steered: true }
  assert.equal((applyEvent([], ev)[0] as Extract<Item, { kind: 'user' }>).steered, true)
  assert.equal((sanitizeEvent(ev, 'c') as typeof ev).steered, true)
})

test('wait_worker: 사용자의 새 말이 오면 기다리기를 멈추고, 작업자는 계속 돈다', async () => {
  const h = setup({ role: 'orchestrator' })
  const cwd = h.cm.get(h.id)!.info.cwd
  const orch = new Orchestrator(h.cm, 'x.js', () => {})
  const call = (m: string, p: Record<string, unknown>) => (orch as unknown as { handle(m: string, p: unknown): Promise<Record<string, unknown>> }).handle(m, { ...p, parent: h.id })
  h.cm.enqueue(h.id, 'TOOL one')
  await until(h.tool)
  const w = await call('spawn_worker', { agent: 'claude', title: 'w', task: 'TOOL work', cwd })
  const waiting = call('wait_worker', { worker_id: w.worker_id })
  h.cm.enqueue(h.id, 'two')
  const r = await waiting
  assert.equal(r.status, 'running')
  assert.match(String(r.note), /새 메시지/)
  assert.equal(h.cm.get(String(w.worker_id))!.info.status, 'running')
  assert.equal(h.cm.notifier.state(String(w.worker_id)), undefined, '아직 전달한 것으로 세지 않는다')
})
