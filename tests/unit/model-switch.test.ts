import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentModels, parseModelSpec, specLabel, upgradeDefaultModel } from '../../src/shared/models'
import { ChatManager } from '../../src/main/chat'
import { SessionStore } from '../../src/main/session-store'
import { makeCall } from '../../src/main/remote/service'
import type { RemoteBackend } from '../../src/main/remote/service'
import type { ChatEvent, ChatInfo } from '../../src/shared/types'

test('parseModelSpec: 목록 값만 통과, 빈 값은 기본, 목록 밖·플래그 모양은 거부', () => {
  assert.deepEqual(parseModelSpec('claude', 'claude-opus-5-6', 'high'), { model: 'claude-opus-5-6', effort: 'high' })
  assert.deepEqual(parseModelSpec('claude', 'claude-opus-5-5', ''), { model: 'claude-opus-5-5' }) // 이전 버전 id도 저장값으로는 읽힌다
  assert.equal(parseModelSpec('claude', 'claude-opus-5-7', ''), null) // 없는 id
  assert.deepEqual(parseModelSpec('claude', 'opus', ''), { model: 'opus' }) // 저장된 옛 별칭도 읽힌다
  assert.deepEqual(parseModelSpec('claude', '', ''), {})
  assert.deepEqual(parseModelSpec('claude', undefined, undefined), {})
  assert.equal(parseModelSpec('claude', '--dangerously-skip-permissions', ''), null)
  assert.equal(parseModelSpec('claude', 'gpt-6-luna', ''), null)
  assert.equal(parseModelSpec('claude', 'opus', 'ultra'), null)
  assert.equal(parseModelSpec('gemini', 'auto', 'high'), null) // gemini는 effort 없음
  assert.equal(parseModelSpec('codex', 5, ''), null)
  assert.equal(specLabel('claude', { model: 'claude-opus-5-6', effort: 'high' }), 'Opus 5.6 · high')
  assert.equal(specLabel('claude', { model: 'claude-haiku-5-5' }), 'Haiku 5.5')
  assert.equal(specLabel('claude', { model: 'claude-opus-5-5' }), 'Opus 5.5')
  assert.equal(specLabel('claude', { model: 'claude-haiku-4-5-20251001' }), 'Haiku 4.5')
  assert.equal(specLabel('claude', { model: 'opus' }), 'Opus (별칭)')
  assert.equal(specLabel('claude', {}), '기본')
  assert.equal(specLabel('claude', {}, 'sonnet'), '기본 (Sonnet (별칭))')
  assert.equal(specLabel('codex', {}, 'gpt-6-astra'), '기본 (gpt-6-astra)')
  assert.deepEqual(agentModels().claude.models.map((o) => [o.value, o.label]), [
    ['claude-opus-5-6', 'Opus 5.6'], ['claude-sonnet-5-6', 'Sonnet 5.6'], ['claude-fable-5-2', 'Fable 5.2'], ['claude-haiku-5-5', 'Haiku 5.5']
  ])
  assert.equal(agentModels().claude.defaultModel, 'claude-opus-5-6')
  // 예전 기본값으로 저장된 세션만 지금 기본값으로 올리고, 직접 고른 값·빈 값은 그대로
  assert.equal(upgradeDefaultModel('claude', 'claude-opus-5-5'), 'claude-opus-5-6')
  assert.equal(upgradeDefaultModel('claude', 'claude-sonnet-5-6'), 'claude-sonnet-5-6')
  assert.equal(upgradeDefaultModel('claude', 'opus'), 'opus')
  assert.equal(upgradeDefaultModel('claude', undefined), undefined)
  assert.equal(upgradeDefaultModel('codex', 'gpt-6-luna'), 'gpt-6-luna')
  for (const a of ['codex', 'gemini'] as const) assert.equal(agentModels()[a].models[0].value, '')
})

// 가짜 claude: 띄울 때마다 인자를 기록하고 stream-json 한 턴을 처리한다
const FAKE = `#!/usr/bin/env node
const fs = require('node:fs')
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(process.argv.slice(2)) + '\\n')
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGTERM', () => process.exit(0))
let n = 0
rl.on('line', (l) => {
  n++
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-1' }))
  console.log(JSON.stringify({ type: 'assistant', message: { id: 'm' + n, content: [{ type: 'text', text: 'ok' + n }] } }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', session_id: 'sess-1', is_error: false, usage: {} })), 150)
})
`
const FAKE_CODEX = `#!/usr/bin/env node
if (process.argv[2] === 'sandbox') process.exit(1) // 권한 프로필 확인 호출: 지원하지 않는 옛 Codex처럼 답한다
require('node:fs').appendFileSync(process.env.FAKE_LOG, JSON.stringify(process.argv.slice(2)) + '\\n')
console.log(JSON.stringify({ type: 'thread.started', thread_id: 'th-1' }))
console.log(JSON.stringify({ type: 'turn.completed', usage: {} }))
`

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, ms = 6000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과')
    await wait(20)
  }
}
const fakeBin = (name: string, src: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-model-'))
  const bin = join(dir, name)
  writeFileSync(bin, src)
  chmodSync(bin, 0o755)
  return { dir, bin, log: join(dir, 'log.jsonl') }
}
const launches = (log: string): string[][] => readFileSync(log, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l))

