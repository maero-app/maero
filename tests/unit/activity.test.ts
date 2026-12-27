import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { NodeChangeset } from '@xyflow/system'
import { applyCommandMessage, newCommandState } from '../../src/main/background-commands'
import { applySubagentMessage, SubagentStore } from '../../src/main/subagents'
import { ChatManager } from '../../src/main/chat'
import { setBin } from './helpers/set-bin'
import { applySizes, withSizes } from '../../src/renderer/src/lib/graphSizes'
import { activityLine, activitySummary, runningIn } from '../../src/renderer/src/lib/activity'
import { commandNodes, runningByOwner } from '../../src/renderer/src/lib/subagentNodes'
import { setLanguage } from '../../src/renderer/src/lib/i18n'
import type { BackgroundCommandInfo, ChatInfo, SubagentInfo } from '../../src/shared/types'

// setLanguage가 문서 언어를 적는다: 시험에는 화면이 없다
;(globalThis as Record<string, unknown>).document ??= { documentElement: {} }

// Claude Code 2.1.354 stream-json 모양
const bash = (input: Record<string, unknown>, id = 'toolu_C', parent: string | null = null) => ({ type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name: 'Bash', input }] } })
const sys = (subtype: string, o: Record<string, unknown>) => ({ type: 'system', subtype, ...o })
const startedBash = (bg: boolean, task_id = 'b1', tool_use_id = 'toolu_C') => sys('task_started', { task_id, tool_use_id, description: 'npm run watch --token=abcd1234secret', is_backgrounded: bg, task_type: 'local_bash' })
const tasks = (...ids: string[]) => sys('background_tasks_changed', { tasks: ids.map((task_id) => ({ task_id, task_type: 'local_bash', description: 'x' })) })
const notify = (status: string, task_id = 'b1') => sys('task_notification', { task_id, tool_use_id: 'toolu_C', status, output_file: '/x/b1.output', summary: '요약' })

function run(...ms: unknown[]) {
  const st = newCommandState()
  ms.forEach((m, i) => applyCommandMessage(st, 'c1', m, 1000 * (i + 1)))
  return st.list
}

test('백그라운드 명령: 시작은 설명만 담고 명령 전문은 어디에도 남지 않는다', () => {
  const list = run(bash({ command: 'npm run watch --token=abcd1234secret', description: '화면 자동 빌드', run_in_background: true }), tasks('b1'), startedBash(true))
  assert.equal(list.length, 1)
  assert.deepEqual([list[0].title, list[0].status, list[0].ownerId, list[0].taskId, list[0].startedAt], ['화면 자동 빌드', 'running', 'c1', 'b1', 3000])
  assert.ok(!JSON.stringify(list).includes('abcd1234secret'))
})

test('백그라운드 명령: 설명이 없으면 제목을 비운다 (task_started의 description은 명령 전문일 수 있다)', () => {
  const list = run(bash({ command: 'npm run watch --token=abcd1234secret' }), startedBash(true))
  assert.equal(list[0].title, '')
  assert.ok(!JSON.stringify(list).includes('watch'))
  setLanguage('ko')
  assert.equal(commandNodes(list)[0].title, '백그라운드 명령')
})

test('백그라운드 명령: 설명에 섞인 비밀값 모양은 가린다', () => {
  const key = 'sk-ant-api03-' + 'a1B2'.repeat(12)
  const list = run(bash({ command: 'x', description: `키 ${key} 로 실행` }), startedBash(true))
  assert.ok(!list[0].title.includes(key), list[0].title)
})

test('백그라운드 명령: 완료·실패·중지, 모르는 끝 상태는 성공이라고 하지 않는다', () => {
  const end = (...ms: unknown[]) => run(bash({ description: 'a' }), startedBash(true), ...ms)[0]
  assert.equal(end(notify('completed')).status, 'done')
  assert.equal(end(notify('failed')).status, 'failed')
  assert.equal(end(notify('stopped')).status, 'stopped')
  assert.equal(end(notify('뭔가')).status, 'stopped')
  assert.equal(end(sys('task_updated', { task_id: 'b1', patch: { status: 'killed', end_time: 1 } }), notify('stopped')).endedAt, 3000)
  assert.equal(end(sys('task_updated', { task_id: 'b1', patch: { status: 'running' } })).status, 'running')
})

