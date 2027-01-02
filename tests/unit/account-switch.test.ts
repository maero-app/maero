// 앱 전체의 Claude 계정 바꾸기: 가짜 CLI와 임시 홈으로만 본다 (실제 계정 폴더는 읽지도 고치지도 않는다)
import { TMP_HOME } from './helpers/tmp-home'
import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { ChatLogStore } from '../../src/main/chat-log'
import { SessionStore } from '../../src/main/session-store'
import { Orchestrator } from '../../src/main/orchestrator'
import { copyClaudeSession, makeAccountSwitch } from '../../src/main/account-switch'
import { claudeProjectDirName } from '../../src/main/session-restore'
import { claudePick, listProfiles, setActiveProfile } from '../../src/main/profiles'
import { DATA_DIR, PROFILES_DIR, STATE_FILE } from '../../src/main/paths'
import { sealInit } from '../../src/main/sealed'
import { loadState, saveState } from '../../src/main/state'
import { peerBlock } from '../../src/main/remote/self-peer'
import { LockError, LockGate, accountRef } from '../../src/main/remote/lock'
import { checkMacRpc, MacScopeError } from '../../src/main/remote/mac-scope'
import { forwardArgs, makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { parseAccount } from '../../src/shared/account'
import { wire } from '../../src/shared/i18n/wire'
import type { ChatEvent, ChatInfo } from '../../src/shared/types'

const HOME = join(TMP_HOME, 'user')
mkdirSync(join(HOME, '.claude'), { recursive: true })
process.env.HOME = HOME
delete process.env.CLAUDE_CONFIG_DIR
assert.equal(homedir(), HOME, '임시 홈이 아니면 시작하지 않는다')
assert.ok(DATA_DIR.startsWith(TMP_HOME))

/** 아직 아무도 고르지 않은 상태 (업데이트 직후와 같다) */
function neverPicked(active = 'default') {
  const st = loadState()
  delete st.claudePick
  st.active.claude = active
  saveState(st)
}
beforeEach(() => neverPicked())

const dirOf = (p: string) => (p === 'default' ? join(HOME, '.claude') : join(PROFILES_DIR, 'claude', p))
for (const p of ['work', 'team']) mkdirSync(dirOf(p), { recursive: true })

// 가짜 claude 2.1.354: 기록을 계정 폴더에 쓰고, 다른 계정의 기록은 --allow-account-switch가 있어야 이어 간다
const FAKE = `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path')
const args = process.argv.slice(2), cfg = process.env.CLAUDE_CONFIG_DIR || path.join(process.env.HOME, '.claude')
const me = path.basename(cfg), out = (o) => console.log(JSON.stringify(o))
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ me, args }) + '\\n')
const dir = path.join(cfg, 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'))
const sid = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : require('node:crypto').randomUUID()
const file = path.join(dir, sid + '.jsonl')
const flag = (n) => fs.existsSync(path.join(cfg, n))
if (args.includes('--resume')) {
  if (!fs.existsSync(file)) { console.error('No conversation found with session ID: ' + sid); process.exit(1) }
  const last = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\\n').at(-1))
  if ((last.by !== me && !args.includes('--allow-account-switch')) || flag('refuse')) { console.error('To continue on the current sign-in, add --allow-account-switch (same session)'); process.exit(1) }
}
fs.mkdirSync(dir, { recursive: true })
const write = (text) => fs.appendFileSync(file, JSON.stringify({ by: me, text }) + '\\n')
process.on('SIGTERM', () => process.exit(0))
let n = 0
const done = (extra) => out({ type: 'result', session_id: sid, is_error: false, usage: {}, ...extra })
// 실제 CLI가 한도에 걸렸을 때 내는 줄들
const hit = (extra) => {
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + 3600, overageStatus: 'rejected' } })
  out({ type: 'assistant', error: 'rate_limit', message: { id: 'h' + ++n, model: '<synthetic>', content: [{ type: 'text', text: "You've hit your 5-hour limit" }] } })
  done({ is_error: true, api_error_status: 429, result: "You've hit your 5-hour limit", ...extra })
}
const answer = (t) => out({ type: 'assistant', message: { id: me + process.pid + '-' + ++n, content: [{ type: 'text', text: t }] } })
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type !== 'user') return
  const text = m.message.content.at(-1).text
  out({ type: 'system', subtype: 'init', session_id: sid })
  if (flag('logged-out')) {
    out({ type: 'assistant', error: 'authentication_failed', message: { id: 'x', model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } })
    return done({ is_error: true, result: 'Not logged in · Please run /login' })
  }
  if (flag('hit')) return hit()
  if (flag('limited')) return done({ is_error: true, result: 'usage limit reached' })
  write(text)
  answer(me + ':' + text)
  if (text.includes('bg')) {
    out({ type: 'assistant', message: { id: 'b', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'sleep 9', description: '빌드', run_in_background: true } }] } })
    out({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'x' }] })
    out({ type: 'system', subtype: 'task_started', task_id: 'b1', tool_use_id: 'toolu_1', description: 'x', is_backgrounded: true, task_type: 'local_bash' })
    const t = setInterval(() => {
      if (!flag('bg-done')) return
      clearInterval(t)
      out({ type: 'system', subtype: 'background_tasks_changed', tasks: [] })
      if (flag('hit')) return hit({ origin: { kind: 'task-notification' } })
      answer('스스로 답하는 중')
      setTimeout(() => { write('스스로 답함'); done({ origin: { kind: 'task-notification' } }) }, 200)
    }, 20)
  }
  setTimeout(done, text.includes('slow') ? 300 : 10)
}).on('close', () => setTimeout(() => { write('끝나며 씀'); process.exit(0) }, 80)) // 입력이 닫힌 뒤에도 기록을 마저 쓴다
`
const bin = join(TMP_HOME, 'claude')
writeFileSync(bin, FAKE)
chmodSync(bin, 0o755)
process.env.MAERO_CLAUDE_BIN = bin

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, what = '', ms = 8000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과 ' + what)
    await wait(10)
  }
}

// 시험이 중간에 실패해도 가짜 CLI를 남기지 않는다
const opened: ChatManager[] = []
after(() => opened.forEach((c) => c.disposeAll()))

