import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { agyStepFromPayload, readAgyConversation } from '../../src/main/agy-history'
import { backfillChats, defaultSources, importedRecordId, parseAgySession } from '../../src/main/chat-import'
import { ChatLogStore } from '../../src/main/chat-log'
import { ChatManager } from '../../src/main/chat'
import { MAX_BULK_DELETE, makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import type { ChatLogRecord } from '../../src/shared/types'

// 가짜 agy 대화 DB. 실제 agy 1.6.x의 테이블·protobuf 필드 번호만 따르고 내용은 지어낸 것이다
const CWD = join(homedir(), 'Work')
const RULES = '[절대 규칙 — 반드시 지킬 것]\n규칙 본문\n[/절대 규칙]\n\n'

function vint(n: number): number[] {
  const out: number[] = []
  do {
    let b = n % 128
    n = Math.floor(n / 128)
    if (n > 0) b |= 0x80
    out.push(b)
  } while (n > 0)
  return out
}
type PB = [number, number | string | Uint8Array]
function pb(fields: PB[]): Uint8Array {
  const out: number[] = []
  for (const [f, v] of fields) {
    if (typeof v === 'number') out.push(...vint(f * 8), ...vint(v))
    else {
      const b = typeof v === 'string' ? Buffer.from(v, 'utf8') : v
      out.push(...vint(f * 8 + 2), ...vint(b.length), ...b)
    }
  }
  return Uint8Array.from(out)
}
const meta = (sec: number): PB => [5, pb([[1, pb([[1, sec], [2, 250_000_000]])], [3, 4], [12, randomUUID()]])]
const userStep = (text: string, sec: number) => ({ type: 14, payload: pb([[1, 14], [4, 3], meta(sec), [19, pb([[2, text], [3, pb([[1, text]])]])]]) })
const answerStep = (text: string, sec: number) => ({ type: 15, payload: pb([[1, 15], meta(sec), [20, pb([[1, text], [3, '생각 중'], [8, text]])]]) })
const toolStep = (sec: number) => ({ type: 15, payload: pb([[1, 15], meta(sec), [20, pb([[3, '파일을 읽자'], [7, pb([[1, 'call_1'], [2, 'read_file'], [3, '{"Path":"/x"}']])]])]]) })
const innerStep = (sec: number) => ({ type: 101, payload: pb([[1, 101], meta(sec), [114, pb([[1, '[Message] 내부 알림']])]]) })

function fakeAgyDb(home: string, id: string, o: { cwd?: string; steps: { type: number; payload: Uint8Array }[] }): string {
  const dir = join(home, 'conversations')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${id}.db`)
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE trajectory_meta (trajectory_id text, cascade_id text, trajectory_type integer, source integer, PRIMARY KEY (trajectory_id))')
  db.exec('CREATE TABLE steps (idx integer, step_type integer NOT NULL DEFAULT 0, status integer NOT NULL DEFAULT 0, has_subtrajectory numeric NOT NULL DEFAULT false, metadata blob, error_details blob, permissions blob, task_details blob, render_info blob, step_payload blob, step_format integer NOT NULL DEFAULT 0, PRIMARY KEY (idx))')
  db.exec('CREATE TABLE trajectory_metadata_blob (id text DEFAULT "main", data blob, PRIMARY KEY (id))')
  const ins = db.prepare('INSERT INTO steps (idx, step_type, step_payload) VALUES (?, ?, ?)')
  o.steps.forEach((s, i) => ins.run(i, s.type, s.payload))
  if (o.cwd !== undefined)
    db.prepare('INSERT INTO trajectory_metadata_blob (id, data) VALUES (?, ?)').run('main', pb([[1, pb([[1, `file://${o.cwd}`], [3, 'file:///Users/x/Library/Application Support/Maero/attachments/a']])], [4, 'default-cli-project']]))
  db.close()
  return file
}

const T0 = 1_797_739_423 // 2026-12-20

test('agy 대화 DB: 사용자 글·응답 본문과 시각만 읽고, 생각·도구·내부 단계는 뺀다. 작업 폴더는 메타데이터의 첫 file:// URI', () => {
  const home = mkdtempSync(join(tmpdir(), 'agy-'))
  const id = randomUUID()
  const file = fakeAgyDb(home, id, {
    cwd: CWD,
    steps: [userStep(RULES + '@/Users/x/Library/Application\\ Support/Maero/attachments/a/p\\ 1.png 이 사진 봐 줘', T0), toolStep(T0 + 1), answerStep('첫 문단', T0 + 2), answerStep('둘째 문단', T0 + 3), innerStep(T0 + 4), userStep('고마워', T0 + 10), answerStep('천만에요', T0 + 11)]
  })
  const c = readAgyConversation(file)!
  assert.equal(c.conversationId, id)
  assert.equal(c.cwd, CWD)
  assert.equal(c.steps.length, 5, '도구만 있는 응답 단계·내부 단계는 빠진다')
  assert.equal(c.steps[0].at, T0 * 1000 + 250)
  const s = parseAgySession(c)
  assert.equal(s.agent, 'gemini')
  assert.equal(s.kind, 'chat')
  assert.equal(s.sessionId, id)
  assert.deepEqual(s.messages.map((m) => [m.role, m.text]), [['user', '이 사진 봐 줘'], ['assistant', '첫 문단\n\n둘째 문단'], ['user', '고마워'], ['assistant', '천만에요']])
  const all = JSON.stringify(s.messages)
  for (const bad of ['규칙 본문', '생각 중', 'read_file', '내부 알림', 'attachments']) assert.ok(!all.includes(bad), bad)
  // 모르는 형식의 payload는 건너뛴다
  assert.equal(agyStepFromPayload(14, Uint8Array.from([0xff, 0xff])), null)
  assert.equal(readAgyConversation(join(home, 'nope.db')), null)
})

test('agy 분류: IDE 표식(규칙 블록) 없는 대화·작업자(역할 지시문)·테스트 폴더·내부 대화(사용자 입력 없음)는 채팅이 아니다', () => {
  const home = mkdtempSync(join(tmpdir(), 'agy-'))
  const kind = (cwd: string, steps: { type: number; payload: Uint8Array }[]) => parseAgySession(readAgyConversation(fakeAgyDb(home, randomUUID(), { cwd, steps }))!).kind
  assert.equal(kind(CWD, [userStep('터미널에서 직접 연 agy', T0), answerStep('답', T0 + 1)]), 'other')
  assert.equal(kind(CWD, [userStep(RULES.replace('규칙 본문', '규칙\n\n# 역할: 작업자 (Maero)\n너는 작업자다'), T0), answerStep('보고', T0 + 1)]), 'worker')
  assert.equal(kind('/private/tmp/agytest', [userStep(RULES + '테스트', T0), answerStep('답', T0 + 1)]), 'other')
  assert.equal(kind(CWD, [answerStep('내부 요약', T0)]), 'other')
  assert.equal(kind(CWD, [userStep(RULES + '진짜 채팅', T0), answerStep('답', T0 + 1)]), 'chat')
})

test('backfillChats: Gemini(agy) 일반 채팅만 가져오고(에이전트 gemini·가져옴·0600) 작업자·오케스트레이션 이력 세션은 뺀다, 다시 돌려도 같다', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-bf-'))
  const home = join(root, '.gemini', 'antigravity-cli')
  const chat = randomUUID()
  const worker = randomUUID()
  const histWorker = randomUUID()
  fakeAgyDb(home, chat, { cwd: CWD, steps: [userStep(RULES + '알림 설정 바꾸자', T0), answerStep('좋아요', T0 + 5)] })
  fakeAgyDb(home, worker, { cwd: CWD, steps: [userStep(RULES + '# 역할: 작업자 (Maero)\n일 해', T0), answerStep('완료', T0 + 1)] })
  fakeAgyDb(home, histWorker, { cwd: CWD, steps: [userStep(RULES + '조사해 줘', T0), answerStep('보고', T0 + 1)] })
  const sources = defaultSources(root, [{ agent: 'gemini', name: 'default', dir: null }, { agent: 'gemini', name: 'work', dir: join(root, 'p') }])
  assert.deepEqual(sources, [{ agent: 'gemini', profile: 'default', home }], 'agy는 프로필과 상관없이 폴더 하나')
  const store = new ChatLogStore(join(root, 'chats'))
  const stateFile = join(root, 'chat-import.json')
  const r = backfillChats({ store, sources, stateFile, excludeSessionIds: [histWorker] })
  assert.equal(r.imported.length, 1)
  assert.equal(r.skipped.worker, 2, '역할 지시문 작업자 + 오케스트레이션 이력의 작업자 세션 id')
  const rec = store.read(importedRecordId('gemini', chat))!
  assert.equal(rec.agent, 'gemini')
  assert.equal(rec.imported, true)
  assert.equal(rec.sessionId, chat)
  assert.equal(rec.title, '알림 설정 바꾸자')
  assert.equal(rec.createdAt, T0 * 1000 + 250)
  assert.equal(statSync(join(root, 'chats', `${rec.id}.json`)).mode & 0o777, 0o600)
  const again = backfillChats({ store, sources, stateFile, excludeSessionIds: [histWorker] })
  assert.equal(again.scanned, 0)
  assert.equal(again.imported.length, 0)
  assert.equal(store.list().length, 1)
  // 실시간 기록(IDE에서 연 Gemini 채팅)이 이미 같은 conversation id를 갖고 있으면 가져오지 않는다
  const root2 = mkdtempSync(join(tmpdir(), 'agy-bf2-'))
  const store2 = new ChatLogStore(join(root2, 'chats'))
  store2.write({ version: 1, id: randomUUID(), agent: 'gemini', profile: 'default', cwd: CWD, title: '실시간', createdAt: 1, updatedAt: 2, sessionId: chat, messages: [{ role: 'user', text: '알림 설정 바꾸자', at: 1 }] })
  const r2 = backfillChats({ store: store2, sources, stateFile: join(root2, 's.json'), excludeSessionIds: [histWorker] })
  assert.equal(r2.imported.length, 0)
  assert.equal(r2.skipped.duplicate, 1)
})

