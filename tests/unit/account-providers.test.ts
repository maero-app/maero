// GPT·Gemini 계정 바꾸기와, AI 바꾸기와 겹치는 경우: 가짜 CLI와 임시 홈으로만 본다. 실제 계정·설정 폴더는 읽지도 고치지도 않는다
import { TMP_HOME } from './helpers/tmp-home'
import { setBin } from './helpers/set-bin'
import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { ChatLogStore } from '../../src/main/chat-log'
import { SessionStore } from '../../src/main/session-store'
import { TranscriptStore } from '../../src/main/transcript-store'
import { Orchestrator } from '../../src/main/orchestrator'
import { PROFILES_DIR } from '../../src/main/paths'
import { makeAccountSwitch } from '../../src/main/account-switch'
import { accountPick, addProfile, listProfiles } from '../../src/main/profiles'
import { loadState, saveState } from '../../src/main/state'
import { shownStatus } from '../../src/shared/background'
import { wire } from '../../src/shared/i18n/wire'
import type { Provider } from '../../src/shared/provider-switch'
import type { ChatEvent, ChatInfo } from '../../src/shared/types'

const HOME = join(TMP_HOME, 'user')
mkdirSync(join(HOME, '.claude'), { recursive: true })
process.env.HOME = HOME
for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GEMINI_CLI_HOME']) delete process.env[k]
assert.equal(homedir(), HOME, '임시 홈이 아니면 시작하지 않는다')
for (const p of ['work', 'team']) for (const a of ['claude', 'codex', 'gemini']) mkdirSync(join(PROFILES_DIR, a, p), { recursive: true })

const CLI = join(TMP_HOME, 'cli')
mkdirSync(CLI, { recursive: true })
for (const n of ['claude', 'codex', 'agy', 'gemini'] as const) {
  copyFileSync(join(process.cwd(), 'tests/unit/fixtures/fake-ai.cjs'), join(CLI, n))
  chmodSync(join(CLI, n), 0o755)
  setBin({ [n]: join(CLI, n) })
}
const flag = (n: string, on = true) => (on ? writeFileSync(join(CLI, n), '') : rmSync(join(CLI, n), { force: true }))
beforeEach(() => {
  process.env.MAERO_GEMINI_BACKEND = 'gemini'
  for (const f of readdirSync(CLI)) if (/\.(limit|login|lost)$/.test(f)) rmSync(join(CLI, f))
  rmSync(join(CLI, 'log.jsonl'), { force: true })
  const st = loadState()
  delete st.claudePick
  delete st.accountPicks
  Object.assign(st.active, { claude: 'default', codex: 'default', gemini: 'default' })
  saveState(st)
})

const until = async (f: () => unknown, what = '', ms = 8000) => {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과 ' + what)
    await new Promise((r) => setTimeout(r, 10))
  }
}
const live: ChatManager[] = []
after(() => live.forEach((c) => c.disposeAll()))

type Row = { me: string; acct: string; args: string[]; input: string; sid: string }
const inputs = (): Row[] => (existsSync(join(CLI, 'log.jsonl')) ? readFileSync(join(CLI, 'log.jsonl'), 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)).filter((l) => l.input !== undefined) : [])
const last = () => inputs().at(-1)!

