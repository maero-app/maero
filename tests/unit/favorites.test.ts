// 대화 즐겨찾기: 저장과 다시 읽기, 예전 기록, 활동 시각 유지, 기록 수 상한, PC 목록 나누기, 폰 RPC 검사와 앱 잠금
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ChatManager } from '../../src/main/chat'
import { ChatLogStore, sanitizeChatLog, summarizeChatLog } from '../../src/main/chat-log'
import { LockError, LockGate } from '../../src/main/remote/lock'
import { pastSessions } from '../../src/main/remote/past-sessions'
import { peerBlock } from '../../src/main/remote/self-peer'
import { makeCall, sanitizeInfo, type RemoteBackend } from '../../src/main/remote/service'
import { SessionStore, summarize } from '../../src/main/session-store'
import { convRows, groupRows } from '../../src/renderer/src/lib/projectRows'
import type { ProjectInfo } from '../../src/shared/projects'
import type { ChatInfo, ChatLogRecord, ChatLogSummary, SessionRecord, SessionSummary } from '../../src/shared/types'

const FAKE = `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGINT', () => process.exit(0))
rl.on('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-1' }))
  console.log(JSON.stringify({ type: 'assistant', message: { id: 'm' + Date.now(), content: [{ type: 'text', text: '답변입니다' }] } }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, usage: {} })), 50)
})
`
async function until(f: () => boolean, ms = 6000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과')
    await new Promise((r) => setTimeout(r, 20))
  }
}
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'fav-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const infos: ChatInfo[] = []
  const changed = { chats: 0, history: 0 }
  const mk = () => {
    const cm = new ChatManager({ event: () => {}, info: (i) => void infos.push({ ...i }), queue: () => {} })
    cm.chatLog = new ChatLogStore(join(dir, 'chats'))
    cm.store = new SessionStore(join(dir, 'sessions'))
    cm.onChatLogChanged = () => void changed.chats++
    cm.store.onChange = () => void changed.history++
    cm.restoreEnv = () => ({ profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true })
    return cm
  }
  const req = (role: 'chat' | 'orchestrator' | 'worker') => ({ agent: 'claude' as const, profile: 'default', cwd: dir, injectRules: false, role })
  return { dir, mk, req, infos, changed }
}
const chat = (o: Partial<ChatLogRecord> = {}): ChatLogRecord => ({ version: 1, id: randomUUID(), agent: 'claude', profile: 'default', cwd: '/tmp', title: '질문', createdAt: 5, updatedAt: 9, sessionId: 's1', messages: [{ role: 'user', text: '질문', at: 9 }], ...o })
const orch = (o: Partial<SessionRecord> = {}): SessionRecord => ({
  version: 1, kind: 'orchestration', id: randomUUID(), title: '정리', titleAuto: true, createdAt: 1, updatedAt: 7, status: 'done', pinned: false, cwd: '/tmp', lastMessage: '끝', lastMessageRole: 'assistant', workerCount: 0,
  main: { agent: 'claude', profile: 'default', sessionId: 's2', injectRules: false }, workers: [], ...o
})

test('닫힌 채팅: 즐겨찾기만 바뀌고 활동 시각·메시지는 그대로다. 해제하면 예전 파일 모양으로 돌아간다', () => {
  const { mk, changed } = setup()
  const cm = mk()
  const rec = chat()
  cm.chatLog!.write(rec)
  assert.deepEqual(cm.favoriteChatLog(rec.id, true), { ok: true })
  assert.deepEqual(cm.chatLog!.read(rec.id), { ...rec, favorite: true })
  assert.equal(changed.chats, 1, '모든 화면에 알린다')
  // 앱을 다시 켜도 남는다
  const again = mk()
  assert.deepEqual(again.chatLogList().map((c) => [c.favorite, c.updatedAt]), [[true, 9]])
  assert.ok(again.favoriteChatLog(rec.id, false).ok)
  assert.deepEqual(JSON.parse(readFileSync(join(again.chatLog!.dir, `${rec.id}.json`), 'utf8')), rec)
  assert.equal(again.favoriteChatLog(randomUUID(), true).ok, false, '없는 기록')
})

test('예전 기록(칸 없음)과 이상한 값: 즐겨찾기가 아닌 것으로 읽는다', () => {
  const rec = chat()
  assert.deepEqual(sanitizeChatLog(JSON.parse(JSON.stringify(rec))), rec)
  assert.ok(!('favorite' in summarizeChatLog(rec)))
  for (const v of ['true', 1, {}, null, false]) assert.ok(!('favorite' in sanitizeChatLog({ ...rec, favorite: v })!), String(v))
})

