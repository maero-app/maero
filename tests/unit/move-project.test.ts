// 대화를 다른 프로젝트로 옮기기: 보이는 자리만 바뀌고 작업 폴더·신뢰 폴더·지시문·활동 시각은 그대로다. 폰 요청 검사와 앱 잠금
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ChatManager } from '../../src/main/chat'
import { ChatLogStore, sanitizeChatLog, summarizeChatLog } from '../../src/main/chat-log'
import { BIN } from '../../src/main/paths'
import { Projects } from '../../src/main/projects'
import { LockError, LockGate } from '../../src/main/remote/lock'
import { pastSessions } from '../../src/main/remote/past-sessions'
import { peerBlock } from '../../src/main/remote/self-peer'
import { forwardArgs, makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { SessionStore, summarize } from '../../src/main/session-store'
import { convRows, groupRows } from '../../src/renderer/src/lib/projectRows'
import { isPlaced, parsePlace, shownProject } from '../../src/shared/projects'
import type { ChatInfo, ChatLogRecord, SessionRecord } from '../../src/shared/types'

const FAKE = `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGINT', () => process.exit(0))
rl.on('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-1' }))
  console.log(JSON.stringify({ type: 'assistant', message: { id: 'm' + Date.now(), content: [{ type: 'text', text: '답변입니다' }] } }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, usage: {} })), 80)
})
`
async function until(f: () => boolean, ms = 6000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과')
    await new Promise((r) => setTimeout(r, 20))
  }
}
const must = (r: { ok: boolean; id?: string; reason?: string }): string => (assert.ok(r.ok, r.reason), r.id!)

function rig() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'move-')))
  const base = join(root, 'BaseFolder')
  for (const d of ['paper', 'trip', 'lib']) mkdirSync(join(base, d), { recursive: true })
  process.env.MAERO_CLAUDE_BIN = join(root, 'claude')
  writeFileSync(BIN.claude, FAKE)
  chmodSync(BIN.claude, 0o755)
  const p = new Projects(() => base, join(root, 'projects.json'))
  const paper = must(p.add(join(base, 'paper')))
  const trip = must(p.add(join(base, 'trip')))
  must(p.update(paper, { instructions: '논문 지시문' }))
  must(p.trust(paper, join(base, 'lib')))
  const infos: ChatInfo[] = []
  const changed = { chats: 0, history: 0 }
  const mk = () => {
    const cm = new ChatManager({ event: () => {}, info: (i) => void infos.push({ ...i }), queue: () => {} })
    cm.chatLog = new ChatLogStore(join(root, 'chats'))
    cm.store = new SessionStore(join(root, 'sessions'))
    cm.onChatLogChanged = () => void changed.chats++
    cm.store.onChange = () => void changed.history++
    cm.projectOf = (c) => p.shownId(c)
    cm.projectDefaults = (c, a) => p.defaultsFor(c, a)
    cm.trustedFor = (c) => p.trustedFor(c)
    cm.restoreEnv = () => ({ profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true })
    return cm
  }
  const req = (role: 'chat' | 'orchestrator' | 'worker', cwd = base) => ({ agent: 'claude' as const, profile: 'default', cwd, injectRules: false, role })
  return { root, base, p, paper, trip, mk, req, infos, changed }
}
const chat = (cwd: string, o: Partial<ChatLogRecord> = {}): ChatLogRecord => ({ version: 1, id: randomUUID(), agent: 'claude', profile: 'default', cwd, title: '질문', createdAt: 5, updatedAt: 9, sessionId: 's1', messages: [{ role: 'user', text: '질문', at: 9 }], ...o })
const orch = (cwd: string, o: Partial<SessionRecord> = {}): SessionRecord => ({
  version: 1, kind: 'orchestration', id: randomUUID(), title: '정리', titleAuto: true, createdAt: 1, updatedAt: 7, status: 'done', pinned: false, cwd, lastMessage: '끝', lastMessageRole: 'assistant', workerCount: 0,
  main: { agent: 'claude', profile: 'default', sessionId: 's2', injectRules: false }, workers: [], ...o
})

