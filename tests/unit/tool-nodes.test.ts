import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_TOOL_NODES, applyToolEvent, dropRunning, expireTools, runningCount, type ToolMap } from '../../src/renderer/src/lib/toolNodes'
import { ChatManager } from '../../src/main/chat'
import type { ChatEvent } from '../../src/shared/types'

const tool = (toolId: string, name: string, status: 'running' | 'done' | 'failed'): ChatEvent => ({ type: 'tool', toolId, name, input: '', status })

test('완료 이벤트가 name이 빈 문자열이어도 같은 toolId의 노드를 갱신한다', () => {
  let m: ToolMap = new Map()
  m = applyToolEvent(m, tool('t1', 'mcp__maero__spawn_worker', 'running'), 1000)
  assert.equal(m.get('t1')?.status, 'running')
  m = applyToolEvent(m, tool('t1', '', 'done'), 2000)
  assert.equal(m.get('t1')?.status, 'done')
  assert.equal(m.get('t1')?.name, 'spawn_worker')
  assert.equal(runningCount(m), 0)
})

test('브리지 도구가 아닌 toolId는 이름이 비어도 무시한다', () => {
  let m: ToolMap = new Map()
  m = applyToolEvent(m, tool('b1', 'Bash', 'running'), 1)
  m = applyToolEvent(m, tool('b1', '', 'done'), 2)
  assert.equal(m.size, 0)
})

test('노드가 상한을 넘으면 오래된 것부터 버린다', () => {
  let m: ToolMap = new Map()
  for (let i = 0; i < MAX_TOOL_NODES + 10; i++) m = applyToolEvent(m, tool(`t${i}`, 'maero.wait_worker', 'running'), i)
  assert.equal(m.size, MAX_TOOL_NODES)
  assert.equal(m.has('t0'), false)
  assert.equal(m.has(`t${MAX_TOOL_NODES + 9}`), true)
})

test('TTL을 넘긴 running만 강제 제거하고, 턴 종료 때 running을 비운다', () => {
  let m: ToolMap = new Map()
  m = applyToolEvent(m, tool('old', 'maero.x', 'running'), 0)
  m = applyToolEvent(m, tool('new', 'maero.y', 'running'), 900)
  m = applyToolEvent(m, tool('fin', 'maero.z', 'done'), 0)
  const r = expireTools(m, 1000, 500)
  assert.deepEqual(r.expired.map(([id]) => id), ['old'])
  assert.deepEqual([...r.map.keys()].sort(), ['fin', 'new'])
  assert.deepEqual([...dropRunning(r.map).keys()], ['fin'])
})

// 시작만 하고 완료 없이 result를 내는 가짜 claude
const FAKE = `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
rl.on('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's' }))
  console.log(JSON.stringify({ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 'tu1', name: 'mcp__maero__wait_worker', input: {} }] } }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', session_id: 's', is_error: false, usage: {} })), 100)
})
`

test('완료 이벤트 없이 턴이 끝나면 main이 running 도구를 failed로 마무리한다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-claude-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const { id } = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false })
  cm.send(id, 'go')
  const t0 = Date.now()
  while (!events.some((e) => e.type === 'turn-done') && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 20))
  const tools = events.filter((e) => e.type === 'tool') as Extract<ChatEvent, { type: 'tool' }>[]
  assert.deepEqual(tools.map((t) => t.status), ['running', 'failed'])
  assert.equal(tools[1].toolId, 'tu1')
  // 마무리 이벤트는 turn-done보다 먼저 나온다
  assert.ok(events.findIndex((e) => e.type === 'tool' && e.status === 'failed') < events.findIndex((e) => e.type === 'turn-done'))
  // 기록(history)에도 running이 남지 않는다
  assert.ok(cm.history(id).every((e) => e.type !== 'tool' || e.status !== 'running'))
  cm.disposeAll()
})