test('Claude: 모델을 바꾸면 다음 턴에 같은 세션 id로 --resume --model --effort 재시작, 시스템 줄 하나', async () => {
  const f = fakeBin('claude', FAKE)
  process.env.MAERO_CLAUDE_BIN = f.bin
  process.env.FAKE_LOG = f.log
  const events: ChatEvent[] = []
  const infos: ChatInfo[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: (i) => infos.push(i), queue: () => {} })
  const id = cm.open({ agent: 'claude', profile: 'default', cwd: f.dir, injectRules: false }).id
  const done = () => events.filter((e) => e.type === 'turn-done').length

  cm.send(id, 'one')
  await until(() => done() === 1)
  // 새 세션의 기본은 Opus 5.6: 선택창 값과 실제 --model이 같다
  assert.equal(cm.list()[0].model, 'claude-opus-5-6')
  assert.equal(launches(f.log)[0][launches(f.log)[0].indexOf('--model') + 1], 'claude-opus-5-6')

  // 진행 중이 아닐 때 변경: 정보에 바로 반영, 프로세스는 다음 send에서 다시 뜬다
  const r = cm.setModel(id, 'claude-sonnet-5-6', 'high')
  assert.ok(r.ok && !r.pending)
  assert.equal(cm.list()[0].model, 'claude-sonnet-5-6')
  assert.equal(launches(f.log).length, 1)
  cm.send(id, 'two')
  await until(() => done() === 2)
  const second = launches(f.log)[1]
  assert.equal(second[second.indexOf('--resume') + 1], 'sess-1')
  assert.equal(second[second.indexOf('--model') + 1], 'claude-sonnet-5-6')
  assert.equal(second[second.indexOf('--effort') + 1], 'high')
  assert.ok(!events.some((e) => e.type === 'error'), JSON.stringify(events.filter((e) => e.type === 'error')))
  assert.deepEqual(events.filter((e) => e.type === 'notice').map((e) => (e as { text: string }).text), ['모델 변경: Opus 5.6 → Sonnet 5.6 · high'])

  // 같은 값이면 아무 일도 없고, 프로세스도 다시 뜨지 않는다
  cm.setModel(id, 'claude-sonnet-5-6', 'high')
  cm.send(id, 'three')
  await until(() => done() === 3)
  assert.equal(launches(f.log).length, 2)

  // 기본으로 되돌리면 플래그가 빠진 채 다시 뜬다
  cm.setModel(id, '', '')
  cm.send(id, 'four')
  await until(() => done() === 4)
  assert.ok(!launches(f.log)[2].includes('--model') && !launches(f.log)[2].includes('--effort'))

  // 거부 경로
  assert.equal(cm.setModel(id, 'gpt-6-luna', '').ok, false)
  assert.equal(cm.setModel('nope', 'claude-opus-5-6', '').ok, false)
  cm.disposeAll()
})

test('Claude: 턴 진행 중 변경은 pending이고 시스템 줄에 다음 턴부터라고 남는다', async () => {
  const f = fakeBin('claude', FAKE)
  process.env.MAERO_CLAUDE_BIN = f.bin
  process.env.FAKE_LOG = f.log
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const id = cm.open({ agent: 'claude', profile: 'default', cwd: f.dir, injectRules: false }).id
  cm.send(id, 'one')
  const r = cm.setModel(id, 'claude-sonnet-5-6', '')
  assert.ok(r.ok && r.pending)
  await until(() => events.some((e) => e.type === 'turn-done'))
  assert.equal(launches(f.log).length, 1) // 실행 중인 턴의 프로세스는 건드리지 않았다
  assert.ok(events.some((e) => e.type === 'notice' && e.text.endsWith('(다음 턴부터)')))
  cm.send(id, 'two')
  await until(() => events.filter((e) => e.type === 'turn-done').length === 2)
  assert.equal(launches(f.log)[1][launches(f.log)[1].indexOf('--model') + 1], 'claude-sonnet-5-6')
  cm.disposeAll()
})

test('Codex: 턴마다 -m 과 model_reasoning_effort를 넘기고 resume에서도 유지', async () => {
  const f = fakeBin('codex', FAKE_CODEX)
  process.env.MAERO_CODEX_BIN = f.bin
  process.env.FAKE_LOG = f.log
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const id = cm.open({ agent: 'codex', profile: 'default', cwd: f.dir, injectRules: false }).id
  cm.send(id, 'one')
  await until(() => events.some((e) => e.type === 'turn-done'))
  cm.setModel(id, 'gpt-6.2-sol', 'xhigh')
  cm.send(id, 'two')
  await until(() => events.filter((e) => e.type === 'turn-done').length === 2)
  const [a, b] = launches(f.log)
  assert.ok(!a.includes('-m'))
  assert.equal(b[0], 'exec')
  assert.equal(b[1], 'resume')
  assert.equal(b[b.indexOf('-m') + 1], 'gpt-6.2-sol')
  assert.ok(b.includes('model_reasoning_effort="xhigh"'))
  cm.disposeAll()
})