const rec = (o: Partial<ChatLogRecord> = {}): ChatLogRecord => ({ version: 1, id: randomUUID(), agent: 'gemini', profile: 'default', cwd: CWD, title: '대화', createdAt: 1, updatedAt: 2, messages: [{ role: 'user', text: '질문', at: 1 }, { role: 'assistant', text: '답', at: 2 }], ...o })

test('채팅 삭제: .trash로 옮기고(영구 삭제 아님) 삭제 표시를 남겨 재백필이 다시 가져오지 않는다, 되살리면 표시도 지운다', () => {
  const root = mkdtempSync(join(tmpdir(), 'chatdel-'))
  const home = join(root, '.gemini', 'antigravity-cli')
  const conv = randomUUID()
  fakeAgyDb(home, conv, { cwd: CWD, steps: [userStep(RULES + '지울 대화', T0), answerStep('답', T0 + 1)] })
  const store = new ChatLogStore(join(root, 'chats'))
  // IDE가 실시간으로 기록한 Gemini 채팅 (가져온 적 없음: 가져오기 상태의 imported 목록에 없다)
  const live = rec({ sessionId: conv })
  store.write(live)
  store.trash(live.id)
  assert.ok(!existsSync(join(root, 'chats', `${live.id}.json`)))
  assert.ok(existsSync(join(root, 'chats', '.trash', `${live.id}.json`)), '휴지통에 남는다')
  assert.equal(statSync(join(root, 'chats', '.deleted.json')).mode & 0o777, 0o600)
  assert.deepEqual([...store.deletedKeys()], [`gemini:${conv}`])
  assert.ok(!readFileSync(join(root, 'chats', '.deleted.json'), 'utf8').includes('지울 대화'), '삭제 표시에는 본문이 없다')
  assert.equal(store.list().length, 0)
  // 가져오기 상태가 없어도(처음부터 다시 돌려도) 삭제 표시 때문에 다시 들어오지 않는다
  const sources = defaultSources(root, [{ agent: 'gemini', name: 'default', dir: null }])
  const r = backfillChats({ store, sources, stateFile: join(root, 'fresh.json') })
  assert.equal(r.imported.length, 0)
  assert.equal(r.skipped.deleted, 1)
  assert.equal(store.list().length, 0)
  // 가져온 채팅을 지운 경우도 같다 (기록 id가 세션 id로 정해진다)
  const conv2 = randomUUID()
  fakeAgyDb(home, conv2, { cwd: CWD, steps: [userStep(RULES + '가져온 대화', T0), answerStep('답', T0 + 1)] })
  const r2 = backfillChats({ store, sources, stateFile: join(root, 'fresh.json') })
  assert.equal(r2.imported.length, 1)
  store.trash(importedRecordId('gemini', conv2))
  assert.equal(backfillChats({ store, sources, stateFile: join(root, 'fresh2.json') }).imported.length, 0)
  // 되살리기
  assert.equal(store.restore(live.id), true)
  assert.equal(store.read(live.id)!.title, '대화')
  assert.ok(!store.deletedKeys().has(`gemini:${conv}`))
  assert.equal(store.restore(live.id), false, '이미 되살린 것은 다시 안 된다')
  assert.throws(() => store.trash('../x'))
})

