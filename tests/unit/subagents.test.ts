import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applySubagentMessage, mapTaskStatus, SubagentStore } from '../../src/main/subagents'
import { sanitizeSubagentRecord } from '../../src/main/subagent-record'
import { SessionStore } from '../../src/main/session-store'
import { ChatManager } from '../../src/main/chat'
import { formatElapsed, layoutSubagents, pickVisible, type OwnerPos } from '../../src/renderer/src/lib/subagentNodes'
import type { SubagentInfo } from '../../src/shared/types'

// claude -p stream-json에서 실제로 수집한 모양
const TID = 'toolu_01VVzByHWEVdCP1HMjnL8d9n'
const agentUse = (over: Record<string, unknown> = {}, id = TID) => ({
  type: 'assistant', parent_tool_use_id: null,
  message: { id: 'm1', content: [{ type: 'tool_use', id, name: 'Agent', input: { description: 'pwd 확인', subagent_type: 'general-purpose', prompt: 'pwd 실행', ...over } }] }
})
const started = { type: 'system', subtype: 'task_started', task_id: 'a0b2', tool_use_id: TID, description: 'pwd 확인', subagent_type: 'general-purpose', is_backgrounded: true, task_type: 'local_agent', prompt: 'pwd 실행' }
const launched = { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: TID, content: [{ type: 'text', text: 'Async agent launched successfully.\nagentId: a0b2' }] }] } }
const innerTool = { type: 'assistant', parent_tool_use_id: TID, message: { id: 'm2', content: [{ type: 'tool_use', id: 'toolu_inner', name: 'Bash', input: { command: 'pwd', description: 'Get cwd' } }] } }
const progress = { type: 'system', subtype: 'task_progress', task_id: 'a0b2', tool_use_id: TID, description: 'Running Get cwd', usage: { total_tokens: 14053, tool_uses: 1, duration_ms: 1420 }, last_tool_name: 'Bash' }
const notif = (status = 'completed') => ({ type: 'system', subtype: 'task_notification', task_id: 'a0b2', tool_use_id: TID, status, output_file: '/x/a0b2.output', summary: '현재 작업 디렉토리는 /tmp', usage: { tool_uses: 1 } })

test('정규화: Agent tool_use → task_started → 내부 도구 → progress → notification', () => {
  const list: SubagentInfo[] = []
  assert.ok(applySubagentMessage(list, 'chat1', agentUse({ run_in_background: true }), 1000))
  assert.equal(list.length, 1)
  assert.deepEqual([list[0].title, list[0].kind, list[0].background, list[0].status, list[0].startedAt, list[0].ownerId], ['pwd 확인', 'general-purpose', true, 'running', 1000, 'chat1'])
  applySubagentMessage(list, 'chat1', started, 1100)
  assert.equal(list[0].taskId, 'a0b2')
  applySubagentMessage(list, 'chat1', launched, 1200)
  assert.equal(list[0].status, 'running', '백그라운드 접수 결과는 완료가 아니다')
  applySubagentMessage(list, 'chat1', innerTool, 1300)
  assert.equal(list[0].toolCount, 1)
  assert.match(list[0].lastActivity, /Bash: Get cwd/)
  applySubagentMessage(list, 'chat1', progress, 1400)
  assert.equal(list[0].toolCount, 1, 'progress와 내부 tool_use를 이중 집계하지 않는다')
  applySubagentMessage(list, 'chat1', notif(), 5000)
  assert.equal(list[0].status, 'done')
  assert.equal(list[0].endedAt, 5000)
  assert.match(list[0].result, /작업 디렉토리/)
})

test('정규화: Task(옛 이름)·동기 결과·실패·알 수 없는 메시지', () => {
  const list: SubagentInfo[] = []
  const old = agentUse()
  ;(old.message.content[0] as { name: string }).name = 'Task'
  applySubagentMessage(list, 'c', old, 1)
  assert.equal(list.length, 1)
  assert.ok(!applySubagentMessage(list, 'c', agentUse(), 2), '같은 id는 중복 생성하지 않는다')
  const sync = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: TID, content: '끝났습니다', is_error: false }] } }
  applySubagentMessage(list, 'c', sync, 9)
  assert.deepEqual([list[0].status, list[0].result, list[0].endedAt], ['done', '끝났습니다', 9])
  const l2: SubagentInfo[] = []
  applySubagentMessage(l2, 'c', agentUse(), 1)
  applySubagentMessage(l2, 'c', { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: TID, content: '오류', is_error: true }] } }, 3)
  assert.equal(l2[0].status, 'failed')
  assert.ok(!applySubagentMessage(l2, 'c', { type: 'system', subtype: 'task_started', task_id: 'b', tool_use_id: 'toolu_x', task_type: 'local_bash', owned_by_subagent: true }, 4))
  assert.ok(!applySubagentMessage(l2, 'c', null, 4))
  assert.equal(mapTaskStatus('killed'), 'stopped')
  assert.equal(mapTaskStatus('failed'), 'failed')
  assert.equal(mapTaskStatus('completed'), 'done')
})