function rig() {
  const cwd = realpathSync(mkdtempSync(join(TMP_HOME, 'proj-')))
  const events: { id: string; ev: ChatEvent }[] = []
  const stores = { chats: new ChatLogStore(join(cwd, '.chats')), sessions: new SessionStore(join(cwd, '.sessions')), bodies: new TranscriptStore(join(cwd, '.bodies')) }
  const make = () => {
    const cm = new ChatManager({ event: (id, ev) => void events.push({ id, ev }), info: () => {}, queue: () => {} })
    live.push(cm)
    cm.chatLog = stores.chats
    cm.store = stores.sessions
    cm.transcripts = stores.bodies
    return cm
  }
  const r = {
    cwd, stores, cm: make(),
    restart: () => { r.cm.disposeAll(); r.cm = make() },
    open: (agent: Provider, extra: object = {}) => r.cm.open({ agent, profile: 'default', cwd, injectRules: false, ...extra } as any).id,
    info: (id: string): ChatInfo => r.cm.get(id)!.info,
    of: (id: string) => events.filter((e) => e.id === id).map((e) => e.ev),
    turns: (id: string) => r.of(id).filter((e) => e.type === 'turn-done').length,
    async say(id: string, text: string) {
      const n = r.turns(id)
      r.cm.submit(id, text)
      await until(() => r.turns(id) > n && r.info(id).status !== 'running' && !r.cm.switchingAccount(id), text)
    },
    account: (agent: Provider, name: string) => makeAccountSwitch({ chats: r.cm, usage: { accountChanged: async () => {} }, changed: () => {} })(agent, name),
    async ai(id: string, to: Provider) {
      assert.equal(r.cm.switchAgent(id, to).ok, true)
      await until(() => r.info(id).agent === to && !r.cm.switchingAccount(id), `→ ${to}`)
    },
    notices: (id: string) => r.of(id).flatMap((e) => (e.type === 'notice' ? [e.text] : [])),
    errors: (id: string) => r.of(id).flatMap((e) => (e.type === 'error' ? [e.message] : []))
  }
  return r
}

for (const agent of ['codex', 'gemini'] as const)
  test(`${agent}: 한 번 고르면 열린 대화가 다음 말부터 새 계정에서 이어진다. 지난 대화는 첫 말에만 넘어간다`, async () => {
    const r = rig()
    const [a, quiet, other] = [r.open(agent), r.open(agent), r.open('claude')]
    for (const id of [a, quiet, other]) await r.say(id, '목표는 보고서')
    const sid = r.info(a).sessionId!
    r.account(agent, 'work')
    assert.deepEqual([listProfiles().active[agent], accountPick(agent)?.profile], ['work', 'work'])
    assert.deepEqual([a, quiet, other].map((id) => [r.info(id).profile, r.info(id).nextAccount]), [['default', 'work'], ['default', 'work'], ['default', undefined]])
    const n = inputs().length
    await r.say(a, '둘째 말')
    assert.deepEqual([last().me, last().acct, last().sid, inputs().length], [agent, 'work', '', n + 1], '말한 대화만, 한 번만 부른다')
    assert.match(last().input, /<handoff>[\s\S]*같은 AI의 다른 계정[\s\S]*목표는 보고서[\s\S]*<\/handoff>[\s\S]*둘째 말/)
    assert.deepEqual([r.info(a).profile, r.info(a).nextAccount, r.info(a).status], ['work', undefined, 'done'])
    assert.deepEqual(r.notices(a).filter((t) => t.startsWith('계정')), ['계정 변경: 기본 계정 → work'])
    assert.ok(!JSON.stringify(r.of(a)).includes('<handoff>'), '화면에는 보이지 않는다')
    assert.equal(r.info(quiet).profile, 'default')
    const mine = r.info(a).sessionId!
    assert.notEqual(mine, sid)
    await r.say(a, '셋째 말')
    assert.deepEqual([last().acct, last().sid], ['work', mine])
    assert.doesNotMatch(last().input, /<handoff>/)
    assert.deepEqual(r.errors(a), [])
  })

