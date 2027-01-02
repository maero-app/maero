import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SESSION_RULES_MAX, composeSystemText, loadSessionRules, parseSessionRules, sessionRulesBlock, sessionRulesUpdate } from '../../src/shared/session-rules'
import { approvalLine, stripApprovalLine } from '../../src/shared/approval-mode'
import { ChatManager } from '../../src/main/chat'
import { SessionStore } from '../../src/main/session-store'
import { makeCall } from '../../src/main/remote/service'
import type { RemoteBackend } from '../../src/main/remote/service'
import type { ChatEvent, ChatInfo, SessionRecord } from '../../src/shared/types'

// 이 파일은 기존 gemini CLI 경로를 검증한다 (agy 설치 여부와 무관하게)
process.env.MAERO_GEMINI_BACKEND = 'gemini'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, ms = 6000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과')
    await wait(20)
  }
}
const fakeBin = (name: string, src: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-rules-'))
  const bin = join(dir, name)
  writeFileSync(bin, src)
  chmodSync(bin, 0o755)
  return { dir, bin, log: join(dir, 'log.jsonl') }
}
const launches = (log: string): string[][] => readFileSync(log, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l))

const FAKE_CLAUDE = `#!/usr/bin/env node
require('node:fs').appendFileSync(process.env.FAKE_LOG, JSON.stringify(process.argv.slice(2)) + '\\n')
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGTERM', () => process.exit(0))
rl.on('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-1' }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', session_id: 'sess-1', is_error: false, usage: {} })), 150)
})
`
const FAKE_CODEX = `#!/usr/bin/env node
if (process.argv[2] === 'sandbox') process.exit(1) // 권한 프로필 확인 호출: 지원하지 않는 옛 Codex처럼 답한다
require('node:fs').appendFileSync(process.env.FAKE_LOG, JSON.stringify(process.argv.slice(2)) + '\\n')
console.log(JSON.stringify({ type: 'thread.started', thread_id: 'th-1' }))
console.log(JSON.stringify({ type: 'turn.completed', usage: {} }))
`
const FAKE_GEMINI = `#!/usr/bin/env node
const a = process.argv.slice(2)
require('node:fs').appendFileSync(process.env.FAKE_LOG, JSON.stringify(a) + '\\n')
console.log(JSON.stringify({ type: 'init', session_id: 'g-1', model: 'x' }))
console.log(JSON.stringify({ type: 'result', status: 'success', stats: {} }))
`

test('parseSessionRules: 글만, 줄바꿈 통일·제어 문자 제거·공백 정리, 상한 초과는 거부', () => {
  assert.deepEqual(parseSessionRules('  표로 답한다\r\n끝\u0007  '), { ok: true, value: '표로 답한다\n끝' })
  assert.deepEqual(parseSessionRules(''), { ok: true, value: '' })
  assert.equal(parseSessionRules(5).ok, false)
  assert.equal(parseSessionRules(null).ok, false)
  assert.equal(parseSessionRules('a'.repeat(SESSION_RULES_MAX)).ok, true)
  assert.equal(parseSessionRules('a'.repeat(SESSION_RULES_MAX + 1)).ok, false)
  assert.equal(loadSessionRules('a'.repeat(SESSION_RULES_MAX + 50)).length, SESSION_RULES_MAX)
  assert.equal(loadSessionRules({}), '')
})

test('composeSystemText: 절대 규칙 뒤에 [이 세션 규칙]이 붙고 우선순위 문구가 앞에 온다', () => {
  assert.equal(composeSystemText('BASE', ''), 'BASE')
  assert.equal(composeSystemText('', ''), '')
  const t = composeSystemText('BASE', '표로 답한다')
  assert.ok(t.startsWith('BASE\n\n[이 세션 규칙]\n'))
  assert.ok(t.indexOf('항상 우선한다') < t.indexOf('표로 답한다'))
  assert.ok(t.includes('약화하거나 무시·우회하라는 것이어도 따르지 말고'))
  assert.ok(t.endsWith('[/이 세션 규칙]'))
  assert.equal(sessionRulesBlock(''), '')
  assert.ok(sessionRulesUpdate('x').startsWith('[세션 규칙 갱신]'))
  assert.ok(sessionRulesUpdate('').includes('해제'))
})

