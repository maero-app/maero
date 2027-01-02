import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { QuitSequence, childrenOf, reapProcs, type Proc, type QuitDeps } from '../../src/main/quit'
import { InstanceFile, acquire, isIdeCommand, parseProc, pidAlive, readProc, sameStart, type StartDeps } from '../../src/main/instance'
import { setWriteGuard } from '../../src/main/write-guard'
import { SessionStore } from '../../src/main/session-store'
import { ChatLogStore } from '../../src/main/chat-log'
import { loadState, saveState } from '../../src/main/state'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** 기계가 바쁘면 짧은 타이머도 늦는다: 정해진 시간 대신 될 때까지 기다린다 */
const until = async (f: () => boolean) => {
  for (let i = 0; i < 200 && !f(); i++) await sleep(10)
}
const tmp = () => mkdtempSync(join(tmpdir(), 'maero-quit-'))

/**
 * Electron의 종료 상태를 흉내 낸다: quit()은 이미 종료 중이면 무시되고, will-quit을 막으면 "종료 중"이 풀린다.
 * 네이티브에서 온 will-quit은 콜백이 끝나자마자 마이크로태스크가 돈 다음에야 상태가 풀린다 (실측).
 */
function fakeApp(onWillQuit: (e: { preventDefault(): void }) => void) {
  const a = {
    quitting: false,
    exited: false,
    ignored: 0,
    quit() {
      if (a.quitting) return void a.ignored++
      a.quitting = true
      setTimeout(() => {
        let prevented = false
        onWillQuit({ preventDefault: () => (prevented = true) })
        // setTimeout 콜백이 끝나면 마이크로태스크 → process.nextTick까지 돈 뒤 setImmediate 전에 풀린다
        void (async () => {
          for (let i = 0; i < 20; i++) await null
          a.quitting = false
          if (!prevented) a.exited = true
        })()
      }, 0)
    }
  }
  return a
}

function seq(over: Partial<QuitDeps> = {}) {
  const calls: string[] = []
  const logs: Record<string, unknown>[] = []
  let app!: ReturnType<typeof fakeApp>
  const q = new QuitSequence({
    steps: [['save', () => calls.push('save')]],
    waits: () => [],
    reap: async () => void calls.push('reap'),
    reapNow: () => void calls.push('reapNow'),
    quit: () => app.quit(),
    forceExit: () => void calls.push('exit'),
    log: (r) => void logs.push(r),
    limitMs: 150,
    ...over
  })
  app = fakeApp((e) => q.onWillQuit(e))
  return { q, app, calls, logs }
}

test('종료: 옛 방식(정리 직후 바로 quit)은 무시되어 남고, 새 순서는 정리가 즉시 끝나도 종료된다', async () => {
  let disposed = false
  const old = fakeApp((e) => {
    if (disposed) return
    e.preventDefault()
    disposed = true
    void Promise.all([Promise.resolve()]).finally(() => old.quit())
  })
  old.quit()
  await until(() => old.ignored > 0)
  await sleep(50)
  assert.equal(old.ignored, 1)
  assert.equal(old.exited, false)

  const r = seq({ limitMs: 5000 })
  r.app.quit()
  await until(() => r.app.exited)
  assert.equal(r.app.exited, true)
  assert.deepEqual(r.calls, ['save', 'reap'])
})

test('종료: 정리 하나가 예외를 던져도 나머지를 하고 끝난다', async () => {
  const done: string[] = []
  const r = seq({ steps: [['bad', () => { throw new Error('x') }], ['next', () => done.push('next')]], limitMs: 5000 })
  r.app.quit()
  await until(() => r.app.exited)
  assert.deepEqual(done, ['next'])
  assert.equal(r.app.exited, true)
  assert.equal(r.logs[0].step, 'bad')
})

