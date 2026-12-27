import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { Orchestrator } from '../../src/main/orchestrator'
import { SessionStore } from '../../src/main/session-store'
import { WorkerJanitor, activeWorkerCount, graceMs, isTerminal, type JanitorDeps } from '../../src/main/worker-janitor'
import type { ChatInfo, ChatStatus } from '../../src/shared/types'

const info = (id: string, status: ChatStatus, role: ChatInfo['role'] = 'worker'): ChatInfo => ({
  id, agent: 'claude', profile: 'default', cwd: '/tmp', title: id, role, parentId: role === 'worker' ? 'orch' : undefined,
  status, rulesInjected: '', commandLine: ''
})

function harness(over: Partial<JanitorDeps> = {}, list: ChatInfo[] = []) {
  let t = 1_000_000
  const closed: string[] = []
  const deps: JanitorDeps = {
    now: () => t,
    settings: () => ({ autoCloseWorkers: true, autoCloseGraceSec: 120 }),
    list: () => list,
    hasPendingPermission: () => false,
    queueLength: () => 0,
    inUse: () => false,
    close: (id) => (closed.push(id), true),
    ...over
  }
  return { j: new WorkerJanitor(deps), closed, list, tick: (sec: number) => (t += sec * 1000) }
}

test('종료 상태 구분: done/failed/stopped만 닫을 수 있다', () => {
  for (const s of ['done', 'failed', 'stopped'] as const) assert.ok(isTerminal(s))
  for (const s of ['running', 'idle'] as const) assert.ok(!isTerminal(s))
})

test('자동 닫기: 유예가 지나야 닫고, 실행 중·대기 작업자는 절대 닫지 않는다', () => {
  const h = harness({}, [info('a', 'done'), info('b', 'running'), info('c', 'idle'), info('d', 'failed'), info('main', 'done', 'orchestrator')])
  assert.deepEqual(h.j.sweep(), [], '방금 끝났으니 유예 중')
  h.tick(119)
  assert.deepEqual(h.j.sweep(), [])
  h.tick(2)
  assert.deepEqual(h.j.sweep().sort(), ['a', 'd'])
})

test('유예 도중 다시 실행되면 유예가 초기화된다', () => {
  const a = info('a', 'done')
  const h = harness({}, [a])
  h.j.sweep()
  h.tick(100)
  a.status = 'running'
  h.j.observe(a)
  h.tick(100)
  a.status = 'done'
  h.j.observe(a)
  h.tick(100)
  assert.deepEqual(h.j.sweep(), [], '다시 끝난 시점부터 센다')
  h.tick(30)
  assert.deepEqual(h.j.sweep(), ['a'])
})

test('wait_worker가 결과를 돌려주면 그 시점부터 유예를 다시 센다', () => {
  const h = harness({}, [info('a', 'done')])
  h.j.sweep()
  h.tick(100)
  h.j.markDelivered('a')
  h.tick(100)
  assert.deepEqual(h.j.sweep(), [])
  h.tick(21)
  assert.deepEqual(h.j.sweep(), ['a'])
})

test('사용 중(보는 중·쓰던 글)·권한 대기·대기 큐가 있으면 닫지 않고 미룬다', () => {
  let inUse = true
  let perm = true
  let queue = 3
  const h = harness({ inUse: () => inUse, hasPendingPermission: () => perm, queueLength: () => queue }, [info('a', 'done')])
  h.j.sweep()
  h.tick(300)
  assert.deepEqual(h.j.sweep(), [])
  inUse = false
  assert.deepEqual(h.j.sweep(), [])
  perm = false
  assert.deepEqual(h.j.sweep(), [])
  queue = 0
  assert.deepEqual(h.j.sweep(), ['a'])
})

test('설정: 끄면 닫지 않고, 유예는 최소 5초', () => {
  let on = false
  const h = harness({ settings: () => ({ autoCloseWorkers: on, autoCloseGraceSec: 10 }) }, [info('a', 'done')])
  h.j.sweep()
  h.tick(60)
  assert.deepEqual(h.j.sweep(), [])
  on = true
  assert.deepEqual(h.j.sweep(), ['a'])
  assert.equal(graceMs(1), 5000)
  assert.equal(graceMs(undefined), 120_000)
})

