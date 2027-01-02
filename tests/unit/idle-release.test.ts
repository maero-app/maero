// 오래 쉬는 대화의 CLI 프로세스 내리기: 가짜 CLI와 임시 홈으로만 본다
import { TMP_HOME } from './helpers/tmp-home'
import { setBin } from './helpers/set-bin'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { ClaudeSession } from '../../src/main/agents/claude'
import { IdleRelease } from '../../src/main/idle-release'
import { PermissionBroker } from '../../src/main/permissions'
import { claudeProjectDirName } from '../../src/main/session-restore'
import type { ChatEvent, ChatInfo } from '../../src/shared/types'

const HOME = join(TMP_HOME, 'user')
mkdirSync(join(HOME, '.claude'), { recursive: true })
process.env.HOME = HOME
delete process.env.CLAUDE_CONFIG_DIR
assert.equal(homedir(), HOME, '임시 홈이 아니면 시작하지 않는다')

// 받은 말을 기록 파일에 쓰고 되풀이한다. --resume인데 기록이 없으면 실제 CLI처럼 끝난다
const FAKE = `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path')
const args = process.argv.slice(2), out = (o) => console.log(JSON.stringify(o))
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ pid: process.pid, args }) + '\\n')
const dir = path.join(process.env.HOME, '.claude', 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'))
const sid = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : require('node:crypto').randomUUID()
const file = path.join(dir, sid + '.jsonl')
if (args.includes('--resume') && !fs.existsSync(file)) { console.error('No conversation found with session ID: ' + sid); process.exit(1) }
fs.mkdirSync(dir, { recursive: true })
process.on('SIGTERM', () => setTimeout(() => process.exit(0), 100))
const say = (content) => out({ type: 'assistant', message: { id: 'm' + process.pid + Math.random(), content } })
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type !== 'user') return
  const text = m.message.content.at(-1).text
  fs.appendFileSync(file, JSON.stringify({ text }) + '\\n')
  out({ type: 'system', subtype: 'init', session_id: sid })
  const tool = /TOOL (\\w+)/.exec(text)
  if (tool) say([{ type: 'tool_use', id: 't1', name: tool[1], input: {} }])
  if (text.includes('MON')) out({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'x', task_type: 'monitor', description: 'x' }] })
  if (text.includes('END')) out({ type: 'system', subtype: 'background_tasks_changed', tasks: [] })
  say([{ type: 'text', text: 'ok:' + text }])
  setTimeout(() => out({ type: 'result', session_id: sid, is_error: false, usage: {} }), text.includes('SLOW') ? 400 : 5)
})
`
const bin = join(TMP_HOME, 'claude')
writeFileSync(bin, FAKE)
chmodSync(bin, 0o755)
setBin({ claude: bin })

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, what = '', ms = 8000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과 ' + what)
    await wait(10)
  }
}
const opened: ChatManager[] = []
after(() => opened.forEach((c) => c.disposeAll()))

const MIN = 60_000
function rig() {
  const cwd = realpathSync(mkdtempSync(join(TMP_HOME, 'proj-')))
  const log = join(cwd, 'cli.log')
  process.env.FAKE_LOG = log
  const events: ChatEvent[] = []
  const infos: ChatInfo[] = []
  const cm = new ChatManager({ event: (_id, ev) => void events.push(ev), info: (i) => void infos.push(i), queue: () => {} })
  opened.push(cm)
  cm.permissions = new PermissionBroker({ request() {}, resolved() {} })
  const t = { now: 0, hold: false, phone: '' }
  const idle = new IdleRelease({ now: () => t.now, live: () => cm.restable(), busy: (id) => !cm.resting(id) || t.phone === id, hold: () => t.hold, release: (id) => cm.releaseRested(id) })
  cm.onStatus = (i) => idle.touch(i.id)
  const r = {
    cwd, cm, idle, t, events, infos,
    open: (extra: object = {}, parent?: string) => cm.open({ agent: 'claude', profile: 'default', cwd, injectRules: false, ...extra } as any, parent).id,
    info: (id: string) => cm.get(id)!.info,
    alive: (id: string) => (cm.get(id) as ClaudeSession).alive,
    async say(id: string, text: string) {
      const n = events.filter((e) => e.type === 'turn-done').length
      cm.submit(id, text)
      await until(() => events.filter((e) => e.type === 'turn-done').length > n && r.info(id).status !== 'running', text)
    },
    /** 지금부터 min분 쉬었을 때 내리는가 */
    rest(min = 30): string[] {
      idle.sweep()
      t.now += min * MIN
      return idle.sweep()
    },
    launches: (): string[][] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l).args) : []),
    texts: () => events.flatMap((e) => (e.type === 'text' ? [e.text] : [])),
    file: (id: string) => join(HOME, '.claude', 'projects', claudeProjectDirName(cwd), `${r.info(id).sessionId}.jsonl`)
  }
  return r
}