test('세션 저장소: 바뀐 모델이 레코드에 저장되고 복원 때 이어지며, 손댄 값은 걸러진다', async () => {
  const f = fakeBin('claude', FAKE)
  process.env.MAERO_CLAUDE_BIN = f.bin
  process.env.FAKE_LOG = f.log
  const store = new SessionStore(join(mkdtempSync(join(tmpdir(), 'ss-')), 'sessions'))
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm.store = store
  const info = cm.open({ agent: 'claude', profile: 'default', cwd: f.dir, injectRules: false, role: 'orchestrator' })
  cm.send(info.id, 'one')
  await until(() => cm.list()[0].sessionId === 'sess-1')
  cm.setModel(info.id, 'claude-sonnet-5-6', 'low')
  const rid = cm.openRecordIds()[0]
  cm.flushAll()
  const rec = store.read(rid)!
  assert.deepEqual([rec.main.model, rec.main.effort], ['claude-sonnet-5-6', 'low'])
  cm.disposeAll()

  // 파일을 손으로 고쳐 목록 밖 값을 넣어도 읽을 때 걸러진다
  const file = join(store.dir, `${rid}.json`)
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  raw.main.model = '--bad'
  writeFileSync(file, JSON.stringify(raw))
  assert.equal(store.read(rid)!.main.model, undefined)
  raw.main.model = 'sonnet' // 옛 별칭도 복원된다
  writeFileSync(file, JSON.stringify(raw))

  const cm2 = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm2.store = store
  cm2.restoreEnv = () => ({ profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true })
  const r = cm2.restoreOrchestration(rid)
  assert.ok(r.ok, JSON.stringify(r))
  if (r.ok) assert.deepEqual([r.main.model, r.main.effort], ['sonnet', 'low'])
  cm2.disposeAll()
})

test('폰 chat.setModel: 인자 3개·목록 값만, 결과에서 로컬 정보 제거', async () => {
  const info = { id: 'c1', agent: 'claude', profile: 'p', cwd: '/x', title: 't', role: 'chat', status: 'idle', rulesInjected: 'r', commandLine: 'cmd', sessionId: 'S' } as ChatInfo
  const seen: unknown[][] = []
  const b = { chatSetModel: (id: string, m: string, e: string) => (seen.push([id, m, e]), parseModelSpec('claude', m, e) ? { ok: true, info: { ...info, model: m }, pending: false } : { ok: false, reason: '목록 밖' }) } as unknown as RemoteBackend
  const call = makeCall(b)
  const r = (await call('chat.setModel', ['c1', 'opus', 'high'])) as { info: ChatInfo; pending: boolean }
  assert.equal(r.info.model, 'opus')
  assert.equal(r.info.cwd, '')
  assert.equal(r.info.sessionId, undefined)
  await assert.rejects(call('chat.setModel', ['c1', '--x', '']), /목록 밖/)
  await assert.rejects(call('chat.setModel', ['c1', 'opus']), /bad argument/)
  await assert.rejects(call('chat.setModel', ['c1', 5, '']), /bad argument/)
  await assert.rejects(makeCall({} as RemoteBackend)('chat.setModel', ['c1', '', '']), /not allowed/)
  assert.deepEqual(await call('models.list', []), agentModels())
})

test('복원된 세션: 모델이 비어 있으면 --model 없이 CLI 기본값을 유지하고, 화면용 cliModel을 채운다', async () => {
  const f = fakeBin('claude', FAKE)
  process.env.MAERO_CLAUDE_BIN = f.bin
  process.env.FAKE_LOG = f.log
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const info = cm.open({ agent: 'claude', profile: 'default', cwd: f.dir, injectRules: false, resumeSessionId: 'old-1' })
  assert.equal(info.model, undefined)
  cm.send(info.id, 'one')
  await until(() => events.some((e) => e.type === 'turn-done'))
  assert.ok(!launches(f.log)[0].includes('--model'))
  cm.disposeAll()
})

test('복원된 세션: 예전 기본값(Opus 5.5)은 새 기본(Opus 5.6)으로, 직접 고른 이전 버전은 그대로 이어진다', async () => {
  const f = fakeBin('claude', FAKE)
  process.env.MAERO_CLAUDE_BIN = f.bin
  process.env.FAKE_LOG = f.log
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const a = cm.open({ agent: 'claude', profile: 'default', cwd: f.dir, injectRules: false, resumeSessionId: 'old-a', model: 'claude-opus-5-5', effort: 'high' })
  const b = cm.open({ agent: 'claude', profile: 'default', cwd: f.dir, injectRules: false, resumeSessionId: 'old-b', model: 'claude-sonnet-5-5' })
  assert.deepEqual([a.model, a.effort], ['claude-opus-5-6', 'high'])
  assert.equal(b.model, 'claude-sonnet-5-5')
  cm.send(a.id, 'one')
  await until(() => events.some((e) => e.type === 'turn-done'))
  assert.equal(launches(f.log)[0][launches(f.log)[0].indexOf('--model') + 1], 'claude-opus-5-6')
  cm.disposeAll()
})