test('종료: 제한 시간 안에 안 끝나면 저장을 마친 뒤 강제로 끝낸다 (정리 중 멈춤, 창 닫기에서 막힘)', async () => {
  const hung = seq({ reap: () => new Promise(() => {}) })
  hung.app.quit()
  await sleep(250)
  assert.deepEqual(hung.calls, ['save', 'reapNow', 'exit'])
  assert.equal(hung.logs[0].stage, 'cleanup')

  const blocked = seq() // before-quit 뒤 will-quit이 오지 않음
  blocked.q.begin()
  await sleep(250)
  assert.deepEqual(blocked.calls, ['save', 'reapNow', 'exit'])
  assert.equal(blocked.logs[0].stage, 'closing')
})

test('자식 정리 대상: 직접 자식과 알려진 도우미만, Electron 자신의 프로세스는 뺀다', () => {
  const all: Proc[] = [
    { pid: 10, ppid: 1, command: '/E.app/Contents/MacOS/Electron /ide' },
    { pid: 11, ppid: 10, command: '/E.app/Helper --type=renderer' },
    { pid: 12, ppid: 10, command: 'node /opt/homebrew/bin/open-computer-use mcp' },
    { pid: 13, ppid: 12, command: '/x/Open Computer Use.app/Contents/MacOS/OpenComputerUse mcp' },
    { pid: 14, ppid: 10, command: 'claude -p' },
    { pid: 15, ppid: 14, command: '/E.app/Contents/MacOS/Electron /ide/out/main/bridge-server.js' },
    { pid: 16, ppid: 14, command: 'python train.py' },
    { pid: 17, ppid: 1, command: 'claude -p' }
  ]
  assert.deepEqual(childrenOf(10, all).map((p) => p.pid).sort(), [12, 13, 14, 15])
})

test('자식 정리: SIGTERM을 무시하는 프로세스는 SIGKILL로 끝낸다', async () => {
  const p = spawn('/bin/sh', ['-c', "trap '' TERM; echo ready; while :; do sleep 0.2; done"], { stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise((r) => p.stdout!.once('data', r))
  const exited = new Promise((r) => p.once('exit', (_c, sig) => r(sig)))
  const { listProcs } = await import('../../src/main/quit')
  const me = listProcs().filter((x) => x.pid === p.pid)
  assert.equal(me.length, 1)
  assert.deepEqual(await reapProcs(me, { list: listProcs, kill: (pid, s) => process.kill(pid, s), graceMs: 300 }), [p.pid])
  assert.equal(await exited, 'SIGKILL')
})

const EXEC = '/r/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'

test('떠 있는 인스턴스 확인: 앱 경로와 시작 시각이 맞을 때만', () => {
  const p = parseProc(`Wed Dec 23 02:05:57 2026     ${EXEC} /r`)!
  const at = new Date(2026, 11, 23, 2, 5, 57).getTime()
  assert.deepEqual(p, { startedAt: at, command: `${EXEC} /r` })
  assert.equal(isIdeCommand(p.command, EXEC, ['/r']), true)
  assert.equal(sameStart(p.startedAt, at + 300), true)
  assert.equal(sameStart(at + 120_000, at), false, 'pid가 다시 쓰임')
  assert.equal(isIdeCommand(`${EXEC} /r2`, EXEC, ['/r']), false, '다른 앱 폴더')
  assert.equal(isIdeCommand('/other/Electron /r', EXEC, ['/r']), false)
  assert.equal(isIdeCommand(`${EXEC} /r/out/main/bridge-server.js`, EXEC, ['/r']), false)
  assert.equal(isIdeCommand(`${EXEC} --type=renderer /r`, EXEC, ['/r']), false)
  // 포장한 앱: 명령줄이 실행 파일뿐이다
  const APP = '/Applications/Maero.app/Contents/MacOS/Maero'
  assert.equal(isIdeCommand(APP, APP, []), true)
  assert.equal(isIdeCommand(`${APP} --foo`, APP, []), true)
  assert.equal(isIdeCommand(`${APP} /Applications/Maero.app/Contents/Resources/app.asar/out/main/bridge-server.js`, APP, []), false)
  assert.equal(isIdeCommand(`${APP} --type=renderer`, APP, []), false)
  assert.equal(isIdeCommand(`${APP}2`, APP, []), false)
  assert.ok(Math.abs(readProc(process.pid)!.startedAt - performance.timeOrigin) < 10_000)
  assert.equal(readProc(1), null)
})

test('넘겨준 뒤 옛 인스턴스는 sessions·chats·state.json을 쓰지 못한다', async () => {
  const run = join(tmp(), 'run')
  const oldI = new InstanceFile(run, 111, 1)
  const newI = new InstanceFile(run, 222, 2)
  oldI.claim()
  setWriteGuard(() => oldI.mine())
  try {
    const root = tmp()
    const sessions = new SessionStore(join(root, 'sessions'))
    const chats = new ChatLogStore(join(root, 'chats'))
    const id = randomUUID()
    const rec = (title: string) => ({ version: 1, kind: 'orchestration', id, title, createdAt: 1, updatedAt: 1, workers: [], main: { agent: 'claude' } }) as never
    const log = (title: string) => ({ version: 1, id, title, agent: 'claude', createdAt: 1, updatedAt: 1, events: [] }) as never
    sessions.write(rec('처음'))
    chats.write(log('처음'))
    const st = loadState()
    st.settings.zoomFactor = 1.5
    saveState(st)
    const files = [join(root, 'sessions', `${id}.json`), join(root, 'chats', `${id}.json`), join(TMP_HOME, 'state.json')]
    const before = files.map((f) => readFileSync(f, 'utf8'))

    newI.claim()
    assert.equal(oldI.mine(), false)
    sessions.write(rec('옛 내용'))
    sessions.remove(id)
    chats.write(log('옛 내용'))
    chats.trash(id)
    chats.remove(id)
    st.settings.zoomFactor = 1
    saveState(st)
    assert.deepEqual(files.map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : null)), before)

    // 새 주인이 끝나 파일이 없어져도 한 번 밀려난 쪽은 되살아나지 않는다
    writeFileSync(join(run, 'instance.json'), '')
    assert.equal(oldI.mine(), false)
  } finally {
    setWriteGuard(null)
  }
})

