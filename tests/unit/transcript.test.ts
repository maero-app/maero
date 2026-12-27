// 오케스트레이션 대화 본문: 저장 → 재시작 → 복원, 강제 종료, 옛 대화 가져오기, 긴 대화, 삭제·되살리기, 비밀값 가림. 대화는 모두 지어낸 것이다.
import { test as nodeTest } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { CUT_NOTICE, TranscriptStore, WORKER_LIMITS, transcriptEvents, workerTranscript } from '../../src/main/transcript-store'
import { importClaude, importTranscript } from '../../src/main/transcript-import'
import { claudeProjectDirName, type RestoreEnv } from '../../src/main/session-restore'
import { SessionStore } from '../../src/main/session-store'
import { ChatManager } from '../../src/main/chat'
import { ATTACH_ROOT } from '../../src/main/attachments'
import { makeCall, phonePageEvent, type RemoteBackend } from '../../src/main/remote/service'
import { setWriteGuard } from '../../src/main/write-guard'
import type { ChatEvent, ChatPage, SessionRecord } from '../../src/shared/types'

/** 강제 종료 시험이 띄운 자식에서는 시험을 돌리지 않는다 (맨 아래 TR_CHILD) */
const test: typeof nodeTest = process.env.TR_CHILD ? ((() => undefined) as unknown as typeof nodeTest) : nodeTest
const tmp = (): string => mkdtempSync(join(tmpdir(), 'tr-'))
const user = (text: string, o: object = {}): ChatEvent => ({ type: 'user', text, prepended: false, at: 1000, ...o })
const answer = (key: string, text: string): ChatEvent => ({ type: 'text', msgId: key, key, text, at: 2000 })
const texts = (l: ChatEvent[]): string[] => l.map((e) => (e.type === 'user' ? `나: ${e.text}` : e.type === 'text' || e.type === 'text-delta' ? `답: ${e.text}` : e.type === 'notice' ? `- ${e.text}` : e.type))
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, ms = 8000): Promise<void> {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과')
    await wait(20)
  }
}

test('저장: 사용자 말·답·출처·시각만 남고, 비밀값은 가리고, 0600·0700이다', () => {
  const s = new TranscriptStore(join(tmp(), 'transcripts'))
  const id = randomUUID()
  const log = s.open(id, 'main', { fresh: true })
  const att = { name: 'a.png', mime: 'image/png', size: 3, kind: 'image' as const, path: join(ATTACH_ROOT, 'old', 'a.png'), thumb: 'data:image/png;base64,AAAA' }
  log.event(user('열쇠는 sk-abcdefghijklmnopqrstuv 이고 password=hunter2', { attachments: [att, { ...att, path: '/etc/passwd' }] }))
  log.status(true)
  log.event({ type: 'tool', toolId: 't', name: 'Bash', input: '도구 입력', status: 'done', output: '도구 출력' })
  log.event(answer('k1', 'token: abcdef 받았어요'))
  log.event(user('[마에로 자동 전달] 끝난 작업 1건', { source: 'auto-delivery' }))
  log.event(answer('k2', '초안'))
  log.event(answer('k2', '최종본'))
  log.status(false)
  log.close()
  const file = join(s.dir, id, 'main.jsonl')
  const raw = readFileSync(file, 'utf8')
  assert.ok(!/sk-abc|hunter2|abcdef|도구|base64/.test(raw))
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(statSync(join(s.dir, id)).mode & 0o777, 0o700)
  const past = s.open(id, 'main', { fresh: false }).past()
  assert.deepEqual(texts(past).slice(1), ['답: token: [가림] 받았어요', '나: [마에로 자동 전달] 끝난 작업 1건', '답: 최종본'])
  const [u, a, d] = past as Extract<ChatEvent, { type: 'user' }>[]
  assert.equal(u.at, 1000)
  assert.equal(a.at, 2000)
  assert.equal(d.source, 'auto-delivery')
  assert.deepEqual(u.attachments?.map((x) => x.path), [att.path], '첨부 폴더 밖 경로는 되살리지 않는다')
  assert.throws(() => s.open('../x', 'main', { fresh: true }))
  assert.throws(() => s.open(id, '../x', { fresh: true }))
})