test('소속 계산: 정한 것 먼저, 없거나 빠진 프로젝트면 작업 폴더로', () => {
  const [a, b] = [{ id: randomUUID(), path: '/w/a' }, { id: randomUUID(), path: '/w/b' }]
  const of = (place?: string) => shownProject({ cwd: '/w/a/x', place }, [a, b])?.id
  assert.deepEqual([of(), of(b.id), of('general'), of(randomUUID())], [a.id, b.id, undefined, a.id])
  assert.deepEqual([isPlaced(undefined, a.id), isPlaced(b.id, b.id), isPlaced('general', undefined), isPlaced(b.id, a.id), isPlaced(b.id, undefined)], [false, true, true, false, false])
  for (const bad of ['', '/w/a', '../x', 'x', 3, null, {}, ['general']]) assert.equal(parsePlace(bad), undefined, String(bad))
})

test('닫힌 채팅: 옮기기·일반으로·되돌리기. 소속 말고는 그대로이고 다시 켜도 남으며, 되돌리면 예전 파일 모양이다', () => {
  const g = rig()
  const cm = g.mk()
  const rec = chat(g.base, { favorite: true, named: true })
  cm.chatLog!.write(rec)
  const row = (m = g.mk()) => { const c = m.chatLogList()[0]; return [c.projectId, c.placed, c.updatedAt, c.favorite, c.title] }
  assert.deepEqual(row(), [undefined, undefined, 9, true, '질문'])
  assert.deepEqual(cm.moveChatLog(rec.id, g.trip), { ok: true, projectId: g.trip, placed: true })
  assert.deepEqual(row(), [g.trip, true, 9, true, '질문'])
  assert.deepEqual(cm.chatLog!.read(rec.id), { ...rec, place: g.trip })
  assert.equal(g.changed.chats, 1, '모든 화면에 알린다')
  assert.deepEqual(cm.moveChatLog(rec.id, null), { ok: true })
  assert.deepEqual(JSON.parse(readFileSync(join(g.root, 'chats', `${rec.id}.json`), 'utf8')), rec)
  // 프로젝트 폴더에서 연 대화를 일반으로
  const inPaper = chat(join(g.base, 'paper'), { updatedAt: 20 })
  cm.chatLog!.write(inPaper)
  assert.equal(cm.chatLogList()[0].projectId, g.paper)
  assert.deepEqual(cm.moveChatLog(inPaper.id, 'general'), { ok: true, placed: true })
  assert.deepEqual([g.mk().chatLogList()[0].projectId, g.mk().chatLogList()[0].placed], [undefined, true])
  assert.deepEqual(cm.moveChatLog(inPaper.id, null), { ok: true, projectId: g.paper })
  // 없는 프로젝트, 경로, 없는 대화
  for (const bad of [randomUUID(), join(g.base, 'trip'), '../trip', '', undefined, 3, {}]) assert.equal(cm.moveChatLog(rec.id, bad).ok, false, String(bad))
  assert.equal(cm.moveChatLog(randomUUID(), g.trip).ok, false)
  assert.deepEqual(cm.chatLog!.read(rec.id), rec)
})