test('ChatManager.deleteChatLog: 실행 중이면 거부, 쉬는 열린 채팅은 닫고 옮기며 닫을 때 기록을 다시 쓰지 않는다, restoreChatLog로 되살린다', () => {
  const root = mkdtempSync(join(tmpdir(), 'chatdel-cm-'))
  const store = new ChatLogStore(join(root, 'chats'))
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm.chatLog = store
  let changed = 0
  cm.onChatLogChanged = () => changed++
  cm.restoreEnv = () => ({ profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true })
  const a = rec({ agent: 'claude', cwd: root, sessionId: 'sid-a' })
  store.write(a)
  const opened = cm.openChatLog(a.id)
  assert.ok(opened.ok)
  const chatId = opened.ok ? opened.info.id : ''
  ;(cm.get(chatId)!.info as { status: string }).status = 'running'
  const busy = cm.deleteChatLog(a.id)
  assert.equal(busy.ok, false)
  assert.ok(!busy.ok && busy.running && /먼저 중지/.test(busy.reason))
  assert.ok(store.read(a.id), '실행 중이면 그대로')
  ;(cm.get(chatId)!.info as { status: string }).status = 'idle'
  assert.deepEqual(cm.deleteChatLog(a.id), { ok: true })
  assert.equal(cm.get(chatId), undefined, '열린 세션은 닫힌다')
  assert.equal(store.read(a.id), null)
  assert.ok(existsSync(join(root, 'chats', '.trash', `${a.id}.json`)))
  assert.ok(!cm.chatLogList().some((g) => g.id === a.id), '목록에서 빠진다')
  assert.ok(changed > 0)
  assert.equal(cm.deleteChatLog(a.id).ok, false, '없는 기록')
  assert.deepEqual(cm.restoreChatLog(a.id), { ok: true })
  assert.ok(cm.chatLogList().some((g) => g.id === a.id))
  assert.equal(cm.restoreChatLog(a.id).ok, false)
})