test('GPT 계정을 되돌리면 그 계정의 원래 세션에 그 사이 것만 덧붙이고', async () => {
  const r = rig()
  const id = r.open('codex', { model: 'gpt-6.2-sol' })
  await r.say(id, '처음 목표')
  const sid = r.info(id).sessionId!
  r.account('codex', 'work')
  await r.say(id, '베타 일')
  const work = r.info(id).sessionId!
  r.account('codex', 'default')
  await r.say(id, '셋')
  assert.deepEqual([last().acct, last().sid, r.info(id).model], ['default', sid, 'gpt-6.2-sol'])
  assert.match(last().input, /다른 계정에서 이어서 했고[\s\S]*베타 일[\s\S]*<\/handoff>/)
  assert.doesNotMatch(last().input, /처음 목표/)
  r.account('codex', 'work')
  await r.say(id, '넷')
  assert.deepEqual([last().acct, last().sid], ['work', work])
  assert.match(last().input, /<handoff>[\s\S]*셋/)
  assert.doesNotMatch(last().input, /베타 일/)
  // 다시 켠 뒤에도 돌아갈 자리가 남아 있다
  r.cm.flushAll()
  const logId = r.stores.chats.list()[0].id
  assert.equal(r.stores.chats.list().length, 1)
  r.restart()
  r.account('codex', 'default')
  const o = r.cm.openChatLog(logId)
  assert.ok(o.ok)
  if (!o.ok) return
  assert.deepEqual([o.info.profile, o.info.nextAccount], ['work', 'default'])
  await r.say(o.info.id, '다섯')
  assert.deepEqual([last().acct, last().sid], ['default', sid])
  assert.deepEqual(r.errors(id), [])
})

test('답하는 중에 GPT 계정을 고르면 그 턴은 원래 계정으로 끝나고, 쌓인 말은 순서대로 새 계정으로 간다', async () => {
  const r = rig()
  const id = r.open('codex')
  r.cm.submit(id, '하나 @slow')
  await until(() => r.info(id).status === 'running')
  r.account('codex', 'work')
  for (const t of ['둘', '셋']) r.cm.submit(id, t)
  assert.deepEqual([r.info(id).profile, r.info(id).nextAccount], ['default', 'work'])
  await until(() => r.turns(id) === 3 && r.info(id).status === 'done')
  assert.deepEqual(inputs().map((l) => [l.acct, l.input.trim().split('\n').at(-1)]), [['default', '하나 @slow'], ['work', '둘'], ['work', '셋']])
  assert.deepEqual(r.cm.queueOf(id), [])
})

test('새 GPT 계정이 로그인되어 있지 않으면 원래 계정·세션으로 되돌리고 말은 대기열에 남으며, 다시 고르기 전에는 시도하지 않는다', async () => {
  const r = rig()
  const id = r.open('codex')
  await r.say(id, '하나')
  const sid = r.info(id).sessionId
  flag('codex-work.login')
  r.account('codex', 'work')
  await r.say(id, '중요한 말')
  const i = r.info(id)
  assert.deepEqual([i.profile, i.sessionId, i.status, i.nextAccount, i.fresh], ['default', sid, 'failed', undefined, undefined])
  assert.equal(shownStatus(i, []), 'failed', '되돌린 실패는 그대로 보인다')
  assert.deepEqual(r.cm.queueOf(id).map((q) => q.text), ['중요한 말'])
  const e = r.errors(id).at(-1)!
  assert.match(e, /고른 계정\(work\)으로 바꾸지 못해 원래 계정\(기본 계정\)으로 되돌렸습니다.*로그인되어 있지 않습니다/)
  assert.doesNotMatch(wire('en', e), /[가-힣]/)
  assert.equal(listProfiles().active.codex, 'work', '전체 계정은 그대로다')
  const n = r.turns(id)
  r.cm.submit(id, '계속')
  await until(() => r.turns(id) === n + 2 && r.info(id).status === 'done')
  assert.deepEqual(inputs().slice(-2).map((l) => [l.acct, l.input.trim().split('\n').at(-1)]), [['default', '중요한 말'], ['default', '계속']])
  flag('codex-work.login', false)
  r.account('codex', 'work')
  await r.say(id, '다시')
  assert.equal(last().acct, 'work')
})

test('새 GPT 계정도 한도면 그 계정에 그대로 두고, 풀린 뒤의 말에 지난 대화를 다시 넘긴다', async () => {
  const r = rig()
  const id = r.open('codex')
  await r.say(id, '하나')
  flag('codex-work.limit')
  r.account('codex', 'work')
  await r.say(id, '둘')
  assert.deepEqual([r.info(id).profile, r.info(id).status, r.cm.queueOf(id).length], ['work', 'failed', 0])
  flag('codex-work.limit', false)
  await r.say(id, '셋')
  assert.deepEqual([last().acct, last().sid, r.info(id).status], ['work', '', 'done'])
  assert.match(last().input, /<handoff>[\s\S]*하나[\s\S]*<\/handoff>[\s\S]*셋/)
})