test('빠진 프로젝트: 대화는 사라지지 않고 작업 폴더로 계산한 자리에 보인다', () => {
  const g = rig()
  const cm = g.mk()
  const [a, b, o] = [chat(join(g.base, 'paper')), chat(g.base), orch(join(g.base, 'paper'))]
  cm.chatLog!.write(a)
  cm.chatLog!.write(b)
  cm.store!.write(o)
  for (const r of [cm.moveChatLog(a.id, g.trip), cm.moveChatLog(b.id, g.trip), cm.moveRecord(o.id, g.trip)]) assert.ok(r.ok)
  must(g.p.remove(g.trip))
  const by = new Map(cm.chatLogList().map((c) => [c.id, c]))
  assert.deepEqual([by.get(a.id)!.projectId, by.get(a.id)!.placed, by.get(b.id)!.projectId], [g.paper, undefined, undefined])
  assert.equal(g.p.shownId(cm.store!.read(o.id)!), g.paper)
  const ps = g.p.state().projects
  const s = groupRows(convRows(cm.chatLogList(), [{ ...summarize(cm.store!.read(o.id)!, false, null), projectId: g.paper }], {}, ps), ps)
  assert.deepEqual([s.recent[0].rows.length, s.general.length], [2, 1])
})

test('예전 기록(칸 없음)과 이상한 값: 그대로 읽히고 정한 소속이 없는 것으로 본다', () => {
  const rec = chat('/tmp')
  assert.deepEqual(sanitizeChatLog(JSON.parse(JSON.stringify(rec))), rec)
  assert.ok(!('placed' in summarizeChatLog(rec, undefined, 'p1')))
  const g = rig()
  const cm = g.mk()
  const o = orch('/tmp')
  cm.store!.write(o)
  assert.deepEqual(JSON.parse(JSON.stringify(cm.store!.read(o.id))), o)
  for (const v of ['/etc', '../x', 1, {}, null, true]) {
    assert.ok(!('place' in sanitizeChatLog({ ...rec, place: v })!), String(v))
    cm.store!.write({ ...o, place: v as string })
    assert.ok(!('place' in cm.store!.read(o.id)!), String(v))
  }
})

test('열린 채팅: 도는 중에 옮겨도 세션·상태·cwd·신뢰 폴더·지시문이 그대로이고, 이어 쓰고 다시 열어도 남는다', async () => {
  const g = rig()
  const cm = g.mk()
  const c = cm.open(g.req('chat'))
  const id = cm.chatLogList()[0].id
  // 빈 채팅도 옮길 수 있다. 파일은 첫 메시지 때 생긴다
  assert.ok(cm.moveChatLog(id, g.trip).ok)
  assert.equal(cm.chatLogList()[0].projectId, g.trip)
  assert.equal(cm.chatLog!.list().length, 0)
  cm.send(c.id, '첫 질문')
  assert.equal(cm.get(c.id)!.info.status, 'running')
  const before = { ...cm.get(c.id)!.info }
  // 신뢰 폴더와 지시문이 있는 프로젝트로 옮긴다: 권한이 넓어지면 안 된다
  assert.deepEqual(cm.move(c.id, g.paper), { ok: true, projectId: g.paper, placed: true })
  assert.deepEqual({ ...cm.get(c.id)!.info, place: before.place }, before)
  assert.equal(g.infos.at(-1)!.place, g.paper, '열린 화면에 바로 알린다')
  assert.equal(cm.homeOf(c.id), g.base)
  assert.deepEqual(cm.trustedFor(cm.homeOf(c.id)), [])
  assert.deepEqual(g.p.trustedFor(join(g.base, 'paper')), [join(g.base, 'lib')], '프로젝트 폴더에서 연 대화에만 준다')
  await until(() => cm.get(c.id)!.info.status === 'done')
  const at = cm.chatLogList()[0].updatedAt
  assert.ok(cm.move(c.id, 'general').ok)
  assert.ok(cm.move(c.id, g.paper).ok)
  assert.equal(cm.chatLogList()[0].updatedAt, at)
  cm.send(c.id, '둘째 질문')
  await until(() => cm.get(c.id)!.info.status === 'done')
  cm.disposeAll()
  const cm2 = g.mk()
  const r = cm2.openChatLog(id)
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual([r.info.place, r.info.cwd, r.info.sessionRules, r.info.sessionId], [g.paper, g.base, undefined, 'sess-1'])
  assert.deepEqual(cm2.trustedFor(cm2.homeOf(r.info.id)), [])
  cm2.disposeAll()
})