test('원격 chats.delete / chats.restore: UUID 인자 하나만, 백엔드 거부는 오류로, 기능이 없으면 받지 않는다', async () => {
  const id = randomUUID()
  const calls: string[] = []
  const b: RemoteBackend = {
    chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [], permPending: () => [], permRespond: () => {},
    chatLogDelete: (x) => (calls.push('del:' + x), x === id ? { ok: true } : { ok: false, reason: '실행 중인 채팅은 먼저 중지해 주세요.', running: true }),
    chatLogRestore: (x) => (calls.push('res:' + x), { ok: true })
  }
  const call = makeCall(b)
  assert.deepEqual(await call('chats.delete', [id]), { ok: true })
  assert.deepEqual(await call('chats.restore', [id]), { ok: true })
  await assert.rejects(call('chats.delete', [randomUUID()]), /먼저 중지/)
  await assert.rejects(call('chats.delete', ['../x']), /bad argument/)
  await assert.rejects(call('chats.delete', [id, 'x']), /bad argument/)
  await assert.rejects(call('chats.restore', [42]), /bad argument/)
  assert.equal(calls.length, 3)
  const bare = makeCall({ ...b, chatLogDelete: undefined, chatLogRestore: undefined })
  await assert.rejects(bare('chats.delete', [id]), /not allowed/)
  await assert.rejects(bare('chats.restore', [id]), /not allowed/)
})