interface Launch { me: string; args: string[] }
function rig() {
  const cwd = realpathSync(mkdtempSync(join(TMP_HOME, 'proj-')))
  const log = join(cwd, 'cli.log')
  process.env.FAKE_LOG = log
  const events: ChatEvent[] = []
  const sinks = { event: (_id: string, ev: ChatEvent) => void events.push(ev), info: () => {}, queue: () => {} }
  const stores = { chats: new ChatLogStore(join(cwd, 'chats')), sessions: new SessionStore(join(cwd, 'sessions')) }
  const make = () => {
    const cm = new ChatManager(sinks)
    opened.push(cm)
    cm.chatLog = stores.chats
    cm.store = stores.sessions
    return cm
  }
  const r = {
    cwd, events, stores, make, cm: make(),
    open: (extra: object = {}) => r.cm.open({ agent: 'claude', profile: 'default', cwd, injectRules: false, ...extra } as any).id,
    info: (id: string) => r.cm.get(id)!.info,
    turns: () => events.filter((e) => e.type === 'turn-done').length,
    async say(id: string, text: string) {
      const n = r.turns()
      r.cm.send(id, text)
      await until(() => r.turns() > n && r.info(id).status !== 'running', text)
    },
    /** 화면에서 계정을 고른다 */
    pick: (name: string) => makeAccountSwitch({ chats: r.cm, usage: { accountChanged: async () => {} }, changed: () => {} })('claude', name),
    launches: (): Launch[] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []),
    notices: () => events.flatMap((e) => (e.type === 'notice' ? [e.text] : [])),
    errors: () => events.flatMap((e) => (e.type === 'error' ? [e.message] : [])),
    file: (p: string, sid: string) => join(dirOf(p), 'projects', claudeProjectDirName(cwd), `${sid}.jsonl`),
    text: (p: string, sid: string) => readFileSync(r.file(p, sid), 'utf8')
  }
  return r
}
const allow = (l: Launch) => l.args.includes('--allow-account-switch')
const flagFile = (p: string, name: string) => ({ on: () => writeFileSync(join(dirOf(p), name), ''), off: () => unlinkSync(join(dirOf(p), name)) })

test('전체 전환: 여러 대화가 다음 메시지에서 각각 옮겨지고, 보내지 않은 대화는 복사되지 않는다', async () => {
  const r = rig()
  const [a, b, quiet] = [r.open(), r.open({ role: 'orchestrator' }), r.open()]
  for (const id of [a, b, quiet]) await r.say(id, 'one')
  const sid = r.info(a).sessionId!
  // 딸린 폴더는 함께, 로그인 정보·설정은 옮기지 않는다
  const extra = r.file('default', sid).replace(/\.jsonl$/, '')
  mkdirSync(join(extra, 'subagents'), { recursive: true })
  writeFileSync(join(extra, 'subagents/a.jsonl'), '{}')
  for (const f of ['.credentials.json', 'settings.json', '.claude.json']) writeFileSync(join(dirOf('default'), f), 'FAKE')

  assert.equal(r.pick('work').active.claude, 'work')
  await wait(200)
  for (const id of [a, b, quiet]) {
    assert.deepEqual([r.info(id).profile, r.info(id).nextAccount], ['default', 'work'])
    assert.equal(existsSync(r.file('work', r.info(id).sessionId!)), false, '고르는 것만으로는 복사하지 않는다')
  }
  assert.equal(r.launches().length, 3)

  await r.say(a, 'two')
  assert.match(r.info(a).commandLine, /^CLAUDE_CONFIG_DIR=\S+\/work claude -p /)
  assert.deepEqual([r.info(a).profile, r.info(a).nextAccount, r.info(a).sessionId], ['work', undefined, sid])
  assert.deepEqual(r.notices(), ['계정 변경: 기본 계정 → work'], '실제로 바뀐 때 한 줄')
  assert.match(r.text('work', sid), /끝나며 씀/, '프로세스가 마지막에 쓴 줄까지 복사한다')
  assert.doesNotMatch(r.text('default', sid), /two/, '원본은 고치지 않는다')
  assert.ok(existsSync(join(extra.replace(dirOf('default'), dirOf('work')), 'subagents/a.jsonl')))
  assert.deepEqual(readdirSync(dirOf('work')), ['projects'])
  assert.deepEqual([r.info(b).profile, r.info(quiet).profile], ['default', 'default'])

  const moving = r.say(b, 'two')
  assert.equal(r.info(b).activity?.kind, 'switching', '프로세스가 끝나길 기다리는 동안도 멈춘 것처럼 보이지 않는다')
  await moving
  assert.equal(r.info(b).activity, undefined)
  assert.deepEqual(r.launches().slice(3).map((l) => [l.me, allow(l), l.args.includes('--resume')]), [['work', true, true], ['work', true, true]])
  assert.equal(existsSync(r.file('work', r.info(quiet).sessionId!)), false)
  // 새 대화는 옮긴 것이 아니다
  const fresh = r.open({ profile: 'work' })
  await r.say(fresh, 'new')
  assert.equal(allow(r.launches().at(-1)!), false)
  assert.equal(r.info(fresh).account, undefined)
  assert.deepEqual(r.errors(), [])
  r.cm.disposeAll()
})

test('되돌아가기: 최신 기록으로 이어 가고, 새 기록에 없는 예전 내용은 옆에 남긴다', async () => {
  const r = rig()
  const id = r.open()
  await r.say(id, 'one')
  const sid = r.info(id).sessionId!
  r.pick('work')
  await r.say(id, 'two')
  r.pick('default')
  await r.say(id, 'three')
  const kept = () => readdirSync(join(r.file('default', sid), '..')).filter((f) => f.includes('.maero-'))
  assert.deepEqual(kept(), [], '예전 사본이 그대로 이어진 것이면 따로 남기지 않는다')
  assert.match(r.text('default', sid), /one[\s\S]*two[\s\S]*three/)
  // work 쪽 사본에만 있는 줄이 있으면 잃지 않는다
  appendFileSync(r.file('work', sid), '{"by":"work","text":"only-here"}\n')
  r.pick('work')
  await r.say(id, 'four')
  const dir = join(r.file('work', sid), '..')
  const old = readdirSync(dir).filter((f) => f.includes('.maero-'))
  assert.equal(old.length, 1)
  assert.match(readFileSync(join(dir, old[0]), 'utf8'), /only-here/)
  assert.ok(!readdirSync(dir).some((f) => f.endsWith('.tmp')))
  assert.deepEqual(r.errors(), [])
  assert.deepEqual(r.launches().map((l) => l.me), ['.claude', 'work', '.claude', 'work'])
  // 보내기 전에 되돌리면 아무 일도 없다
  r.pick('team')
  r.pick('work')
  assert.equal(r.info(id).nextAccount, undefined)
  await r.say(id, 'five')
  assert.equal(r.launches().length, 4)
  r.cm.disposeAll()
})