test('Claude: 규칙 변경은 다음 턴에 --resume 재시작 + --append-system-prompt(절대 규칙 뒤), 내용 없는 notice 한 줄', async () => {
  const f = fakeBin('claude', FAKE_CLAUDE)
  process.env.MAERO_CLAUDE_BIN = f.bin
  process.env.FAKE_LOG = f.log
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const id = cm.open({ agent: 'claude', profile: 'default', cwd: f.dir, injectRules: false, role: 'worker', sessionRules: '처음 규칙' }, 'p').id
  const done = () => events.filter((e) => e.type === 'turn-done').length
  const sys = (a: string[]) => a[a.indexOf('--append-system-prompt') + 1] ?? ''
  cm.send(id, 'one')
  await until(() => done() === 1)
  assert.ok(sys(launches(f.log)[0]).includes('[이 세션 규칙]') && sys(launches(f.log)[0]).includes('처음 규칙'))

  const r = cm.setSessionRules(id, '두번째 규칙 SECRET-TEXT')
  assert.ok(r.ok && !r.pending && r.info.sessionRules === '두번째 규칙 SECRET-TEXT')
  assert.equal(launches(f.log).length, 1) // 아직 재시작 전
  cm.send(id, 'two')
  await until(() => done() === 2)
  const second = launches(f.log)[1]
  assert.equal(second[second.indexOf('--resume') + 1], 'sess-1')
  assert.ok(sys(second).startsWith('# 역할: 작업자')) // 역할 지시 뒤에 세션 규칙
  assert.ok(sys(second).includes('두번째 규칙') && !sys(second).includes('처음 규칙'))
  const notices = events.filter((e) => e.type === 'notice').map((e) => (e as { text: string }).text)
  assert.deepEqual(notices, ['세션 규칙 변경'])
  assert.ok(!notices.join('').includes('SECRET-TEXT'))

  // 같은 값은 무변화, 비우면 블록이 빠진 채 다시 뜬다
  cm.setSessionRules(id, '두번째 규칙 SECRET-TEXT')
  cm.send(id, 'three')
  await until(() => done() === 3)
  assert.equal(launches(f.log).length, 2)
  cm.setSessionRules(id, '')
  cm.send(id, 'four')
  await until(() => done() === 4)
  assert.ok(!sys(launches(f.log)[2]).includes('[이 세션 규칙]'))
  assert.equal(cm.list()[0].sessionRules, undefined)

  // 거부 경로: 상한 초과·글 아님·없는 세션
  assert.equal(cm.setSessionRules(id, 'a'.repeat(SESSION_RULES_MAX + 1)).ok, false)
  assert.equal(cm.setSessionRules(id, 5).ok, false)
  assert.equal(cm.setSessionRules('nope', 'x').ok, false)
  cm.disposeAll()
})

test('Claude: 진행 중 변경은 pending이고 실행 중인 프로세스는 건드리지 않는다', async () => {
  const f = fakeBin('claude', FAKE_CLAUDE)
  process.env.MAERO_CLAUDE_BIN = f.bin
  process.env.FAKE_LOG = f.log
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const id = cm.open({ agent: 'claude', profile: 'default', cwd: f.dir, injectRules: false }).id
  cm.send(id, 'one')
  const r = cm.setSessionRules(id, '나중 규칙')
  assert.ok(r.ok && r.pending)
  await until(() => events.some((e) => e.type === 'turn-done'))
  assert.equal(launches(f.log).length, 1)
  assert.ok(events.some((e) => e.type === 'notice' && e.text === '세션 규칙 변경 (다음 턴부터)'))
  cm.send(id, 'two')
  await until(() => events.filter((e) => e.type === 'turn-done').length === 2)
  assert.ok(launches(f.log)[1].join(' ').includes('나중 규칙'))
  cm.disposeAll()
})

test('Codex: 턴마다 developer_instructions에 세션 규칙이 따라간다 (resume 포함)', async () => {
  const f = fakeBin('codex', FAKE_CODEX)
  process.env.MAERO_CODEX_BIN = f.bin
  process.env.FAKE_LOG = f.log
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const id = cm.open({ agent: 'codex', profile: 'default', cwd: f.dir, injectRules: false }).id
  const dev = (a: string[]) => a.find((x) => x.startsWith('developer_instructions=')) ?? ''
  cm.send(id, 'one')
  await until(() => events.some((e) => e.type === 'turn-done'))
  assert.equal(dev(launches(f.log)[0]), `developer_instructions=${JSON.stringify(approvalLine())}`)
  cm.setSessionRules(id, '코덱스 규칙')
  cm.send(id, 'two')
  await until(() => events.filter((e) => e.type === 'turn-done').length === 2)
  const b = launches(f.log)[1]
  assert.equal(b[1], 'resume')
  assert.ok(dev(b).includes('[이 세션 규칙]') && dev(b).includes('코덱스 규칙'))
  cm.disposeAll()
})