test('열린 채팅: 빈 채팅은 받지 않고, 켠 뒤 대화를 이어도 남는다', async () => {
  const { mk, req } = setup()
  const cm = mk()
  const c = cm.open(req('chat'))
  const id = cm.chatLogList()[0].id
  assert.equal(cm.favoriteChatLog(id, true).ok, false)
  assert.equal(cm.chatLog!.list().length, 0, '빈 채팅은 파일로 남지 않는다')
  cm.send(c.id, '첫 질문')
  await until(() => cm.get(c.id)!.info.status === 'done')
  const at = cm.chatLogList()[0].updatedAt
  assert.ok(cm.favoriteChatLog(id, true).ok)
  assert.equal(cm.chatLogList()[0].updatedAt, at)
  assert.equal(cm.chatLog!.read(id)!.messages.length, 2, '아직 안 쓴 메시지도 함께 쓴다')
  cm.send(c.id, '둘째 질문')
  await until(() => cm.get(c.id)!.info.status === 'done')
  cm.disposeAll()
  assert.equal(mk().chatLogList()[0].favorite, true)
})

test('저장하지 못하면 켜지지 않은 채로 이유를 돌려준다', () => {
  const { mk } = setup()
  const cm = mk()
  const rec = chat()
  cm.chatLog!.write(rec)
  assert.ok(cm.openChatLog(rec.id).ok)
  cm.chatLog!.write = () => { throw new Error('디스크 없음') }
  assert.deepEqual(cm.favoriteChatLog(rec.id, true), { ok: false, reason: '디스크 없음' })
  assert.ok(!cm.chatLogList()[0].favorite)
  cm.disposeAll()
})

test('기록 수 상한: 오래된 즐겨찾기는 지우지 않고, 상한에도 세지 않는다', () => {
  const s = new ChatLogStore(join(mkdtempSync(join(tmpdir(), 'fav-')), 'chats'), 2)
  const olds = [1, 2, 3].map((n) => chat({ updatedAt: n, favorite: true }))
  const rest = [11, 12, 13].map((n) => chat({ updatedAt: n }))
  for (const r of [...olds, ...rest]) s.write(r)
  assert.deepEqual(s.list().map((r) => r.updatedAt), [13, 12, 3, 2, 1])
})

test('오케스트레이션: 이력의 pinned가 곧 즐겨찾기다. 열린 것은 대화 정보로도 알리고 활동 시각은 그대로다', async () => {
  const { mk, req, infos, changed } = setup()
  const cm = mk()
  const old = orch({ pinned: true })
  cm.store!.write(old)
  assert.equal(pastSessions(cm.store!.list().map((r) => summarize(r, false, null)))[0].favorite, true, '예전에 고정한 것')
  const r = cm.restoreOrchestration(old.id)
  assert.ok(r.ok && r.main.favorite === true && r.main.activeAt === 7)
  assert.ok(cm.favoriteRecord(old.id, false).ok)
  assert.deepEqual([cm.store!.read(old.id)!.pinned, cm.store!.read(old.id)!.updatedAt], [false, 7])
  assert.deepEqual([infos.at(-1)!.favorite, 'activeAt' in infos.at(-1)!], [false, false])
  assert.ok(changed.history >= 2)
  assert.equal(cm.favoriteRecord(randomUUID(), true).ok, false)

  // 첫 응답 전에는 기록이 없어 칸이 없다. 기록이 생기면 폰에 알리고, 켠 뒤 이어 써도 남는다
  const m = cm.open(req('orchestrator'))
  assert.equal(cm.get(m.id)!.info.favorite, undefined)
  assert.equal(cm.favoriteRecord(m.thread!, true).ok, false)
  cm.send(m.id, '시작')
  await until(() => cm.get(m.id)!.info.favorite === false)
  await until(() => cm.get(m.id)!.info.status === 'done')
  assert.ok(cm.favoriteRecord(m.thread!, true).ok)
  const seen = sanitizeInfo(infos.at(-1)!)
  assert.equal(seen.favorite, true, '폰에 보내는 정보에도 있다')
  cm.send(m.id, '계속')
  await until(() => cm.get(m.id)!.info.status === 'done' && cm.store!.read(m.thread!)!.status === 'done')
  const w = cm.open(req('worker'), m.id)
  assert.equal(w.favorite, undefined, '작업자는 대상이 아니다')
  cm.disposeAll()
  assert.equal(mk().store!.read(m.thread!)!.pinned, true)
})

// ── PC 왼쪽 목록 ──
const P = (id: string, name: string, o: Partial<ProjectInfo> = {}): ProjectInfo => ({ id, name, path: `/w/${name}`, addedAt: 0, lastUsedAt: 0, missing: false, ...o })
const log = (id: string, updatedAt: number, projectId?: string, favorite?: true, o: Partial<ChatLogSummary> = {}): ChatLogSummary => ({ id, agent: 'claude', profile: 'default', projectId, title: id, createdAt: 0, updatedAt, count: 1, lastText: '', lastRole: 'user', resumable: true, ...(favorite ? { favorite } : {}), ...o })
const past = (id: string, updatedAt: number, projectId?: string, pinned = false): SessionSummary => ({ ...summarize(orch({ title: id, updatedAt, pinned }), false, null), id, projectId })
const PS = [P('a', '논문'), P('b', '여행'), P('c', '집', { pinned: true })]
const keys = (g: ReturnType<typeof groupRows>) => [...g.favorites, ...[...g.pinned, ...g.recent].flatMap((x) => x.rows), ...g.general].map((r) => r.id)

