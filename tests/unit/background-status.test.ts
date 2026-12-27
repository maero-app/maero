// 답이 끝난 뒤에도 도는 서브에이전트·백그라운드 명령: 대화 정보의 background, 화면 상태, 폰으로 가는 값과 앱 잠금
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { LockGate } from '../../src/main/remote/lock'
import { forwardArgs, makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { backgroundWork, shownStatus } from '../../src/shared/background'
import { activitySummary, runningUnder } from '../../src/renderer/src/lib/activity'
import { convRows } from '../../src/renderer/src/lib/projectRows'
import type { ChatInfo, ChatLogSummary, SessionSummary } from '../../src/shared/types'

const fake = resolve('tests/unit/fixtures/fake-claude-activity.cjs')
chmodSync(fake, 0o755)
process.env.MAERO_CLAUDE_BIN = fake

async function until(ok: () => boolean, ms = 8000) {
  const t = Date.now()
  while (!ok()) {
    if (Date.now() - t > ms) throw new Error('시간 초과')
    await new Promise((r) => setTimeout(r, 20))
  }
}
function setup() {
  const infos: ChatInfo[] = []
  const m = new ChatManager({ event: () => {}, info: (i) => void infos.push(structuredClone(i)), queue: () => {} })
  const cwd = mkdtempSync(join(tmpdir(), 'bg-'))
  const open = (role: 'chat' | 'orchestrator' | 'worker', parent?: string) => m.open({ agent: 'claude', profile: 'default', cwd, injectRules: false, role, title: role }, parent)
  return { m, infos, open, of: (id: string) => m.get(id)!.info }
}

test('답이 끝나도 도는 일이 대화 정보에 남고, 끝나면 칸이 없어진다. status의 뜻은 그대로다', async () => {
  const { m, infos, open, of } = setup()
  const c = open('chat')
  assert.ok(!('background' in of(c.id)))
  m.send(c.id, 'START')
  await until(() => of(c.id).status === 'done' && of(c.id).background?.length === 3)
  assert.equal(shownStatus(of(c.id), m.list()), 'background')
  assert.deepEqual(of(c.id).background!.map((b) => [b.kind, b.title]), [['subagent', '참고 자료 조사'], ['subagent', '설정 파일 점검'], ['command', '화면 자동 빌드']])
  assert.ok(!JSON.stringify(infos).includes('abcd1234secret'), '명령 전문은 담지 않는다')
  // 맥 대화창 줄(ActivityBar)도 답이 끝난 상태에서 같은 것을 보인다
  const bar = runningUnder(c.id, { workers: [], subagents: m.subagentList(c.id), commands: m.commandList(c.id) })
  assert.deepEqual(bar.map((i) => i.title), ['참고 자료 조사', '설정 파일 점검', '화면 자동 빌드'])
  assert.match(activitySummary(bar, Date.now()), /서브에이전트 2개 실행 중 · 백그라운드 명령 1개 실행 중/)
  m.send(c.id, 'FINISH')
  await until(() => of(c.id).status === 'done' && !of(c.id).background)
  const last = infos.filter((i) => i.id === c.id).at(-1)!
  assert.ok(!('background' in last), '마지막 알림에도 남지 않는다')
  assert.equal(shownStatus(last, m.list()), 'done')
  m.close(c.id)
})

test('다른 말을 걸어도 표시가 이어지고, 진행 상황만 바뀐 것은 알리지 않으며, 중지·닫기 뒤에는 남지 않는다', async () => {
  const { m, infos, open, of } = setup()
  const c = open('chat')
  m.send(c.id, 'START')
  await until(() => of(c.id).status === 'done' && of(c.id).background?.length === 3)
  m.send(c.id, '안녕')
  await until(() => of(c.id).status === 'done')
  assert.equal(of(c.id).background?.length, 3)
  const n = infos.length
  const sub = m.subagentList(c.id)[0]
  ;(m.get(c.id) as unknown as { opts: { subagents: { feed(m: unknown): void } } }).opts.subagents.feed({ type: 'assistant', parent_tool_use_id: sub.id, message: { content: [{ type: 'text', text: '읽는 중' }] } })
  assert.equal(m.subagentList(c.id)[0].lastActivity, '읽는 중')
  assert.equal(infos.length, n)
  // CLI 프로세스가 끝나면 그 아래 일도 끝난다
  m.stop(c.id)
  await until(() => !of(c.id).background)
  m.send(c.id, 'START')
  await until(() => of(c.id).background?.length === 3)
  m.close(c.id)
  assert.ok(!infos.filter((i) => i.id === c.id).at(-1)!.background)
  const after = infos.length
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(infos.length, after, '닫힌 대화가 다시 알려지지 않는다')
})

test('오케스트레이션은 작업자의 것도 센다. 작업자를 닫으면 사라진다', async () => {
  const { m, open, of } = setup()
  const root = open('orchestrator')
  const w = open('worker', root.id)
  m.send(w.id, 'START')
  await until(() => of(w.id).status === 'done' && of(w.id).background?.length === 3)
  assert.equal(of(root.id).background, undefined, '값은 띄운 대화에만 적는다')
  assert.equal(shownStatus(of(root.id), m.list()), 'background')
  assert.equal(backgroundWork(of(root.id), m.list())[2].title, 'worker: 화면 자동 빌드')
  const bar = runningUnder(root.id, { workers: m.list().filter((c) => c.parentId), subagents: m.subagentList(root.id), commands: m.commandList(root.id) })
  assert.equal(bar[2].title, 'worker: 화면 자동 빌드')
  m.close(w.id)
  assert.equal(shownStatus(of(root.id), m.list()), 'idle')
  m.close(root.id)
})

const info = (o: Partial<ChatInfo>) => ({ id: 'c', agent: 'claude', profile: 'default', cwd: '/x', title: 't', role: 'chat', status: 'done', ...o }) as ChatInfo
const cmd = { id: 'b', kind: 'command' as const, title: '', startedAt: 5 }

test('화면 상태: 답하는 중이 먼저고, 답하는 작업자도 지휘자의 뒤에서 도는 일이다', () => {
  assert.equal(shownStatus(info({ status: 'running', background: [cmd] }), []), 'running')
  assert.equal(shownStatus(info({ status: 'idle', background: [cmd] }), []), 'background')
  assert.equal(shownStatus(info({ status: 'failed' }), []), 'failed')
  const w = info({ id: 'w', role: 'worker', parentId: 'c', status: 'running', title: '표 정리' })
  assert.equal(shownStatus(info({}), [w]), 'background')
  assert.equal(shownStatus(info({ id: 'other' }), [w]), 'done')
  assert.equal(backgroundWork(info({}), [{ ...w, status: 'done', background: [cmd] }])[0].title, '표 정리', '설명 없는 명령은 작업자 이름만')
})

test('맥 왼쪽 목록: 채팅과 오케스트레이션 줄의 상태', () => {
  const live = { c: info({ background: [cmd] }), o: info({ id: 'o', role: 'orchestrator', status: 'idle' }), w: info({ id: 'w', role: 'worker', parentId: 'o', background: [cmd] }), n: info({ id: 'n', role: 'orchestrator', status: 'idle', background: [cmd] }) }
  const rows = convRows([{ id: 'l1', openChatId: 'c', count: 1, title: 'a', updatedAt: 1 } as ChatLogSummary, { id: 'l2', count: 1, title: 'b', updatedAt: 1 } as ChatLogSummary], [{ id: 's1', openChatId: 'o', title: 'c', updatedAt: 1 } as SessionSummary], live, [])
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.status])), { l1: 'background', l2: undefined, s1: 'background', n: 'background' })
})

test('폰: 새로 열 때(chat.list)와 바뀔 때(chat:info) 종류·제목·시작 시각만 가고, 잠긴 폰에는 가지 않는다', async () => {
  const { m, infos, open, of } = setup()
  const c = open('chat')
  m.send(c.id, 'START')
  await until(() => of(c.id).status === 'done' && of(c.id).background?.length === 3)
  const call = makeCall({ chatList: () => m.list() } as unknown as RemoteBackend)
  const [got] = (await call('chat.list', [])) as ChatInfo[]
  assert.equal(got.background!.length, 3)
  const event = forwardArgs('chat:info', [infos.at(-1)!])!
  for (const b of [...got.background!, ...(event[0] as ChatInfo).background!]) assert.deepEqual(Object.keys(b).sort(), ['id', 'kind', 'startedAt', 'title'])
  assert.ok(!JSON.stringify([got, event]).includes('npm run watch'))
  assert.equal(LockGate.prototype.event.call({}, 'chat:info', event, true), null, '잠긴 폰')
  m.close(c.id)
})