test('강제 종료: 마지막 말과 쓰는 중이던 답이 남고 끊긴 자리를 표시한다', async () => {
  const dir = join(tmp(), 'transcripts')
  const id = randomUUID()
  // 이 시험 파일 자신을 자식으로 띄워 진짜 SIGKILL로 죽인다
  const child = spawn(process.execPath, [import.meta.filename], { env: { ...process.env, TR_CHILD: JSON.stringify({ dir, id }), NODE_TEST_CONTEXT: '' }, stdio: 'ignore' })
  const part = join(dir, id, 'main.part')
  await until(() => existsSync(part))
  child.kill('SIGKILL')
  await new Promise((r) => child.once('exit', r))
  const s = new TranscriptStore(dir)
  const want = ['나: 마지막 말', '답: 쓰는 중이던 답', `- ${CUT_NOTICE}`]
  const log = s.open(id, 'main', { fresh: false })
  assert.deepEqual(texts(log.past()), want)
  assert.ok(!existsSync(part))
  assert.equal(statSync(join(dir, id, 'main.jsonl')).mode & 0o777, 0o600)
  // 이어서 말하고 다시 켜도 끊김 표시는 제자리에 한 번뿐이다
  log.event(user('이어서'))
  log.status(true)
  log.event(answer('n', '네'))
  log.status(false)
  log.close()
  assert.deepEqual(texts(log.past()), want, '이번에 온 말은 지난 대화에 섞이지 않는다')
  assert.deepEqual(texts(s.open(id, 'main', { fresh: false }).past()), [...want, '나: 이어서', '답: 네'])
})

test('반쪽 줄·깨진 줄이 있어도 나머지는 읽고, 최종본을 쓴 직후 끊긴 조각은 겹치지 않는다', () => {
  const dir = join(tmp(), 'transcripts')
  const id = randomUUID()
  mkdirSync(join(dir, id), { recursive: true })
  const l = (o: object): string => JSON.stringify(o) + '\n'
  writeFileSync(join(dir, id, 'main.jsonl'), l({ t: 'h', v: 1, full: true }) + '깨짐\n' + l({ t: 'u', at: 1, text: '안녕' }) + l({ t: 'a', at: 2, key: 'k', text: '끝까지 쓴 답' }) + '{"t":"u","te')
  writeFileSync(join(dir, id, 'main.part'), JSON.stringify({ t: 'a', at: 2, key: 'k', text: '끝까지' }))
  const s = new TranscriptStore(dir)
  const log = s.open(id, 'main', { fresh: false })
  assert.deepEqual(texts(log.past()), ['나: 안녕', '답: 끝까지 쓴 답'])
  log.event(user('다음'))
  log.close()
  assert.deepEqual(texts(s.open(id, 'main', { fresh: false }).past()), ['나: 안녕', '답: 끝까지 쓴 답', '나: 다음'])
})