test('재시작: GPT 계정을 바꾸고 답을 받기 전에 꺼져도 이어진다. 고른 적이 없으면 옮기지 않는다', async () => {
  const r = rig()
  const id = r.open('codex')
  await r.say(id, '옛 대화')
  r.cm.flushAll()
  const logId = r.stores.chats.list()[0].id
  // 예전 버전에서 활성 이름만 바뀌어 있던 상태
  const st = loadState()
  st.active.codex = 'work'
  saveState(st)
  r.restart()
  let o = r.cm.openChatLog(logId)
  assert.ok(o.ok && !o.info.nextAccount)
  r.account('codex', 'work')
  r.restart()
  o = r.cm.openChatLog(logId)
  assert.ok(o.ok && o.info.nextAccount === 'work')
  if (!o.ok) return
  await r.say(o.info.id, '이어서')
  assert.equal(last().acct, 'work')
  assert.match(last().input, /옛 대화/)
})

test('작업자: GPT 작업자도 다음 지시부터 새 계정을 쓰고, 못 옮기면 원래 계정으로 곧바로 다시 보낸다', async () => {
  const r = rig()
  const orch = new Orchestrator(r.cm, 'bridge.js', () => {})
  try {
    const boss = r.open('claude', { role: 'orchestrator' })
    const call = (m: string, p: object = {}) => (orch as any).handle(m, { parent: boss, ...p }) as Promise<any>
    const w = (await call('spawn_worker', { title: 't', task: '첫 일', agent: 'codex' })).worker_id
    await call('wait_worker', { worker_id: w })
    r.account('codex', 'work')
    await call('send_to_worker', { worker_id: w, message: '둘째 일' })
    assert.match((await call('wait_worker', { worker_id: w })).result, /둘째 일/)
    assert.deepEqual([r.info(w).profile, last().acct], ['work', 'work'])
    flag('codex-team.login')
    r.account('codex', 'team')
    await call('send_to_worker', { worker_id: w, message: '셋째 일' })
    const got = await call('wait_worker', { worker_id: w })
    assert.deepEqual([got.status, r.info(w).profile, last().acct, r.cm.queueOf(w)], ['done', 'work', 'work', []])
    assert.match(got.result, /셋째 일/)
    for (const m of ['account.switch', 'profiles:setActive']) await assert.rejects(async () => call(m, { agent: 'codex', name: 'work' }))
  } finally {
    orch.stop()
  }
})

test('AI를 바꾼 뒤 떠나온 GPT 계정을 바꾸면: 지금 대화는 그대로고, 돌아올 때 새 계정에서 처음부터 넘겨받는다. 옛 계정으로 되돌리면 옛 세션을 잇는다', async () => {
  const r = rig()
  const id = r.open('codex')
  await r.say(id, '처음 목표')
  const sid = r.info(id).sessionId!
  await r.ai(id, 'claude')
  await r.say(id, '둘')
  r.account('codex', 'work')
  assert.equal(r.info(id).nextAccount, undefined)
  await r.ai(id, 'codex')
  await r.say(id, '셋')
  assert.deepEqual([last().me, last().acct, last().sid], ['codex', 'work', ''])
  assert.match(last().input, /처음 목표[\s\S]*둘[\s\S]*<\/handoff>[\s\S]*셋/)
  r.account('codex', 'default')
  await r.say(id, '넷')
  assert.deepEqual([last().acct, last().sid], ['default', sid])
  assert.match(last().input, /둘[\s\S]*셋[\s\S]*<\/handoff>/)
  assert.doesNotMatch(last().input, /처음 목표/)
  assert.deepEqual(r.errors(id), [])
})

