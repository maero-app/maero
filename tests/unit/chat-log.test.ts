import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ChatLogStore, applyChatLogEvent, chatLogEvents, sanitizeChatLog, summarizeChatLog, CHAT_LOG_MAX_MESSAGES } from '../../src/main/chat-log'
import { ChatManager } from '../../src/main/chat'
import { makeCall } from '../../src/main/remote/service'
import type { RemoteBackend } from '../../src/main/remote/service'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import type { ChatInfo, ChatLogRecord, ChatLogSummary } from '../../src/shared/types'

const rec = (over: Partial<ChatLogRecord> = {}): ChatLogRecord => ({
  version: 1, id: randomUUID(), agent: 'claude', profile: 'default', cwd: '/tmp', title: '빌드 점검', createdAt: 1000, updatedAt: 2000, sessionId: 'sess-1', messages: [], ...over
})

test('ChatLogStore: 저장·최신순·0600·임시 파일 없음·경로 탈출 거부', () => {
  const store = new ChatLogStore(join(mkdtempSync(join(tmpdir(), 'cl-')), 'chats'))
  const a = rec({ updatedAt: 10, messages: [{ role: 'user', text: '안녕', at: 10 }] })
  const b = rec({ updatedAt: 20, messages: [{ role: 'user', text: '두 번째', at: 20 }] })
  store.write(a)
  store.write(b)
  assert.deepEqual(store.list().map((r) => r.id), [b.id, a.id])
  assert.equal(statSync(join(store.dir, `${a.id}.json`)).mode & 0o777, 0o600)
  assert.equal(statSync(store.dir).mode & 0o777, 0o700)
  assert.ok(!readdirSync(store.dir).some((f) => f.endsWith('.tmp')))
  assert.equal(store.read('../../etc/passwd'), null)
  assert.throws(() => store.write({ ...a, id: '../evil' }))
  writeFileSync(join(store.dir, `${randomUUID()}.json`), '{깨짐')
  assert.equal(store.list().length, 2)
})

test('ChatLogStore: 상한을 넘으면 마지막 활동이 오래된 기록부터 지운다', () => {
  const store = new ChatLogStore(mkdtempSync(join(tmpdir(), 'cl-')), 3)
  const ids: string[] = []
  for (let i = 1; i <= 5; i++) {
    const r = rec({ updatedAt: i * 10, messages: [{ role: 'user', text: `m${i}`, at: i }] })
    ids.push(r.id)
    store.write(r)
  }
  assert.deepEqual(store.list().map((r) => r.id), [ids[4], ids[3], ids[2]])
})

test('sanitizeChatLog: 알려진 필드만, 잘못된 값은 거부·정리', () => {
  assert.equal(sanitizeChatLog({ ...rec(), version: 2 }), null)
  assert.equal(sanitizeChatLog({ ...rec(), agent: 'gpt' }), null)
  assert.equal(sanitizeChatLog({ ...rec(), id: 'x' }), null)
  const r = sanitizeChatLog({ ...rec(), extra: 'x', messages: [{ role: 'system', text: 'x', at: 1 }, { role: 'user', text: '', at: 1 }, { role: 'assistant', text: '답', at: 'x' }] })!
  assert.deepEqual(r.messages, [{ role: 'assistant', text: '답', at: 0 }])
  assert.ok(!('extra' in r))
})

test('applyChatLogEvent: 사용자 글·최종 답만, 같은 key는 덮어쓰기, 제목은 첫 메시지, 비밀값 가림', () => {
  const r = rec({ title: '(제목 없음)', createdAt: 0, updatedAt: 0 })
  const k = { v: '' }
  assert.equal(applyChatLogEvent(r, { type: 'text-delta', msgId: 'm1', key: 'k1', text: '조각' }, k), false)
  assert.equal(applyChatLogEvent(r, { type: 'tool', toolId: 't', name: 'Bash', input: 'ls', status: 'done', output: '비밀 출력' }, k), false)
  assert.ok(applyChatLogEvent(r, { type: 'user', text: '키는 sk-abcdefghijklmnopqrstuv 야. 빌드를 고쳐 줘', prepended: false, at: 100 }, k))
  assert.ok(applyChatLogEvent(r, { type: 'text', msgId: 'm1', key: 'k1', text: '첫 답', at: 200 }, k))
  assert.ok(applyChatLogEvent(r, { type: 'text', msgId: 'm1', key: 'k1', text: '첫 답(최종)', at: 210 }, k))
  assert.ok(applyChatLogEvent(r, { type: 'text', msgId: 'm2', key: 'k2', text: '둘째 블록', at: 220 }, k))
  assert.ok(applyChatLogEvent(r, { type: 'user', text: '고마워', prepended: false, at: 300 }, k))
  assert.deepEqual(r.messages.map((m) => [m.role, m.at]), [['user', 100], ['assistant', 210], ['assistant', 220], ['user', 300]])
  assert.equal(r.messages[1].text, '첫 답(최종)')
  assert.ok(!r.messages[0].text.includes('sk-abcdef'))
  assert.ok(!r.title.includes('sk-abcdef') && r.title.includes('빌드'))
  assert.equal(r.createdAt, 100)
  assert.equal(r.updatedAt, 300)
  for (let i = 0; i < CHAT_LOG_MAX_MESSAGES + 10; i++) applyChatLogEvent(r, { type: 'user', text: `n${i}`, prepended: false, at: 400 + i }, k)
  assert.equal(r.messages.length, CHAT_LOG_MAX_MESSAGES)
  assert.ok(r.title.includes('빌드'), '제목은 첫 메시지 그대로')
})