test('PC 목록: 채팅과 오케스트레이션 즐겨찾기를 최근 활동 순으로 함께 모으고, 어디에도 중복되지 않는다', () => {
  const rows = convRows([log('1', 5, 'a', true), log('2', 9, 'a'), log('3', 3, undefined, true), log('4', 8), log('5', 2, 'gone', true)], [past('o1', 4, 'b', true), past('o2', 1, 'c')], {}, PS)
  const g = groupRows(rows, PS)
  assert.deepEqual(g.favorites.map((r) => r.id), ['1', 'o1', '3', '5'])
  assert.deepEqual(keys(g).sort(), rows.map((r) => r.id).sort())
  assert.deepEqual(g.recent.map((x) => [x.project.name, x.rows.map((r) => r.id), x.starred]), [['논문', ['2'], 1], ['여행', [], 1]])
  assert.deepEqual([g.general.map((r) => r.id), g.generalStarred], [['4'], 2])
  // 별을 붙여도 프로젝트 순서는 그대로다
  const only = groupRows(convRows([log('1', 1, 'a'), log('2', 9, 'b', true)], [], {}, PS), PS)
  assert.deepEqual(only.recent.map((x) => x.project.name), ['여행', '논문'])
  assert.deepEqual(groupRows(convRows([log('1', 1)], [], {}, PS), PS).favorites, [])
})

test('PC 찾기: 즐겨찾기도 맞는 것만 나온다 (제목이나 프로젝트 이름)', () => {
  const rows = convRows([log('표 만들기', 5, 'a', true), log('일정', 4, 'b', true), log('논문 요약', 3, undefined, true), log('일정 표', 2)], [], {}, PS)
  const t = groupRows(rows, PS, '표')
  assert.deepEqual([t.favorites.map((r) => r.id), t.recent.length, t.general.map((r) => r.id)], [['표 만들기'], 0, ['일정 표']])
  const n = groupRows(rows, PS, '논문')
  assert.deepEqual(n.favorites.map((r) => r.id), ['표 만들기', '논문 요약'])
  assert.deepEqual(n.recent.map((x) => [x.project.name, x.rows.length]), [['논문', 0]])
  assert.deepEqual(groupRows(rows, PS, '없는 말').favorites, [])
})

test('PC 줄: 기록이 없는 빈 대화에는 즐겨찾기 칸이 없다 (메뉴를 숨긴다)', () => {
  const live = { x: { id: 'x', role: 'orchestrator', title: '새 작업', cwd: '/', agent: 'claude', profile: 'default', status: 'idle' } as ChatInfo }
  const rows = convRows([log('빈', 1, undefined, undefined, { count: 0 }), log('이름만', 2, undefined, undefined, { count: 0, named: true }), log('보통', 3)], [], live, PS)
  assert.deepEqual(rows.map((r) => [r.id, r.favorite]), [['x', undefined], ['보통', false], ['이름만', false], ['빈', undefined]])
})

// ── 폰 RPC ──
const base: RemoteBackend = { chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [], permPending: () => [], permRespond: () => {} }

test('폰 RPC: 인자는 기록 id(UUID)와 참/거짓 둘뿐이고, 없는 기록이면 이유를 전한다', async () => {
  const { mk } = setup()
  const cm = mk()
  const [c, o] = [chat(), orch()]
  cm.chatLog!.write(c)
  cm.store!.write(o)
  const call = makeCall({ ...base, chatLogFavorite: (id, on) => cm.favoriteChatLog(id, on), pastSessionFavorite: (id, on) => cm.favoriteRecord(id, on) })
  assert.deepEqual(await call('chats.favorite', [c.id, true]), { favorite: true })
  assert.deepEqual(await call('history.favorite', [o.id, true]), { favorite: true })
  assert.deepEqual([cm.chatLog!.read(c.id)!.favorite, cm.store!.read(o.id)!.pinned], [true, true])
  for (const m of ['chats.favorite', 'history.favorite']) {
    for (const bad of [[], [c.id], [c.id, 'true'], [c.id, 1], [c.id, null], ['../x', true], [7, true], [c.id, true, { title: 'x' }]]) await assert.rejects(call(m, bad), /bad argument/, JSON.stringify(bad))
    await assert.rejects(call(m, [randomUUID(), true]), /찾을 수 없습니다/)
    await assert.rejects(makeCall(base)(m, [c.id, true]), /not allowed/)
  }
})

test('앱 잠금으로 잠긴 폰과 이 맥에서 연 폰 화면은 바꾸지 못하고, 에이전트 도구에는 없다', async () => {
  const gate = new LockGate(base)
  for (const m of ['chats.favorite', 'history.favorite']) {
    assert.throws(() => gate.check(m), LockError)
    assert.ok(await peerBlock(Promise.resolve('self'), m, []))
  }
  for (const f of ['src/mcp/bridge-server.ts', 'src/main/orchestrator.ts']) assert.doesNotMatch(readFileSync(f, 'utf8'), /favorite/i)
})
