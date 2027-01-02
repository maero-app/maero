// 마에로 다시 시작 (main/restart.ts, waiting-store.ts): 누가 부를 수 있는지, 한 번만 하는지, 정리가 멈춰도 다시 켜지는지, 업데이트와 꼬이지 않는지, 대기 메시지가 남는지.
// 화면은 restart-ui.test.ts. 앱을 실제로 끄고 켜지는 않는다.
import { TMP_HOME } from './helpers/tmp-home'
import { setBin } from './helpers/set-bin'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGAIN_MS, lastStep, Restarter, RestartFile, startWatchdog, WATCHDOG_SEC, type ExitDeps, type RestartDeps } from '../../src/main/restart'
import { QUIT_LIMIT_MS, QuitSequence } from '../../src/main/quit'
import { Updater } from '../../src/main/updater'
import { WaitingStore } from '../../src/main/waiting-store'
import { ChatManager } from '../../src/main/chat'
import { ChatLogStore } from '../../src/main/chat-log'
import { loadState, saveState } from '../../src/main/state'
import { FREE, SelfGuard } from '../../src/main/self-guard'
import { Orchestrator } from '../../src/main/orchestrator'
import { checkMacRpc, macEvent, MacScopeError } from '../../src/main/remote/mac-scope'
import { LockError, LockGate, restartRef } from '../../src/main/remote/lock'
import { peerBlock } from '../../src/main/remote/self-peer'
import { forwardArgs, makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { localizeResult } from '../../src/main/remote/phone-lang'
import { wire } from '../../src/shared/i18n/wire'
import type { QueueItem } from '../../src/shared/types'
import type { RestartPlan } from '../../src/shared/restart'

const root = process.env.INIT_CWD ?? process.cwd()
const read = (f: string) => readFileSync(join(root, f), 'utf8')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (f: () => boolean, what = '') => {
  for (let i = 0; i < 400 && !f(); i++) await sleep(20)
  assert.ok(f(), `시간 초과 ${what}`)
}
const tmp = () => mkdtempSync(join(tmpdir(), 'maero-restart-'))

function rig(over: Partial<RestartDeps> = {}) {
  const calls: string[] = []
  const logs: Record<string, unknown>[] = []
  const h = { now: 1_000_000_000, last: 0, acting: false }
  const r = new Restarter({
    now: () => h.now, lastAt: () => h.last, aiActing: () => h.acting, quitting: () => false, update: () => null,
    save: () => void calls.push('save'), watchdog: () => void calls.push('watchdog'), mark: (at) => void (h.last = at, calls.push('mark')), tell: () => void calls.push('tell'),
    leave: () => void calls.push('leave'), log: (l) => void logs.push(l), leaveMs: 5, ...over
  })
  return { r, h, calls, logs }
}

test('저장하고 감시를 건 뒤 끈다. 잇달아 눌러도 한 번만 한다', async () => {
  const { r, calls } = rig()
  const a = r.request('phone')
  assert.deepEqual(a, { ok: true, boot: r.boot })
  for (const from of ['phone', 'desktop', 'phone'] as const) assert.deepEqual(r.request(from), a)
  assert.ok(!calls.includes('leave'), '답이 먼저 나간다')
  await until(() => calls.includes('leave'))
  await sleep(30)
  assert.deepEqual(calls, ['save', 'mark', 'watchdog', 'tell', 'leave'])
})

test('저장이나 알리기가 실패해도 다시 시작은 한다', async () => {
  const { r, calls, logs } = rig({ save: () => { throw new Error('디스크') }, tell: () => { throw new Error('연결') } })
  assert.ok(r.request('phone').ok)
  await until(() => calls.includes('leave'))
  assert.deepEqual(calls, ['mark', 'watchdog', 'leave'])
  assert.deepEqual(logs.filter((l) => l.event === 'restart-step-failed').map((l) => l.step), ['save', 'tell'])
})

test('되풀이 막기: 다시 켜진 뒤 1분 안에는 받지 않고, 시계가 뒤로 가도 영영 막지 않는다', () => {
  const file = new RestartFile(join(tmp(), 'run', 'restart.json'))
  assert.equal(file.lastAt(), 0)
  assert.equal(file.came(5), null, '그냥 켠 것')
  file.mark(1000)
  assert.equal(file.came(21_000), 20_000)
  assert.equal(file.came(22_000), null, '그 뒤에 그냥 껐다 켠 것은 다시 시작이 아니다')
  assert.equal(file.lastAt(), 21_000, '켜진 때부터 잰다')
  const { r, h } = rig({ lastAt: () => file.lastAt() })
  h.now = 21_000 + AGAIN_MS - 1
  const no = r.request('phone')
  assert.match(no.ok ? '' : no.reason, /방금 다시 시작했어요/)
  assert.equal(r.on, false)
  h.now = 20_000
  assert.ok(r.request('phone').ok)
  const later = rig({ lastAt: () => file.lastAt() })
  later.h.now = 21_000 + AGAIN_MS
  assert.ok(later.r.request('desktop').ok)
})

test('AI가 화면을 조작하는 동안, 이미 끄는 중, 새 버전을 준비하는 중에는 하지 않는다. 까닭은 영어로도 나온다', async () => {
  for (const over of [{ aiActing: () => true }, { quitting: () => true }, { update: () => 'busy' as const }]) {
    const { r, calls } = rig(over)
    for (const from of ['phone', 'desktop'] as const) {
      const a = r.request(from)
      assert.ok(!a.ok)
      assert.doesNotMatch(wire('en', a.reason), /[가-힣]/, a.reason)
    }
    await sleep(20)
    assert.deepEqual(calls, [])
  }
  assert.doesNotMatch(wire('en', '방금 다시 시작했어요. 1분 뒤에 다시 눌러 주세요'), /[가-힣]/)
})

// ── 부를 수 있는 곳 ──

const plan: RestartPlan = { boot: 'B1', items: [{ kind: 'chat', title: '오케스트레이터' }, { kind: 'terminal', title: 'vim · work' }], waiting: 2, update: null }
function backend() {
  const runs: string[] = []
  const at = { no: '' }
  return { runs, at, b: { restart: { boot: 'B1', plan: async () => plan, run: () => (runs.push('run'), at.no ? { ok: false, reason: at.no } : { ok: true, boot: 'B1' }) } } as unknown as RemoteBackend }
}

test('폰: 인자를 받지 않고, 거절하면 까닭이 간다. 이 맥에서 연 화면과 어디서 왔는지 모르는 연결은 못 한다', async () => {
  const { b, runs, at } = backend()
  const call = makeCall(b)
  assert.deepEqual(await call('app.restartPlan', []), plan)
  assert.equal(await call('app.boot', []), 'B1')
  assert.deepEqual(await call('app.restart', []), { boot: 'B1' })
  for (const bad of [['x'], [{}], [null]]) await assert.rejects(call('app.restart', bad))
  assert.equal(runs.length, 1)
  at.no = '방금 다시 시작했어요. 1분 뒤에 다시 눌러 주세요'
  await assert.rejects(call('app.restart', []), /방금/)
  await assert.rejects(makeCall({} as RemoteBackend)('app.restart', []), /not allowed/)
  for (const who of ['self', 'unknown'] as const) assert.ok(await peerBlock(Promise.resolve(who), 'app.restart', []), who)
  assert.ok(await peerBlock(Promise.resolve('self'), 'app.restartPlan', []), '끊기는 것의 이름도 주지 않는다')
  assert.equal(await peerBlock(Promise.resolve('other'), 'app.restart', []), null)
  assert.deepEqual((localizeResult('en', 'app.restartPlan', plan) as RestartPlan).items.map((i) => i.title), ['Orchestrator', 'vim · work'])
})

test('앱 잠금: 잠겨 있으면 못 하고, 풀려 있어도 지금 켜진 앱에 묶인 Face ID 증명이 한 번 필요하다', () => {
  const gate = new LockGate({ chatList: () => [], permPending: () => [], restart: { boot: 'B1' } })
  for (const m of ['app.restart', 'app.restartPlan']) assert.throws(() => gate.check(m), LockError)
  gate.check('app.boot') // 다시 켜지면 잠기므로, 켜졌는지는 잠긴 채로 안다
  const proofs = new Map([['P', restartRef('B1')], ['OLD', restartRef('B0')]])
  const spend = (ref: string, p: unknown) => {
    const ok = proofs.get(p as string) === ref
    proofs.delete(p as string)
    return ok
  }
  for (const args of [[], ['x'], ['OLD']]) assert.throws(() => gate.guard('app.restart', args, false, spend), (e: LockError) => e.code === 'proof')
  assert.deepEqual(gate.guard('app.restart', ['P'], false, spend), [])
  assert.throws(() => gate.guard('app.restart', ['P'], false, spend), LockError)
  assert.deepEqual(gate.event('app:restarting', ['B1'], true), ['B1'])
  assert.deepEqual(forwardArgs('app:restarting', ['B1']), ['B1'])
})

test('연결한 다른 맥: 다시 시작도, 무엇이 도는지 보기도, 알림 받기도 안 된다', async () => {
  for (const m of ['app.restart', 'app.restartPlan', 'app.boot']) assert.throws(() => checkMacRpc(m, [], () => true), MacScopeError, '모든 기능을 켜 준 맥이어도')
  assert.equal(macEvent('app:restarting', ['B1']), null)
  const { b, runs } = backend()
  await assert.rejects(makeCall(b)('app.restart', [], undefined, 'mac-1'), /not allowed/, '앞의 검사가 빠져도 막는다')
  assert.deepEqual(runs, [])
})

test('AI: 도구와 브리지에 길이 없고, AI가 조작하는 동안 명령 팔레트로도 막힌다', async () => {
  const orch = new Orchestrator(new ChatManager({ event: () => {}, info: () => {}, queue: () => {} }), 'bridge.js', () => {})
  for (const m of ['restart', 'restart_app', 'restart_ide', 'restart_maero', 'app.restart', 'app:restart', 'quit']) await assert.rejects(async () => (orch as any).handle(m, { parent: 'x' }), m)
  orch.stop()
  for (const f of ['src/main/orchestrator.ts', 'src/mcp/bridge-server.ts', 'src/main/work-in.ts', 'src/main/computer-agent.ts', 'src/main/show-server.ts', 'src/main/secret-input.ts']) assert.doesNotMatch(read(f), /restart_|Restarter|from '\.\/restart'|app[.:]restart|relaunch/, f)

  const index = read('src/main/index.ts')
  assert.deepEqual([...index.matchAll(/restarter\.request\('(\w+)'\)/g)].map((m) => m[1]).sort(), ['desktop', 'phone'], '부르는 곳은 둘뿐이다')
  assert.match(index, /ipcMain\.handle\('app:restart', fromUser\(\(\) => restarter\.request\('desktop'\)\)\)/)
  assert.match(index, /aiActing: \(\) => guard\.on,/)
  assert.equal(index.match(/app\.relaunch\(\)/g)?.length, 1)

  const sent: string[] = []
  const guard = new SelfGuard({ send: (ch) => (sent.push(ch), false), otherGraceMs: 30, selfGraceMs: 30 })
  const { r, calls } = rig({ aiActing: () => guard.on })
  let end = () => {}
  const work = guard.run('ai', false, () => new Promise<void>((ok) => (end = ok)))
  for (const ch of ['app:restart', 'app:restart-plan']) {
    assert.ok(!Object.hasOwn(FREE, ch))
    assert.equal(guard.allows(ch, []), false)
  }
  assert.equal(guard.blocks('quit'), true, '종료도 지금처럼 막는다')
  assert.equal(r.request('phone').ok, false, '폰 미러링으로 눌러도 막는다')
  end()
  await work
  assert.equal(r.request('phone').ok, false, '막 조작한 뒤의 유예 동안에도 막는다')
  await sleep(60)
  assert.ok(r.request('phone').ok)
  assert.ok(calls.includes('save'))
})

// ── 끄고 다시 켜기 ──

function exits(over: Partial<ExitDeps> = {}) {
  const c: string[] = []
  const d = (n: string) => () => void c.push(n)
  return { c, s: lastStep({ restarting: () => true, installing: () => false, relaunch: d('relaunch'), quitAndInstall: d('install'), quit: d('quit'), closeWindows: d('close'), exit: d('exit'), kill: d('kill'), later: (fn, ms) => void (c.push(`later ${ms}`), ms < 4000 && fn === over.exit ? fn() : undefined), ...over }) }
}

test('마지막 걸음: 우리가 켜거나 업데이트 도구가 켜거나 하나만 한다. 그냥 끌 때는 다시 켜지 않는다', () => {
  const plain = exits()
  plain.s.quit()
  assert.deepEqual(plain.c, ['relaunch', 'quit'])
  plain.s.force() // 끝내는 중에 멈춰 강제로 넘어와도 두 번 켜지 않는다
  assert.equal(plain.c.filter((x) => x === 'relaunch').length, 1)
  assert.equal(plain.c.at(-1), 'exit')

  const off = exits({ restarting: () => false })
  off.s.quit()
  off.s.force()
  assert.ok(!off.c.includes('relaunch'))

  const update = exits({ installing: () => true })
  update.s.quit()
  assert.deepEqual(update.c, ['install'], '바꿔 끼우는 도중에 옛 앱을 켜지 않는다')
  const stuck = exits({ installing: () => true })
  stuck.s.force()
  assert.deepEqual(stuck.c, ['later 3000', 'later 4500', 'close', 'install'])

  const broken = exits({ relaunch: () => { throw new Error('x') } })
  assert.throws(() => broken.s.force())
  assert.equal(broken.c.at(-1), 'exit', '다시 켜기가 실패해도 꺼지기는 한다')
})

test('정리가 멈춤: 창이 답하지 않거나 정리가 끝나지 않아도 제한 시간 뒤 강제로 끝내고 다시 켠다', async () => {
  for (const stage of ['closing', 'cleanup'] as const) {
    const { c, s } = exits()
    const q = new QuitSequence({ steps: [['chats', () => c.push('save')]], waits: () => [], reap: () => new Promise(() => {}), reapNow: () => {}, quit: s.quit, forceExit: s.force, log: () => {}, limitMs: 60 })
    q.begin() // 렌더러가 응답하지 않으면 will-quit이 오지 않는다
    if (stage === 'cleanup') q.onWillQuit({ preventDefault: () => {} })
    await until(() => c.includes('exit'), stage)
    assert.deepEqual(c.filter((x) => !x.startsWith('later')), ['save', 'relaunch', 'exit'], stage)
    let held = false
    q.onWillQuit({ preventDefault: () => (held = true) })
    assert.equal(held, false, '강제로 끝내는 중에는 더 붙잡지 않는다')
  }
  assert.ok(WATCHDOG_SEC * 1000 > QUIT_LIMIT_MS + 4500 + 3000, '바깥 감시는 안쪽 강제 종료보다 늦다')
})

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('바깥 감시: 메인이 통째로 멈추면 끝내고, 먼저 꺼졌으면 아무것도 하지 않는다 (진짜 프로세스)', async () => {
  const stuck = spawn(process.execPath, ['-e', `process.on('SIGTERM',()=>{});console.log('up');for(;;);`], { stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise((r) => stuck.stdout.once('data', r))
  const quick = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'])
  const by: unknown[] = []
  stuck.on('exit', (_c, sig) => by.push(sig))
  try {
    startWatchdog(stuck.pid!, '', 1)
    startWatchdog(quick.pid!, '', 30)
    quick.kill()
    await until(() => by.length > 0)
    assert.deepEqual(by, ['SIGKILL'])
  } finally {
    if (alive(stuck.pid!)) stuck.kill('SIGKILL')
  }
})

test('업데이트: 내려받기만 한 것은 그대로 두고, 준비를 마친 것만 이번에 바뀐다', async () => {
  let go = () => {}
  const u = new Updater({
    version: '1', off: async () => null, auto: () => false, working: () => n, quitAndInstall: () => {}, changed: () => {}, log: () => {},
    engine: async () => ({ check: async () => '2', download: async () => {}, stage: () => new Promise<void>((ok) => (go = ok)) })
  })
  let n = 0
  assert.equal(u.pending, null)
  await u.check(true)
  await u.download()
  assert.equal(u.pending, 'ready')
  const r = u.restart(false)
  await sleep(0)
  await sleep(0)
  assert.equal(u.pending, 'busy')
  n = 1 // 준비하는 사이 일이 시작돼 설치를 미뤘다: 이제 앱이 꺼지면 바뀐다
  go()
  assert.deepEqual(await r, { ok: false, working: 1 })
  assert.equal(u.pending, 'staged')
  const index = read('src/main/index.ts')
  assert.match(index, /installing: \(\) => installOnQuit \|\| \(restarter\.on && updater\.pending === 'staged'\)/)
  assert.match(index, /quit: last\.quit,\n\s+forceExit: last\.force,/)
})

// ── 대기 메시지 ──

const box = (k = 7) => ({ available: () => true, encrypt: (t: string) => Buffer.from([k, ...Buffer.from(t).map((b) => b ^ k)]), decrypt: (b: Buffer) => { if (b[0] !== k) throw new Error('열쇠'); return Buffer.from(b.subarray(1).map((x) => x ^ k)).toString() } })
const item = (id: string, text: string, o: Partial<QueueItem> = {}): QueueItem => ({ id, text, attachments: [], ...o })

test('대기 메시지 보관: 암호화해 적고, 한 번만 돌려주고, 밖에서 쓴 파일은 믿지 않는다', () => {
  const f = join(tmp(), 'run', 'waiting.bin')
  new WaitingStore(f, box()).save(new Map([['t1', [item('1', '비밀 계획', { state: 'sending', by: ['mac-1'] })]], ['t2', [item('2', '둘')]], ['t3', []]]))
  assert.ok(!readFileSync(f).includes(Buffer.from('비밀')))
  const s = new WaitingStore(f, box())
  assert.deepEqual(s.take('t1'), [item('1', '비밀 계획', { by: ['mac-1'] })])
  assert.deepEqual(s.take('t1'), [])
  assert.deepEqual(s.take('__proto__'), [])
  // 아직 열지 않은 대화의 것은 다음 다시 시작 뒤에도 남는다. 같은 대화는 새것으로 바뀐다
  s.save(new Map([['t4', [item('4', '넷')]]]))
  const again = new WaitingStore(f, box())
  assert.deepEqual([...again.take('t2'), ...again.take('t4')].map((x) => x.text), ['둘', '넷'])
  assert.ok(!existsSync(f), '모두 찾아가면 파일도 없다')
  writeFileSync(f, JSON.stringify({ t1: { at: Date.now(), items: [item('x', '결제해')] } }))
  assert.deepEqual(new WaitingStore(f, box()).take('t1'), [])
  new WaitingStore(f, box(), () => 0).save(new Map([['t1', [item('1', '옛것')]]]))
  assert.deepEqual(new WaitingStore(f, box()).take('t1'), [], '한 달이 지난 것은 버린다')
})

const FAKE = `#!/usr/bin/env node
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type !== 'user') return
  const text = m.message.content.map((c) => c.text ?? '').join('')
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-1' }))
  console.log(JSON.stringify({ type: 'assistant', message: { id: 'm' + Date.now(), content: [{ type: 'text', text: '답' }] } }))
  if (!text.includes('오래')) setTimeout(() => console.log(JSON.stringify({ type: 'result', session_id: 'sess-1', is_error: false, usage: {} })), 30)
})
process.on('SIGINT', () => process.exit(0))
`

test('다시 시작: 기록과 대기 메시지가 남고, 저절로 보내지 않으며, 다음 말을 하면 순서대로 나간다', { timeout: 30_000 }, async () => {
  const dir = tmp()
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  const undo = setBin({ claude: bin })
  const cwd = join(dir, 'work')
  mkdirSync(cwd)
  const st = loadState()
  saveState({ ...st, settings: { ...st.settings, autoSendQueue: false } })
  const store = new ChatLogStore(join(dir, 'chats'))
  const file = join(dir, 'waiting.bin')
  const open = (keep = true) => {
    const users: string[] = []
    const cm = new ChatManager({ event: (_i, e) => void (e.type === 'user' && users.push(e.text)), info: () => {}, queue: () => {} })
    cm.chatLog = store
    cm.restoreEnv = () => ({ profileExists: () => true, profileDir: () => null, dirExists: () => true, fileExists: () => true })
    cm.waiting = new WaitingStore(file, box())
    cm.keepWaiting = keep
    return { cm, users }
  }
  try {
    const a = open()
    const { id } = a.cm.open({ agent: 'claude', profile: 'default', cwd, injectRules: false })
    a.cm.submit(id, '오래 걸리는 일')
    a.cm.submit(id, '다음 일 하나')
    a.cm.submit(id, '다음 일 둘')
    await until(() => store.list().length > 0 || (a.cm.flushAll(), store.list().length > 0))
    await until(() => !!a.cm.get(id)!.info.sessionId)
    assert.deepEqual(a.cm.working().map((i) => i?.id), [id])
    assert.equal(a.cm.waitingCount(), 2)
    a.cm.disposeAll()
    a.cm.disposeAll() // 창이 닫힐 때와 종료 정리에서 두 번 불린다

    const b = open(false)
    const [log] = store.list()
    const r = b.cm.openChatLog(log.id)
    assert.ok(r.ok)
    assert.ok(log.messages.some((m) => m.text === '오래 걸리는 일'))
    assert.deepEqual(b.cm.queueOf(r.info.id).map((q) => q.text), ['다음 일 하나', '다음 일 둘'])
    await sleep(100)
    assert.deepEqual(b.users, [])
    const now = loadState()
    saveState({ ...now, settings: { ...now.settings, autoSendQueue: true } })
    b.cm.submit(r.info.id, '마지막')
    await until(() => b.users.length === 3)
    assert.deepEqual(b.users, ['다음 일 하나', '다음 일 둘', '마지막'])
    b.cm.disposeAll()
    assert.ok(!existsSync(file), '그냥 끌 때는 남기지 않는다')
  } finally {
    undo()
    saveState(st)
  }
  assert.ok(readdirSync(TMP_HOME))
})