test('백그라운드 명령: 끝 알림을 놓쳐도 목록에서 빠지면 실행 중으로 남지 않고, 뒤늦은 결과로 고친다', () => {
  const base = [bash({ description: 'a' }), tasks('b1'), startedBash(true)]
  assert.equal(run(...base, tasks())[0].status, 'stopped')
  assert.equal(run(...base, tasks(), notify('completed'))[0].status, 'done')
  assert.equal(run(bash({ description: 'a' }), startedBash(true), tasks('other'))[0].status, 'running', '목록에 나온 적이 없으면 끝났다고 하지 않는다')
})

test('백그라운드 명령: 앞에서 도는 셸은 보이지 않고, 도중에 백그라운드로 넘어가면 보인다', () => {
  assert.equal(run(bash({ description: 'a' }), startedBash(false), notify('completed')).length, 0)
  const list = run(bash({ description: '긴 시험' }), startedBash(false), tasks('b1'))
  assert.deepEqual([list.length, list[0].title, list[0].status], [1, '긴 시험', 'running'])
  assert.equal(run(bash({ description: 'a' }), startedBash(false), notify('completed'), tasks('b1')).length, 0)
})

test('백그라운드 명령: 서브에이전트가 띄운 것은 부모를 기억하고, 이상한 메시지는 무시한다', () => {
  assert.equal(run(bash({ description: 'a' }, 'toolu_C', 'toolu_A'), startedBash(true))[0].parentSubagentId, 'toolu_A')
  assert.equal(run(null, 3, {}, sys('task_started', { task_type: 'local_agent', is_backgrounded: true, tool_use_id: 'x', task_id: 'y' }), { type: 'assistant', message: { content: 'x' } }).length, 0)
})

test('서브에이전트: 끝 알림 없이 background_tasks_changed에서 빠지면 중지, 중첩은 단정하지 않는다', () => {
  const agent = (id: string, parent: string | null = null) => ({ type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name: 'Agent', input: { description: id, prompt: 'p' } }] } })
  const start = (id: string) => sys('task_started', { task_id: 't' + id, tool_use_id: id, is_backgrounded: true, task_type: 'local_agent' })
  const list: SubagentInfo[] = []
  for (const m of [agent('A'), start('A'), agent('N', 'A'), start('N')]) applySubagentMessage(list, 'c', m, 1)
  assert.ok(applySubagentMessage(list, 'c', tasks(), 9))
  assert.deepEqual(list.map((s) => s.status), ['stopped', 'running'])
})

test('SubagentStore: 세션이 끝나면 명령도 비우고 알린다', () => {
  const store = new SubagentStore()
  const seen: string[] = []
  store.onCommands = (r) => seen.push(r)
  const sink = store.sink('w1', 'root')
  sink.feed(bash({ description: 'a' }))
  sink.feed(startedBash(true))
  assert.equal(store.commands('root').length, 1)
  assert.equal(store.commands('w1').length, 0, '루트 id로 묶는다')
  sink.endAll()
  assert.deepEqual([store.commands('root').length, seen], [0, ['root', 'root']])
})

test('ChatManager: 답을 마친 뒤에도 도는 일이 남고, 끝내면 비며, runningSince는 실행 중에만 있다', async () => {
  const fake = resolve('tests/unit/fixtures/fake-claude-activity.cjs')
  chmodSync(fake, 0o755)
  const undo = setBin({ claude: fake })
  const m = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 25))
    assert.ok(ok())
  }
  try {
    const c = m.open({ agent: 'claude', profile: 'default', cwd: mkdtempSync(join(tmpdir(), 'act-')), injectRules: false })
    m.send(c.id, 'START')
    assert.ok(m.get(c.id)!.info.runningSince! <= Date.now())
    await until(() => m.commandList(c.id).length === 1 && m.get(c.id)!.info.status === 'done')
    assert.equal(m.get(c.id)!.info.runningSince, undefined)
    assert.equal(m.commandList(c.id)[0].status, 'running')
    assert.equal(m.subagentList(c.id).filter((s) => s.status === 'running').length, 2)
    m.send(c.id, 'FINISH')
    await until(() => m.commandList(c.id)[0].status === 'failed')
    assert.deepEqual(m.subagentList(c.id).map((s) => s.status), ['done', 'stopped'])
    m.send(c.id, 'START')
    m.close(c.id)
    assert.ok(m.commandList(c.id).every((x) => x.status !== 'running'))
    assert.ok(m.subagentList(c.id).every((x) => x.status !== 'running'))
  } finally {
    undo()
  }
})