test('30분을 다 쉬어야 조용히 내리고, 다음 메시지 때 같은 세션·모델·규칙·승인 모드로 이어 띄운다', async () => {
  const r = rig()
  const id = r.open({ model: 'claude-opus-5-6', effort: 'high', sessionRules: '짧게 답한다' })
  await r.say(id, 'one')
  const before = structuredClone(r.info(id))
  const [events, infos] = [r.events.length, r.infos.length]
  assert.deepEqual(r.rest(29), [])
  assert.ok(r.alive(id))
  r.t.now += MIN
  assert.deepEqual(r.idle.sweep(), [id])
  assert.ok(!r.alive(id))
  await wait(200)
  assert.deepEqual(r.info(id), before, '대화 정보와 상태가 그대로다')
  assert.deepEqual([r.events.length, r.infos.length], [events, infos], '화면에 알리는 것이 없다')
  assert.deepEqual(r.rest(), [], '내린 대화는 다시 보지 않는다')

  await r.say(id, 'two')
  const [a, b] = r.launches()
  assert.equal(r.launches().length, 2)
  assert.equal(b[b.indexOf('--resume') + 1], before.sessionId)
  assert.deepEqual(b.filter((x, i) => x !== '--resume' && b[i - 1] !== '--resume'), a, '--resume 말고는 처음과 같은 옵션이다')
  assert.equal(r.info(id).sessionId, before.sessionId)
  assert.equal(readFileSync(r.file(id), 'utf8').trim().split('\n').length, 2, '같은 기록에 이어 쓴다')
  assert.deepEqual(r.events.filter((e) => e.type === 'error'), [])
})

test('쓰는 중인 대화는 내리지 않고, 다 쓴 뒤부터 다시 30분을 센다', async () => {
  const r = rig()
  const id = r.open()
  await r.say(id, 'one')
  const busy: [string, () => void, () => void][] = [
    ['칸에 있음', () => r.cm.setPresence(id, { viewing: true }), () => r.cm.setPresence(id, { viewing: false })],
    ['쓰던 글', () => r.cm.setPresence(id, { draft: true }), () => r.cm.setPresence(id, { draft: false })],
    ['폰에서 봄', () => (r.t.phone = id), () => (r.t.phone = '')],
    ['승인 대기', () => void r.cm.permissions!.askUser({ id, title: 'x' }, { summary: 's', approval: { kind: 'other' } as any }), () => r.cm.permissions!.cancelChat(id)],
    ['대기열', () => (r.cm as any).queues.add(id, '기다리는 말', []), () => (r.cm as any).queues.clear(id)],
    ['계정을 옮기는 중', () => (r.cm as any).switching.set(id, 1), () => (r.cm as any).switching.delete(id)],
    ['바꾼 계정이 아직 답하지 않음', () => (r.info(id).account = { back: { profile: 'x' } } as any), () => delete r.info(id).account]
  ]
  for (const [what, on, off] of busy) {
    on()
    assert.deepEqual(r.rest(120), [], what)
    off()
    r.idle.sweep()
    r.t.now += 29 * MIN
    assert.deepEqual(r.idle.sweep(), [], `${what}: 끝난 뒤부터 다시 센다`)
  }
  // 점검 사이에 잠깐 쓴 것도 센다
  r.idle.touch(id)
  assert.deepEqual(r.rest(29), [])
  // 맥에서 받아쓰는 중이면 미루기만 한다
  r.t.hold = true
  r.t.now += 5 * MIN
  assert.deepEqual(r.idle.sweep(), [])
  r.t.hold = false
  assert.deepEqual(r.idle.sweep(), [id])
})

