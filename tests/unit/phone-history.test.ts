import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ChatManager } from '../../src/main/chat'
import { BIN } from '../../src/main/paths'
import { hidePaths } from '../../src/main/remote/past-sessions'
import { forwardArgs, makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { restoreProblem, type RestoreEnv } from '../../src/main/session-restore'
import { SessionStore, summarize } from '../../src/main/session-store'
import type { ChatInfo, SessionRecord, SessionWorkerRecord } from '../../src/shared/types'

// 폰 "지난 오케스트레이션": 이력 목록(history.list)과 다시 열기(history.open)

const worker = (over: Partial<SessionWorkerRecord> = {}): SessionWorkerRecord => ({ ids: [randomUUID()], title: '정리', agent: 'claude', profile: 'default', cwd: '/tmp', sessionId: 'cli-worker-id', sessionRules: '작업자 비밀 규칙', status: 'done', lastMessage: '보고', notifiedAt: 1, ...over })
const rec = (over: Partial<SessionRecord> = {}): SessionRecord => ({
  version: 1, kind: 'orchestration', id: randomUUID(), title: '논문 조사', titleAuto: true, createdAt: 1, updatedAt: 1, status: 'done', pinned: false,
  cwd: '/tmp', lastMessage: '끝냈습니다', lastMessageRole: 'assistant', workerCount: 0,
  main: { agent: 'claude', profile: 'default', sessionId: 'cli-main-id', injectRules: false, permissionMode: 'auto', sessionRules: '지휘자 비밀 규칙' }, workers: [], ...over
})
const okEnv: RestoreEnv = { profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true }

/** index.ts와 같은 배선: 실제 ChatManager·SessionStore 위에 폰 RPC를 얹는다 */
function rig(env: RestoreEnv = okEnv) {
  const store = new SessionStore(join(mkdtempSync(join(tmpdir(), 'ph-')), 'sessions'))
  const events: string[] = []
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm.store = store
  cm.restoreEnv = () => env
  store.onChange = () => void events.push('changed')
  let extra: ChatInfo[] = []
  const b: RemoteBackend = {
    chatList: () => [...cm.list(), ...extra], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: (id) => cm.close(id), chatQueue: () => [], permPending: () => [], permRespond: () => {},
    pastSessions: () => store.list().map((r) => { const o = cm.openChatIdOf(r.id); return summarize(r, !!o, restoreProblem(r, env), o) }),
    pastSessionOpen: (id) => cm.restoreOrchestration(id, { holdWake: true })
  }
  type Row = { id: string; title: string; workerCount: number; restorable: boolean; problem?: string }
  const call = makeCall(b)
  return { store, cm, b, call, events, list: async () => (await call('history.list', [])) as Row[], open: async (id: unknown) => (await call('history.open', [id])) as { chatId: string; alreadyOpen: boolean; warnings: string[] }, fill: (n: number) => (extra = Array.from({ length: n }, (_, i) => ({ id: `x${i}`, status: 'idle' }) as ChatInfo)) }
}

test('목록: 최근 활동 순, 열려 있는 기록은 빠지고 닫으면 다시 나온다', async () => {
  const r = rig()
  assert.deepEqual(await r.list(), [])
  const [a, b, c] = [rec({ title: 'a', updatedAt: 10 }), rec({ title: 'b', updatedAt: 30, workers: [worker(), worker({ closed: true })] }), rec({ title: 'c', updatedAt: 20, pinned: true })]
  for (const x of [a, b, c]) r.store.write(x)
  assert.deepEqual((await r.list()).map((x) => x.title), ['b', 'c', 'a'])
  assert.equal((await r.list())[0].workerCount, 2)
  const o = await r.open(b.id)
  assert.deepEqual((await r.list()).map((x) => x.title), ['c', 'a'])
  r.cm.close(o.chatId)
  assert.ok((await r.list()).some((x) => x.id === b.id))
  r.cm.disposeAll()
})

test('새 기록이 쌓이면 목록에 나오고 바뀜 알림이 간다. 같은 기록을 다시 저장할 때는 알리지 않는다', async () => {
  const r = rig()
  const a = rec()
  r.store.write(a)
  assert.equal(r.events.length, 1)
  assert.deepEqual((await r.list()).map((x) => x.id), [a.id])
  r.store.write({ ...a, lastMessage: '더' })
  assert.equal(r.events.length, 1)
  r.store.patch(a.id, { title: '새 이름' })
  assert.equal(r.events.length, 2)
  r.store.remove(a.id)
  assert.equal(r.events.length, 3)
  r.store.remove(a.id)
  assert.equal(r.events.length, 3, '없는 기록 삭제는 바뀐 것이 없다')
  assert.deepEqual(forwardArgs('history:changed', []), [], '폰에도 전달한다')
  assert.equal(forwardArgs('chat:reveal', ['x']), null, 'PC 창 전용 이벤트는 폰에 가지 않는다')
})

test('id는 UUID 하나만 받는다. 폴더·규칙 같은 다른 인자는 거부하고, 기능이 없는 백엔드도 거부한다', async () => {
  const r = rig()
  const a = rec()
  r.store.write(a)
  for (const bad of ['../x', '', 42, null, { id: a.id }, `${a.id}/..`, [a.id]]) await assert.rejects(r.open(bad))
  await assert.rejects(r.call('history.open', []))
  await assert.rejects(r.call('history.open', [a.id, '/tmp']))
  await assert.rejects(r.call('history.open', [a.id, { permissionMode: 'bypassPermissions' }]))
  await assert.rejects(r.call('history.list', ['/tmp']))
  assert.equal(r.cm.list().length, 0)
  const bare = makeCall({ ...r.b, pastSessions: undefined, pastSessionOpen: undefined })
  await assert.rejects(bare('history.list', []), /not allowed/)
  await assert.rejects(bare('history.open', [a.id]), /not allowed/)
  for (const m of ['history.remove', 'history.patch', 'history.undelete']) await assert.rejects(r.call(m, [a.id]), /unknown method/)
})

test('다시 열기: idle로 열리고, 다시 누르면 같은 대화로, 다른 열린 오케스트레이션은 그대로', async () => {
  const r = rig()
  const a = rec({ workers: [worker()] })
  const b = rec({ title: '다른 것' })
  r.store.write(a)
  r.store.write(b)
  const first = await r.open(b.id)
  const o = await r.open(a.id)
  assert.equal(o.alreadyOpen, false)
  const live = r.cm.list()
  assert.equal(live.length, 3, '먼저 연 것 + 메인 + 작업자')
  assert.ok(live.some((c) => c.id === first.chatId))
  assert.ok(live.every((c) => c.status === 'idle'))
  const again = await r.open(a.id)
  assert.deepEqual([again.alreadyOpen, again.chatId], [true, o.chatId])
  assert.equal(r.cm.list().length, 3)
  r.cm.disposeAll()
})

test('복원 실패: 없는 기록·없는 폴더는 이유를 주고, 전체 경로는 넣지 않는다', async () => {
  const r = rig({ ...okEnv, dirExists: (p) => !p.startsWith('/Users/me') })
  await assert.rejects(r.open(randomUUID()), /찾을 수 없습니다/)
  const a = rec({ cwd: '/Users/me/Secret Folder/paper' })
  r.store.write(a)
  const [row] = await r.list()
  assert.equal(row.restorable, false)
  assert.equal(row.problem, '작업 폴더가 없습니다: paper')
  await assert.rejects(r.open(a.id), (e: Error) => /작업 폴더가 없습니다: paper$/.test(e.message) && !e.message.includes('/Users'))
  // 작업자만 못 여는 경우: 열리고, 안내에도 경로가 없다
  const w = rec({ workers: [worker({ cwd: '/Users/me/gone' })] })
  r.store.write(w)
  const o = await r.open(w.id)
  assert.equal(o.warnings.length, 1)
  assert.ok(!JSON.stringify(o).includes('/Users'))
  assert.equal(hidePaths("ENOENT: no such file, open '/Users/me/a/b.json'"), "ENOENT: no such file, open 'b.json'")
  assert.equal(hidePaths('프로필이 없습니다: claude/work'), '프로필이 없습니다: claude/work')
  r.cm.disposeAll()
})

test('응답에 CLI 세션 id·폴더·권한 모드·규칙이 없다 (프로필은 이름만)', async () => {
  const r = rig()
  const a = rec({ cwd: '/tmp', workers: [worker()] })
  r.store.write(a)
  const rows = await r.list()
  assert.deepEqual(Object.keys(rows[0]).sort(), ['agent', 'id', 'lastMessage', 'lastMessageRole', 'profile', 'restorable', 'title', 'updatedAt', 'workerCount'])
  const o = await r.open(a.id)
  assert.deepEqual(Object.keys(o).sort(), ['alreadyOpen', 'chatId', 'warnings'])
  for (const bad of ['cli-main-id', 'cli-worker-id', '/tmp', '비밀 규칙']) assert.ok(!JSON.stringify([rows, o]).includes(bad), bad)
  r.cm.disposeAll()
})

test('열린 세션 상한: 함께 열리는 작업자까지 세고, 이미 열린 기록은 상한과 상관없다', async () => {
  const r = rig()
  const a = rec({ workers: [worker(), worker(), worker({ closed: true })] })
  r.store.write(a)
  r.fill(28)
  await assert.rejects(r.open(a.id), /너무 많아요.*3개/)
  assert.equal(r.cm.list().length, 0)
  r.fill(27)
  const o = await r.open(a.id)
  r.fill(40)
  assert.equal((await r.open(a.id)).chatId, o.chatId)
  r.cm.disposeAll()
})

test('누르는 것만으로 프로세스가 뜨지 않는다: 전달 못 한 작업자 완료가 남아 있어도 첫 메시지까지 기다린다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ph-bin-'))
  const log = join(dir, 'args.log')
  const bin = join(dir, 'claude')
  writeFileSync(bin, `#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n')
process.on('SIGINT', () => process.exit(0))
require('node:readline').createInterface({ input: process.stdin }).on('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'cli-main-id' }))
  console.log(JSON.stringify({ type: 'result', is_error: false, usage: {} }))
})
`)
  chmodSync(bin, 0o755)
  const before = BIN.claude
  process.env.MAERO_CLAUDE_BIN = bin
  const r = rig()
  const a = rec({ workers: [worker({ status: 'running', notifiedAt: null })] })
  r.store.write(a)
  const o = await r.open(a.id)
  assert.equal(r.cm.notifier.pendingCount(o.chatId), 1)
  assert.equal(r.cm.notifier.flush(o.chatId), false)
  r.cm.notifier.tick(true)
  assert.equal(r.cm.get(o.chatId)!.info.status, 'idle')
  assert.ok(!existsSync(log), '프로세스를 띄우지 않았다')
  // 첫 메시지 때 같은 세션으로 이어 가고, 그 턴이 끝나면 밀린 완료가 전달된다
  r.cm.send(o.chatId, '이어서 해 줘')
  const end = Date.now() + 6000
  while (r.cm.notifier.pendingCount(o.chatId) && Date.now() < end) await new Promise((x) => setTimeout(x, 20))
  assert.equal(r.cm.notifier.pendingCount(o.chatId), 0)
  assert.match(readFileSync(log, 'utf8').split('\n')[0], /"--resume","cli-main-id"/)
  r.cm.disposeAll()
  process.env.MAERO_CLAUDE_BIN = before
})

test('onClosed는 닫힌 세션 정보를 함께 준다 (오케스트레이터를 닫으면 작업자 것도)', () => {
  const r = rig()
  const a = rec({ workers: [worker()] })
  r.store.write(a)
  const o = r.cm.restoreOrchestration(a.id)
  assert.ok(o.ok)
  const seen: [string, string | undefined][] = []
  r.cm.onClosed = (id, info) => void (assert.equal(id, info.id), seen.push([info.role ?? '', info.parentId]))
  if (o.ok) r.cm.close(o.main.id)
  assert.deepEqual(seen.map((x) => x[0]), ['orchestrator', 'worker'])
})

test('폰 화면 JS: 목록·다시 열기 RPC와 빈 안내가 있고 문법 오류가 없다', () => {
  const js = String(ASSETS['/app.js'].body)
  assert.doesNotThrow(() => new Function(js))
  for (const s of ["rpc('history.list')", "rpc('history.open', [p.id])", "'history:changed'", '지난 오케스트레이션 ']) assert.ok(js.includes(s), s)
})
