import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { Orchestrator } from '../../src/main/orchestrator'
import { SessionStore } from '../../src/main/session-store'
import { closedAsInfo, graphWorkers } from '../../src/renderer/src/lib/graphWorkers'
import type { ChatInfo, ClosedWorkerView } from '../../src/shared/types'

const live = (id: string): ChatInfo => ({ id, agent: 'claude', profile: 'default', cwd: '/tmp', title: id, role: 'worker', parentId: 'm', status: 'running', rulesInjected: '', commandLine: '' })
const view = (id: string, status: ClosedWorkerView['status'] = 'done'): ClosedWorkerView => ({ id, parentId: 'm', title: id, agent: 'codex', status, lastMessage: '끝', resumable: true })

test('그래프 데이터: 닫힌 작업자는 남고, 숨기면 빠지고, 되살리면 살아 있는 쪽만 남는다', () => {
  const items = graphWorkers([live('a')], [view('b', 'failed')])
  assert.deepEqual(items.map((i) => [i.id, i.closed]), [['a', false], ['b', true]])
  const info = closedAsInfo(view('b', 'failed'))
  assert.equal(info.status, 'failed', '마지막 상태 유지')
  assert.equal(info.agent, 'codex')
  assert.deepEqual(graphWorkers([live('a')], [view('b')], true).map((i) => i.id), ['a'])
  // 되살린 직후 같은 id가 양쪽에 있어도 한 번만, 정상(살아 있는) 노드로
  const re = graphWorkers([live('b')], [view('b')])
  assert.equal(re.length, 1)
  assert.equal(re[0].closed, false)
})

const FAKE = `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
rl.on('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-' + process.pid }))
  console.log(JSON.stringify({ type: 'assistant', message: { id: 'm' + Date.now(), content: [{ type: 'text', text: '보고' }] } }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, usage: {} })), 50)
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

test('닫아도 그래프 목록에 남고, 다시 열면 빠지며, 재시작 복원 뒤에도 보인다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gc-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const store = new SessionStore(join(dir, 'sessions'))
  const mk = () => {
    const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
    cm.store = store
    return cm
  }
  const cm = mk()
  const orch = new Orchestrator(cm, 'x.js', () => {})
  const main = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'orchestrator' })
  cm.send(main.id, '시작')
  await until(() => cm.get(main.id)!.info.status === 'done')
  const w = await (orch as any).handle('spawn_worker', { parent: main.id, agent: 'claude', title: '조사', task: '일', cwd: dir })
  await until(() => cm.get(w.worker_id)!.info.status === 'done')
  assert.deepEqual(cm.closedWorkerViews(main.id), [])
  assert.ok(cm.closeWorker(w.worker_id))
  const v = cm.closedWorkerViews(main.id)
  assert.equal(v.length, 1)
  assert.deepEqual([v[0].id, v[0].title, v[0].status, v[0].resumable], [w.worker_id, '조사', 'done', true])
  assert.equal(graphWorkers(cm.list().filter((c) => c.parentId === main.id), v).length, 1, '탭은 없어도 노드는 남는다')

  // 재시작 복원
  await until(() => !!store.list()[0] && store.read(store.list()[0].id)!.workers.some((x) => x.closed))
  cm.disposeAll()
  await wait(50)
  const cm2 = mk()
  const res = cm2.restoreOrchestration(store.list()[0].id)
  assert.ok(res.ok)
  if (!res.ok) return
  const v2 = cm2.closedWorkerViews(res.main.id)
  assert.equal(v2.length, 1)
  assert.equal(v2[0].title, '조사')

  // 다시 열기 (그래프 메뉴 경로): 닫힌 목록에서 빠지고 정상 작업자로 돌아온다
  const orch2 = new Orchestrator(cm2, 'x.js', () => {})
  const r = orch2.reopenClosed(res.main.id, v2[0].id)
  assert.ok(r.ok)
  assert.equal(cm2.closedWorkerViews(res.main.id).length, 0)
  assert.equal(cm2.list().filter((c) => c.parentId === res.main.id).length, 1)
  assert.equal(orch2.reopenClosed(res.main.id, 'nope').ok, false)
  cm2.disposeAll()
})