test('상한: 파일은 셋까지만 커지고 최근 대화가 남는다. 옛 인스턴스는 쓰지 못한다', () => {
  const s = new TranscriptStore(join(tmp(), 'transcripts'))
  const id = randomUUID()
  const name = workerTranscript(randomUUID())
  const log = s.open(id, name, { fresh: true })
  const long = 'ㄱ'.repeat(10_000)
  for (let i = 0; i < 120; i++) log.event(answer('k' + i, `${i} ${long}`))
  log.close()
  const sizes = readdirSync(join(s.dir, id)).map((f) => statSync(join(s.dir, id, f)).size)
  assert.equal(sizes.length, 3)
  assert.ok(sizes.every((n) => n < WORKER_LIMITS.bytes + 60_000))
  const past = texts(s.open(id, name, { fresh: false }).past())
  assert.match(past[past.length - 1], /^답: 119 /)
  assert.ok(past.length > 30 && past.length < 60)
  assert.equal(transcriptEvents(Array.from({ length: 50 }, (_, i) => ({ t: 'u' as const, at: i, text: String(i) })), 10).length, 10)
  const before = sizes.reduce((a, b) => a + b)
  setWriteGuard(() => false)
  try {
    const old = s.open(id, name, { fresh: false })
    old.event(user('늦은 말'))
    s.trash(id)
  } finally {
    setWriteGuard(null)
  }
  assert.equal(readdirSync(join(s.dir, id)).reduce((a, f) => a + statSync(join(s.dir, id, f)).size, 0), before)
})

// ── 옛 대화 가져오기 ──
const jl = (rows: object[]): string => rows.map((r) => JSON.stringify(r) + '\n').join('')
let clock = Date.parse('2026-01-01T00:00:00Z')
const at = (): string => new Date((clock += 1000)).toISOString()
const cu = (text: string, o: object = {}): object => ({ type: 'user', uuid: randomUUID(), timestamp: at(), message: { role: 'user', content: [{ type: 'text', text }] }, ...o })
const ca = (text: string, o: object = {}, stop = 'end_turn'): object => ({ type: 'assistant', timestamp: at(), message: { id: randomUUID(), model: 'claude-x', stop_reason: stop, content: [{ type: 'text', text }] }, ...o })

test('가져오기(Claude): 사람 말과 답만, 안내·도구·생각·압축 요약·다른 갈래는 뺀다', async () => {
  const f = join(tmp(), 's.jsonl')
  const dup = randomUUID()
  writeFileSync(f, jl([
    { type: 'system', subtype: 'init', timestamp: at() },
    cu('[절대 규칙 — 반드시 지킬 것]\n숨길 규칙\n[/절대 규칙]\n\n첫 질문'),
    { type: 'assistant', timestamp: at(), message: { stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '숨길 생각' }] } },
    ca('찾아볼게요', {}, 'tool_use'),
    { type: 'assistant', timestamp: at(), message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: '숨길 명령' } }] } },
    { type: 'user', timestamp: at(), toolUseResult: {}, message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '숨길 결과' }] }] } },
    { type: 'attachment', timestamp: at(), attachment: { type: 'queued_command', commandMode: 'prompt', source_uuid: dup, prompt: [{ type: 'text', text: '끼워 넣은 말' }] } },
    cu('끼워 넣은 말', { uuid: dup }),
    { type: 'attachment', timestamp: at(), attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: '숨길 알림' } },
    ca('첫 답 "tool_use_id":"x" sk-abcdefghijklmnopqrstuv'),
    cu('숨길 요약', { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
    cu('숨길 안내', { isMeta: true }),
    cu('숨길 동료 글', { origin: { kind: 'peer' } }),
    cu('숨길 작업 알림', { origin: { kind: 'task-notification' } }),
    cu('<command-name>/compact</command-name>'),
    cu('숨길 곁가지', { isSidechain: true }),
    ca('숨길 곁가지 답', { isSidechain: true }),
    ca('숨길 오류', { isApiErrorMessage: true }),
    cu('[마에로 자동 전달]\n[작업자 완료] 하나'),
    ca('확인했어요'),
    cu('사람 표시가 있는 말', { origin: { kind: 'human' } }),
    ca('마지막 답')
  ]))
  const lines = await importClaude(f, 100)
  assert.deepEqual(texts(transcriptEvents(lines, 100)), ['나: 첫 질문', '답: 찾아볼게요', '나: 끼워 넣은 말', '답: 첫 답 "tool_use_id":"x" [비밀값 가림]', '나: [마에로 자동 전달]\n[작업자 완료] 하나', '답: 확인했어요', '나: 사람 표시가 있는 말', '답: 마지막 답'])
  assert.equal(lines.find((l) => l.t === 'u' && l.src === 'auto-delivery') !== undefined, true)
  assert.ok(!JSON.stringify(lines).includes('숨길'))
  assert.equal((await importClaude(f, 3)).length, 3, '최근 것만')
})

