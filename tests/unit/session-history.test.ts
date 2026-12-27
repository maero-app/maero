import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { SessionStore, clipMessage, normalizeStatus, summarize } from '../../src/main/session-store'
import { claudeProjectDirName, restoreProblem, type RestoreEnv } from '../../src/main/session-restore'
import { ChatManager } from '../../src/main/chat'
import type { SessionRecord } from '../../src/shared/types'

const rec = (over: Partial<SessionRecord> = {}): SessionRecord => ({
  version: 1, kind: 'orchestration', id: randomUUID(), title: '논문 조사', titleAuto: true, createdAt: 1, updatedAt: 1, status: 'done', pinned: false,
  cwd: '/tmp', lastMessage: '끝', lastMessageRole: 'assistant', workerCount: 0,
  main: { agent: 'claude', profile: 'default', sessionId: 'sess-1', injectRules: true }, workers: [], ...over
})

test('SessionStore: 저장·목록 정렬·원자적 쓰기·0600', () => {
  const store = new SessionStore(join(mkdtempSync(join(tmpdir(), 'ss-')), 'sessions'))
  const a = rec({ updatedAt: 10 })
  const b = rec({ updatedAt: 20 })
  store.write(a)
  store.write(b)
  assert.deepEqual(store.list().map((r) => r.id), [b.id, a.id])
  assert.equal(statSync(join(store.dir, `${a.id}.json`)).mode & 0o777, 0o600)
  assert.ok(!readdirSync(store.dir).some((f) => f.endsWith('.tmp')))
  store.remove(a.id)
  assert.equal(store.read(a.id), null)
})

test('SessionStore: 깨진 파일·다른 버전·잘못된 이름은 건너뛰고 경로 탈출은 거부', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ss-'))
  const store = new SessionStore(dir)
  const ok = rec()
  store.write(ok)
  writeFileSync(join(dir, `${randomUUID()}.json`), '{깨짐')
  const v2 = rec()
  writeFileSync(join(dir, `${v2.id}.json`), JSON.stringify({ ...v2, version: 2 }))
  writeFileSync(join(dir, 'notes.json'), JSON.stringify(rec()))
  assert.deepEqual(store.list().map((r) => r.id), [ok.id])
  assert.equal(store.read('../../etc/passwd'), null)
  assert.throws(() => store.write({ ...ok, id: '../evil' }))
  assert.throws(() => store.remove('../x'))
})

test('SessionStore.patch: 이름 변경은 자동 제목을 끄고 활동 시간은 그대로', () => {
  const store = new SessionStore(mkdtempSync(join(tmpdir(), 'ss-')))
  const r = rec({ updatedAt: 5 })
  store.write(r)
  const p = store.patch(r.id, { title: '  새 이름 ', pinned: true })!
  assert.equal(p.title, '새 이름')
  assert.equal(p.titleAuto, false)
  assert.equal(p.pinned, true)
  assert.equal(p.updatedAt, 5)
})

test('clipMessage: 200자로 자르고 비밀값 모양은 가린다', () => {
  assert.equal(clipMessage('a'.repeat(300)).length, 200)
  const t = clipMessage('키는 sk-abcdefghijklmnopqrstuv 이고 password=hunter2 입니다')
  assert.ok(!t.includes('sk-abcdef') && !t.includes('hunter2'))
})

test('상태: 살아 있지 않은 running은 interrupted로 보인다', () => {
  assert.equal(normalizeStatus('running', false), 'interrupted')
  assert.equal(normalizeStatus('running', true), 'running')
  assert.equal(normalizeStatus('done', false), 'done')
  assert.equal(summarize(rec({ status: 'running' }), false, null).status, 'interrupted')
})

test('restoreProblem: 세션 id·프로필·폴더·세션 파일이 없으면 막는다', () => {
  const env = (o: Partial<RestoreEnv> = {}): RestoreEnv => ({ profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true, ...o })
  assert.equal(restoreProblem(rec(), env()), null)
  assert.match(restoreProblem(rec({ main: { agent: 'claude', profile: 'default', injectRules: true } }), env())!, /첫 응답/)
  assert.match(restoreProblem(rec(), env({ profileExists: () => false }))!, /프로필/)
  assert.match(restoreProblem(rec(), env({ dirExists: (p) => p !== '/tmp' }))!, /작업 폴더/)
  assert.match(restoreProblem(rec(), env({ fileExists: () => false }))!, /세션 파일/)
  // 프로젝트 폴더 자체를 못 찾으면(이름 규칙 차이 가능성) 막지 않는다
  assert.equal(restoreProblem(rec(), env({ fileExists: () => false, dirExists: (p) => !p.includes('projects') })), null)
  assert.equal(claudeProjectDirName('/Users/a b/x.y'), '-Users-a-b-x-y')
})