test('실행 중: 하던 턴은 원래 계정으로 끝나고, 기다리던 메시지는 차례대로 새 계정으로 간다', async () => {
  const r = rig()
  const id = r.open()
  r.cm.send(id, 'slow one')
  r.pick('work')
  for (const t of ['q1', 'q2', 'q3']) r.cm.submit(id, t)
  assert.deepEqual([r.info(id).profile, r.info(id).nextAccount], ['default', 'work'])
  await until(() => r.turns() === 4, '네 턴')
  assert.deepEqual(r.launches().map((l) => l.me), ['.claude', 'work'])
  const sid = r.info(id).sessionId!
  assert.doesNotMatch(r.text('default', sid), /q1/)
  assert.match(r.text('work', sid), /slow one[\s\S]*q1[\s\S]*q2[\s\S]*q3/)
  assert.deepEqual(r.cm.queueOf(id), [])
  // 옮기는 사이에 연달아 보내도 차례가 바뀌거나 사라지지 않는다
  r.pick('team')
  for (const t of ['r1', 'r2', 'r3']) r.cm.submit(id, t)
  await until(() => r.turns() === 7, '일곱 턴')
  assert.match(r.text('team', sid), /r1[\s\S]*r2[\s\S]*r3/)
  // 답하던 중에 골랐어도 기다리는 메시지가 없으면 옮기지 않는다
  r.cm.send(id, 'slow two')
  r.pick('work')
  await until(() => r.turns() === 8)
  await wait(200)
  assert.equal(r.info(id).profile, 'team')
  r.cm.disposeAll()
})

test('백그라운드 명령: 끄지 않고 하던 계정으로 계속하며, 끝난 뒤의 메시지부터 옮긴다', async () => {
  const r = rig()
  const id = r.open()
  await r.say(id, 'bg start')
  await until(() => !!r.info(id).background?.length, '백그라운드')
  r.pick('work')
  await r.say(id, 'more')
  assert.deepEqual([r.launches().length, r.info(id).profile], [1, 'default'])
  const f = flagFile('default', 'bg-done')
  f.on()
  await until(() => !r.info(id).background?.length)
  await wait(400)
  f.off()
  assert.equal(r.info(id).profile, 'default', '메시지를 보내기 전에는 옮기지 않는다')
  await r.say(id, 'after')
  assert.equal(r.launches().at(-1)!.me, 'work')
  assert.match(r.text('work', r.info(id).sessionId!), /스스로 답함[\s\S]*after/)
  r.cm.disposeAll()
})

test('업데이트만으로는 옮기지 않는다: 직접 고르기 전까지 다른 계정의 대화는 원래 계정에 남는다', async () => {
  const r = rig()
  const id = r.open({ profile: 'team' })
  await r.say(id, 'one')
  r.cm.flushAll()
  const logId = r.stores.chats.list()[0].id
  r.cm.disposeAll()
  await wait(150)
  neverPicked('work') // 예전 버전에서 활성 프로필만 바뀌어 있던 상태
  assert.equal(claudePick(), null)
  r.cm = r.make()
  const o = r.cm.openChatLog(logId)
  assert.ok(o.ok)
  if (!o.ok) return
  assert.equal(o.info.nextAccount, undefined)
  await r.say(o.info.id, 'two')
  assert.deepEqual([r.launches().at(-1)!.me, allow(r.launches().at(-1)!)], ['team', false])
  // 이미 활성인 계정을 다시 고르는 것도 직접 고른 것이다
  r.pick('work')
  await r.say(o.info.id, 'three')
  assert.deepEqual([r.launches().at(-1)!.me, allow(r.launches().at(-1)!)], ['work', true])
  r.cm.disposeAll()
})

test('고른 기록: 고른 것과 활성 계정이 다르거나 앱 밖에서 고친 설정이면 대화를 옮기지 않는다', async () => {
  const r = rig()
  const id = r.open()
  await r.say(id, 'one')
  r.pick('team')
  const st = loadState()
  st.active.claude = 'work' // 고른 것과 활성 계정이 다르다
  saveState(st)
  assert.equal(claudePick()?.profile, '')
  await r.say(id, 'two')
  assert.equal(r.info(id).profile, 'default')
  // 앱 밖에서 고친 파일
  const init = (on = true) => sealInit({ dir: DATA_DIR, files: [STATE_FILE], box: { available: () => on, encrypt: (t) => Buffer.from(t), decrypt: (x) => String(x) } })
  r.pick('team')
  init()
  assert.equal(claudePick()?.profile, 'team')
  writeFileSync(STATE_FILE, readFileSync(STATE_FILE, 'utf8').replaceAll('"team"', '"work"'))
  init()
  assert.equal(claudePick()?.profile, '')
  await r.say(id, 'three')
  assert.equal(r.info(id).profile, 'default')
  r.pick('work') // 사용자가 다시 고르면 된다
  assert.equal(claudePick()?.profile, 'work')
  init(false)
  r.cm.disposeAll()
})

test('재시작·다시 열기: 닫혀 있던 채팅과 오케스트레이션, 그 작업자도 다음 메시지에서 옮겨진다', async () => {
  const r = rig()
  const orch = new Orchestrator(r.cm, 'bridge.js', () => {})
  const chat = r.open()
  const boss = r.open({ role: 'orchestrator' })
  for (const id of [chat, boss]) await r.say(id, 'one')
  const spawn = async (title: string): Promise<string> => ((await (orch as any).handle('spawn_worker', { parent: boss, title, task: title })) as any).worker_id
  const [w1, w2] = [await spawn('일1'), await spawn('일2')]
  await until(() => r.cm.list().every((c) => c.status !== 'running'))
  assert.ok(r.cm.closeWorker(w2))
  r.cm.flushAll()
  const logId = r.stores.chats.list()[0].id
  const rid = r.cm.openRecordIds()[0]
  r.cm.disposeAll()
  orch.stop()
  await wait(150)
  r.pick('work') // 모두 닫힌 사이에 골랐다

  r.cm = r.make()
  const orch2 = new Orchestrator(r.cm, 'bridge.js', () => {})
  const a = r.cm.openChatLog(logId)
  const b = r.cm.restoreOrchestration(rid)
  assert.ok(a.ok && b.ok)
  if (!a.ok || !b.ok) return
  assert.deepEqual([a.info.nextAccount, b.main.nextAccount, b.workers[0].nextAccount], ['work', 'work', 'work'])
  assert.equal(existsSync(r.file('work', a.info.sessionId!)), false)
  const n = r.launches().length
  await r.say(a.info.id, 'again')
  await r.say(b.main.id, 'again')
  await (orch2 as any).handle('send_to_worker', { parent: b.main.id, worker_id: w1, message: 'more' })
  await (orch2 as any).handle('send_to_worker', { parent: b.main.id, worker_id: w2, message: 'more' }) // 닫힌 작업자
  await until(() => r.launches().length === n + 4 && r.cm.list().every((c) => c.status !== 'running'), '넷')
  assert.deepEqual(r.launches().slice(n).map((l) => [l.me, allow(l)]), Array(4).fill(['work', true]))
  assert.deepEqual(r.errors(), [])
  // 옮긴 상태가 저장돼 다시 열어도 이어진다 (작업자 포함)
  r.cm.flushAll()
  const saved = r.stores.sessions.read(rid)!
  assert.deepEqual([saved.main.profile, saved.main.account?.moved, ...saved.workers.map((w) => [w.profile, w.account?.moved])], ['work', true, ['work', true], ['work', true]])
  r.cm.disposeAll()
  orch2.stop()
})