test('summarizeChatLog: 폰에 가는 요약에는 경로·세션 id가 없고 프로필은 이름만 있다', () => {
  const r = rec({ cwd: '/Users/x/secret-dir', profile: 'work', messages: [{ role: 'user', text: '질문', at: 1 }, { role: 'assistant', text: '답변', at: 2 }] })
  const s = summarizeChatLog(r, { chatId: 'c9', status: 'idle' })
  const j = JSON.stringify(s)
  assert.ok(!j.includes('secret-dir') && !j.includes('sess-1'))
  assert.equal(s.profile, 'work')
  assert.ok(!('projectId' in s))
  assert.equal(summarizeChatLog(r, undefined, 'p1').projectId, 'p1')
  assert.equal(s.count, 2)
  assert.equal(s.lastText, '답변')
  assert.equal(s.openChatId, 'c9')
  assert.equal(s.resumable, true)
  assert.equal(summarizeChatLog(rec({ sessionId: undefined })).resumable, false)
  const evs = chatLogEvents(r)
  assert.deepEqual(evs.map((e) => e.type), ['user', 'text'])
  assert.equal((evs[1] as { at?: number }).at, 2)
})

// 가짜 claude CLI: 받은 인자를 기록하고, 줄마다 init + 답 + result를 보낸다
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

test('ChatManager: 일반 채팅은 시각과 함께 기록되고, 닫은 뒤 다시 열면 지난 메시지가 보이고 --resume으로 이어 간다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-claude-'))
  const log = join(dir, 'args.log')
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE(log))
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const store = new ChatLogStore(join(dir, 'chats'))
  let changed = 0
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm.chatLog = store
  cm.onChatLogChanged = () => void changed++
  cm.restoreEnv = () => ({ profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true })

  // 오케스트레이터는 이 저장소에 기록하지 않는다
  const orch = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'orchestrator' })
  const c = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'chat' })
  assert.equal(cm.chatLogList().length, 1, '메시지 전에도 열린 채팅은 목록에 보인다')
  assert.equal(cm.chatLogList()[0].count, 0)
  assert.deepEqual(store.list(), [], '메시지 전에는 파일을 만들지 않는다')
  cm.send(c.id, '논문 요약해 줘')
  await until(() => cm.get(c.id)!.info.status === 'done')
  await until(() => store.list().length === 1 && store.list()[0].messages.length === 2 && !!store.list()[0].sessionId)
  const saved = store.list()[0]
  assert.equal(saved.title, '논문 요약해 줘')
  assert.deepEqual(saved.messages.map((m) => m.role), ['user', 'assistant'])
  assert.ok(saved.messages.every((m) => m.at > 0))
  assert.ok(changed > 0)
  // 화면 이벤트에도 시각이 있다
  const hist = cm.history(c.id)
  assert.ok(hist.some((e) => e.type === 'user' && typeof e.at === 'number'))
  assert.ok(hist.some((e) => e.type === 'text' && typeof e.at === 'number'))
  // 이미 열려 있으면 그 대화를 돌려준다
  const same = cm.openChatLog(saved.id)
  assert.ok(same.ok && same.alreadyOpen && same.info.id === c.id)

  cm.close(c.id)
  cm.close(orch.id)
  assert.equal(cm.chatLogList()[0].openChatId, undefined)
  assert.equal(cm.openChatLog(randomUUID()).ok, false)

  const r = cm.openChatLog(saved.id)
  assert.ok(r.ok && !r.alreadyOpen)
  const nid = r.ok ? r.info.id : ''
  assert.equal(r.ok && r.info.role, 'chat')
  assert.equal(r.ok && r.info.status, 'idle')
  const restored = cm.history(nid)
  assert.deepEqual(restored.map((e) => e.type), ['user', 'text'])
  assert.equal(cm.chatLogList()[0].openChatId, nid)

  cm.send(nid, '이어서 결론도')
  await until(() => cm.get(nid)!.info.status === 'done')
  const argv = readFileSync(log, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l) as string[])
  const last = argv[argv.length - 1]
  assert.equal(last[last.indexOf('--resume') + 1], saved.sessionId)
  await until(() => store.read(saved.id)!.messages.length === 4)
  assert.equal(store.list().length, 1, '같은 기록에 이어 쓴다')
  cm.disposeAll()
})