test('저장하지 못하면 옮기지 않은 채로 이유를 돌려준다', () => {
  const g = rig()
  const cm = g.mk()
  const rec = chat(g.base)
  cm.chatLog!.write(rec)
  const r = cm.openChatLog(rec.id)
  assert.ok(r.ok)
  cm.chatLog!.write = () => { throw new Error('디스크 없음') }
  assert.deepEqual(cm.moveChatLog(rec.id, g.trip), { ok: false, reason: '디스크 없음' })
  assert.deepEqual([cm.chatLogList()[0].projectId, cm.get(r.ok ? r.info.id : '')!.info.place], [undefined, undefined])
  cm.disposeAll()
})

test('오케스트레이션: 첫 응답 전·열린 것·닫힌 것 모두 옮기고, 작업자는 오케스트레이터를 따라가며 활동 시각은 그대로다', async () => {
  const g = rig()
  const cm = g.mk()
  const m = cm.open(g.req('orchestrator'))
  assert.ok(cm.move(m.id, g.trip).ok)
  const live = convRows([], [], { [m.id]: cm.get(m.id)!.info }, g.p.state().projects)[0]
  assert.deepEqual([live.projectId, live.placed], [g.trip, true], '기록이 생기기 전 줄')
  cm.send(m.id, '시작')
  await until(() => cm.get(m.id)!.info.status === 'done' && cm.store!.read(m.thread!)?.status === 'done')
  assert.equal(cm.store!.read(m.thread!)!.place, g.trip)
  const w = cm.open(g.req('worker', join(g.base, 'paper')), m.id)
  assert.equal(cm.move(w.id, g.trip).ok, false)
  assert.equal(g.p.shownId(cm.placeOf(cm.get(w.id)!.info)), g.trip)
  // 작업자 추가까지 기록된 뒤에 견준다
  await new Promise((r) => setTimeout(r, 1500))
  const at = cm.store!.read(m.thread!)!.updatedAt
  const n = g.changed.history
  g.infos.length = 0
  assert.deepEqual(cm.moveRecord(m.thread!, 'general'), { ok: true, placed: true })
  assert.ok(g.changed.history > n)
  assert.deepEqual(g.infos.map((i) => i.id).sort(), [m.id, w.id].sort(), '작업자 줄도 다시 알린다')
  await new Promise((r) => setTimeout(r, 1500))
  assert.deepEqual([cm.store!.read(m.thread!)!.place, cm.store!.read(m.thread!)!.updatedAt], ['general', at])
  cm.disposeAll()

  const cm2 = g.mk()
  const saved = cm2.store!.read(m.thread!)!
  assert.deepEqual(cm2.moveRecord(m.thread!, g.paper), { ok: true, projectId: g.paper, placed: true })
  assert.deepEqual(cm2.store!.read(m.thread!), { ...saved, place: g.paper })
  const r = cm2.restoreOrchestration(m.thread!)
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual([r.main.place, r.main.cwd, r.main.sessionRules], [g.paper, g.base, undefined])
  for (const i of [r.main, ...r.workers]) assert.deepEqual(cm2.trustedFor(cm2.homeOf(i.id)), [], i.role)
  assert.ok(cm2.move(r.main.id, null).ok)
  assert.ok(!('place' in cm2.store!.read(m.thread!)!))
  assert.equal(cm2.moveRecord(randomUUID(), g.trip).ok, false)
  cm2.disposeAll()
})

// ── 폰 RPC ──
const bare: RemoteBackend = { chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [], permPending: () => [], permRespond: () => {} }