test('가져오기: 끝나지 않은 턴은 끊김으로, 사용자가 멈춘 턴은 그대로. 기록이 없으면 빈 목록', async () => {
  const f = join(tmp(), 's.jsonl')
  const last = async (rows: object[]): Promise<string | undefined> => (writeFileSync(f, jl(rows)), (await importClaude(f, 100)).pop()?.t)
  const tool = { type: 'assistant', timestamp: at(), message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name: 'x', input: {} }] } }
  assert.equal(await last([cu('질문'), ca('하는 중', {}, 'tool_use'), tool]), 'cut')
  assert.equal(await last([cu('질문'), ca('끝')]), 'a')
  assert.equal(await last([cu('질문'), ca('하는 중', {}, 'tool_use'), tool, cu('[Request interrupted by user]')]), 'a')
  assert.deepEqual(await importTranscript({ agent: 'claude', cwd: '/none', sessionId: 'nope', home: tmp() }, 10), [])
  assert.deepEqual(await importTranscript({ agent: 'claude', cwd: '/none', sessionId: '../../x', home: tmp() }, 10), [])
})

test('가져오기(Codex): 사용자 말과 답만', async () => {
  const home = tmp()
  mkdirSync(join(home, 'sessions', '2026'), { recursive: true })
  const id = randomUUID()
  const msg = (role: string, text: string): object => ({ type: 'response_item', timestamp: at(), payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } })
  writeFileSync(join(home, 'sessions', '2026', `rollout-x-${id}.jsonl`), jl([{ type: 'session_meta', payload: { id, cwd: '/x' } }, msg('user', '<environment_context>숨김'), msg('user', '일해 줘'), { type: 'response_item', payload: { type: 'function_call_output', output: '숨길 출력' } }, msg('assistant', '했어요')]))
  assert.deepEqual(texts(transcriptEvents(await importTranscript({ agent: 'codex', cwd: '/x', sessionId: id, home }, 10), 10)), ['나: 일해 줘', '답: 했어요'])
})

// ── 지휘자 세션 전체 흐름 ──
const FAKE = (log: string): string => `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGINT', () => process.exit(0))
rl.on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type !== 'user') return
  require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), text: m.message.content }) + '\\n')
  const r = process.argv.indexOf('--resume')
  const id = 'm' + Date.now() + Math.random()
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: r > 0 ? process.argv[r + 1] : 'sess-' + process.pid }))
  if (JSON.stringify(m.message.content).includes('느리게')) {
    console.log(JSON.stringify({ type: 'stream_event', event: { type: 'message_start', message: { id } } }))
    console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '반쯤 쓴 답' } } }))
    return
  }
  console.log(JSON.stringify({ type: 'assistant', message: { id, content: [{ type: 'text', text: '답변입니다' }] } }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, usage: {} })), 20)
})
`
function rig() {
  const dir = tmp()
  const log = join(dir, 'log')
  const bin = join(dir, 'claude')
  writeFileSync(log, '')
  writeFileSync(bin, FAKE(log))
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const home = join(dir, 'cli')
  const env: RestoreEnv = { profileExists: () => true, profileDir: () => home, dirExists: (p) => !p.includes('projects'), fileExists: () => true }
  const store = new SessionStore(join(dir, 'sessions'))
  const bodies = new TranscriptStore(join(dir, 'transcripts'))
  const start = (): ChatManager => {
    const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
    cm.store = store
    cm.transcripts = bodies
    cm.restoreEnv = () => env
    return cm
  }
  return { dir, home, store, bodies, start, sent: () => readFileSync(log, 'utf8') }
}
const idle = (cm: ChatManager, id: string) => (): boolean => cm.get(id)!.info.status === 'done'

