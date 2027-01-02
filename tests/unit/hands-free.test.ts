// 핸즈프리(말로 맥 앱 조작): 단순 명령, 금지 앱, 실행 담당, 브리지 경로, 필요한 것 안내.
// 가짜 claude와 가짜 엔진만 쓴다. 실제 앱·마이크·스피커를 건드리지 않는다
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { canJoin, modeSwitchSay, parseModeSwitch, preRoute } from '../../src/main/voice/conversation/route'
import { checkHandsFreeCall, isNeverApp, parseSimpleCommand, simpleSay } from '../../src/main/voice/conversation/hands-free'
import { runSimple, simpleArgv } from '../../src/main/voice/conversation/hands-free-simple'
import { EXEC_SYSTEM, HANDS_FREE_ID, HANDS_FREE_TITLE, HandsFreeExecutor } from '../../src/main/voice/conversation/hands-free-executor'
import { claudeNeed, macNeed } from '../../src/main/voice/conversation/hands-free-need'
import { makeHandsFreeGuard } from '../../src/main/voice/conversation/ide-ports'
import { ConversationService, type HandsFreePort } from '../../src/main/voice/conversation/service'
import { ChatManager } from '../../src/main/chat'
import { Orchestrator } from '../../src/main/orchestrator'
import { isPermissionResult, type ComputerAgent } from '../../src/main/computer-agent'
import { loadState, saveState } from '../../src/main/state'
import { approvalLine } from '../../src/shared/approval-mode'
import * as V from '../../src/shared/voice'
import type { ConvEvent } from '../../src/shared/types'
import { fakeTts } from './helpers/fake-synth'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, ms = 8000): Promise<void> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${cond.toString()}`)
    await wait(10)
  }
}

// ── 단순 명령 ──

test('단순 명령: 문장 전체가 앱·URL·폴더 열기나 볼륨일 때만', async () => {
  assert.deepEqual(parseSimpleCommand('사파리에서 네이버 열어줘.'), { kind: 'open-url', url: 'https://www.naver.com', app: 'Safari', label: '사파리에서 네이버' })
  assert.deepEqual(parseSimpleCommand('볼륨 30으로 맞춰줘.'), { kind: 'volume', level: 30, delta: 0, mute: null })
  const f = parseSimpleCommand('Finder에서 다운로드 폴더 열어줘.')
  assert.match(f?.kind === 'open-folder' ? f.path : '', /\/Downloads$/)
  assert.deepEqual(parseSimpleCommand('계산기 열어줘'), { kind: 'open-app', app: 'Calculator', label: '계산기' })
  assert.deepEqual(parseSimpleCommand('example.com 열어줘'), { kind: 'open-url', url: 'https://example.com', app: null, label: 'example.com' })
  assert.equal(parseSimpleCommand('볼륨 올려줘')?.kind, 'volume')
  for (const s of ["사파리에서 유튜브 검색창에 '날씨' 검색해줘", '계산기 열어서 128 곱하기 46 계산해줘', '시스템 설정에서 디스플레이 화면 열어줘', '지금 화면에 뭐가 있어?']) assert.equal(parseSimpleCommand(s), null, s)
  assert.equal(simpleSay({ kind: 'open-app', app: 'Notes', label: '메모' }), '네, 메모 열게요.')
  assert.equal(simpleSay({ kind: 'open-folder', path: '/x', label: '다운로드' }), '네, 다운로드 폴더를 열게요.')
  assert.deepEqual(simpleArgv({ kind: 'open-url', url: 'https://www.naver.com', app: 'Safari', label: '' }), [['open', '-a', 'Safari', 'https://www.naver.com']])
  assert.deepEqual(simpleArgv({ kind: 'volume', level: null, delta: -10, mute: null }, 35), [['osascript', '-e', 'set volume output volume 25']])
  const r = await runSimple({ kind: 'open-app', app: 'Notes', label: '메모' }, { dryRun: true })
  assert.deepEqual([r.ok, r.argv, r.detail], [true, [['open', '-a', 'Notes']], 'dry-run'])
})

// ── 금지 앱 ──

test('금지 앱: 터미널·키체인·암호·비밀번호 관리자·에이전트 앱·마에로는 켜져 있어도 거부한다', async () => {
  for (const app of ['Terminal', 'iTerm2', 'Ghostty', 'Keychain Access', '키체인 접근', 'Passwords', '1Password 7', 'Bitwarden', '마에로', 'Maero', '/Applications/Maero.app', 'Claude', 'ChatGPT', 'Electron']) {
    assert.ok(isNeverApp(app), app)
    assert.ok(checkHandsFreeCall('computer_get_app_state', { app }), app)
  }
  for (const s of ['터미널 열어줘', '키체인 접근 열어 줘', '마에로 열어 줘', '원패스워드 켜 줘']) for (const on of [false, true]) assert.deepEqual(preRoute(s, on), { plan: { kind: 'blocked', reason: 'app-blocked' }, say: V.APP_BLOCKED_SAY }, s)
  assert.ok(checkHandsFreeCall('fill_auth', {}))
  assert.ok(checkHandsFreeCall('computer_fill_secret', { app: 'KakaoTalk' }))
  // batch: 바깥 앱이 괜찮아도 단계의 앱이, 단계가 괜찮아도 바깥 앱이 금지면 거부
  assert.ok(checkHandsFreeCall('batch', { app: 'Notes', steps: [{ tool: 'click', args: { app: 'Terminal', element_index: 1 } }] }))
  assert.ok(checkHandsFreeCall('batch', { app: 'Terminal', steps: [{ tool: 'click', args: { app: 'Notes', element_index: 1 } }] }))
  assert.ok(checkHandsFreeCall('batch', { app: 'Notes', steps: [{ tool: 'fill_secret', args: {} }] }))
  // 이름을 바꿔 불러도 번들 ID로 거부
  assert.ok(checkHandsFreeCall('click', { app: '내 앱' }, ['com.apple.Terminal']))
  for (const [tool, args] of [['get_app_state', { app: 'Notes' }], ['press_key', { app: 'Finder', key: 'cmd+delete' }], ['batch', { app: 'Notes', steps: [{ tool: 'press_key', args: { key: 'return' } }] }]] as [string, Record<string, unknown>][])
    assert.equal(checkHandsFreeCall(tool, args), null, tool)

  const logs: Record<string, unknown>[] = []
  let acting = true
  const guard = makeHandsFreeGuard({ acting: () => acting, resolve: async (a) => (a === '별명' ? ['com.apple.Terminal'] : a === '모름' ? Promise.reject(new Error('x')) : []), log: (m) => logs.push(m) })
  assert.equal(await guard('computer_click', { app: 'Notes' }), null)
  assert.equal(await guard('computer_click', { app: '모름' }), null)
  assert.ok(await guard('computer_click', { app: '별명' }))
  acting = false
  assert.match((await guard('computer_click', { app: 'Notes' }))!, /더 조작하지 마세요/, '멈춘 뒤에 온 호출')
  assert.deepEqual(logs.map((l) => [l.t, l.decision]), [['hands_free_call', 'allow'], ['hands_free_call', 'allow'], ['hands_free_call', 'deny'], ['hands_free_call', 'deny']])
})

// ── 말로 켜고 끄기 ──

test('말로 켜고 끄기: 인식 변형을 받고, 명령이 아닌 말에는 켜지지 않는다', () => {
  for (const s of ['핸즈프리 켜 줘', '핸즈프리 켜줘.', '핸즈 프리 켜 줘', '핸드프리 켜 줘', '핸드 프리 모드 켜기', 'handsfree 켜 줘', 'Hands-free 모드 켜 줘', 'hands free on', '핸즈프리를 켜 주세요', '아, 핸즈프리 좀 켜 줄래?', '핸즈프리 모드로 바꿔 줘']) assert.equal(parseModeSwitch(s), true, s)
  for (const s of ['핸즈프리 꺼 줘', '핸즈 프리 꺼줘', '핸드프리 모드 끄기', '이제 핸즈프리 꺼 줘', 'hands-free off', '핸즈프리 종료해 줘']) assert.equal(parseModeSwitch(s), false, s)
  for (const s of ['핸즈프리로 통화하는 법 알려 줘', '핸즈프리 이어폰 추천해 줘', '핸즈프리가 뭐야?', '핸즈프리 켜?', '핸즈프리 켜져 있어?', '핸즈프리 켜지 마', '핸즈프리 켜는 법 알려 줘', '차에서 핸즈프리 켜 줘야 하나', '핸즈프리 끄지 마', '핸즈프리 모드', '블루투스 켜 줘', '핸즈프리 켜고 메모 열어 줘']) {
    assert.equal(parseModeSwitch(s), null, s)
    assert.notEqual(preRoute(s, false)?.plan.kind, 'mode', s)
  }
  assert.deepEqual(preRoute('핸즈프리 켜 줘', false), { plan: { kind: 'mode', on: true }, say: modeSwitchSay(true, false) })
  assert.deepEqual(preRoute('핸즈프리 켜 줘', false, true), { plan: { kind: 'mode', on: true, ask: true }, say: V.HANDS_FREE_PHONE_SAY }, '폰은 화면 확인')
  assert.deepEqual(preRoute('핸즈프리 켜 줘', true), { plan: { kind: 'speak' }, say: V.HANDS_FREE_ALREADY_ON_SAY })
  assert.deepEqual(preRoute('핸즈프리 꺼 줘', true, true)?.plan, { kind: 'mode', on: false })
  assert.equal(canJoin('핸즈프리 켜 줘', '계산기 열어 줘'), false)
  // 앱이 하는 말이 마이크로 되돌아와도 켜지지 않는다
  for (const s of V.HANDS_FREE_SAYS) for (const part of [s, ...s.split(/(?<=[.!?])\s+/)]) assert.notEqual(parseModeSwitch(part), true, part)
})

// ── 필요한 것 안내 ──

test('필요한 것 안내: 설정·엔진·Claude 설치와 로그인을 어디서 하는지 말한다', async () => {
  let asked = 0
  const engine = async () => void asked++
  assert.equal(await macNeed({ allowed: () => false, engine }), V.NEED_MAC_CONTROL_SAY)
  assert.equal(asked, 0, '꺼 둔 기능의 엔진을 띄우지 않는다')
  assert.equal(await macNeed({ allowed: () => true, engine }), null)
  assert.equal(await macNeed({ allowed: () => true, engine: () => Promise.reject(new Error('ENOENT')) }), V.NEED_ENGINE_SAY)
  assert.equal(await claudeNeed(async () => 'none'), V.NEED_CLAUDE_SAY)
  assert.equal(await claudeNeed(async () => 'login'), V.NEED_CLAUDE_LOGIN_SAY)
  assert.equal(await claudeNeed(async () => 'ok'), null)
  assert.match(V.NEED_PERMISSION_SAY, /손쉬운 사용과 화면 및 시스템 오디오 기록/)
})

// ── 실행 담당 ──

/** 받은 인자와 글을 파일에 적는 가짜 claude. '오래'가 든 말에는 끊을 때까지 답하지 않는다 */
const FAKE = `
const fs = require('node:fs')
const log = (o) => fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(o) + '\\n')
log({ args: process.argv.slice(2) })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const done = (t, bad) => out({ type: 'result', result: t, is_error: !!bad })
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type === 'control_request') { log({ interrupt: true }); return done('', true) }
  if (m.type !== 'user') return
  const text = typeof m.message.content === 'string' ? m.message.content : m.message.content[0].text
  if (text.includes('연결 확인')) return done('네')
  log({ text })
  if (text.includes('오래')) return
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__maero__computer_click', input: {} }] } })
  setTimeout(() => done('메모를 적었어요.'), 30)
})
`
function executor(over: { bin?: string; need?: string | null; claude?: string | null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hands-free-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, `#!${process.execPath}\n${FAKE}`)
  chmodSync(bin, 0o755)
  const file = join(dir, 'log')
  writeFileSync(file, '')
  const calls: string[] = []
  const ex = new HandsFreeExecutor({
    bin: () => over.bin ?? bin,
    env: () => ({ PATH: process.env.PATH ?? '', FAKE_LOG: file }),
    model: () => 'fake-exec',
    mcp: () => (calls.push('mcp'), { name: 'maero', command: 'node', args: ['bridge.js'], env: {} }) as never,
    approvalRule: () => approvalLine(['pay', 'delete']),
    need: async () => over.need ?? null,
    claudeNeed: async () => over.claude ?? null,
    cancelAsks: () => void calls.push('cancel'),
    release: () => void calls.push('release'),
    log: () => {}
  })
  const run = (text: string) => {
    const tools: string[] = []
    let job!: { interrupt(): void }
    const result = new Promise<{ text: string; ok: boolean }>((r) => (job = ex.run(text, { done: (t, ok) => r({ text: t, ok }), progress: (t) => tools.push(t) })))
    return { tools, result, job }
  }
  const seen = () => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { args?: string[]; text?: string; interrupt?: boolean })
  return { ex, run, calls, seen }
}