test('예전 저장 상태(picked·moved·next·back)도 열리고, 전체 계정을 고르기 전까지 그대로 따른다', async () => {
  const r = rig()
  const id = r.open()
  await r.say(id, 'one')
  r.cm.flushAll()
  const log = r.stores.chats.list()[0]
  r.cm.disposeAll()
  await wait(150)
  const reopen = async (account: object) => {
    r.stores.chats.write({ ...r.stores.chats.read(log.id)!, account })
    r.cm = r.make()
    const o = r.cm.openChatLog(log.id)
    assert.ok(o.ok)
    return (o as any).info as ChatInfo
  }
  const a = await reopen({ next: 'work' })
  assert.deepEqual([a.profile, a.nextAccount], ['default', 'work'])
  await r.say(a.id, 'two')
  assert.deepEqual([r.launches().at(-1)!.me, r.info(a.id).account], ['work', { moved: true }])
  r.cm.disposeAll()
  await wait(150)
  const b = await reopen({ picked: true, moved: true })
  await r.say(b.id, 'three')
  assert.deepEqual([r.launches().at(-1)!.me, allow(r.launches().at(-1)!)], ['work', true])
  r.cm.disposeAll()
  await wait(150)
  // 전체 계정을 고르면 대화에만 골라 둔 것은 따르지 않는다
  r.pick('team')
  const c = await reopen({ moved: true, next: 'default' })
  assert.equal(c.nextAccount, 'team')
  r.cm.disposeAll()
  const back = { moved: true, back: { profile: 'default', sessionId: 'S0' } }
  assert.deepEqual(parseAccount(back), back)
})

for (const [name, flag, why] of [['로그인 안 됨', 'logged-out', /로그인되어 있지 않습니다/], ['이어가기 거부', 'refuse', /이어받지 못했습니다/]] as const)
  test(`실패(${name}): 그 대화만 되돌리고, 같은 고르기에서는 다시 시도하지 않으며, 다시 고르면 시도한다`, async () => {
    const r = rig()
    const id = r.open()
    await r.say(id, 'one')
    const sid = r.info(id).sessionId!
    const f = flagFile('work', flag)
    f.on()
    try {
      r.pick('work')
      await r.say(id, 'two')
      assert.deepEqual([r.info(id).profile, r.info(id).sessionId, r.info(id).status, r.info(id).nextAccount], ['default', sid, 'failed', undefined])
      assert.equal(listProfiles().active.claude, 'work', '전체 계정은 그대로다')
      assert.equal(r.errors().length, 1, r.errors().join('\n'))
      assert.match(r.errors()[0], why)
      assert.match(r.errors()[0], /원래 계정\(기본 계정\)으로 되돌렸습니다/)
      assert.deepEqual(r.cm.queueOf(id).map((q) => q.text), ['two'])
      await wait(200)
      assert.equal(r.launches().length, 2, '원래 계정으로 저절로 보내지 않는다')
      const saved = r.stores.chats.list()[0]
      assert.deepEqual([saved.profile, saved.sessionId, saved.account], ['default', sid, { pick: claudePick()!.id }])

      // 다음 메시지는 원래 계정으로, 남은 메시지부터 차례대로 나간다
      const n = r.turns()
      r.cm.submit(id, 'three')
      await until(() => r.turns() === n + 2, '두 턴')
      assert.match(r.text('default', sid), /two[\s\S]*three/)
      assert.deepEqual([r.launches().length, r.launches()[2].me, allow(r.launches()[2]), r.errors().length], [3, '.claude', false, 1])
      // 다시 연 뒤에도 같은 고르기로는 시도하지 않는다
      r.cm.disposeAll()
      await wait(150)
      r.cm = r.make()
      const o = r.cm.openChatLog(saved.id)
      assert.ok(o.ok && !o.info.nextAccount)
      if (!o.ok) return
      await r.say(o.info.id, 'four')
      assert.equal(r.launches().at(-1)!.me, '.claude')
      f.off()
      r.pick('work')
      await r.say(o.info.id, 'five')
      assert.deepEqual([r.launches().at(-1)!.me, r.info(o.info.id).profile], ['work', 'work'])
    } finally {
      if (existsSync(join(dirOf('work'), flag))) f.off()
    }
    r.cm.disposeAll()
  })

test('한도 초과는 실패로 보지 않고, 복사할 수 없으면 원래 계정에 두고 한 번만 시도한다', async () => {
  const r = rig()
  const id = r.open()
  await r.say(id, 'one')
  const f = flagFile('work', 'limited')
  f.on()
  r.pick('work')
  await r.say(id, 'two')
  f.off()
  assert.equal(r.info(id).profile, 'work')
  // 기록 파일이 없으면
  const b = r.open({ profile: 'work' })
  await r.say(b, 'one')
  unlinkSync(r.file('work', r.info(b).sessionId!))
  // 가짜 CLI가 끝나며 파일을 다시 만들지 않게 먼저 끝낸다
  ;(r.cm.get(b) as any).retire()
  await wait(100)
  r.pick('team')
  r.cm.submit(b, 'two')
  assert.deepEqual([r.info(b).profile, r.info(b).nextAccount, r.cm.queueOf(b).map((q) => q.text)], ['work', undefined, ['two']])
  assert.match(r.errors().at(-1)!, /기록 파일을 찾지 못했습니다/)
  assert.equal(r.notices().at(-1), '보내지 못한 메시지는 대기열에 두었습니다.')
  r.cm.disposeAll()
})

test('첫 메시지 전의 대화는 복사도 옵션도 없이 고른 계정으로 시작한다', async () => {
  const r = rig()
  const id = r.open()
  r.pick('work')
  await r.say(id, 'one')
  assert.deepEqual(r.launches().map((l) => [l.me, allow(l)]), [['work', false]])
  assert.equal(r.info(id).account?.moved, undefined)
  r.cm.disposeAll()
})

test('거부: 모르는 이름·경로는 받지 않고 아무것도 바꾸지 않는다. 다른 에이전트의 대화는 그대로다', async () => {
  const r = rig()
  const codex = r.open({ agent: 'codex' })
  for (const bad of ['nope', '../work', dirOf('work'), '', 5, null, '__proto__']) assert.throws(() => r.pick(bad as string), /등록되지 않은/, String(bad))
  assert.deepEqual([claudePick(), listProfiles().active.claude], [null, 'default'])
  r.pick('work')
  assert.equal(r.info(codex).nextAccount, undefined)
  assert.equal(listProfiles().active.codex, 'default')
  // 화면이나 폰이 준 요청의 account 칸은 쓰지 않는다
  assert.equal(r.info(r.open({ account: { moved: true, picked: true } })).account, undefined)
  assert.equal(parseAccount({ next: '../x', back: { profile: '/etc' }, moved: 'yes', pick: '../x' }), undefined)
  assert.deepEqual(r.launches(), [])
  r.cm.disposeAll()
})