test('재시작: 지휘자·작업자 대화가 다시 보이고, 끊긴 답이 표시되고, 모델에는 옛 본문이 가지 않는다', async () => {
  const r = rig()
  const a = r.start()
  const main = a.open({ agent: 'claude', profile: 'default', cwd: r.dir, injectRules: false, role: 'orchestrator' })
  a.send(main.id, '첫 질문')
  await until(idle(a, main.id))
  const w = a.open({ agent: 'claude', profile: 'default', cwd: r.dir, injectRules: false, role: 'worker', title: '일꾼' }, main.id)
  a.send(w.id, '작업해 줘')
  await until(idle(a, w.id))
  a.send(main.id, '느리게 답해 줘')
  await until(() => a.get(main.id)!.lastText() === '반쯤 쓴 답')
  a.flushAll()
  a.disposeAll()
  const id = r.store.list()[0].id
  assert.ok(!readFileSync(join(r.store.dir, `${id}.json`), 'utf8').includes('작업해 줘'), '요약 파일에는 본문이 들어가지 않는다')

  const b = r.start()
  const res = b.restoreOrchestration(id)
  assert.ok(res.ok)
  assert.notEqual(res.main.id, main.id)
  assert.equal(res.main.thread, main.thread, '재시작해도 같은 대화로 알아본다')
  assert.equal(res.workers[0].thread, w.id)
  const want = ['나: 첫 질문', '답: 답변입니다', '나: 느리게 답해 줘', '답: 반쯤 쓴 답', `- ${CUT_NOTICE}`]
  const page = (await b.historyPage(res.main.id))!
  assert.deepEqual(texts(page.events), want)
  assert.equal(page.cursor, null)
  assert.ok(page.events.every((e) => (e.type !== 'user' && e.type !== 'text') || e.at! > 0), '시각')
  assert.deepEqual(texts((await b.historyPage(res.workers[0].id))!.events), ['나: 작업해 줘', '답: 답변입니다'])
  assert.deepEqual(b.history(res.main.id), [], '세션 기록에는 넣지 않는다')
  assert.equal(await b.historyPage(main.id), null, '없는 대화는 빈 대화가 아니다')

  const before = r.sent().length
  b.send(res.main.id, '이어서')
  await until(idle(b, res.main.id))
  const sent = r.sent().slice(before)
  assert.ok(sent.includes('이어서') && !sent.includes('첫 질문') && !sent.includes('답변입니다'))
  assert.deepEqual(texts((await b.historyPage(res.main.id))!.events).slice(0, 7), [...want, '나: 이어서', '답: 답변입니다'])
  // 닫았다가 다시 연 작업자도 같은 내용이다
  b.closeWorker(res.workers[0].id, 'manual', true)
  const again = b.reopenWorker(res.main.id, res.workers[0].id)
  assert.equal(again.thread, w.id)
  assert.deepEqual(texts((await b.historyPage(again.id))!.events), ['나: 작업해 줘', '답: 답변입니다'])
  b.disposeAll()
})