test('AI를 바꾸고 말하기 전에 계정을 바꾼 뒤 AI를 되돌리면: 원래 대화가 새 계정으로 옮겨 이어진다', async () => {
  const r = rig()
  const id = r.open('codex')
  await r.say(id, '처음 목표')
  await r.ai(id, 'claude')
  r.account('codex', 'work')
  await r.ai(id, 'codex')
  await r.say(id, '둘')
  assert.deepEqual([last().me, last().acct, r.info(id).profile, r.info(id).status], ['codex', 'work', 'work', 'done'])
  assert.match(last().input, /처음 목표[\s\S]*<\/handoff>[\s\S]*둘/)
})

test('계정을 바꾼 뒤 AI를 바꿨다 되돌리면: 바꾼 계정의 세션을 이어 가고 그 사이 것만 넘긴다', async () => {
  const r = rig()
  const id = r.open('codex')
  await r.say(id, '처음 목표')
  r.account('codex', 'work')
  await r.say(id, '둘')
  const work = r.info(id).sessionId!
  await r.ai(id, 'claude')
  await r.say(id, '셋')
  await r.ai(id, 'codex')
  await r.say(id, '넷')
  assert.deepEqual([last().acct, last().sid], ['work', work])
  assert.match(last().input, /셋[\s\S]*<\/handoff>/)
  assert.doesNotMatch(last().input, /처음 목표/)
})

test('GPT 계정과 AI를 함께 고르면(답하는 중) AI가 먼저 바뀌고 계정은 돌아올 때 따른다', async () => {
  const r = rig()
  const id = r.open('codex')
  r.cm.submit(id, '하나 @slow')
  await until(() => r.info(id).status === 'running')
  r.account('codex', 'work')
  r.cm.switchAgent(id, 'claude')
  await until(() => r.info(id).agent === 'claude')
  await r.say(id, '둘')
  assert.equal(last().me, 'claude')
  await r.ai(id, 'codex')
  await r.say(id, '셋')
  assert.deepEqual([last().me, last().acct], ['codex', 'work'])
  assert.match(last().input, /하나[\s\S]*둘[\s\S]*<\/handoff>/)
})

test('한도로 실패한 대화의 AI를 바꾸면 말하기 전에는 대기로 보이고, 새 AI가 실패해 되돌리면 실패로 보인다', async () => {
  const r = rig()
  const id = r.open('claude')
  await r.say(id, '하나')
  flag('claude.limit')
  await r.say(id, '둘')
  assert.equal(shownStatus(r.info(id), []), 'failed')
  await r.ai(id, 'codex')
  assert.deepEqual([shownStatus(r.info(id), []), r.info(id).status], ['idle', 'failed'])
  flag('codex.login')
  await r.say(id, '셋')
  assert.deepEqual([r.info(id).agent, r.info(id).fresh, shownStatus(r.info(id), [])], ['claude', undefined, 'failed'])
  flag('codex.login', false)
  await r.ai(id, 'codex')
  await r.say(id, '넷')
  assert.deepEqual([r.info(id).fresh, shownStatus(r.info(id), [])], [undefined, 'done'])
})

test('agy: 로그인이 하나뿐이라 계정을 고르거나 더할 수 없고, 예전에 고른 것도 따르지 않는다', async () => {
  const r = rig()
  r.account('gemini', 'work')
  process.env.MAERO_GEMINI_BACKEND = 'agy'
  assert.throws(() => r.account('gemini', 'team'), /하나만/)
  assert.throws(() => addProfile('gemini', 'x1'), /하나만/)
  assert.deepEqual([listProfiles().active.gemini, listProfiles().geminiOne, accountPick('gemini')], ['default', true, null])
  const id = r.open('gemini')
  await r.say(id, '하나')
  assert.deepEqual([last().me, r.info(id).nextAccount], ['agy', undefined])
})

test('첫 말 전의 대화는 넘길 것 없이 새 계정으로 시작한다', async () => {
  const r = rig()
  const empty = r.open('codex')
  r.account('codex', 'work')
  await r.say(empty, '하나')
  assert.deepEqual([last().acct, last().input.includes('<handoff>'), r.info(empty).profile], ['work', false, 'work'])
})