test('복사: 링크와 잘못된 id를 거부하고 프로필 폴더 밖에 쓰지 않는다', () => {
  const T = realpathSync(mkdtempSync(join(TMP_HOME, 'copy-')))
  const cwd = join(T, 'proj')
  const folder = claudeProjectDirName(cwd)
  const sid = '11111111-1111-4111-8111-111111111111'
  const mk = (n: string) => (mkdirSync(join(T, n, 'projects', folder), { recursive: true }), join(T, n))
  const from = mk('from')
  const outside = mk('outside')
  const src = join(from, 'projects', folder, `${sid}.jsonl`)
  writeFileSync(src, 'A\n')
  const go = (to: string, sessionId = sid, f = from) => copyClaudeSession({ from: f, to, cwd, sessionId })
  for (const bad of ['../../x', 'sess-1', `${sid}/..`, '']) assert.equal(go(mk('t0'), bad).ok, false, bad)
  // 받는 쪽 projects·폴더·파일이 링크
  mkdirSync(join(T, 't1'))
  symlinkSync(join(outside, 'projects'), join(T, 't1/projects'))
  mkdirSync(join(T, 't2/projects'), { recursive: true })
  symlinkSync(join(outside, 'projects', folder), join(T, 't2/projects', folder))
  symlinkSync(join(outside, 'x'), join(mk('t3'), 'projects', folder, `${sid}.jsonl`))
  mkdirSync(join(from, 'projects', folder, sid))
  writeFileSync(join(from, 'projects', folder, sid, 'r.txt'), 'R')
  symlinkSync(outside, join(mk('t4'), 'projects', folder, sid))
  for (const t of ['t1', 't2', 't3', 't4']) assert.equal(go(join(T, t)).ok, false, t)
  assert.deepEqual([readdirSync(join(outside, 'projects', folder)), readdirSync(outside)], [[], ['projects']])
  // 원본이 링크
  const f2 = mk('from2')
  symlinkSync(src, join(f2, 'projects', folder, `${sid}.jsonl`))
  assert.equal(go(mk('t5'), sid, f2).ok, false)
  assert.equal(go(join(T, 'gone')).ok, false)
  assert.equal(go(from).ok, false)
  assert.equal(go(mk('t6')).ok, true)
  assert.equal(readFileSync(join(T, 't6/projects', folder, `${sid}.jsonl`), 'utf8'), 'A\n')
})

test('작업자: 새 작업자는 바로, 있던 작업자는 다음 지시에서 고른 계정을 쓴다. 옮기는 사이의 wait_worker는 새 답을 기다린다', async () => {
  const r = rig()
  const orch = new Orchestrator(r.cm, 'bridge.js', () => {})
  const call = (m: string, p: object = {}) => (orch as any).handle(m, { parent: boss, ...p }) as Promise<any>
  const boss = r.open({ role: 'orchestrator' })
  const old = (await call('spawn_worker', { title: 't', task: '일' })).worker_id
  await call('wait_worker', { worker_id: old })
  assert.equal(r.info(old).profile, 'default')
  r.pick('work')
  const fresh = (await call('spawn_worker', { title: 't', task: '일' })).worker_id
  assert.deepEqual([r.info(fresh).profile, r.info(old).profile], ['work', 'default'])
  await call('send_to_worker', { worker_id: old, message: 'second' })
  assert.equal((await call('list_workers')).find((w: any) => w.worker_id === old).status, 'running')
  await assert.rejects(call('close_worker', { worker_id: old }))
  assert.match((await call('wait_worker', { worker_id: old })).result, /^work:[\s\S]*second/)
  assert.deepEqual([r.info(old).profile, allow(r.launches().at(-1)!)], ['work', true])
  assert.deepEqual(r.errors(), [])
  r.cm.disposeAll()
  orch.stop()
})

test('작업자가 옮기지 못하면 원래 계정으로 곧바로 다시 보내 지시를 잃지 않는다', async () => {
  const r = rig()
  const orch = new Orchestrator(r.cm, 'bridge.js', () => {})
  const call = (m: string, p: object = {}) => (orch as any).handle(m, { parent: boss, ...p }) as Promise<any>
  const boss = r.open({ role: 'orchestrator' })
  const w = (await call('spawn_worker', { title: 't', task: '일' })).worker_id
  await call('wait_worker', { worker_id: w })
  const f = flagFile('work', 'refuse')
  f.on()
  try {
    r.pick('work')
    await call('send_to_worker', { worker_id: w, message: 'second' })
    const got = await call('wait_worker', { worker_id: w })
    assert.equal(got.status, 'done')
    assert.match(got.result, /^\.claude:[\s\S]*second/)
    assert.deepEqual([r.info(w).profile, r.cm.queueOf(w), r.errors().length], ['default', [], 1])
    await call('send_to_worker', { worker_id: w, message: 'third' })
    await call('wait_worker', { worker_id: w })
    assert.deepEqual(r.launches().map((l) => l.me), ['.claude', 'work', '.claude'], '한 번만 시도한다')
  } finally {
    f.off()
  }
  r.cm.disposeAll()
  orch.stop()
})

test('고르는 길은 하나다: 저장·대화 표시·화면 알림·사용량 확인을 차례로 부른다', () => {
  const seen: string[] = []
  const go = makeAccountSwitch({ chats: { accountPicked: () => seen.push('chats ' + claudePick()?.profile) }, usage: { accountChanged: async () => void seen.push('usage ' + listProfiles().active.claude) }, changed: () => seen.push('changed') })
  go('claude', 'work')
  const first = claudePick()!.id
  go('claude', 'work')
  assert.notEqual(claudePick()!.id, first, '같은 계정을 다시 골라도 새 고르기다')
  assert.deepEqual(seen.slice(0, 3), ['chats work', 'changed', 'usage work'])
  assert.throws(() => go('claude', 'nope'))
  assert.equal(seen.length, 6)
})

test('에이전트 도구에는 계정을 바꾸는 길이 없다', async () => {
  const r = rig()
  const orch = new Orchestrator(r.cm, 'bridge.js', () => {})
  const boss = r.open({ role: 'orchestrator' })
  for (const m of ['set_profile', 'setProfile', 'account.switch', 'account_switch', 'profiles:setActive', 'profiles.setActive']) await assert.rejects(async () => (orch as any).handle(m, { parent: boss, name: 'work', profile: 'work' }))
  const root = process.env.INIT_CWD ?? process.cwd()
  for (const f of ['src/main/orchestrator.ts', 'src/mcp/bridge-server.ts']) assert.doesNotMatch(readFileSync(join(root, f), 'utf8'), /setActive|makeAccountSwitch|accountPicked|account\.switch|allow-account-switch/)
  assert.equal(listProfiles().active.claude, 'default')
  r.cm.disposeAll()
  orch.stop()
})