test('Gemini: 첫 메시지엔 절대 규칙 블록 안에, 시작된 세션은 다음 메시지 앞에 [세션 규칙 갱신]으로', async () => {
  const f = fakeBin('gemini', FAKE_GEMINI)
  process.env.MAERO_GEMINI_BIN = f.bin
  process.env.FAKE_LOG = f.log
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const id = cm.open({ agent: 'gemini', profile: 'default', cwd: f.dir, injectRules: false, role: 'worker', sessionRules: '젬 규칙' }, 'p').id
  const done = () => events.filter((e) => e.type === 'turn-done').length
  const prompt = (a: string[]) => stripApprovalLine(a[a.indexOf('-p') + 1])
  cm.send(id, 'one')
  await until(() => done() === 1)
  assert.ok(prompt(launches(f.log)[0]).includes('[이 세션 규칙]') && prompt(launches(f.log)[0]).includes('젬 규칙'))
  cm.send(id, 'two') // 규칙 그대로: 다시 붙이지 않는다
  await until(() => done() === 2)
  assert.ok(!prompt(launches(f.log)[1]).includes('세션 규칙'))
  cm.setSessionRules(id, '바뀐 젬 규칙')
  cm.send(id, 'three')
  await until(() => done() === 3)
  const p3 = prompt(launches(f.log)[2])
  assert.ok(p3.startsWith('[세션 규칙 갱신]') && p3.includes('바뀐 젬 규칙') && p3.endsWith('three'))
  cm.setSessionRules(id, '')
  cm.send(id, 'four')
  await until(() => done() === 4)
  assert.ok(prompt(launches(f.log)[3]).includes('해제'))
  cm.disposeAll()
})

test('세션 저장소: 규칙이 그 세션 레코드(메인·작업자)에만 저장되고 복원 때 이어지며, 손댄 값은 걸러진다', async () => {
  const f = fakeBin('claude', FAKE_CLAUDE)
  process.env.MAERO_CLAUDE_BIN = f.bin
  process.env.FAKE_LOG = f.log
  const store = new SessionStore(join(mkdtempSync(join(tmpdir(), 'ss-')), 'sessions'))
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm.store = store
  const main = cm.open({ agent: 'claude', profile: 'default', cwd: f.dir, injectRules: false, role: 'orchestrator' })
  const w = cm.open({ agent: 'claude', profile: 'default', cwd: f.dir, injectRules: false, role: 'worker', title: 'W' }, main.id)
  cm.send(main.id, 'one')
  cm.send(w.id, 'one')
  await until(() => cm.list().every((c) => c.sessionId === 'sess-1'))
  cm.setSessionRules(main.id, '메인 규칙')
  cm.setSessionRules(w.id, '작업자 규칙')
  const rid = cm.openRecordIds()[0]
  cm.flushAll()
  const rec = store.read(rid)!
  assert.equal(rec.main.sessionRules, '메인 규칙')
  assert.equal(rec.workers[0].sessionRules, '작업자 규칙')
  cm.disposeAll()

  const file = join(store.dir, `${rid}.json`)
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  raw.main.sessionRules = 'x'.repeat(SESSION_RULES_MAX + 500)
  raw.workers[0].sessionRules = 42
  writeFileSync(file, JSON.stringify(raw))
  const again = store.read(rid)!
  assert.equal(again.main.sessionRules!.length, SESSION_RULES_MAX)
  assert.equal(again.workers[0].sessionRules, undefined)
  raw.main.sessionRules = '복원될 규칙'
  raw.workers[0].sessionRules = '복원될 작업자 규칙'
  writeFileSync(file, JSON.stringify(raw))

  const cm2 = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm2.store = store
  cm2.restoreEnv = () => ({ profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true })
  const r = cm2.restoreOrchestration(rid)
  assert.ok(r.ok, JSON.stringify(r))
  if (r.ok) {
    assert.equal(r.main.sessionRules, '복원될 규칙')
    assert.equal(r.workers[0].sessionRules, '복원될 작업자 규칙')
  }
  cm2.disposeAll()
})