// 받은 인자를 로그로 남기는 가짜 claude
const FAKE = (log: string) => `#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n')
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGINT', () => process.exit(0))
rl.on('line', (l) => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-' + process.pid }))
  console.log(JSON.stringify({ type: 'assistant', message: { id: 'm' + Date.now(), content: [{ type: 'text', text: '답변입니다' }] } }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, usage: {} })), 100)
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

test('ChatManager: 기록 → 종료 시 interrupted → 클릭 복원은 휴면 → 첫 메시지에 --resume, 옛 worker_id 별칭', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-claude-'))
  const log = join(dir, 'args.log')
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE(log))
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const store = new SessionStore(join(dir, 'sessions'))
  const mk = () => {
    const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
    cm.store = store
    return cm
  }

  // 1회차: 오케스트레이터 + 작업자 1개. 작업자는 계속 실행 중인 채로 앱이 끝난다
  const cm1 = mk()
  const main = cm1.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'orchestrator' })
  assert.deepEqual(store.list(), [], '첫 응답 전에는 저장하지 않는다')
  cm1.send(main.id, '논문 조사해서 정리해줘')
  await until(() => cm1.get(main.id)!.info.status === 'done')
  const worker = cm1.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'worker', title: '문서 정리' }, main.id)
  cm1.send(worker.id, '정리 시작')
  await until(() => store.list().length === 1 && store.list()[0].workers.length === 1)
  cm1.send(main.id, '한 가지 더')
  assert.equal(cm1.get(main.id)!.info.status, 'running')
  cm1.disposeAll() // 실행 중에 종료
  const saved = store.list()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].status, 'interrupted')
  assert.equal(saved[0].title, '논문 조사해서 정리해줘')
  assert.equal(saved[0].workerCount, 1)
  assert.ok(saved[0].main.sessionId)
  assert.ok(!readFileSync(join(store.dir, `${saved[0].id}.json`), 'utf8').includes('rulesInjected'))

  // 2회차(앱 재시작): 자동 재개 없음. 클릭(restoreOrchestration)했을 때만 열린다
  const spawnsBefore = readFileSync(log, 'utf8').trim().split('\n').length
  const cm2 = mk()
  assert.equal(cm2.list().length, 0)
  const r = cm2.restoreOrchestration(saved[0].id)
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.main.status, 'idle')
  assert.equal(r.main.role, 'orchestrator')
  assert.equal(r.main.sessionId, saved[0].main.sessionId)
  assert.equal(r.workers.length, 1)
  assert.equal(r.workers[0].parentId, r.main.id)
  assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, spawnsBefore, '복원만으로는 프로세스를 띄우지 않는다')
  assert.equal(store.read(saved[0].id)!.updatedAt, saved[0].updatedAt, '복원만으로 활동 시간이 바뀌지 않는다')
  assert.equal(cm2.resolveId(worker.id), r.workers[0].id, '옛 worker_id가 새 작업자로 풀린다')
  // 같은 항목을 다시 클릭하면 새로 만들지 않는다
  const again = cm2.restoreOrchestration(saved[0].id)
  assert.ok(again.ok && again.alreadyOpen && again.main.id === r.main.id)
  assert.equal(cm2.list().length, 2)

  // 첫 메시지에서 --resume으로 뜬다
  cm2.send(r.main.id, '아까 하던 일 요약해줘')
  await until(() => cm2.get(r.main.id)!.info.status === 'done')
  const last = JSON.parse(readFileSync(log, 'utf8').trim().split('\n').at(-1)!) as string[]
  assert.equal(last[last.indexOf('--resume') + 1], saved[0].main.sessionId)
  await until(() => store.read(saved[0].id)!.status === 'done')
  cm2.disposeAll()
})

test('ChatManager: 저장소나 작업 폴더가 없으면 복원을 막고 안내한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ss-'))
  const store = new SessionStore(dir)
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm.store = store
  assert.equal(cm.restoreOrchestration(randomUUID()).ok, false)
  const r = rec({ cwd: join(dir, '없는폴더') })
  store.write(r)
  const res = cm.restoreOrchestration(r.id)
  assert.equal(res.ok, false)
  assert.match(!res.ok ? res.reason : '', /작업 폴더/)
  assert.equal(cm.list().length, 0)
  assert.ok(existsSync(dir))
})