test('정규화: 부모-자식(중첩) 매핑과 프롬프트의 비밀값 가림', () => {
  const list: SubagentInfo[] = []
  applySubagentMessage(list, 'c', agentUse({ prompt: 'token=abcd1234secret 로 호출' }), 1)
  assert.ok(!list[0].prompt.includes('abcd1234secret'))
  const child = { type: 'assistant', parent_tool_use_id: TID, message: { content: [{ type: 'tool_use', id: 'toolu_child', name: 'Agent', input: { description: '손자', subagent_type: 'Explore', prompt: 'p' } }] } }
  applySubagentMessage(list, 'c', child, 2)
  assert.equal(list[1].parentSubagentId, TID)
  assert.equal(list[0].toolCount, 0, '자식 Agent 호출은 도구 수로 세지 않는다')
})

test('SubagentStore: 소유자별 목록·endAll·rekey·dropRoot·기록 변환과 복원(실행 중은 중지)', () => {
  const s = new SubagentStore()
  const changes: string[] = []
  s.onChange = (o, r) => changes.push(`${o}>${r}`)
  const main = s.sink('m1', 'm1')
  const w = s.sink('w1', 'm1')
  main.feed(agentUse())
  w.feed(agentUse({ description: '작업자 하위' }, 'toolu_w'))
  assert.equal(s.list('m1').length, 2)
  assert.equal(changes.length, 2)
  s.endOwner('w1')
  assert.equal(s.list('m1').find((x) => x.id === 'toolu_w')!.status, 'stopped')
  const recs = s.records('m1', (o) => (o === 'm1' ? [] : o === 'w1' ? ['w0', 'w1'] : null))
  assert.deepEqual(recs.map((r) => r.owner), [[], ['w0', 'w1']])
  assert.ok(!('ownerId' in recs[0]))
  const s2 = new SubagentStore()
  s2.load('M2', 'M2', recs.filter((r) => !r.owner.length).map(({ owner: _o, ...r }) => r))
  const back = s2.list('M2')
  assert.equal(back.length, 1)
  assert.equal(back[0].ownerId, 'M2')
  assert.equal(back[0].status, 'stopped', '재시작 뒤 running은 중지로 본다')
  s.rekey('w1', 'w9', 'm1')
  assert.equal(s.list('m1').find((x) => x.id === 'toolu_w')!.ownerId, 'w9')
  s.dropRoot('m1')
  assert.equal(s.list('m1').length, 0)
})

test('sanitizeSubagentRecord: 잘못된 값은 거르고 길이를 자른다', () => {
  assert.equal(sanitizeSubagentRecord({ title: 'x' }), null)
  const r = sanitizeSubagentRecord({ id: 'a', status: '이상함', prompt: 'p'.repeat(5000), toolCount: -3, owner: ['x', 1] })!
  assert.equal(r.status, 'stopped')
  assert.equal(r.prompt.length, 400)
  assert.equal(r.toolCount, 0)
  assert.deepEqual(r.owner, ['x'])
})