test('폰 account.switch: 목록의 이름만, 자기 맥·모르는 연결·잠금 거부, 대화별로 바꾸는 요청은 없다', async () => {
  const seen: string[] = []
  const p = listProfiles()
  const b = {
    profiles: () => ({ claude: { active: seen.at(-1) ?? 'default', items: p.claude.map((x) => ({ id: x.name, name: x.name })) } }),
    accountSwitch: (agent: string, n: string) => {
      assert.equal(agent, 'claude')
      if (n === 'team') throw new Error('고른 계정을 저장하지 못했습니다')
      seen.push(n)
    }
  } as unknown as RemoteBackend
  const call = makeCall(b)
  assert.equal(((await call('account.switch', ['claude', 'work'])) as any).claude.active, 'work')
  await assert.rejects(call('account.switch', ['claude', 'team']), /저장하지 못했습니다/)
  for (const bad of [['claude', '../work'], ['claude', dirOf('work')], ['claude', 'nope'], [], ['work'], ['claude'], ['claude', 'work', 'x'], ['claude', 5], ['grok', 'default'], ['__proto__', 'work']]) await assert.rejects(call('account.switch', bad), undefined, String(bad))
  assert.deepEqual(seen, ['work'])
  await assert.rejects(makeCall({} as RemoteBackend)('account.switch', ['claude', 'work']), /not allowed/)
  await assert.rejects(call('chat.setProfile', ['c1', 'work']), /unknown method/)
  assert.ok(await peerBlock(Promise.resolve('self'), 'account.switch', ['claude', 'work']))
  assert.ok(await peerBlock(Promise.resolve('unknown'), 'account.switch', ['claude', 'work']))
  assert.equal(await peerBlock(Promise.resolve('other'), 'account.switch', ['claude', 'work']), null)
  assert.deepEqual(forwardArgs('profiles:changed', ['x']), [])
  const info = { id: 'c1', agent: 'claude', profile: 'work', cwd: '/x', title: 't', role: 'chat', status: 'idle', nextAccount: 'team', account: { moved: true, pick: 'P', back: { profile: 'default', sessionId: 'S0' } } } as unknown as ChatInfo
  const sent = forwardArgs('chat:info', [info])![0] as ChatInfo
  assert.deepEqual([sent.nextAccount, sent.account], ['team', undefined])
})

test('폰 증명: 잠금을 켠 폰은 고른 계정 이름에 묶인 1회용 Face ID 증명이 있어야 한다', () => {
  const gate = new LockGate({ chatList: () => [], permPending: () => [] })
  assert.throws(() => gate.check('account.switch'), LockError)
  const proofs = new Map([['P1', accountRef('claude', 'work')]])
  const spend = (ref: string, proof: unknown) => {
    const ok = proofs.get(proof as string) === ref
    proofs.delete(proof as string)
    return ok
  }
  assert.throws(() => gate.guard('account.switch', ['claude', 'work'], false, spend), (e: LockError) => e.code === 'proof')
  assert.deepEqual(gate.guard('account.switch', ['claude', 'work', 'P1'], false, spend), ['claude', 'work'])
  assert.throws(() => gate.guard('account.switch', ['claude', 'work', 'P1'], false, spend), LockError, '한 번만 쓴다')
  proofs.set('P2', accountRef('claude', 'work'))
  assert.throws(() => gate.guard('account.switch', ['claude', 'team', 'P2'], false, spend), LockError, '다른 계정에는 못 쓴다')
  proofs.set('P3', accountRef('claude', 'work'))
  assert.throws(() => gate.guard('account.switch', ['codex', 'work', 'P3'], false, spend), LockError, '다른 AI의 같은 이름에도 못 쓴다')
})

