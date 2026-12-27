// 폰에서 오케스트레이션 삭제·되살리기: 휴지통 이동, 실행 중 거부, 늦은 저장으로 되살아나지 않음, RPC 검사와 앱 잠금 (임시 폴더, 가짜 CLI)
import './helpers/tmp-home'
import { setBin } from './helpers/set-bin'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ChatManager } from '../../src/main/chat'
import { LockError, LockGate } from '../../src/main/remote/lock'
import { peerBlock } from '../../src/main/remote/self-peer'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { SessionStore } from '../../src/main/session-store'
import { TranscriptStore } from '../../src/main/transcript-store'
import { wire } from '../../src/shared/i18n/wire'
import type { ChatInfo } from '../../src/shared/types'

// 글에 "오래"가 있으면 끝내지 않는다 (실행 중 상태)
const FAKE = `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGINT', () => process.exit(0))
rl.on('line', (l) => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-' + process.pid }))
  if (l.includes('오래')) return
  console.log(JSON.stringify({ type: 'assistant', message: { id: 'm' + Date.now(), content: [{ type: 'text', text: '답변입니다' }] } }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, usage: {} })), 50)
})
`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, ms = 6000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과')
    await sleep(20)
  }
}
// 확인이 실패해도 가짜 CLI가 남아 시험이 멈추지 않게 끝에 모두 닫는다
const managers: ChatManager[] = []
after(() => managers.forEach((m) => m.disposeAll()))
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'orchdel-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  setBin({ claude: bin })
  const closed: string[] = []
  const n = { history: 0 }
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  managers.push(cm)
  cm.store = new SessionStore(join(dir, 'sessions'))
  cm.store.onChange = () => void n.history++
  cm.transcripts = new TranscriptStore(join(dir, 'transcripts'))
  cm.onClosed = (id) => void closed.push(id)
  cm.restoreEnv = () => ({ profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true })
  const open = (role: 'orchestrator' | 'worker', parent?: string) => cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role, title: role }, parent)
  const say = async (c: ChatInfo, text: string) => {
    cm.send(c.id, text)
    await until(() => cm.get(c.id)!.info.status === 'done')
  }
  const files = (d: string) => (existsSync(join(dir, d)) ? readdirSync(join(dir, d)).filter((x) => x !== '.trash') : [])
  return { dir, cm, store: cm.store, closed, n, open, say, files }
}

test('열린 오케스트레이터 삭제: 작업자까지 닫고 요약과 본문을 함께 휴지통으로 옮긴다. 늦은 저장이 다시 만들지 않는다', async () => {
  const { dir, cm, store, closed, n, open, say, files } = setup()
  const m = open('orchestrator')
  await say(m, '시작')
  const w = open('worker', m.id)
  await say(w, '작업해 줘')
  await until(() => store.read(m.thread!)?.workers.length === 1 && cm.get(m.id)!.info.status === 'done')
  await sleep(600)
  // 저장 타이머(500ms)가 걸린 채로 지운다
  ;(cm as unknown as { touch(id: string): void }).touch(w.id)
  assert.equal((cm as unknown as { saveTimers: Map<string, unknown> }).saveTimers.size, 1, '늦은 저장이 예약돼 있다')
  const before = n.history
  assert.deepEqual(cm.deleteRecord(m.thread!), { ok: true, restorable: true })
  assert.deepEqual(closed.sort(), [m.id, w.id].sort(), '창과 작업자가 닫힌다')
  assert.equal(cm.list().length, 0)
  assert.ok(n.history > before, '맥과 폰 목록이 다시 읽는다')
  const gone = () => {
    assert.deepEqual([files('sessions'), files('transcripts')], [[], []])
    assert.ok(existsSync(join(dir, 'sessions/.trash', `${m.thread}.json`)))
    assert.ok(existsSync(join(dir, 'transcripts/.trash', m.thread!, 'main.jsonl')))
  }
  gone()
  await sleep(1500) // 저장 디바운스 500ms, 쓰던 답 1000ms, CLI 종료
  cm.flushAll()
  gone()
  assert.ok(store.cliSessionIds().length >= 2, '지운 작업의 CLI 세션도 일반 채팅으로 가져오지 않는다')
  // 되살리기: 다시 열지는 않고, 내용은 그대로다
  assert.deepEqual(cm.restoreRecord(m.thread!), { ok: true })
  assert.equal(cm.list().length, 0)
  assert.equal(store.read(m.thread!)!.workers.length, 1)
  assert.match(readFileSync(join(dir, 'transcripts', m.thread!, 'main.jsonl'), 'utf8'), /시작/)
  assert.equal(cm.restoreRecord(m.thread!).ok, false, '두 번 되살리지 않는다')
  assert.ok(cm.restoreOrchestration(m.thread!).ok, '다시 열 수 있다')
  // 닫힌 지난 작업
  cm.close(cm.openChatIdOf(m.thread!)!)
  assert.deepEqual(cm.deleteRecord(m.thread!), { ok: true, restorable: true })
  gone()
  cm.disposeAll()
  gone()
})