test('폰 채팅 목록 삭제 UI: 행 왼쪽 밀기·더보기 "채팅 삭제"·앱 확인 시트(빨간 버튼)·실행 중 중지 안내·실행 취소 토스트', () => {
  const css = String(ASSETS['/app.css'].body)
  assert.match(css, /\.sw \.del\{[^}]*background:var\(--bad\)[^}]*color:var\(--on-bad\)/)
  assert.match(css, /\.sw\.on \.del,\.sw\.drag \.del\{visibility:visible\}/, '삭제 버튼은 밀었을 때만 보인다')
  assert.match(css, /\.sw \+ \.sw > \.row::before/, '행 구분선 유지')
  const js = String(ASSETS['/app.js'].body)
  assert.doesNotThrow(() => new Function(js))
  assert.ok(js.includes("rpc('chats.delete', [c.id])") && js.includes("rpc('chats.restore', [c.id])"))
  assert.ok(js.includes("ok: '채팅 삭제', danger: true"), '확인 시트의 빨간 버튼에 동작 이름')
  assert.ok(js.includes("menuItem('end del', 'trash', '채팅 삭제'"), '채팅 더보기 메뉴')
  assert.ok(js.includes("label: '실행 취소'"))
  assert.ok(js.includes("ok: '작업 중지'"), '실행 중이면 먼저 중지 안내')
  const del = js.slice(js.indexOf('function askDeleteLog'), js.indexOf('function deleteLog'))
  assert.ok(del.includes('confirmSheet(') && !/[^.\w]confirm\(/.test(del), '네이티브 confirm() 대신 앱 확인 시트')
})

test('ChatManager.deleteChatLogs: 실행 중인 것만 거부하고 나머지는 지운다, 바뀜 알림은 한 번', () => {
  const root = mkdtempSync(join(tmpdir(), 'chatdel-many-'))
  const store = new ChatLogStore(join(root, 'chats'))
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm.chatLog = store
  let changed = 0
  cm.onChatLogChanged = () => changed++
  cm.restoreEnv = () => ({ profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true })
  const a = rec({ agent: 'claude', cwd: root, sessionId: 'sid-a' })
  const b = rec()
  const c = rec()
  for (const r of [a, b, c]) store.write(r)
  const opened = cm.openChatLog(a.id)
  assert.ok(opened.ok)
  ;(cm.get(opened.ok ? opened.info.id : '')!.info as { status: string }).status = 'running'
  const missing = randomUUID()
  const rs = cm.deleteChatLogs([a.id, b.id, missing, c.id])
  assert.equal(rs.length, 4)
  assert.ok(!rs[0].ok && rs[0].running, '실행 중이면 그 id만 거부')
  assert.ok(rs[1].ok && rs[3].ok)
  assert.equal(rs[2].ok, false, '없는 기록')
  assert.ok(store.read(a.id))
  assert.equal(store.read(b.id), null)
  assert.equal(store.read(c.id), null)
  assert.ok(existsSync(join(root, 'chats', '.trash', `${b.id}.json`)), '개별 삭제와 같이 휴지통으로')
  assert.equal(changed, 1, '알림은 끝에 한 번')
  assert.equal(cm.onChatLogChanged !== null, true, '알림 함수는 되돌려 놓는다')
  changed = 0
  assert.deepEqual(cm.deleteChatLogs([]), [])
  assert.equal(changed, 0, '지운 것이 없으면 알리지 않는다')
})

