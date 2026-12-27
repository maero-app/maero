// 진행 줄의 재료: 가짜 claude·codex의 실제 모양 신호 → 대화 정보의 activity와 chat:activity 알림
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { PermissionBroker } from '../../src/main/permissions'
import { TurnTracker } from '../../src/main/turn-activity'
import { forwardArgs } from '../../src/main/remote/service'
import { progressText } from '../../src/renderer/src/lib/progress'
import type { ChatInfo, TurnActivity } from '../../src/shared/types'

const fake = resolve('tests/unit/fixtures/fake-cli-feed.cjs')
chmodSync(fake, 0o755)
process.env.MAERO_CLAUDE_BIN = fake
process.env.MAERO_CODEX_BIN = fake
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(ok: () => boolean, what = '', ms = 6000) {
  const t = Date.now()
  while (!ok()) {
    if (Date.now() - t > ms) throw new Error('시간 초과 ' + what)
    await sleep(10)
  }
}

function setup(agent: 'claude' | 'codex' = 'claude') {
  const sent: (TurnActivity | null)[] = []
  const infos: ChatInfo[] = []
  const m = new ChatManager({ event: () => {}, info: (i) => void infos.push(structuredClone(i)), queue: () => {}, activity: (_id, a) => void sent.push(structuredClone(a)) })
  const broker = (m.permissions = new PermissionBroker({ request: () => {}, resolved: () => {} } as never))
  const cwd = mkdtempSync(join(tmpdir(), 'turn-'))
  writeFileSync(join(cwd, 'feed'), '')
  const { id } = m.open({ agent, profile: 'default', cwd, injectRules: false, role: 'chat', title: 't' })
  const feed = (...l: object[]) => appendFileSync(join(cwd, 'feed'), l.map((o) => JSON.stringify(o) + '\n').join(''))
  const now = () => m.get(id)!.info.activity
  return { m, id, sent, infos, broker, feed, now, kind: (k: string | undefined) => until(() => now()?.kind === k, k) }
}
const stream = (event: object, extra: object = {}) => ({ type: 'stream_event', event, ...extra })
const block = (type: string) => stream({ type: 'content_block_start', index: 0, content_block: { type } })
const use = (id: string, name: string, input: object, extra: object = {}) => ({ type: 'assistant', message: { id: 'm' + id, content: [{ type: 'tool_use', id, name, input }] }, ...extra })
const result = (id: string) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } })
const done = (o: object = {}) => ({ type: 'result', is_error: false, usage: {}, ...o })

test('Claude: 보낸 직후부터 끝까지 실제 신호대로 바뀌고, 시작 시각은 그대로다', async () => {
  const { m, id, sent, infos, feed, now, kind } = setup()
  assert.equal(now(), undefined)
  m.send(id, '안녕')
  const at = m.get(id)!.info.runningSince!
  assert.deepEqual(now(), { kind: 'working', startedAt: at })
  assert.deepEqual(infos.at(-1)!.activity, { kind: 'working', startedAt: at }, '시작은 대화 정보가 바로 알린다')
  feed(stream({ type: 'message_start', message: { id: 'a' } }), block('thinking'))
  await kind('thinking')
  feed(stream({ type: 'content_block_stop', index: 0 }), block('text'), stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '글' } }))
  await kind('writing')
  feed({ type: 'assistant', message: { id: 'a', content: [{ type: 'text', text: '글' }] } }, use('t1', 'Bash', { command: 'npm test --token=abcd1234secret', description: '시험 돌리기' }))
  await kind('tool')
  assert.equal(now()!.tool, 'Bash')
  assert.equal(now()!.detail, '시험 돌리기')
  assert.ok(now()!.since! >= at)
  feed(result('t1'))
  await kind('working')
  feed(use('t2', 'mcp__maero__wait_worker', { worker_id: 'x' }))
  await kind('worker')
  feed(result('t2'), use('t3', 'Agent', { description: '조사' }))
  await kind('subagent')
  feed(use('t4', 'Grep', { pattern: 'x' }, { parent_tool_use_id: 't3' }))
  await sleep(100)
  assert.equal(now()!.kind, 'subagent', '서브에이전트의 도구는 이 대화의 도구가 아니다')
  feed(result('t3'))
  await kind('working')
  assert.equal(now()!.startedAt, at)
  feed(done())
  await until(() => m.get(id)!.info.status === 'done')
  assert.ok(!('activity' in m.get(id)!.info) && !('activity' in infos.at(-1)!))
  await sleep(200)
  assert.ok(sent.every((a) => a && a.startedAt === at))
  assert.ok(!/글|secret/.test(JSON.stringify([sent, infos])), '답과 명령 전문은 싣지 않는다')
  m.close(id)
})

test('바뀔 때만 알린다: 글 조각이 몰려도 한 번, 짧은 도구가 이어져도 모아서', async () => {
  const { m, id, sent, feed, kind } = setup()
  m.send(id, 'x')
  feed(stream({ type: 'message_start', message: { id: 'a' } }), ...Array.from({ length: 300 }, () => stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '가' } })))
  await kind('writing')
  await sleep(250)
  assert.deepEqual(sent.map((a) => a?.kind), ['writing'])
  feed(...Array.from({ length: 30 }, (_, i) => [use('q' + i, 'Read', { file_path: 'f' + i }), result('q' + i)]).flat())
  await sleep(400)
  assert.ok(sent.length <= 4, String(sent.length))
  m.close(id)
})