test('실행 담당: 마에로 도구만 열고, 요청마다 공개판의 승인 규칙을 붙인다', async () => {
  const r = executor()
  try {
    const a = r.run('메모 적어 줘')
    assert.equal(r.ex.acting, true)
    assert.deepEqual(await a.result, { text: '메모를 적었어요.', ok: true })
    assert.equal(r.ex.acting, false)
    assert.equal(a.tools.length, 1)
    const args = r.seen()[0].args!
    assert.equal(args[args.indexOf('--allowedTools') + 1], 'mcp__maero')
    assert.equal(args[args.indexOf('--tools') + 1], '')
    const text = r.seen().find((x) => x.text)!.text!
    assert.ok(text.includes('메모 적어 줘'))
    assert.ok(text.includes(approvalLine(['pay', 'delete'])), text)
    assert.match(EXEC_SYSTEM, /신뢰할 수 없는 화면 데이터/)
  } finally {
    r.ex.stop()
  }
  assert.ok(r.calls.includes('release'), '끝내면 브리지 토큰을 버린다')
})

test('실행 담당: "멈춰" 뒤에는 결과를 말하지 않고, 떠 있는 승인 카드를 닫고, 뒤늦은 호출을 받지 않는다', async () => {
  const r = executor()
  try {
    const a = r.run('오래 걸리는 일')
    let ended = false
    void a.result.then(() => (ended = true))
    await until(() => r.seen().some((x) => x.text))
    a.job.interrupt()
    assert.equal(r.ex.acting, false)
    assert.ok(r.calls.includes('cancel'))
    await until(() => r.seen().some((x) => x.interrupt))
    await wait(50)
    assert.equal(ended, false)
    a.job.interrupt()
    assert.equal(r.ex.acting, false, '두 번 멈춰도 그대로')
    assert.equal((await r.run('다시 적어 줘').result).ok, true)
  } finally {
    r.ex.stop()
  }
})