test('작업자 한도는 실행 중인 작업자만 센다', () => {
  const ws = [...Array(7).fill(0).map((_, i) => info('d' + i, 'done')), info('r', 'running'), info('i', 'idle'), info('f', 'failed')]
  assert.equal(activeWorkerCount(ws), 1)
})

// ── ChatManager·Orchestrator (가짜 claude) ──
const FAKE = (delay: number) => `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGINT', () => process.exit(0))
rl.on('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-' + process.pid }))
  console.log(JSON.stringify({ type: 'assistant', message: { id: 'm' + Date.now(), content: [{ type: 'text', text: '작업 보고' }] } }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, usage: {} })), ${delay})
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

test('닫기·기록 보존·list_workers closed·wait/send 복원·한도·이력 복원', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wc-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE(150))
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const store = new SessionStore(join(dir, 'sessions'))
  const mk = () => {
    const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
    cm.store = store
    return cm
  }
  const cm = mk()
  const notices: unknown[] = []
  cm.onWorkerClosed = (n) => notices.push(n)
  const orch = new Orchestrator(cm, 'x.js', () => {})
  const call = (m: string, parent: string, p: Record<string, unknown> = {}) => (orch as any).handle(m, { ...p, parent })
  const req = { agent: 'claude' as const, profile: 'default', cwd: dir, injectRules: false }
  const main = cm.open({ ...req, role: 'orchestrator' })
  cm.send(main.id, '시작')
  await until(() => cm.get(main.id)!.info.status === 'done')

  const s1 = await call('spawn_worker', main.id, { agent: 'claude', title: '첫째', task: '일 1', cwd: dir })
  const s2 = await call('spawn_worker', main.id, { agent: 'claude', title: '둘째', task: '일 2', cwd: dir })
  // 실행 중: 닫기 거부
  await assert.rejects(() => call('close_worker', main.id, { worker_id: s1.worker_id }), /실행 중/)
  assert.equal(cm.closeWorker(s1.worker_id), false)
  assert.equal(cm.get(s1.worker_id) !== undefined, true)
  await until(() => cm.get(s1.worker_id)!.info.status === 'done' && cm.get(s2.worker_id)!.info.status === 'done')

  // 끝난 작업자는 한도에 세지 않는다: 8개를 넘겨 만들 수 있다 (실행 중 한도만 적용)
  const w = await call('wait_worker', main.id, { worker_id: s1.worker_id })
  assert.equal(w.status, 'done')
  assert.match(w.result, /작업 보고/)

  const r1 = await call('close_worker', main.id, { worker_id: s1.worker_id })
  assert.equal(r1.status, 'closed')
  assert.equal(cm.get(s1.worker_id), undefined, '탭에서 제거')
  assert.equal((notices[0] as any).ids[0], s1.worker_id)
  const list = await call('list_workers', main.id)
  assert.equal(list.length, 2)
  const c1 = list.find((x: any) => x.worker_id === s1.worker_id)
  assert.equal(c1.status, 'closed')
  assert.equal(c1.last_status, 'done')
  // 닫힌 작업자의 결과는 wait_worker로 계속 읽는다
  const w2 = await call('wait_worker', main.id, { worker_id: s1.worker_id })
  assert.equal(w2.status, 'closed')
  assert.match(w2.result, /작업 보고/)

  // 이력(session-store)에 closed로 남는다
  await until(() => !!store.list()[0] && store.read(store.list()[0].id)!.workers.some((x) => x.closed))
  const rec = store.read(store.list()[0].id)!
  assert.equal(rec.workers.length, 2)
  assert.equal(rec.workers.find((x) => x.closed)!.title, '첫째')
  assert.ok(rec.workers.find((x) => x.closed)!.sessionId)

  // 일괄 닫기: 남은 끝난 작업자 1개
  const all = await call('close_finished_workers', main.id)
  assert.equal(all.closed, 1)
  assert.deepEqual(all.worker_ids, [s2.worker_id])
  assert.equal((await call('close_finished_workers', main.id)).closed, 0)

  // send_to_worker: 닫힌 작업자를 같은 세션으로 다시 연다
  const re = await call('send_to_worker', main.id, { worker_id: s1.worker_id, message: '이어서' })
  assert.equal(re.reopened, true)
  assert.equal(cm.closedWorkers(main.id).length, 1)
  assert.equal(cm.get(re.worker_id)!.info.sessionId, rec.workers.find((x) => x.closed && x.title === '첫째')!.sessionId)
  assert.equal(cm.resolveId(s1.worker_id), re.worker_id, '옛 id가 새 작업자로 풀린다')
  await until(() => cm.get(re.worker_id)!.info.status === 'done')

  // 없는 id와 첫 응답 전에 닫힌 작업자는 명확한 오류
  await assert.rejects(() => call('send_to_worker', main.id, { worker_id: 'nope', message: 'x' }), /찾을 수 없습니다/)

  // 실행 중 작업자만 한도에 센다: 8개 실행 중이면 9번째 거부, 끝난 것은 세지 않는다
  const many: string[] = []
  for (let i = 0; i < 8; i++) many.push((await call('spawn_worker', main.id, { agent: 'claude', title: 'm' + i, task: 't', cwd: dir })).worker_id)
  await assert.rejects(() => call('spawn_worker', main.id, { agent: 'claude', title: 'x', task: 't', cwd: dir }), /실행 중인 작업자는/)
  await until(() => many.every((id) => cm.get(id)!.info.status === 'done'))
  assert.ok((await call('spawn_worker', main.id, { agent: 'claude', title: 'ok', task: 't', cwd: dir })).worker_id, '끝난 작업자가 많아도 새로 만들 수 있다')
  await until(() => cm.list().every((c) => c.status !== 'running'))

  // 앱 재시작 후 이력 복원: 닫힌 작업자는 탭 없이 closed로 이어진다
  cm.closeFinishedWorkers(main.id)
  cm.disposeAll()
  await wait(50)
  const cm2 = mk()
  const saved = store.list()[0]
  const res = cm2.restoreOrchestration(saved.id)
  assert.ok(res.ok)
  if (!res.ok) return
  assert.equal(res.workers.length, 0, '닫힌 작업자는 탭을 만들지 않는다')
  assert.ok(cm2.closedWorkers(res.main.id).length >= 2)
  const orch2 = new Orchestrator(cm2, 'x.js', () => {})
  const l2 = await (orch2 as any).handle('list_workers', { parent: res.main.id })
  assert.ok(l2.every((x: any) => x.status === 'closed'))
  const re2 = await (orch2 as any).handle('send_to_worker', { parent: res.main.id, worker_id: s2.worker_id, message: '다시' })
  assert.equal(re2.reopened, true)
  cm2.disposeAll()
})

test('탭의 X(force): 실행 중이어도 중지하고 닫으며 stopped로 기록하고, 사용 상태는 보고 중·쓰던 글을 따른다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wc-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE(2000))
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  const main = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'orchestrator' })
  const w = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'worker', title: '느린 일' }, main.id)
  cm.send(w.id, '시작')
  assert.equal(cm.get(w.id)!.info.status, 'running')
  assert.equal(cm.closeWorker(w.id), false, '도구/자동 경로는 실행 중을 거부')
  cm.setPresence(w.id, { viewing: true })
  assert.ok(cm.inUse(w.id))
  cm.setPresence(w.id, { viewing: false })
  cm.setPresence(w.id, { draft: true })
  assert.ok(cm.inUse(w.id), '쓰던 글이 있으면 사용 중')
  cm.setPresence(w.id, { draft: false })
  assert.ok(!cm.inUse(w.id))
  assert.equal(cm.closeWorker(w.id, 'manual', true), true)
  assert.equal(cm.get(w.id), undefined)
  assert.equal(cm.closedWorkers(main.id)[0].record.status, 'stopped')
  cm.disposeAll()
})

test('복원된 idle 작업자: 끝난 것으로 닫히고, 빈 대화·큐·권한 대기·중단 복원은 유지, wait_worker는 마지막 보고를 돌려준다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wc-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE(100))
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
  const call = (o: Orchestrator, m: string, parent: string, p: Record<string, unknown> = {}) => (o as any).handle(m, { ...p, parent })
  const main = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'orchestrator' })
  cm.send(main.id, '시작')
  await until(() => cm.get(main.id)!.info.status === 'done')
  const ids: string[] = []
  for (let i = 0; i < 4; i++) ids.push((await call(orch, 'spawn_worker', main.id, { agent: 'claude', title: 'w' + i, task: 't', cwd: dir })).worker_id)
  await until(() => ids.every((id) => cm.get(id)!.info.status === 'done'))
  cm.disposeAll()
  await wait(50)

  // 재시작: 끝난 작업자가 idle로 복원된다
  const cm2 = mk()
  const res = cm2.restoreOrchestration(store.list()[0].id)
  assert.ok(res.ok)
  if (!res.ok) return
  assert.equal(res.workers.length, 4)
  assert.ok(res.workers.every((w) => w.status === 'idle'))
  const orch2 = new Orchestrator(cm2, 'x.js', () => {})
  const [a, b, c, d] = res.workers.map((w) => w.id)

  // wait_worker: 비지 않고 저장된 마지막 보고를 돌려준다
  const w = await call(orch2, 'wait_worker', res.main.id, { worker_id: a })
  assert.match(w.result, /작업 보고/)

  // 큐가 있으면 유지
  const realQueueOf = cm2.queueOf.bind(cm2)
  cm2.queueOf = (id: string) => (id === b ? ([{ id: 'q', text: '다음 일' }] as any) : realQueueOf(id))
  await assert.rejects(() => call(orch2, 'close_worker', res.main.id, { worker_id: b }), /끝나지 않은/)
  assert.equal(cm2.get(b) !== undefined, true)
  // 권한 대기가 있으면 유지
  cm2.permissions = { pendingList: () => [{ chatId: c }] } as any
  assert.equal(cm2.closeWorker(c), false)
  cm2.permissions = null
  // 일괄 닫기: 큐 있는 b는 남기고 나머지 idle을 닫는다 (c도 권한 해제 뒤 대상)
  const all = await call(orch2, 'close_finished_workers', res.main.id)
  assert.deepEqual([...all.worker_ids].sort(), [a, c, d].sort())
  assert.equal(cm2.get(b) !== undefined, true)
  assert.equal(cm2.closedWorkers(res.main.id).length, 3)
  assert.match(cm2.closedWorkers(res.main.id)[0].result, /작업 보고/)
  assert.ok(cm2.closedWorkers(res.main.id).every((x) => x.record.closed && x.record.sessionId))

  // 막 만든 작업자(대화 기록 없음)는 끝난 것이 아니다
  const fresh = cm2.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'worker', title: '새 작업자' }, res.main.id)
  assert.equal(cm2.isFinished(fresh), false)
  assert.equal(cm2.closeWorker(fresh.id), false)
  assert.equal((await call(orch2, 'close_finished_workers', res.main.id)).closed, 0)
  cm2.disposeAll()
})

test('자동 닫기: 복원 idle(isFinished)은 유예 뒤 닫히고 막 만든 idle은 남는다', () => {
  const restored = { ...info('r', 'idle'), sessionId: 's1' }
  const fresh = info('f', 'idle')
  const h = harness({ isFinished: (i) => isTerminal(i.status) || (i.status === 'idle' && !!i.sessionId) }, [restored, fresh])
  h.j.sweep()
  h.tick(121)
  assert.deepEqual(h.j.sweep(), ['r'])
})
