// 채팅 이름 바꾸기: 이름 검사, 자동 제목이 덮지 않음, 재시작 뒤 유지, 세션·작업자 연결 유지, 폰 RPC 검사
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { CHAT_TITLE_MAX, currentTitle, parseChatTitle } from '../../src/shared/chat-title'
import { ChatLogStore, applyChatLogEvent, sanitizeChatLog, summarizeChatLog } from '../../src/main/chat-log'
import { SessionStore } from '../../src/main/session-store'
import { ChatManager } from '../../src/main/chat'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import type { ChatInfo, ChatLogRecord } from '../../src/shared/types'

const FAKE = `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGINT', () => process.exit(0))
rl.on('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-' + process.pid }))
  console.log(JSON.stringify({ type: 'assistant', message: { id: 'm' + Date.now(), content: [{ type: 'text', text: '답변입니다' }] } }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, usage: {} })), 100)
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
  const dir = mkdtempSync(join(tmpdir(), 'rename-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const infos: ChatInfo[] = []
  const mk = () => {
    const cm = new ChatManager({ event: () => {}, info: (i) => void infos.push({ ...i }), queue: () => {} })
    cm.chatLog = new ChatLogStore(join(dir, 'chats'))
    cm.store = new SessionStore(join(dir, 'sessions'))
    cm.restoreEnv = () => ({ profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true })
    return cm
  }
  const req = (role: 'chat' | 'orchestrator' | 'worker', title?: string) => ({ agent: 'claude' as const, profile: 'default', cwd: dir, injectRules: false, role, ...(title ? { title } : {}) })
  return { dir, mk, req, infos }
}

test('이름 검사: 공백·줄바꿈·제어 문자·방향 뒤집기 정리, 빈 이름과 80자 초과 거부', () => {
  const ok = (v: string) => { const r = parseChatTitle(v); return r.ok ? r.title : null }
  assert.equal(ok('  그림\n다시\t그리기 \u0007'), '그림 다시 그리기')
  assert.equal(ok('a\u202egnp.exe'), 'agnp.exe')
  assert.equal(ok('<img src=x onerror=alert(1)>'), '<img src=x onerror=alert(1)>', '글자는 그대로 두고 화면이 글자로만 넣는다')
  for (const bad of ['', '   ', '\n\r', '\u200b\u200b']) assert.equal(ok(bad), null)
  assert.equal(ok('가'.repeat(CHAT_TITLE_MAX))?.length, CHAT_TITLE_MAX)
  assert.equal(ok('가'.repeat(CHAT_TITLE_MAX + 1)), null)
  for (const bad of [null, 3, {}, ['a']]) assert.equal(parseChatTitle(bad).ok, false)
})

test('승인 카드의 옛 이름은 지금 이름으로 바꿔 보인다', () => {
  assert.equal(currentTitle('작업자 · 자료', '자료', '새 이름'), '작업자 · 새 이름')
  assert.equal(currentTitle('자료', '자료', '새 이름'), '새 이름')
  assert.equal(currentTitle('다른 글', '자료', '새 이름'), '다른 글')
  assert.equal(currentTitle('자료', '자료', undefined), '자료')
})

test('기록: 직접 정한 이름(named)은 저장·요약에 남고 자동 제목이 덮지 않는다', () => {
  const rec: ChatLogRecord = { version: 1, id: randomUUID(), agent: 'claude', profile: 'default', cwd: '/tmp', title: '내 이름', named: true, createdAt: 0, updatedAt: 0, messages: [] }
  applyChatLogEvent(rec, { type: 'user', text: '첫 메시지로 만든 제목', prepended: false, at: 100 }, { v: '' })
  assert.equal(rec.title, '내 이름')
  assert.equal(sanitizeChatLog(JSON.parse(JSON.stringify(rec)))!.named, true)
  assert.equal(summarizeChatLog(rec).named, true)
})

test('일반 채팅: 메시지 전에 정한 이름도 자동 제목이 덮지 않고, 재시작 뒤에도 남고, 대화와 세션은 그대로다', async () => {
  const { mk, req, infos } = setup()
  const cm = mk()
  const c = cm.open(req('chat'))
  assert.deepEqual(cm.rename(c.id, '  내가 정한\n이름 '), { ok: true, title: '내가 정한 이름' })
  assert.equal(infos.at(-1)!.title, '내가 정한 이름', '열린 화면(PC·폰)에 바로 알린다')
  cm.send(c.id, '자동 제목이 될 뻔한 첫 메시지')
  await until(() => cm.get(c.id)!.info.status === 'done')
  assert.equal(cm.get(c.id)!.info.title, '내가 정한 이름')
  // 실행 중에 바꿔도 상태와 세션이 그대로다
  cm.send(c.id, '하나 더')
  assert.equal(cm.get(c.id)!.info.status, 'running')
  const sid = cm.get(c.id)!.info.sessionId
  assert.ok(cm.rename(c.id, '실행 중 새 이름').ok)
  assert.equal(cm.get(c.id)!.info.status, 'running')
  assert.equal(cm.get(c.id)!.info.sessionId, sid)
  assert.equal(cm.rename(c.id, '  ').ok, false)
  assert.equal(cm.rename('없는-id', '이름').ok, false)
  await until(() => cm.get(c.id)!.info.status === 'done')
  await until(() => cm.chatLog!.list()[0]?.messages.length === 4)
  cm.disposeAll()

  const cm2 = mk()
  const l = cm2.chatLogList()[0]
  assert.equal(l.title, '실행 중 새 이름')
  const r = cm2.openChatLog(l.id)
  assert.ok(r.ok && r.info.title === '실행 중 새 이름' && r.info.sessionId === sid)
  cm2.disposeAll()
})

test('닫힌 채팅: 기록의 이름만 바뀌고 시각·메시지는 그대로, 열려 있으면 열린 대화의 이름이 바뀐다', () => {
  const { mk } = setup()
  const cm = mk()
  const rec: ChatLogRecord = { version: 1, id: randomUUID(), agent: 'claude', profile: 'default', cwd: '/tmp', title: '옛 이름', createdAt: 5, updatedAt: 9, sessionId: 's1', messages: [{ role: 'user', text: '질문', at: 9 }] }
  cm.chatLog!.write(rec)
  assert.ok(cm.renameChatLog(rec.id, '새 이름').ok)
  const { title, named, ...rest } = cm.chatLog!.read(rec.id)!
  assert.equal(title, '새 이름')
  assert.equal(named, true)
  const { title: _t, ...before } = rec
  assert.deepEqual(rest, before)
  const o = cm.openChatLog(rec.id)
  assert.ok(o.ok)
  assert.ok(cm.renameChatLog(rec.id, '열린 뒤 이름').ok)
  assert.equal(cm.get(o.ok ? o.info.id : '')!.info.title, '열린 뒤 이름')
  assert.equal(cm.renameChatLog(randomUUID(), '이름').ok, false)
  cm.disposeAll()
})

test('지휘자·작업자·지난 작업: 이름이 재시작 뒤에도 남고 작업자 연결과 세션이 유지된다', async () => {
  const { mk, req } = setup()
  const cm = mk()
  const main = cm.open(req('orchestrator'))
  cm.send(main.id, '자동 제목 문장')
  await until(() => cm.get(main.id)!.info.status === 'done')
  const w = cm.open(req('worker', '자료 조사'), main.id)
  cm.send(w.id, '시작')
  await until(() => cm.get(w.id)!.info.status === 'done')
  assert.ok(cm.rename(main.id, '보고서 작업').ok)
  assert.ok(cm.rename(w.id, '표 담당').ok)
  assert.equal(cm.get(w.id)!.info.parentId, main.id)
  cm.send(main.id, '둘째 지시')
  await until(() => cm.get(main.id)!.info.status === 'done')
  cm.disposeAll()
  const saved = cm.store!.list()[0]
  assert.equal(saved.title, '보고서 작업')
  assert.equal(saved.titleAuto, false)

  // 닫힌 상태에서 한 번 더 바꾸고 다시 연다
  const cm2 = mk()
  assert.ok(cm2.renameRecord(saved.id, '지난 작업 새 이름').ok)
  const after = cm2.store!.read(saved.id)!
  assert.equal(after.updatedAt, saved.updatedAt)
  assert.deepEqual(after.workers, saved.workers)
  const r = cm2.restoreOrchestration(saved.id)
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.main.title, '지난 작업 새 이름')
  assert.equal(r.main.sessionId, saved.main.sessionId)
  assert.deepEqual(r.workers.map((x) => [x.title, x.parentId]), [['표 담당', r.main.id]])
  cm2.disposeAll()
})

test('폰 RPC: 인자는 id와 이름 둘뿐, 기록 id는 UUID만, 기능이 없으면 거부, 실패 이유를 그대로 전한다', async () => {
  const got: unknown[] = []
  const f = (k: string) => (id: string, t: string) => (got.push([k, id, t]), parseChatTitle(t))
  const base: RemoteBackend = { chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [], permPending: () => [], permRespond: () => {} }
  const call = makeCall({ ...base, chatRename: f('chat'), chatLogRename: f('log'), pastSessionRename: f('past') })
  const id = randomUUID()
  assert.deepEqual(await call('chat.rename', ['c1', ' 새 이름 ']), { title: '새 이름' })
  assert.deepEqual(await call('chats.rename', [id, '새 이름']), { title: '새 이름' })
  assert.deepEqual(await call('history.rename', [id, '새 이름']), { title: '새 이름' })
  assert.deepEqual(got.map((x) => (x as string[])[0]), ['chat', 'log', 'past'])
  await assert.rejects(call('chat.rename', ['c1']))
  await assert.rejects(call('chat.rename', ['c1', '이름', { named: false }]))
  await assert.rejects(call('chat.rename', ['c1', 7]))
  await assert.rejects(call('chats.rename', ['../x', '이름']))
  await assert.rejects(call('history.rename', ['../x', '이름']))
  await assert.rejects(call('chat.rename', ['c1', '  ']), /이름을 입력/)
  for (const m of ['chat.rename', 'chats.rename', 'history.rename']) await assert.rejects(makeCall(base)(m, [id, '이름']))
})

test('에이전트 도구 경로에는 이름 바꾸기가 없다', () => {
  for (const f of ['src/mcp/bridge-server.ts', 'src/main/orchestrator.ts']) assert.doesNotMatch(readFileSync(f, 'utf8'), /renameChatLog|renameRecord|chats?[.:]rename|history\.rename|chats\.rename\(/)
})