test('폰 RPC: 프로젝트 id·general·null만 받고, 잘못된 인자는 거부하며, 답과 목록에 경로가 없다', async () => {
  const g = rig()
  const cm = g.mk()
  const [c, o] = [chat(g.base), orch(g.base)]
  cm.chatLog!.write(c)
  cm.store!.write(o)
  const live = cm.open(g.req('orchestrator'))
  const w = cm.open(g.req('worker', join(g.base, 'paper')), live.id)
  const past = () => cm.store!.list().map((r) => { const projectId = g.p.shownId(r); return { ...summarize(r, false, null), projectId, ...(isPlaced(r.place, projectId) ? { placed: true as const } : {}) } })
  const b: RemoteBackend = { ...bare, chatList: () => cm.list(), chatLogs: () => cm.chatLogList(), pastSessions: past, projects: { list: () => g.p.phoneState(), create: (n) => g.p.create(n) }, projectOf: (i) => g.p.shownId(cm.placeOf(i)), chatMove: (id, p) => cm.move(id, p), chatLogMove: (id, p) => cm.moveChatLog(id, p), pastSessionMove: (id, p) => cm.moveRecord(id, p) }
  const call = makeCall(b)
  const out: unknown[] = []
  for (const [m, id] of [['chats.move', c.id], ['history.move', o.id], ['chat.move', live.id]] as const) {
    const r = await call(m, [id, g.trip])
    assert.deepEqual(r, { projectId: g.trip, placed: true }, m)
    assert.deepEqual(await call(m, [id, 'general']), { placed: true }, m)
    assert.deepEqual(await call(m, [id, null]), {}, m)
    await call(m, [id, g.trip])
    for (const bad of [[], [id], [id, undefined], [id, ''], [id, 3], [id, true], [id, { projectId: g.trip }], [id, [g.trip]], [id, '/etc'], [id, join(g.base, 'paper')], [id, '../x'], [7, g.trip], [id, g.trip, { cwd: '/etc' }]]) await assert.rejects(call(m, bad), /bad (argument|project)/, m + JSON.stringify(bad))
    await assert.rejects(call(m, [id, randomUUID()]), /프로젝트를 찾을 수 없습니다/)
    await assert.rejects(call(m, [randomUUID(), g.trip]), /찾을 수 없습니다/)
    await assert.rejects(makeCall(bare)(m, [id, g.trip]), /not allowed/)
    out.push(r)
  }
  for (const m of ['chats.move', 'history.move']) await assert.rejects(call(m, ['../x', g.trip]), /bad argument/)
  await assert.rejects(call('chat.move', [w.id, g.trip]), /따로 옮길 수 없습니다/)
  const chats = (await call('chat.list', [])) as ChatInfo[]
  assert.deepEqual(chats.map((x) => [x.role, x.projectId, x.placed, x.place]).sort(), [['orchestrator', g.trip, true, undefined], ['worker', g.trip, undefined, undefined]])
  const sent = forwardArgs('chat:info', [cm.get(live.id)!.info], b.projectOf)![0] as ChatInfo
  assert.deepEqual([sent.projectId, sent.cwd], [g.trip, ''])
  const lists = [await call('chats.list', []), await call('history.list', []), await call('projects.list', []), pastSessions(past())]
  assert.equal((lists[1] as { placed?: true }[])[0].placed, true)
  for (const x of [...out, chats, sent, ...lists]) assert.ok(!JSON.stringify(x).includes(g.root) && !/BaseFolder/.test(JSON.stringify(x)), JSON.stringify(x))
  cm.disposeAll()
})

test('앱 잠금으로 잠긴 폰과 이 맥에서 연 폰 화면은 옮기지 못하고, 에이전트 도구에는 없다', async () => {
  const gate = new LockGate(bare)
  for (const m of ['chat.move', 'chats.move', 'history.move']) {
    assert.throws(() => gate.check(m), LockError)
    assert.ok(await peerBlock(Promise.resolve('self'), m, []))
  }
  for (const f of ['src/mcp/bridge-server.ts', 'src/main/orchestrator.ts', 'src/main/add-project.ts']) assert.doesNotMatch(readFileSync(f, 'utf8'), /moveChatLog|moveRecord|chats?\.move|history\.move|\bplace:/)
})