test('도는 턴, 백그라운드 작업, 도는 작업자가 있으면 내리지 않는다', async () => {
  const r = rig()
  const boss = r.open({ role: 'orchestrator' })
  await r.say(boss, 'one')
  const worker = r.open({ role: 'worker' }, boss)
  r.cm.submit(worker, 'SLOW')
  assert.deepEqual(r.rest(), [], '작업자가 돈다')
  await until(() => r.info(worker).status !== 'running')
  r.cm.submit(boss, 'SLOW')
  assert.ok(!r.rest().includes(boss), '턴이 돈다')
  await until(() => r.info(boss).status !== 'running')
  await r.say(boss, 'MON')
  assert.ok(!r.rest().includes(boss), '서브에이전트·명령이 아닌 백그라운드 작업')
  await r.say(boss, 'END')
  assert.ok(r.rest().includes(boss))
})

test('이어 띄우기를 보장할 수 없으면 내리지 않는다: 세션 id 없음, 기록 없음, 프로세스에만 있는 예약, 다른 에이전트', async () => {
  const r = rig()
  const id = r.open()
  await r.say(id, 'one')
  const sid = r.info(id).sessionId
  delete r.info(id).sessionId
  assert.deepEqual(r.rest(), [])
  r.info(id).sessionId = sid
  const kept = readFileSync(r.file(id))
  unlinkSync(r.file(id))
  assert.deepEqual(r.rest(), [])
  writeFileSync(r.file(id), kept)
  await r.say(id, 'TOOL ScheduleWakeup')
  assert.deepEqual(r.rest(), [])
  assert.ok(r.alive(id))
  const codex = r.open({ agent: 'codex' })
  assert.ok(!r.cm.restable().includes(codex))
  assert.equal(r.cm.releaseRested(codex), false)
})

test('내리는 순간 들어온 메시지는 사라지거나 두 번 가지 않는다', async () => {
  const r = rig()
  const id = r.open()
  await r.say(id, 'one')
  // 바로 앞: 점검이 고른 뒤에 메시지가 먼저 들어갔으면 내리지 않는다
  r.idle.sweep()
  r.t.now += 30 * MIN
  r.cm.submit(id, 'SLOW before')
  assert.deepEqual(r.idle.sweep(), [])
  assert.equal(r.cm.releaseRested(id), false)
  await until(() => r.info(id).status !== 'running')
  assert.equal(r.launches().length, 1)
  // 바로 뒤: 옛 프로세스가 아직 끝나는 중(가짜 CLI는 0.1초 걸린다)에 보낸다
  assert.deepEqual(r.rest(), [id])
  await r.say(id, 'after')
  await r.say(id, 'again')
  await wait(200)
  assert.ok(r.alive(id), '옛 프로세스가 늦게 끝나도 새 프로세스는 그대로다')
  assert.equal(r.launches().length, 2)
  const said = readFileSync(r.file(id), 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l).text as string)
  assert.equal(said.length, 4)
  for (const t of ['one', 'before', 'after', 'again']) assert.equal(said.filter((x) => x.includes(t)).length, 1, t)
  assert.deepEqual(r.cm.queueOf(id), [])
  assert.deepEqual(r.events.filter((e) => e.type === 'error'), [])
})
