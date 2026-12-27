import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { SessionStore } from '../../src/main/session-store'
import { restoreOnStart, type StartupDeps } from '../../src/main/startup-restore'
import type { RestoreEnv } from '../../src/main/session-restore'
import { ChatManager } from '../../src/main/chat'
import { DEFAULT_RESTORE, normalizeRestore } from '../../src/main/auth-settings'
import type { SessionRecord, SessionWorkerRecord } from '../../src/shared/types'

const okEnv: RestoreEnv = { profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true }
const rec = (over: Partial<SessionRecord> = {}): SessionRecord => ({
  version: 1, kind: 'orchestration', id: randomUUID(), title: '조사', titleAuto: true, createdAt: 1, updatedAt: 1, status: 'done', pinned: false,
  cwd: '/tmp', lastMessage: '끝', lastMessageRole: 'assistant', workerCount: 0,
  main: { agent: 'claude', profile: 'default', sessionId: 'sess-1', injectRules: true }, workers: [], ...over
})

/** 임시 저장소 + 가짜 ChatManager 동작으로 시작 복원을 돌린다 */
function harness(records: SessionRecord[], opts: { open?: string[]; env?: RestoreEnv; failIds?: string[] } = {}) {
  const store = new SessionStore(mkdtempSync(join(tmpdir(), 'sr-')))
  for (const r of records) store.write(r)
  const restored: string[] = []
  let created = 0
  const deps: StartupDeps = {
    records: () => store.list(),
    corrupt: () => store.corrupt(),
    openIds: () => opts.open ?? [],
    restore: (id) => (opts.failIds?.includes(id) ? { ok: false, reason: '실패' } : (restored.push(id), { ok: true, main: {} as never, workers: [], alreadyOpen: false, warnings: [] })),
    createNew: () => void created++,
    env: opts.env ?? okEnv
  }
  return { store, deps, restored, created: () => created }
}

test('시작 복원: 마지막 활동이 가장 최근인 오케스트레이션을 고른다', () => {
  const a = rec({ updatedAt: 10, title: '옛것' })
  const b = rec({ updatedAt: 30, title: '최신' })
  const c = rec({ updatedAt: 20 })
  const h = harness([a, b, c])
  const r = restoreOnStart(DEFAULT_RESTORE, h.deps)
  assert.deepEqual(h.restored, [b.id])
  assert.equal(r.restoredId, b.id)
  assert.match(r.message ?? '', /최신/)
  assert.equal(h.created(), 0)
})

test('시작 복원: 손상 파일·복원 불가 기록은 건너뛰고 다음으로 최근인 것을 연다', () => {
  const good = rec({ updatedAt: 5, title: '정상' })
  const noSession = rec({ updatedAt: 50, main: { agent: 'claude', profile: 'default', injectRules: true } })
  const h = harness([good, noSession])
  writeFileSync(join(h.store.dir, `${randomUUID()}.json`), '{깨짐')
  const r = restoreOnStart(DEFAULT_RESTORE, h.deps)
  assert.deepEqual(h.restored, [good.id])
  assert.match(r.message ?? '', /손상된 세션 파일 1개/)
  assert.match(r.message ?? '', /건너뜀/)
})

test('시작 복원: 세션 파일이 없는 Claude 세션 id는 건너뛴다', () => {
  const r1 = rec({ updatedAt: 9 })
  const env: RestoreEnv = { ...okEnv, fileExists: () => false }
  const h = harness([r1], { env })
  const r = restoreOnStart(DEFAULT_RESTORE, h.deps)
  assert.deepEqual(h.restored, [])
  assert.equal(h.created(), 1)
  assert.match(r.message ?? '', /새로 시작/)
  assert.match(r.message ?? '', /삭제/)
})

test('시작 복원: 복원 대상이 없으면(첫 실행) 새 오케스트레이션을 만들고 안내는 없다', () => {
  const h = harness([])
  const r = restoreOnStart(DEFAULT_RESTORE, h.deps)
  assert.equal(h.created(), 1)
  assert.equal(r.created, true)
  assert.equal(r.message, undefined)
})

test('시작 복원: restoreLastOrchestration=false면 아무것도 하지 않는다 (새로 만들지도 않는다)', () => {
  const h = harness([rec()])
  const r = restoreOnStart({ ...DEFAULT_RESTORE, restoreLastOrchestration: false }, h.deps)
  assert.deepEqual(h.restored, [])
  assert.equal(h.created(), 0)
  assert.equal(r.created, false)
})