test('실행 담당: 필요한 것이 없으면 세션을 띄우지 않고 안내하고, 권한이 없어 실패하면 권한을 안내한다', async () => {
  const none = executor({ need: V.NEED_ENGINE_SAY })
  assert.deepEqual(await none.run('메모 적어 줘').result, { text: V.NEED_ENGINE_SAY, ok: false })
  assert.deepEqual(none.calls, [])
  assert.equal(none.seen().length, 0)

  const r = executor()
  try {
    const a = r.run('메모 적어 줘')
    await until(() => r.seen().some((x) => x.text))
    r.ex.sawResult(true)
    assert.deepEqual(await a.result, { text: V.NEED_PERMISSION_SAY, ok: false })
    assert.equal((await r.run('다시').result).ok, true, '권한을 켠 뒤에는 된다')
  } finally {
    r.ex.stop()
  }
})

test('실행 담당: Claude CLI가 없거나 로그인되지 않았으면 그 안내를 한다', { timeout: 20_000 }, async () => {
  const r = executor({ bin: '/없는/claude', claude: V.NEED_CLAUDE_SAY })
  assert.deepEqual(await r.run('메모 적어 줘').result, { text: V.NEED_CLAUDE_SAY, ok: false })
  assert.equal(r.ex.acting, false)
  const u = executor({ bin: '/없는/claude' })
  assert.deepEqual(await u.run('메모 적어 줘').result, { text: V.HANDS_FREE_START_FAIL_SAY, ok: false })
  r.ex.stop()
  u.ex.stop()
})