test('그래프 배치: 3개 초과는 접고 실행 중을 우선 보이며, 메인은 오른쪽·작업자는 아래', () => {
  const mk = (i: number, status: SubagentInfo['status'], owner = 'm'): SubagentInfo => ({ id: `s${i}`, ownerId: owner, title: `t${i}`, kind: 'k', background: false, status, startedAt: i, prompt: '', result: '', toolCount: 0, lastActivity: '' })
  const items = [mk(1, 'running'), mk(2, 'done'), mk(3, 'done'), mk(4, 'done'), mk(5, 'done')]
  const { shown, hidden } = pickVisible(items, false)
  assert.equal(shown.length, 3)
  assert.equal(hidden, 2)
  assert.ok(shown.some((s) => s.id === 's1'), '실행 중인 것은 접히지 않는다')
  assert.equal(pickVisible(items, true).hidden, 0)
  const pos = new Map<string, OwnerPos>([['m', { x: -96, y: 0, main: true }], ['w', { x: 100, y: 210, main: false }]])
  const l = layoutSubagents([...items, mk(9, 'running', 'w'), mk(8, 'done', 'ghost')], pos, new Set(), 340)
  assert.ok(l.nodes.some((n) => n.id === 'submore:m' && n.more!.hidden === 2))
  assert.ok(!l.nodes.some((n) => n.sub?.id === 's8'), '알 수 없는 소유자는 그리지 않는다')
  const mainNode = l.nodes.find((n) => n.sub?.id === 's1')!
  const wNode = l.nodes.find((n) => n.sub?.id === 's9')!
  assert.ok(mainNode.x > 96 && wNode.y >= 340)
  assert.equal(l.edges.find((e) => e.target === 'sub:s9')!.source, 'w')
  assert.equal(formatElapsed(192000), '3분 12초')
})

// 실제 이벤트 모양을 내보내는 가짜 claude: 첫 메시지에 백그라운드 서브에이전트를 띄우고 끝나지 않은 채 종료 신호를 기다린다
const FAKE = `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGINT', () => process.exit(0))
const out = (o) => console.log(JSON.stringify(o))
rl.on('line', () => {
  out({ type: 'system', subtype: 'init', session_id: 'sess-' + process.pid })
  out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'm1', content: [{ type: 'tool_use', id: 'toolu_A', name: 'Agent', input: { description: '조사', subagent_type: 'Explore', prompt: '찾아라', run_in_background: true } }] } })
  out({ type: 'system', subtype: 'task_started', task_id: 't1', tool_use_id: 'toolu_A', description: '조사', subagent_type: 'Explore', is_backgrounded: true, task_type: 'local_agent' })
  out({ type: 'assistant', parent_tool_use_id: 'toolu_A', message: { id: 'm2', content: [{ type: 'tool_use', id: 'toolu_i', name: 'Grep', input: { pattern: 'foo' } }] } })
  out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'm3', content: [{ type: 'text', text: '띄웠습니다' }] } })
  setTimeout(() => out({ type: 'result', is_error: false, usage: {} }), 50)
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

test('ChatManager: 서브에이전트 수집 → 이력 저장 → 닫아도 기록 유지 → 재시작 복원(실행 중은 중지)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-claude-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const store = new SessionStore(join(dir, 'sessions'))
  const notices: string[] = []
  const mk = () => {
    const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
    cm.store = store
    cm.onSubagents = (n) => notices.push(n.rootId)
    return cm
  }
  const cm1 = mk()
  const main = cm1.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'orchestrator' })
  cm1.send(main.id, '서브에이전트로 조사해줘')
  await until(() => cm1.get(main.id)!.info.status === 'done')
  const list = cm1.subagentList(main.id)
  assert.equal(list.length, 1)
  assert.deepEqual([list[0].title, list[0].kind, list[0].background, list[0].status, list[0].toolCount, list[0].ownerId], ['조사', 'Explore', true, 'running', 1, main.id])
  assert.ok(notices.includes(main.id))
  await until(() => (store.list()[0]?.subagents?.length ?? 0) === 1)
  assert.deepEqual(store.list()[0].subagents![0].owner, [])
  // 메인을 닫으면 프로세스가 끝나 서브에이전트는 중지로 기록되고 기록 파일에 남는다
  cm1.close(main.id)
  assert.equal(cm1.subagentList(main.id).length, 0, '메모리에서는 내린다')
  const saved = store.list()[0]
  assert.equal(saved.subagents!.length, 1)
  assert.equal(saved.subagents![0].status, 'stopped')

  const cm2 = mk()
  const r = cm2.restoreOrchestration(saved.id)
  assert.ok(r.ok)
  if (!r.ok) return
  const back = cm2.subagentList(r.main.id)
  assert.equal(back.length, 1)
  assert.deepEqual([back[0].title, back[0].status, back[0].ownerId], ['조사', 'stopped', r.main.id])
  cm2.disposeAll()
})