test('오케스트레이터나 작업자가 실행 중이면 거부하고 아무것도 닫지 않는다. 멈춘 뒤에는 지운다', async () => {
  const { cm, store, closed, open, say } = setup()
  const m = open('orchestrator')
  await say(m, '시작')
  await until(() => !!store.read(m.thread!))
  const w = open('worker', m.id)
  const refused = () => {
    const r = cm.deleteRecord(m.thread!)
    assert.ok(!r.ok && r.running === true && /먼저 중지/.test(r.reason))
    assert.ok(cm.get(m.id) && cm.get(w.id) && store.read(m.thread!))
    assert.deepEqual(closed, [])
  }
  cm.send(w.id, '오래 걸리는 일')
  assert.equal(cm.get(w.id)!.info.status, 'running')
  refused()
  cm.send(m.id, '오래 걸리는 일')
  await until(() => cm.get(m.id)!.info.status === 'running')
  refused()
  cm.stop(m.id)
  cm.stop(w.id)
  await until(() => cm.list().every((c) => c.status !== 'running'))
  assert.deepEqual(cm.deleteRecord(m.thread!), { ok: true, restorable: true })
  await sleep(700)
  assert.equal(store.list().length, 0)
  cm.disposeAll()
})

test('첫 응답 전인 오케스트레이터는 닫기만 하고 되살릴 것이 없다. 없는 기록은 거부한다', () => {
  const { cm, store, open } = setup()
  const m = open('orchestrator')
  assert.deepEqual(cm.deleteRecord(m.thread!), { ok: true, restorable: false })
  assert.equal(cm.list().length, 0)
  assert.equal(store.list().length, 0)
  assert.equal(cm.deleteRecord(m.thread!).ok, false)
  assert.equal(cm.restoreRecord(randomUUID()).ok, false)
  assert.throws(() => store.trash('../x'))
})

const base: RemoteBackend = { chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [], permPending: () => [], permRespond: () => {} }

test('폰 RPC history.delete·history.restore: 기록 id(UUID) 하나만 받고, 거부 이유를 전한다', async () => {
  const id = randomUUID()
  const calls: string[] = []
  const b: RemoteBackend = {
    ...base,
    pastSessionDelete: (x) => (calls.push('del:' + x), x === id ? { ok: true, restorable: true } : { ok: false, reason: '실행 중인 오케스트레이션은 먼저 중지해 주세요.', running: true }),
    pastSessionRestore: (x) => (calls.push('res:' + x), { ok: true })
  }
  const call = makeCall(b)
  assert.deepEqual(await call('history.delete', [id]), { ok: true, restorable: true })
  assert.deepEqual(await call('history.restore', [id]), { ok: true })
  await assert.rejects(call('history.delete', [randomUUID()]), /먼저 중지/)
  assert.equal(calls.length, 3)
  for (const m of ['history.delete', 'history.restore']) {
    for (const bad of [[], ['../x'], [42], [null], [[id]], [id + '/x'], [id, true], [id, id], [{ id }]]) await assert.rejects(call(m, bad), /bad argument/, m + JSON.stringify(bad))
    await assert.rejects(makeCall(base)(m, [id]), /not allowed/)
  }
  assert.equal(calls.length, 3, '잘못된 인자는 맥 함수까지 가지 않는다')
  assert.equal(wire('en', '실행 중인 오케스트레이션은 먼저 중지해 주세요.'), 'Stop the running orchestration first.')
})

test('앱 잠금으로 잠긴 폰과 이 맥에서 연 폰 화면은 지우지 못하고, 에이전트 도구에는 없다', async () => {
  const gate = new LockGate(base)
  for (const m of ['history.delete', 'history.restore']) {
    assert.throws(() => gate.check(m), LockError)
    assert.ok(await peerBlock(Promise.resolve('self'), m, []))
  }
  for (const f of ['src/mcp/bridge-server.ts', 'src/main/orchestrator.ts']) assert.doesNotMatch(readFileSync(f, 'utf8'), /deleteRecord|history\.delete/)
})