const worker = (o: Partial<ChatInfo>) => ({ id: 'w', parentId: 'c1', status: 'running', title: '문서 정리', ...o }) as ChatInfo
const sub = (o: Partial<SubagentInfo>) => ({ id: 's', ownerId: 'c1', title: '조사', status: 'running', startedAt: 10_000, lastActivity: 'Read', ...o }) as SubagentInfo
const cmd = (o: Partial<BackgroundCommandInfo>): BackgroundCommandInfo => ({ id: 'b', taskId: 't', ownerId: 'c1', title: '', status: 'running', startedAt: 20_000, ...o })

test('대화창 줄: 이 대화가 띄운 것 가운데 도는 것만 세고 가장 오래된 시간으로 쓴다', () => {
  setLanguage('ko')
  const items = runningIn('c1', {
    workers: [worker({ runningSince: 28_000 }), worker({ id: 'w2', status: 'done' }), worker({ id: 'w3', parentId: 'other' })],
    subagents: [sub({}), sub({ id: 's2' }), sub({ id: 's3', status: 'stopped' }), sub({ id: 's4', ownerId: 'w' })],
    commands: [cmd({}), cmd({ id: 'b2', status: 'failed' })]
  }, { w: 'Bash: 시험 실행' })
  assert.deepEqual(items.map((i) => [i.kind, i.title, i.last]), [['worker', '문서 정리', 'Bash: 시험 실행'], ['subagent', '조사', 'Read'], ['subagent', '조사', 'Read'], ['command', '백그라운드 명령', '']])
  assert.equal(activitySummary(items, 82_000), '작업자 1개 실행 중 · 서브에이전트 2개 실행 중 · 백그라운드 명령 1개 실행 중 · 1분 12초')
  setLanguage('en')
  assert.match(activitySummary(items, 82_000), /^1 worker running · 2 subagents running · 1 background command running · /)
  setLanguage('ko')
  assert.deepEqual(runningIn('c1', { workers: [], subagents: [sub({ status: 'done' })], commands: [] }), [])
  assert.equal(activitySummary(runningIn('c1', { workers: [worker({})], subagents: [], commands: [] }), 5), '작업자 1개 실행 중', '시작 시각을 모르면 시간을 쓰지 않는다')
})

test('작업자 마지막 활동: 도구는 이름과 설명만, 명령 전문은 쓰지 않는다', () => {
  const tool = (input: string) => ({ type: 'tool', id: 'x', name: 'Bash', input, status: 'running' }) as never
  assert.equal(activityLine(tool('{"command":"curl -H secret","description":"상태 확인"}')), 'Bash: 상태 확인')
  assert.equal(activityLine(tool('{"command":"curl -H secret"}')), 'Bash')
  assert.equal(activityLine(tool('curl secret')), 'Bash')
})

test('그래프: 도는 명령만 노드로 만들고 부모별 실행 개수를 센다', () => {
  const nodes = [...[sub({}), sub({ id: 's2', ownerId: 'w' })], ...commandNodes([cmd({}), cmd({ id: 'b2', status: 'done' })])]
  assert.equal(nodes.length, 3)
  const by = runningByOwner(nodes)
  assert.deepEqual([by.get('c1'), by.get('w')], [{ subagents: 1, commands: 1 }, { subagents: 1, commands: 0 }])
})

test('그래프: 잰 크기를 지켜 노드를 새로 만들어도 숨지 않는다', () => {
  // onNodesChange가 실제로 넘기는 것은 배열이 아니라 NodeChangeset이다
  const s1 = applySizes({}, new NodeChangeset([{ id: 'a', type: 'dimensions', dimensions: { width: 10, height: 5 } }, { id: 'a', type: 'select', selected: true }]) as never)
  assert.deepEqual(s1, { a: { width: 10, height: 5 } })
  assert.equal(applySizes(s1, new NodeChangeset([{ id: 'a', type: 'dimensions', dimensions: { width: 10, height: 5 } }]) as never), s1, '바뀐 것이 없으면 같은 객체')
  const nodes = withSizes([{ id: 'a', position: { x: 0, y: 0 }, data: {} }, { id: 'b', position: { x: 0, y: 0 }, data: {} }], s1)
  assert.deepEqual(nodes.map((n) => n.measured), [{ width: 10, height: 5 }, undefined])
})