test('이 기능 이전 대화: CLI 기록에서 한 번 가져와 보여 주고 원본은 그대로 둔다', async () => {
  const r = rig()
  const id = randomUUID()
  const rec: SessionRecord = {
    version: 1, kind: 'orchestration', id, title: '옛 작업', titleAuto: true, createdAt: 1, updatedAt: 1, status: 'done', pinned: false, cwd: r.dir, lastMessage: '', lastMessageRole: 'assistant', workerCount: 0,
    main: { agent: 'claude', profile: 'default', sessionId: 'sess-old', injectRules: false }, workers: []
  }
  r.store.write(rec)
  const proj = join(r.home, 'projects', claudeProjectDirName(r.dir))
  mkdirSync(proj, { recursive: true })
  const cli = join(proj, 'sess-old.jsonl')
  writeFileSync(cli, jl([cu('옛 질문'), ca('옛 답')]))
  const raw = readFileSync(cli, 'utf8')
  const a = r.start()
  const res = a.restoreOrchestration(id)
  assert.ok(res.ok)
  assert.deepEqual(texts((await a.historyPage(res.main.id))!.events), ['나: 옛 질문', '답: 옛 답'])
  a.send(res.main.id, '새 질문')
  await until(idle(a, res.main.id))
  a.disposeAll()
  assert.equal(readFileSync(cli, 'utf8'), raw)
  renameSync(cli, cli + '.moved') // 한 번 가져온 뒤에는 CLI 기록을 다시 읽지 않는다
  const b = r.start()
  const again = b.restoreOrchestration(id)
  assert.ok(again.ok)
  assert.deepEqual(texts((await b.historyPage(again.main.id))!.events), ['나: 옛 질문', '답: 옛 답', '나: 새 질문', '답: 답변입니다'])
  b.disposeAll()
})

test('긴 대화: 최근 쪽부터 겹치거나 빠지지 않게 거슬러 올라가고, 폰 RPC도 같다', async () => {
  const r = rig()
  const id = randomUUID()
  r.store.write({ version: 1, kind: 'orchestration', id, title: '긴 작업', titleAuto: true, createdAt: 1, updatedAt: 1, status: 'done', pinned: false, cwd: r.dir, lastMessage: '', lastMessageRole: 'assistant', workerCount: 0, main: { agent: 'claude', profile: 'default', sessionId: 's', injectRules: false }, workers: [] })
  const log = r.bodies.open(id, 'main', { fresh: true })
  for (let i = 0; i < 500; i++) (log.event(user(`질문 ${i}`)), log.event(answer('k' + i, `답 ${i}`)))
  log.close()
  const cm = r.start()
  const res = cm.restoreOrchestration(id)
  assert.ok(res.ok)
  cm.send(res.main.id, '새 질문')
  await until(idle(cm, res.main.id))
  const b = { chatList: () => cm.list(), chatHistory: (x: string) => cm.history(x), chatPage: (x: string, n?: number) => cm.historyPage(x, n) } as unknown as RemoteBackend
  const call = makeCall(b)
  let all: ChatEvent[] = []
  let before: number | undefined
  let pages = 0
  for (;;) {
    const p = (await call('chat.page', before ? [res.main.id, before] : [res.main.id])) as ChatPage
    if (!pages) assert.equal(texts(p.events.filter((e) => e.type === 'user')).pop(), '나: 새 질문')
    assert.ok(p.events.length <= 80, '한 쪽은 작다')
    all = [...p.events, ...all]
    pages++
    if (!p.cursor) break
    before = p.cursor
  }
  assert.ok(pages > 10)
  assert.deepEqual(all.filter((e) => e.type === 'user').map((e) => (e as { text: string }).text), [...Array.from({ length: 500 }, (_, i) => `질문 ${i}`), '새 질문'])
  const keys = all.flatMap((e) => (e.type === 'text' ? [e.key] : []))
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(await call('chat.page', ['없는-대화']), null)
  for (const bad of [[res.main.id, 0], [res.main.id, 1.5], [res.main.id, 'x'], [1], [res.main.id, 1, 2]]) await assert.rejects(call('chat.page', bad), /bad argument/)
  cm.disposeAll()
})

test('폰: 재시작 전 첨부는 옛 폴더 주소로, 도구 글은 짧게, 경로는 빼고 보낸다', () => {
  const ev = phonePageEvent(user('사진', { attachments: [{ name: 'a.png', mime: 'image/png', size: 1, kind: 'image', path: join(ATTACH_ROOT, 'old-chat', 'x.png') }] }), 'new-chat')
  const s = JSON.stringify(ev)
  assert.ok(s.includes('/api/attach/old-chat/x.png') && !s.includes(ATTACH_ROOT))
  const t = phonePageEvent({ type: 'tool', toolId: 't', name: 'x', input: 'a'.repeat(9000), output: 'b'.repeat(9000), status: 'done' }, 'c') as Extract<ChatEvent, { type: 'tool' }>
  assert.equal(t.input.length + t.output!.length, 4000)
})