test('시작 복원: 표식 복원이 이미 연 오케스트레이션이 있으면 또 열지 않는다 (중복 방지)', () => {
  const a = rec({ updatedAt: 10 })
  const b = rec({ updatedAt: 20 })
  const h = harness([a, b], { open: [a.id] })
  restoreOnStart(DEFAULT_RESTORE, h.deps)
  assert.deepEqual(h.restored, [])
  assert.equal(h.created(), 0)
})

test('시작 복원: 복원 호출이 실패하면 다음 후보로 넘어간다', () => {
  const a = rec({ updatedAt: 10 })
  const b = rec({ updatedAt: 20 })
  const h = harness([a, b], { failIds: [b.id] })
  restoreOnStart(DEFAULT_RESTORE, h.deps)
  assert.deepEqual(h.restored, [a.id])
})

test('옵션: 기본값은 둘 다 true, 데스크톱 병합 경로가 알려진 불리언만 받고 깨진 값은 기본으로', () => {
  assert.equal(DEFAULT_RESTORE.restoreLastOrchestration, true)
  assert.equal(DEFAULT_RESTORE.restoreWorkers, true)
  assert.equal(normalizeRestore({ restoreLastOrchestration: 'no' }).restoreLastOrchestration, true)
  const m = normalizeRestore({ restoreLastOrchestration: false, restoreWorkers: 1, evil: true }, DEFAULT_RESTORE)
  assert.equal(m.restoreLastOrchestration, false)
  assert.equal(m.restoreWorkers, true)
  assert.ok(!('evil' in m))
})

test('옵션은 데스크톱 렌더러만 바꾼다: 폰 백엔드 메서드에 설정 변경이 없고 settings:set은 fromMain에서만 restore를 병합', () => {
  const svc = readFileSync(join(process.cwd(), 'src/main/remote/service.ts'), 'utf8')
  assert.ok(!/settings\.(set|update)|restoreLastOrchestration|restoreWorkers/.test(svc))
  const idx = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  const guard = idx.indexOf('if (fromMain(e)) {', idx.indexOf("ipcMain.handle('settings:set'"))
  assert.ok(guard > 0 && idx.indexOf('normalizeRestore(patch.restore, st.settings.restore', guard) > guard)
  const bridge = readFileSync(join(process.cwd(), 'src/mcp/bridge-server.ts'), 'utf8')
  assert.ok(!/restoreLastOrchestration|restoreWorkers/.test(bridge))
})

test('ChatManager: 복원된 오케스트레이션이 chat.list(폰 목록 경로)에 idle로 나오고, 실행 중이던 작업자는 interrupted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sr-cm-'))
  const store = new SessionStore(join(dir, 'sessions'))
  const w = (over: Partial<SessionWorkerRecord>): SessionWorkerRecord => ({ ids: [randomUUID()], title: 'w', agent: 'claude', profile: 'default', cwd: dir, sessionId: 'ws', status: 'done', lastMessage: '보고', ...over })
  const r = rec({ cwd: dir, workers: [w({ title: '진행중', status: 'running' }), w({ title: '닫힘', closed: true })], workerCount: 2 })
  store.write(r)
  const mk = () => {
    const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
    cm.store = store
    return cm
  }
  const cm = mk()
  const res = cm.restoreOrchestration(r.id, { workers: true })
  assert.ok(res.ok)
  const list = cm.list()
  assert.equal(list.find((c) => c.role === 'orchestrator')?.status, 'idle')
  assert.equal(list.find((c) => c.role === 'orchestrator')?.sessionId, 'sess-1')
  assert.equal(list.filter((c) => c.role === 'worker').length, 1)
  assert.equal(cm.closedWorkers(res.ok ? res.main.id : '').length, 1)
  assert.deepEqual(cm.openRecordIds(), [r.id])
  // 같은 기록을 또 복원해도 한 번만 열린다
  const again = cm.restoreOrchestration(r.id)
  assert.ok(again.ok && again.alreadyOpen)
  assert.equal(cm.list().filter((c) => c.role === 'orchestrator').length, 1)
  assert.ok(!readdirSync(store.dir).some((f) => f.endsWith('.tmp')))
  cm.disposeAll()

  // restoreWorkers=false: 작업자 탭 없이 닫힌 노드로만 남는다
  const cm2 = mk()
  const res2 = cm2.restoreOrchestration(r.id, { workers: false })
  assert.ok(res2.ok)
  assert.equal(cm2.list().filter((c) => c.role === 'worker').length, 0)
  assert.equal(cm2.closedWorkers(res2.ok ? res2.main.id : '').length, 2)
  cm2.disposeAll()
})