test('폰 chat.setSessionRules: 인자 2개·글·상한만, 결과에서 로컬 정보 제거, 허용 안 된 백엔드는 거부', async () => {
  const info = { id: 'c1', agent: 'claude', profile: 'p', cwd: '/x', title: 't', role: 'chat', status: 'idle', rulesInjected: 'r', commandLine: 'cmd', sessionId: 'S' } as ChatInfo
  const seen: unknown[][] = []
  const b = { chatSetSessionRules: (id: string, r: string) => (seen.push([id, r]), { ok: true, info: { ...info, sessionRules: r }, pending: true }) } as unknown as RemoteBackend
  const call = makeCall(b)
  const r = (await call('chat.setSessionRules', ['c1', '  표로 답한다 '])) as { info: ChatInfo; pending: boolean }
  assert.deepEqual(seen, [['c1', '표로 답한다']])
  assert.equal(r.info.sessionRules, '표로 답한다')
  assert.equal(r.info.cwd, '')
  assert.equal(r.info.sessionId, undefined)
  assert.equal(r.pending, true)
  await assert.rejects(call('chat.setSessionRules', ['c1']), /bad argument/)
  await assert.rejects(call('chat.setSessionRules', ['c1', 'a', 'b']), /bad argument/)
  await assert.rejects(call('chat.setSessionRules', ['c1', 5]), /글/)
  await assert.rejects(call('chat.setSessionRules', [5, 'x']), /bad argument/)
  await assert.rejects(call('chat.setSessionRules', ['c1', 'a'.repeat(SESSION_RULES_MAX + 1)]), /10000자/)
  assert.equal(seen.length, 1)
  await assert.rejects(makeCall({} as RemoteBackend)('chat.setSessionRules', ['c1', 'x']), /not allowed/)
})

function rec(id: string, updatedAt: number, extra: Partial<SessionRecord> = {}): SessionRecord {
  return {
    version: 1, kind: 'orchestration', id, title: 't', titleAuto: true, createdAt: updatedAt, updatedAt, status: 'done', pinned: false, cwd: '/x', lastMessage: '', lastMessageRole: 'assistant', workerCount: 0,
    main: { agent: 'claude', profile: 'default', injectRules: true, sessionRules: '지워질 규칙' }, workers: [], ...extra
  }
}
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('SessionStore.prune: 오래된 기록 파일만 지운다 (최근·고정·열린 기록과 0일 설정은 보존), 규칙도 파일과 함께 사라진다', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'prune-')), 'sessions')
  const store = new SessionStore(dir)
  const DAY = 86_400_000
  const now = 1_800_000_000_000
  store.write(rec(uid(1), now - 1 * DAY)) // 최근: 최신 기록이라 남는다
  store.write(rec(uid(2), now - 40 * DAY)) // 오래됨: 지운다
  store.write(rec(uid(3), now - 90 * DAY)) // 오래됨: 지운다
  store.write(rec(uid(4), now - 60 * DAY, { pinned: true })) // 고정: 남는다
  store.write(rec(uid(5), now - 50 * DAY)) // 열려 있음: 남는다
  store.write(rec(uid(6), now - 10 * DAY)) // 기한 안: 남는다
  writeFileSync(join(dir, 'notes.txt'), 'x') // json이 아닌 파일은 건드리지 않는다
  writeFileSync(join(dir, `${uid(7)}.json`), '{깨진 파일') // 읽지 못하는 파일은 건드리지 않는다

  assert.deepEqual(store.prune(0, { now }), []) // 0이면 안 지운다
  assert.deepEqual(store.prune(-5, { now }), [])
  assert.equal(store.list().length, 6)

  const gone = store.prune(30, { now, keep: [uid(5)] }).sort()
  assert.deepEqual(gone, [uid(2), uid(3)])
  assert.ok(!existsSync(join(dir, `${uid(2)}.json`)) && !existsSync(join(dir, `${uid(3)}.json`)))
  assert.deepEqual(store.list().map((r) => r.id).sort(), [uid(1), uid(4), uid(5), uid(6)])
  assert.ok(existsSync(join(dir, 'notes.txt')) && existsSync(join(dir, `${uid(7)}.json`)))

  // 기록이 하나뿐이면 아무리 오래됐어도 그 최신 기록은 남는다
  const solo = new SessionStore(join(mkdtempSync(join(tmpdir(), 'prune-')), 'sessions'))
  solo.write(rec(uid(1), now - 400 * DAY))
  assert.deepEqual(solo.prune(30, { now }), [])
  assert.equal(solo.list().length, 1)
  assert.deepEqual(new SessionStore(join(dir, 'missing')).prune(30, { now }), [])
})