test('영어 화면: 메인이 만든 글이 모두 옮겨진다', () => {
  assert.equal(wire('en', '계정 변경: 기본 계정 → work'), 'Account changed: Default account → work')
  const root = process.env.INIT_CWD ?? process.cwd()
  const why = [...readFileSync(join(root, 'src/main/account-switch.ts'), 'utf8').matchAll(/(?:Refused\(|[?:] )'([^']*[가-힣][^']*)'/g)].map((m) => m[1])
  assert.ok(why.length >= 8)
  for (const w of [...why, '등록되지 않은 계정입니다', '고른 계정을 저장하지 못했습니다']) {
    for (const ko of [w, `계정을 바꾸지 못했습니다. 지금 계정(기본 계정)을 그대로 씁니다. (${w})`, `고른 계정(work)으로 바꾸지 못해 원래 계정(기본 계정)으로 되돌렸습니다. 대화 기록은 그대로입니다. (${w})`]) assert.doesNotMatch(wire('en', ko), /[가-힣]/, ko)
  }
})

// ── 뒤에서 명령이 도는 동안 지금 계정의 한도가 찼을 때 ──
ChatManager.freeMs = 60
const flags = (...l: [string, string][]) => {
  const made = l.map(([p, n]) => flagFile(p, n))
  return { made, off: () => l.forEach(([p, n]) => existsSync(join(dirOf(p), n)) && unlinkSync(join(dirOf(p), n))) }
}
const sent = (r: ReturnType<typeof rig>) => r.events.flatMap((e) => (e.type === 'user' ? [e.text] : []))
/** 명령을 띄운 뒤 한도에 걸린 대화 */
async function limitedWithBg(r: ReturnType<typeof rig>, extra: object = {}) {
  const id = r.open(extra)
  await r.say(id, 'bg start')
  await until(() => !!r.info(id).background?.length, '백그라운드')
  flagFile('default', 'hit').on()
  await r.say(id, 'q0')
  assert.equal(r.info(id).status, 'failed')
  return id
}

test('한도가 찬 계정에서 명령이 도는 동안 계정을 고르면, 메시지를 옛 계정으로 보내지 않고 명령이 끝난 뒤 저절로 옮겨 차례대로 보낸다', async () => {
  const f = flags(['default', 'hit'], ['default', 'bg-done'])
  const r = rig()
  try {
    const id = await limitedWithBg(r)
    assert.equal(r.info(id).accountHold, undefined, '고르기 전에는 기다릴 계정이 없다')
    r.pick('work')
    assert.equal(r.info(id).accountHold, true)
    for (const t of ['q1', 'q2', 'q3']) r.cm.submit(id, t)
    await wait(300)
    assert.deepEqual(r.cm.queueOf(id).map((q) => q.text), ['q1', 'q2', 'q3'])
    assert.deepEqual([sent(r), r.launches().length, r.info(id).profile], [['bg start', 'q0'], 1, 'default'])
    assert.ok(r.info(id).background?.length, '명령은 끊지 않는다')
    f.made[1].on()
    await until(() => sent(r).length === 5 && r.info(id).status === 'done', '옮긴 뒤 세 턴')
    assert.deepEqual(sent(r).slice(2), ['q1', 'q2', 'q3'])
    assert.deepEqual(r.launches().map((l) => l.me), ['.claude', 'work'])
    assert.deepEqual([r.info(id).profile, r.info(id).accountHold, r.cm.queueOf(id), r.cm.switchingAccount(id)], ['work', undefined, [], false])
    assert.match(r.text('work', r.info(id).sessionId!), /q1[\s\S]*q2[\s\S]*q3/)
  } finally {
    f.off()
    r.cm.disposeAll()
  }
})

test('한도는 CLI의 신호로만 안다: 사용자의 말과 모델의 답에 같은 글이 있어도, 추가 사용량이 덮어도 지금 계정으로 보낸다', async () => {
  const f = flags(['default', 'bg-done'])
  const r = rig()
  try {
    const id = r.open()
    await r.say(id, 'bg start')
    await until(() => !!r.info(id).background?.length)
    await r.say(id, "You've hit your 5-hour limit") // 가짜 CLI는 이 말을 그대로 되풀이해 답한다
    r.pick('work')
    await r.say(id, 'more')
    assert.deepEqual([r.launches().length, r.info(id).profile, r.info(id).accountHold, r.info(id).nextAccount], [1, 'default', undefined, 'work'])
    const s = r.cm.get(id) as any
    const limit = (i: object) => s.handle({ type: 'rate_limit_event', rate_limit_info: i })
    limit({ status: 'rejected', overageStatus: 'allowed', rateLimitType: 'five_hour', resetsAt: Date.now() / 1000 + 99 })
    assert.equal(r.info(id).accountHold, undefined)
    limit({ status: 'allowed', unifiedWindows: { seven_day_opus: { status: 'rejected' } } })
    assert.equal(r.info(id).accountHold, undefined, '창 하나가 거절이어도 맨 위 상태가 정한다')
    limit({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: Date.now() / 1000 - 1 })
    assert.equal((r.cm as any).holding(id), false, '풀리는 시각이 지났다')
    limit({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: Date.now() / 1000 + 99 })
    assert.equal(r.info(id).accountHold, true, '턴이 실패하기 전에 거절 상태만 와도 기다린다')
    limit({ status: 'allowed' })
    assert.equal(r.info(id).accountHold, undefined)
  } finally {
    f.off()
    r.cm.disposeAll()
  }
})

test('같은 계정의 다른 대화가 5시간 한도에 걸렸으면, 명령이 도는 대화는 헛되이 보내 보지 않는다', async () => {
  const f = flags(['default', 'hit'])
  const r = rig()
  try {
    const [id, other] = [r.open(), r.open()]
    await r.say(id, 'bg start')
    await until(() => !!r.info(id).background?.length)
    f.made[0].on()
    await r.say(other, 'x')
    r.pick('work')
    r.cm.submit(id, 'q1')
    await wait(150)
    assert.deepEqual([r.cm.queueOf(id).map((q) => q.text), r.info(id).accountHold], [['q1'], true])
  } finally {
    f.off()
    r.cm.disposeAll()
  }
})

test('명령을 멈추고 지금 바꾸기: 보여 준 명령만 멈추고, 기다리던 메시지를 새 계정으로 보낸다', async () => {
  const f = flags(['default', 'hit'])
  const r = rig()
  try {
    const id = await limitedWithBg(r)
    assert.deepEqual(r.cm.moveNow(id, []), { ok: false, reason: '바꿀 계정이 없습니다' })
    r.pick('work')
    r.cm.submit(id, 'q1')
    const no = r.cm.moveNow(id, ['다른 명령'])
    assert.equal(no.ok, false)
    assert.ok(r.info(id).background?.length, '보여 주지 않은 명령은 멈추지 않는다')
    assert.deepEqual(r.cm.moveNow(id, r.info(id).background!.map((b) => b.id)), { ok: true })
    await until(() => r.info(id).status === 'done' && r.info(id).profile === 'work', '바꾼 뒤 답')
    assert.deepEqual([sent(r).at(-1), r.info(id).background, r.cm.queueOf(id)], ['q1', undefined, []])
    assert.ok(r.notices().includes('뒤에서 돌던 명령 1개를 멈추고 계정을 바꿉니다.'))
    assert.match(wire('en', '뒤에서 돌던 명령 1개를 멈추고 계정을 바꿉니다.'), /^Stopping 1 background/)
    // 기다리는 메시지가 없어도 누르면 바뀐다
    const quiet = r.open({ profile: 'work' })
    await r.say(quiet, 'bg start')
    await until(() => !!r.info(quiet).background?.length)
    r.pick('team')
    assert.deepEqual(r.cm.moveNow(quiet, r.info(quiet).background!.map((b) => b.id)), { ok: true })
    await until(() => r.info(quiet).profile === 'team')
  } finally {
    f.off()
    r.cm.disposeAll()
  }
})

test('새 계정도 한도이거나 로그인되지 않았으면 한 번만 해 보고 까닭을 알리며, 나머지 메시지는 큐에 둔다', async () => {
  for (const bad of ['hit', 'logged-out']) {
    neverPicked()
    const f = flags(['default', 'hit'], ['default', 'bg-done'], ['work', bad])
    const r = rig()
    try {
      const id = await limitedWithBg(r)
      r.pick('work')
      f.made[2].on()
      for (const t of ['q1', 'q2', 'q3']) r.cm.submit(id, t)
      f.made[1].on()
      await until(() => r.launches().length === 2 && r.info(id).status === 'failed' && !r.cm.switchingAccount(id), bad)
      await wait(500)
      assert.equal(r.launches().length, 2, '되풀이하지 않는다')
      assert.deepEqual(r.cm.queueOf(id).map((q) => q.text), bad === 'hit' ? ['q2', 'q3'] : ['q1', 'q2', 'q3'])
      assert.equal(r.info(id).profile, bad === 'hit' ? 'work' : 'default')
      assert.ok(r.notices().some((t) => /대기열에 두었습니다/.test(t)))
    } finally {
      f.off()
      r.cm.disposeAll()
    }
  }
})

test('기다리는 중에 다시 고르거나, 큐를 비우거나, 멈추면 저절로 보내지 않는다', async () => {
  const f = flags(['default', 'hit'], ['default', 'bg-done'])
  const r = rig()
  try {
    const id = await limitedWithBg(r)
    r.pick('work')
    r.cm.submit(id, 'q1')
    assert.equal(r.cm.switchingAccount(id), true)
    r.pick('default') // 도로 골랐는데 아직 한도다
    assert.deepEqual([r.cm.switchingAccount(id), r.cm.queueOf(id).length, r.info(id).accountHold], [false, 1, undefined])
    r.pick('team')
    r.cm.submit(id, 'q2')
    for (const q of r.cm.queueOf(id)) r.cm.queueRemove(id, q.id)
    assert.equal(r.cm.switchingAccount(id), false)
    f.made[1].on()
    await until(() => !r.info(id).background?.length)
    await wait(300)
    assert.deepEqual([r.launches().length, r.info(id).profile], [1, 'default'], '기다리는 것이 없으면 다음 메시지 때 옮긴다')
  } finally {
    f.off()
    r.cm.disposeAll()
  }
})

test('작업자도 같다: 지휘자의 지시는 명령이 끝난 뒤 새 계정으로 가고, wait_worker는 그때까지 끝났다고 하지 않는다', async () => {
  const f = flags(['default', 'hit'], ['default', 'bg-done'])
  const r = rig()
  try {
    const orch = new Orchestrator(r.cm, 'bridge.js', () => {})
    const call = (m: string, p: object) => (orch as any).handle(m, { parent: boss, ...p }) as Promise<any>
    const boss = r.open({ role: 'orchestrator' })
    await r.say(boss, 'one')
    const w = (await call('spawn_worker', { title: '일', task: 'bg work' })).worker_id as string
    await until(() => !!r.info(w).background?.length && r.info(w).status === 'done')
    f.made[0].on()
    await call('send_to_worker', { worker_id: w, message: 'go1' })
    await until(() => r.info(w).status === 'failed')
    r.pick('work')
    await call('send_to_worker', { worker_id: w, message: 'go2' })
    assert.deepEqual([r.cm.queueOf(w).map((q) => q.text), r.cm.closeWorker(w)], [['go2'], false])
    assert.equal((await call('wait_worker', { worker_id: w, timeout_sec: 0.2 })).status, 'running (timeout)')
    const done = call('wait_worker', { worker_id: w, timeout_sec: 10 })
    f.made[1].on()
    const got = await done
    assert.deepEqual([got.status, got.result], ['done', 'work:' + got.result.slice(5)])
    assert.match(got.result, /go2/)
    assert.equal(r.info(w).profile, 'work')
  } finally {
    f.off()
    r.cm.disposeAll()
  }
})

test('작업자 완료 자동 전달: 한도가 찬 계정으로 되풀이해 보내지 않고, 읽지 못한 보고까지 새 계정으로 전달한다', async () => {
  const f = flags(['default', 'hit'], ['default', 'bg-done'])
  const r = rig()
  try {
    const st = loadState()
    st.settings.workerDone = { ...st.settings.workerDone, autoWake: true, debounceSec: 0 }
    saveState(st)
    const boss = r.open({ role: 'orchestrator' })
    await r.say(boss, 'bg start')
    await until(() => !!r.info(boss).background?.length)
    ;(r.cm as any).userAt.clear()
    const auto = () => r.events.flatMap((e) => (e.type === 'user' && e.source === 'auto-delivery' ? [e.text] : []))
    const item = (key: string) => ({ key, rootId: boss, kind: 'worker' as const, title: key, status: 'done' as const, report: `${key}의 보고` })
    f.made[0].on()
    // 아직 한도인 줄 모르고 보냈다가 실패한다: 보고는 다시 대기로 돌아온다
    r.cm.notifier.finished(item('w-a'))
    await until(() => auto().length === 1 && r.info(boss).status === 'failed', '첫 전달')
    assert.equal(r.cm.notifier.state('w-a'), 'pending')
    r.pick('work')
    r.cm.notifier.finished(item('w-b'))
    for (let i = 0; i < 3; i++) r.cm.notifier.tick(true)
    await wait(200)
    assert.deepEqual([auto().length, r.cm.notifier.pendingCount(boss), r.cm.notifier.blocked(boss)], [1, 2, false], '명령이 도는 동안 보내지 않는다')
    f.made[1].on()
    await until(() => auto().length === 2 && r.info(boss).status === 'done', '옮긴 뒤 전달')
    assert.match(auto()[1], /w-a의 보고[\s\S]*w-b의 보고/)
    assert.deepEqual([r.info(boss).profile, r.cm.notifier.state('w-a'), r.cm.notifier.state('w-b')], ['work', 'delivered', 'delivered'])
    // 새 계정도 한도면 한 번 해 보고 멈춘다. 보고는 남는다
    const g = flagFile('work', 'hit')
    g.on()
    try {
      r.cm.notifier.finished(item('w-c'))
      await until(() => auto().length === 3 && r.info(boss).status === 'failed')
      for (let i = 0; i < 3; i++) r.cm.notifier.tick(true)
      await wait(200)
      assert.deepEqual([auto().length, r.cm.notifier.state('w-c')], [3, 'pending'])
    } finally {
      g.off()
    }
  } finally {
    f.off()
    r.cm.disposeAll()
  }
})

test('지금 바꾸기는 사용자 화면에서만: 에이전트 도구에는 없고, 자기 맥의 폰 화면과 모르는 연결은 막으며, 잠금 폰은 증명이 있어야 한다', async () => {
  const r = rig()
  const orch = new Orchestrator(r.cm, 'bridge.js', () => {})
  const boss = r.open({ role: 'orchestrator' })
  for (const m of ['chat.moveNow', 'move_now', 'moveNow']) await assert.rejects((orch as any).handle(m, { parent: boss }))
  for (const who of ['self', 'unknown'] as const) assert.ok(await peerBlock(Promise.resolve(who), 'chat.moveNow', ['c1', []]))
  assert.throws(() => checkMacRpc('chat.moveNow', ['c1', []]), MacScopeError, '연결한 다른 맥에서도 누를 수 없다')
  const asked: unknown[] = []
  const call = makeCall({ chatMoveNow: (...a: unknown[]) => (asked.push(a), a[0] === 'bad' ? { ok: false, reason: '바꿀 계정이 없습니다' } : { ok: true }) } as unknown as RemoteBackend)
  assert.deepEqual(await call('chat.moveNow', ['c1', ['b1']]), { ok: true })
  await assert.rejects(call('chat.moveNow', ['bad', []]), /바꿀 계정이 없습니다/)
  for (const bad of [['c1'], ['c1', 'b1'], ['c1', [1]], ['c1', [], 'x']]) await assert.rejects(call('chat.moveNow', bad))
  assert.deepEqual(asked, [['c1', ['b1']], ['bad', []]])
  const gate = new LockGate({ chatList: () => [], permPending: () => [] })
  assert.throws(() => gate.check('chat.moveNow'), LockError)
  assert.throws(() => gate.guard('chat.moveNow', ['c1', []], false, () => false), LockError)
  assert.deepEqual(gate.guard('chat.moveNow', ['c1', ['b'], 'P'], false, (ref) => ref === 'move:c1'), ['c1', ['b']])
  r.cm.disposeAll()
})