test('삭제·되살리기: 요약과 본문이 함께 휴지통으로 갔다가 돌아온다. 정리는 열린 것·고정한 것을 남긴다', () => {
  const r = rig()
  const ids = [randomUUID(), randomUUID()]
  for (const id of ids) {
    r.store.write({ version: 1, kind: 'orchestration', id, title: 't', titleAuto: true, createdAt: 1, updatedAt: 1, status: 'done', pinned: false, cwd: r.dir, lastMessage: '', lastMessageRole: 'assistant', workerCount: 0, main: { agent: 'claude', profile: 'default', sessionId: 's', injectRules: false }, workers: [] })
    const l = r.bodies.open(id, 'main', { fresh: true })
    l.event(user('남길 말'))
    l.close()
  }
  const [id] = ids
  assert.equal(r.store.trash(id), true)
  r.bodies.trash(id)
  assert.equal(r.store.read(id), null)
  assert.ok(!existsSync(join(r.bodies.dir, id)) && existsSync(join(r.bodies.dir, '.trash', id, 'main.jsonl')))
  assert.equal(r.store.list().length, 1)
  assert.equal(r.store.corrupt(), 0)
  assert.equal(r.store.restore(id), true)
  r.bodies.restore(id)
  assert.equal(r.store.restore(id), false, '두 번 되살리지 않는다')
  assert.deepEqual(texts(r.bodies.open(id, 'main', { fresh: false }).past()), ['나: 남길 말'])
  // 기록이 없는 본문은 하루 뒤에만 지운다
  assert.equal(r.bodies.tidy([{ id, keep: false }]), 0)
  assert.equal(r.bodies.tidy([{ id, keep: false }], Date.now() + 2 * 86_400_000), 1)
  const many = Array.from({ length: 300 }, () => ({ id: randomUUID(), keep: false }))
  assert.equal(r.bodies.tidy([...many, { id, keep: true }]), 0)
  assert.equal(r.bodies.tidy([...many, { id, keep: false }]), 1)
})

test('쪽 번호: 쪽에 이미 든 실시간 이벤트는 번호로 걸러져 두 번 보이지 않는다', async () => {
  const live: { ev: ChatEvent; n: number }[] = []
  const cm = new ChatManager({ event: (_id, ev, n) => live.push({ ev, n }), info: () => {}, queue: () => {} })
  const c = cm.open({ agent: 'claude', profile: 'default', cwd: tmp(), injectRules: false, role: 'orchestrator' })
  const s = cm.get(c.id) as unknown as { emit(e: ChatEvent): void }
  s.emit(user('하나'))
  s.emit(answer('k', '둘'))
  const page = (await cm.historyPage(c.id))!
  s.emit(user('셋'))
  // 응답이 이벤트를 앞질러 앞의 둘이 나중에 도착해도 새 것만 붙는다
  assert.deepEqual(texts([...page.events, ...live.filter((x) => x.n > page.seq).map((x) => x.ev)]), ['나: 하나', '답: 둘', '나: 셋'])
  cm.disposeAll()
})

if (process.env.TR_CHILD) {
  const { dir, id } = JSON.parse(process.env.TR_CHILD) as { dir: string; id: string }
  const log = new TranscriptStore(dir).open(id, 'main', { fresh: true })
  log.event(user('마지막 말'))
  log.status(true)
  for (const t of ['쓰는 중', '이던 답']) log.event({ type: 'text-delta', msgId: 'm', key: 'm', text: t })
  setTimeout(() => {}, 20_000)
}