test('ChatManager.openChatLog: 세션 id가 없으면 새 대화로 이어 쓴다는 안내, 폴더가 없으면 거부', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cl-'))
  const store = new ChatLogStore(join(dir, 'chats'))
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm.chatLog = store
  cm.restoreEnv = () => ({ profileExists: () => true, profileDir: () => null, dirExists: (p) => p === dir, fileExists: () => true })
  const a = rec({ cwd: dir, sessionId: undefined, messages: [{ role: 'user', text: '질문', at: 5 }] })
  store.write(a)
  const r = cm.openChatLog(a.id)
  assert.ok(r.ok)
  const h = cm.history(r.ok ? r.info.id : '')
  assert.equal(h[h.length - 1].type, 'notice')
  const b = rec({ cwd: join(dir, '없음'), messages: [{ role: 'user', text: '질문', at: 5 }] })
  store.write(b)
  const r2 = cm.openChatLog(b.id)
  assert.equal(r2.ok, false)
  cm.disposeAll()
})

test('원격 chats.list / chats.open: 인자 검사, 폰에 가는 정보 정리, 열린 대화 상한', async () => {
  const id = randomUUID()
  const info: ChatInfo = { id: 'c1', agent: 'claude', profile: 'work', cwd: '/Users/x/secret', title: '빌드', role: 'chat', status: 'idle', rulesInjected: 'RULES', commandLine: 'claude', sessionId: 'sid' }
  const logs: ChatLogSummary[] = [{ id, agent: 'claude', title: '빌드', createdAt: 1, updatedAt: 2, count: 2, lastText: '답', lastRole: 'assistant', resumable: true }]
  let open = 0
  let list: ChatInfo[] = []
  const b: RemoteBackend = {
    chatList: () => list, chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [], permPending: () => [], permRespond: () => {},
    chatLogs: () => logs,
    chatLogOpen: () => (open++, { ok: true, info, alreadyOpen: false })
  }
  const call = makeCall(b)
  assert.deepEqual(await call('chats.list', []), logs)
  await assert.rejects(call('chats.open', ['../x']))
  await assert.rejects(call('chats.open', [id, '/tmp']))
  await assert.rejects(call('chats.open', [42]))
  const r = (await call('chats.open', [id])) as { info: ChatInfo }
  assert.equal(open, 1)
  assert.equal(r.info.cwd, '')
  assert.equal(r.info.sessionId, undefined)
  assert.equal(r.info.commandLine, '')
  list = Array.from({ length: 30 }, (_, i) => ({ ...info, id: `x${i}` }))
  await assert.rejects(call('chats.open', [id]), /너무 많아요/)
  // 이미 열린 기록은 상한과 상관없이 연다
  logs[0].openChatId = 'c1'
  await call('chats.open', [id])
  // 기능이 없는 백엔드는 거부
  const bare = makeCall({ ...b, chatLogs: undefined, chatLogOpen: undefined })
  await assert.rejects(bare('chats.list', []))
  await assert.rejects(bare('chats.open', [id]))
})

test('폰 화면: 채팅 탭과 목록 영역이 있고 클라이언트 JS가 문법 오류 없이 읽힌다', () => {
  const html = String(ASSETS['/index.html'].body)
  assert.ok(html.includes('id="tab-chats"') && html.includes('id="v-chats"') && html.includes('id="chatsPane"'))
  // 하단 바 순서: 세션, 채팅, 승인
  assert.ok(html.indexOf('id="tab-list"') < html.indexOf('id="tab-chats"') && html.indexOf('id="tab-chats"') < html.indexOf('id="tab-perms"'))
  const js = String(ASSETS['/app.js'].body)
  assert.doesNotThrow(() => new Function(js))
  assert.ok(js.includes("rpc('chats.list')") && js.includes("rpc('chats.open'"))
})