test('원격 chats.deleteMany: UUID 배열(최대 200개)만, 없는·실행 중인 id는 건너뛰고 결과 반환, 기능이 없으면 받지 않는다', async () => {
  const ok1 = randomUUID(), ok2 = randomUUID(), busy = randomUUID(), gone = randomUUID()
  const seen: string[][] = []
  const b: RemoteBackend = {
    chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [], permPending: () => [], permRespond: () => {},
    chatLogDelete: () => ({ ok: true }),
    chatLogDeleteMany: (ids) => (seen.push(ids), ids.map((x) => x === busy ? { ok: false as const, reason: '실행 중인 채팅은 먼저 중지해 주세요.', running: true } : x === gone ? { ok: false as const, reason: '채팅을 찾을 수 없습니다.' } : { ok: true as const }))
  }
  const call = makeCall(b)
  // 정상: 중복은 한 번만, 실행 중·없는 id는 실패 목록으로
  const r = await call('chats.deleteMany', [[ok1, busy, ok2, gone, ok1]])
  assert.deepEqual(r, { deleted: 2, deletedIds: [ok1, ok2], failed: [{ id: busy, reason: '실행 중인 채팅은 먼저 중지해 주세요.', running: true }, { id: gone, reason: '채팅을 찾을 수 없습니다.' }] })
  assert.deepEqual(seen[0], [ok1, busy, ok2, gone])
  // 빈 목록: 백엔드를 부르지 않고 0개
  assert.deepEqual(await call('chats.deleteMany', [[]]), { deleted: 0, deletedIds: [], failed: [] })
  assert.equal(seen.length, 1)
  // 상한
  const max = Array.from({ length: MAX_BULK_DELETE }, () => randomUUID())
  assert.equal(MAX_BULK_DELETE, 200)
  assert.equal(((await call('chats.deleteMany', [max])) as { deleted: number }).deleted, 200)
  await assert.rejects(call('chats.deleteMany', [[...max, randomUUID()]]), /bad argument/)
  // 잘못된 형식: 하나라도 UUID가 아니면 전체 거부(아무것도 지우지 않음)
  const before = seen.length
  await assert.rejects(call('chats.deleteMany', [[ok1, '../x']]), /bad argument/)
  await assert.rejects(call('chats.deleteMany', [[ok1, 42]]), /bad argument/)
  await assert.rejects(call('chats.deleteMany', [ok1]), /bad argument/, '배열이 아님')
  await assert.rejects(call('chats.deleteMany', [[ok1], 'x']), /bad argument/, '인자 둘')
  await assert.rejects(call('chats.deleteMany', []), /bad argument/)
  assert.equal(seen.length, before)
  await assert.rejects(makeCall({ ...b, chatLogDeleteMany: undefined })('chats.deleteMany', [[ok1]]), /not allowed/)
})

test('폰 채팅 목록 선택 삭제 UI: 선택 버튼·길게 누르기·체크 원·N개 선택됨·전체 선택/해제·삭제(N)·확인 시트·실행 중 제외', () => {
  const html = String(ASSETS['/index.html'].body)
  assert.match(html, /<button id="pickBtn" class="text-btn"[^>]*hidden>선택<\/button>/)
  assert.match(html, /<button id="pickAll"[^>]*>전체 선택<\/button>/)
  assert.match(html, /<div id="pickbar" hidden><button id="pickDel" class="btn danger lg"[^>]*disabled>.*#i-trash.*삭제\(0\)/)
  const css = String(ASSETS['/app.css'].body)
  assert.match(css, /\.pick\.on\{[^}]*background:var\(--acc\)/)
  assert.match(css, /#v-chats\.picking #newBtn/, '선택 모드에서는 새 채팅을 숨긴다')
  assert.match(css, /\.row\.log\.no-pick\{opacity/)
  assert.match(css, /#pickbar\{[^}]*backdrop-filter/, 'Linear 유리 띠')
  const js = String(ASSETS['/app.js'].body)
  assert.doesNotThrow(() => new Function(js))
  assert.ok(js.includes("rpc('chats.deleteMany', [ids])"))
  assert.ok(js.includes("n + '개 선택됨'") && js.includes("'전체 해제' : '전체 선택'") && js.includes("'삭제(' + n + ')'"))
  const ask = js.slice(js.indexOf('function askDeletePicked'), js.indexOf('function deletePicked'))
  assert.ok(ask.includes("title: '채팅 ' + ids.length + '개를 삭제할까요?'") && ask.includes('되돌릴 수 없어요') && ask.includes('danger: true'))
  assert.ok(ask.includes('confirmSheet(') && !/[^.\w]confirm\(/.test(ask), '앱 확인 시트')
  const tog = js.slice(js.indexOf('function togglePick'), js.indexOf("$('#pickBtn').onclick"))
  assert.ok(tog.includes('logRunning(c)') && tog.includes('먼저 작업을 중지'), '실행 중인 채팅은 고를 수 없다')
  assert.ok(js.includes('function pickable() { return st.logs.filter(function (c) { return projIn(c) && !logRunning(c) }) }'), '전체 선택도 실행 중과 안 보이는 프로젝트의 채팅은 제외')
  assert.ok(/swipeRow\(sw, b, function \(\) \{ if \(!picking\) setPicking\(true, c\) \}\)/.test(js), '길게 누르기로 선택 모드')
  assert.ok(js.includes('}, 500)'), '0.5초')
  assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(js + html), '이모지 없음')
})