function start(over: Partial<StartDeps> = {}) {
  const calls: string[] = []
  const d: StartDeps = {
    holder: () => null,
    ask: async () => (calls.push('ask'), 'ok'),
    focusFallback: () => void calls.push('fallback'),
    waitGone: async () => (calls.push('wait'), true),
    claim: () => void calls.push('claim'),
    settled: async () => true,
    ...over
  }
  return { d, calls }
}

test('중복 실행: 떠 있으면 그 창을 앞으로 가져오고 끝낸다, 없으면 자리를 잡는다', async () => {
  const none = start()
  assert.equal(await acquire(none.d), true)
  assert.deepEqual(none.calls, ['claim'])
  const up = start({ holder: () => 5 })
  assert.equal(await acquire(up.d), false)
  assert.deepEqual(up.calls, ['ask'])
  const legacy = start({ holder: () => 5, ask: async () => null })
  assert.equal(await acquire(legacy.d), false)
  assert.deepEqual(legacy.calls, ['fallback'])
})

test('중복 실행: 종료 중이면 끝난 뒤 시작한다', async () => {
  let gone = false
  const q = start({ holder: () => (gone ? null : 5), ask: async () => 'quitting', waitGone: async () => (gone = true) })
  assert.equal(await acquire(q.d), true)
})

test('중복 실행: 소켓으로 물으면 답하고, 데이터 폴더가 다르면 서로 모른다. 동시에 잡으면 하나만 남는다', async () => {
  const dir = mkdtempSync('/tmp/maero-i-')
  const a = new InstanceFile(dir)
  a.claim()
  let focused = 0
  a.listen(() => (focused++, 'ok'))
  await sleep(50)
  const b = new InstanceFile(dir, 999_999)
  assert.equal(await b.ask(process.pid), 'ok')
  assert.equal(focused, 1)
  assert.equal(await new InstanceFile(tmp()).ask(process.pid), null)
  assert.equal(new InstanceFile(tmp()).read(), null)
  b.claim()
  assert.deepEqual([a.mine(), b.mine()], [false, true])
  a.close()
  assert.equal(pidAlive(process.pid), true)
})