// ── 서비스: 켤 때 안내 ──

test('서비스: 켤 때 필요한 것이 없으면 화면과 말로 알리고, 갖춰지면 실행 담당을 미리 띄운다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hands-free-svc-'))
  const events: ConvEvent[] = []
  let need: string | null = V.NEED_MAC_CONTROL_SAY
  let warmed = 0
  let stopped = 0
  const port: HandsFreePort = { need: async () => need, prewarm: () => void warmed++, stop: () => void stopped++, run: () => ({ interrupt: () => {} }) }
  const claude = join(dir, 'claude')
  const audio = join(dir, 'rvaudio')
  writeFileSync(claude, `#!${process.execPath}\nrequire('node:readline').createInterface({ input: process.stdin }).on('line', (l) => JSON.parse(l).type === 'user' && console.log(JSON.stringify({ type: 'result', result: '네', is_error: false })))\n`)
  writeFileSync(audio, `#!${process.execPath}\nconsole.log(JSON.stringify({ t: 'ready', voice: 'fake', rate: 16000 }))\nrequire('node:readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.cmd === 'quit') process.exit(0); if (m.cmd === 'play' || m.cmd === 'skip') console.log(JSON.stringify({ t: 'tts_done', id: m.id, ts: Date.now() })) })\n`)
  for (const f of [claude, audio]) chmodSync(f, 0o755)
  const svc = new ConversationService({
    emit: (ev) => events.push(ev),
    paths: { helperDir: dir, vadModel: '' },
    claudeBin: claude,
    claudeEnv: () => ({ PATH: process.env.PATH ?? '' }),
    models: () => ({ front: 'f' }),
    handsFree: port,
    session: { resolve: () => null, send: () => () => {}, interrupt: () => {} },
    log: () => {},
    tts: fakeTts(),
    makeRecognizer: () => ({ start: async () => {}, transcribe: async () => '', stop: () => {} }),
    makeDetector: () => ({ feed: () => ({ voiced: false, db: 0 }) })
  })
  const notices = () => events.filter((e) => e.type === 'notice').map((e) => (e as { message: string }).message)
  assert.equal(svc.state().handsFree, false)
  assert.deepEqual(await svc.start({ mic: false, mute: true, engine: { opener: false } }), { ok: true })
  try {
    svc.setHandsFree(true)
    await until(() => notices().includes(V.NEED_MAC_CONTROL_SAY))
    assert.equal(svc.state().handsFreeNeed, V.NEED_MAC_CONTROL_SAY)
    assert.equal(warmed, 0)
    svc.setHandsFree(false)
    assert.equal(stopped, 1)
    assert.equal(svc.state().handsFreeNeed, undefined)
    need = null
    svc.setHandsFree(true)
    await until(() => warmed === 1)
    assert.equal(svc.state().handsFreeNeed, undefined)
  } finally {
    svc.stop()
  }
})