test('승인 카드가 뜬 동안은 승인 대기이고, 답하면 돌아온다. 승인을 기다린 시간은 도구 시간이 아니다', async () => {
  const { m, id, broker, feed, now, kind } = setup()
  m.send(id, 'x')
  feed(use('t1', 'Bash', { command: 'ls' }), { type: 'control_request', request_id: 'r', request: { subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 't1', input: { command: 'ls' } } })
  await kind('approval')
  const asked = Date.now()
  await sleep(150)
  broker.respond(broker.pendingList()[0].id, 'once')
  await kind('tool')
  await until(() => now()!.since! >= asked + 140, '도구 시각')
  // 에이전트가 부른 승인도 같다
  const p = broker.askUser({ id, title: 't' }, { summary: 's', approval: { kind: 'other', title: 't', items: [] } as never })
  await kind('approval')
  broker.respond(broker.pendingList()[0].id, 'deny')
  await p
  await kind('tool')
  m.close(id)
})

test('한동안 아무 신호가 없으면 알리고, 신호가 오면 지운다. 도구가 도는 동안은 정상이다', async () => {
  const old = TurnTracker.quietMs
  TurnTracker.quietMs = 250
  try {
    const { m, id, sent, feed, now, kind } = setup()
    m.send(id, 'x')
    feed(block('thinking'))
    await kind('thinking')
    await until(() => now()?.quietSince !== undefined, '조용함')
    await sleep(200)
    assert.ok(sent.some((a) => a?.quietSince))
    const a = now()!
    assert.match(progressText(a, a.quietSince! + 61_000).note, /^1분째 새 소식이 없어요/)
    feed({ type: 'keep_alive' })
    await until(() => now()?.quietSince === undefined, '새 신호')
    feed(use('t', 'Bash', { command: 'sleep 999' }))
    await kind('tool')
    await sleep(600)
    assert.equal(now()!.quietSince, undefined)
    m.close(id)
  } finally {
    TurnTracker.quietMs = old
  }
})

test('중지·프로세스 종료에 바로 사라지고, 뒤늦은 줄로 되살아나지 않는다', async () => {
  const { m, id, infos, feed, now, kind } = setup()
  m.send(id, 'x')
  feed(block('thinking'))
  await kind('thinking')
  m.stop(id)
  assert.equal(now(), undefined)
  assert.ok(!infos.at(-1)!.activity)
  await sleep(200)
  assert.equal(now(), undefined)
  m.send(id, '다시')
  assert.equal(now()?.kind, 'working')
  feed({ exit: 3 })
  await until(() => m.get(id)!.info.status === 'failed')
  assert.equal(now(), undefined)
  m.close(id)
})

test('사용자 말 없이 CLI가 스스로 답하는 동안에도 보이고, 끝나면 사라진다', async () => {
  const { m, id, feed, now, kind } = setup()
  m.send(id, 'x')
  feed({ type: 'assistant', message: { id: 'a', content: [{ type: 'text', text: '답' }] } }, done())
  await until(() => m.get(id)!.info.status === 'done')
  feed(use('s', 'Read', {}, { parent_tool_use_id: 'bg' }))
  await sleep(100)
  assert.equal(now(), undefined, '백그라운드 서브에이전트의 줄은 턴이 아니다')
  feed(stream({ type: 'message_start', message: { id: 'b' } }), block('thinking'))
  await kind('thinking')
  assert.equal(m.get(id)!.info.status, 'done')
  feed(done({ origin: { kind: 'task-notification' } }))
  await kind(undefined)
  m.close(id)
})

test('Codex: 생각과 도구를 알고, 모르면 작업 중이다', async () => {
  const { m, id, feed, now, kind } = setup('codex')
  m.send(id, 'x')
  assert.equal(now()?.kind, 'working')
  feed({ type: 'item.started', item: { id: 'r', type: 'reasoning', text: '속생각' } })
  await kind('thinking')
  assert.ok(!JSON.stringify(now()).includes('속생각'))
  feed({ type: 'item.completed', item: { id: 'r', type: 'reasoning' } }, { type: 'item.started', item: { id: 'c', type: 'command_execution', command: 'ls -la' } })
  await kind('tool')
  assert.equal(now()!.tool, '셸 명령')
  assert.equal(now()!.detail, undefined, '명령 전문은 싣지 않는다')
  feed({ type: 'item.completed', item: { id: 'c', type: 'command_execution', command: 'ls -la', exit_code: 0 } })
  await kind('working')
  feed({ exit: 0 })
  await until(() => m.get(id)!.info.status === 'done')
  assert.equal(now(), undefined)
  m.close(id)
})

test('폰으로 가는 길: chat:activity는 그대로, 대화 정보에도 담겨 다시 열어도 이어진다', () => {
  const a: TurnActivity = { kind: 'thinking', startedAt: 5 }
  assert.deepEqual(forwardArgs('chat:activity', ['c', a]), ['c', a])
  assert.deepEqual((forwardArgs('chat:info', [{ id: 'c', cwd: '/x', activity: a }]) as ChatInfo[])[0].activity, a)
})