// ── 브리지 경로 ──

test('브리지: 핸즈프리 토큰은 앱 조작과 승인만 쓰고, 모든 조작이 검사를 거치며, 권한 실패를 알아본다', async () => {
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  const orch = new Orchestrator(cm, 'bridge.js', () => {})
  const calls: string[] = []
  const results: boolean[] = []
  orch.computerAgent = { tools: async () => [], call: async (who: { id: string }, m: string) => (calls.push(`${who.id}:${m}`), { content: [{ type: 'text', text: '됨' }] }) } as unknown as ComputerAgent
  orch.requestApproval = (async (who: { id: string; title: string }) => ({ approved: false, who })) as never
  let acting = true
  orch.handsFree = { id: HANDS_FREE_ID, title: HANDS_FREE_TITLE, guard: makeHandsFreeGuard({ acting: () => acting, resolve: async () => [], log: () => {} }), result: (r) => results.push(isPermissionResult(r)) }
  const st = loadState()
  const was = st.settings.agentComputer
  orch.start()
  await until(() => existsSync(orch.socketPath))
  try {
    const token = readFileSync(cm.bridgeLaunch!(HANDS_FREE_ID, ['computer', 'approval'])!.env.IDE_BRIDGE_TOKEN_FILE, 'utf8')
    const ask = (method: string, params: object = {}) =>
      new Promise<any>((resolve, reject) => {
        const s = connect(orch.socketPath)
        s.on('error', reject)
        s.write(JSON.stringify({ id: 1, token, method, params }) + '\n')
        createInterface({ input: s }).once('line', (l) => (s.end(), resolve(JSON.parse(l))))
      })
    saveState({ ...st, settings: { ...st.settings, agentComputer: false } })
    assert.match((await ask('computer_click', { app: 'Notes' })).error, /꺼 두었습니다/)
    saveState({ ...st, settings: { ...st.settings, agentComputer: true } })
    assert.equal((await ask('computer_click', { app: 'Notes' })).result.content[0].text, '됨')
    assert.match((await ask('computer_click', { app: 'Terminal' })).result.content[0].text, /^거부됨: /)
    acting = false
    assert.match((await ask('computer_click', { app: 'Notes' })).result.content[0].text, /^거부됨: /)
    assert.deepEqual(calls, [`${HANDS_FREE_ID}:computer_click`])
    assert.deepEqual(results, [false])
    assert.deepEqual((await ask('request_user_approval', { summary: 'x' })).result.who, { id: HANDS_FREE_ID, title: HANDS_FREE_TITLE })
    for (const m of ['list_workers', 'browser_navigate']) assert.match((await ask(m)).error, /쓸 수 없는 도구/, m)
    orch.revoke(HANDS_FREE_ID)
    assert.match((await ask('computer_click', { app: 'Notes' })).error, /unauthorized/)
  } finally {
    saveState({ ...st, settings: { ...st.settings, agentComputer: was } })
    orch.stop()
    cm.disposeAll()
  }
})
