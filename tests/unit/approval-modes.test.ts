// 승인 모드(권한 무시·자동·수동)와 승인 규칙 한 줄: 마에로가 스스로 카드를 만들지 않고, 한 줄이 모든 메시지에 한 번 붙고, 앱 화면에서만 바뀐다
import { HOME } from './helpers/fake-user'
import { TMP_HOME } from './helpers/tmp-home'
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import { ApprovalModes } from '../../src/main/approval-mode'
import { ChatManager } from '../../src/main/chat'
import { ChatLogStore } from '../../src/main/chat-log'
import { agyPermissionArgs, geminiApprovalMode } from '../../src/main/agents/gemini'
import { KEYCHAIN_SERVICE } from '../../src/shared/identity'
import { setBin } from './helpers/set-bin'
import { PermissionBroker } from '../../src/main/permissions'
import { cleanUserText } from '../../src/main/chat-import'
import { messageSource } from '../../src/shared/message-source'
import { COPY_JS } from '../../src/main/remote/copy-client'
import { MSGSOURCE_JS } from '../../src/main/remote/msgsource-client'
import { makeCall } from '../../src/main/remote/service'
import { isUntrusted, sealInit } from '../../src/main/sealed'
import { loadState, saveState } from '../../src/main/state'
import { UserApprovals } from '../../src/main/user-approval'
import { APPROVAL_MODES, ASK_TOGGLES, allAsks, approvalLine, stripApprovalLine, withApprovalLine, type ApprovalMode, type AskToggles } from '../../src/shared/approval-mode'
import { userCopyText } from '../../src/shared/copyText'
import type { ChatEvent, ChatInfo, PermissionRequest } from '../../src/shared/types'
import { commands, sh, tools, type Call } from './fixtures/common-work'

/**
 * 가짜 CLI. 이름이 claude면 실제 CLI의 권한 흐름(2026-12-24 실측)을 흉내 낸다:
 * 훅은 모든 모드에서 먼저 오고, can_use_tool은 default에서만 온다. 받은 글과 인자, 도구마다의 답을 got.jsonl에 남긴다.
 */
const FAKE = `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path')
const me = path.basename(process.argv[1])
const log = (o) => fs.appendFileSync(path.join(__dirname, 'got.jsonl'), JSON.stringify({ me, ...o }) + '\\n')
const out = (o) => console.log(JSON.stringify(o))
const argv = process.argv.slice(2)
log({ argv })
if (me === 'codex') {
  if (argv[0] !== 'exec') process.exit(1)
  let s = ''
  process.stdin.on('data', (d) => (s += d)).on('end', () => { log({ text: s }); out({ type: 'thread.started', thread_id: 't1' }); out({ type: 'turn.completed', usage: {} }) })
} else if (me === 'gemini') {
  log({ text: argv[argv.indexOf('-p') + 1] })
  out({ type: 'result', status: 'success' })
} else {
  let mode = argv[argv.indexOf('--permission-mode') + 1], n = 0
  const wait = new Map(), msgs = []
  const ask = (request) => new Promise((r) => { const id = 'q' + ++n; wait.set(id, r); out({ type: 'control_request', request_id: id, request }) })
  let busy = false
  async function run() {
    busy = true
    while (msgs.length) {
      const m = msgs.shift()
      out({ type: 'command_lifecycle', command_uuid: m.uuid, state: 'started' })
      const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
      log({ text, mode })
      out({ type: 'system', subtype: 'init', session_id: 's' })
      if (text.includes('CALLS')) for (const [tool_name, input] of JSON.parse(fs.readFileSync(path.join(__dirname, 'calls.json'), 'utf8'))) {
        const h = await ask({ subtype: 'hook_callback', callback_id: 'guard', input: { hook_event_name: 'PreToolUse', tool_name, tool_input: input } })
        let r = h.hookSpecificOutput?.permissionDecision === 'deny' ? 'deny' : 'run'
        if (r === 'run' && mode === 'default') r = 'card:' + (await ask({ subtype: 'can_use_tool', tool_name, input })).behavior
        log({ tool: tool_name, r })
      }
      if (text.includes('SLOW')) await new Promise((r) => setTimeout(r, 400))
      out({ type: 'assistant', message: { id: 'a' + ++n + process.pid, content: [{ type: 'text', text: '답' }] } })
      out({ type: 'result', session_id: 's', is_error: false, result: 'x', usage: {}, user_message_uuids: [m.uuid] })
    }
    busy = false
  }
  require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
    const m = JSON.parse(l)
    if (m.type === 'control_response') return wait.get(m.response.request_id)?.(m.response.response)
    if (m.request?.subtype === 'set_permission_mode') { mode = m.request.mode; return out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id } }) }
    if (m.type !== 'user') return
    msgs.push(m)
    if (!busy) run()
  }).on('close', () => process.exit(0))
}
`

const LINE = approvalLine()
/** 사용자가 승인한 문구 그대로 */
const FINISH =
  '사용자가 맡기거나 승인한 일은 끝까지 직접 한다. 그 과정에서 나오는 체크박스, 약관 동의, 로그인, 본인 인증, 저장된 정보 입력, 다음·확인 버튼은 이미 승인된 것이니 눌러도 되는지 묻거나 눌러 달라고 시키지 않는다. 멈추고 알리는 때는 금액·상대·범위가 승인한 것과 달라졌을 때, 또는 지문이나 저장되지 않은 값처럼 사용자만 할 수 있는 것이 필요할 때뿐이다.'
const count = (s: string, x: string) => s.split(x).length - 1
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, what: string) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > 15_000) throw new Error('시간 초과: ' + what)
    await wait(10)
  }
}

let open: ChatManager[] = []
let undo: (() => void)[] = []
process.env.MAERO_GEMINI_BACKEND = 'gemini'
afterEach(() => {
  for (const c of open) c.disposeAll()
  open = []
  undo.splice(0).forEach((f) => f())
})

function rig() {
  const dir = mkdtempSync(join(HOME, 'cli-'))
  const P = join(dir, 'proj')
  mkdirSync(join(P, 'src'), { recursive: true })
  for (const n of ['claude', 'codex', 'gemini'] as const) {
    writeFileSync(join(dir, n), FAKE)
    chmodSync(join(dir, n), 0o755)
    undo.push(setBin({ [n]: join(dir, n) }))
  }
  const events: { id: string; ev: ChatEvent }[] = []
  const infos: ChatInfo[] = []
  const cards: PermissionRequest[] = []
  const cm = new ChatManager({ event: (id, ev) => events.push({ id, ev }), info: (i) => infos.push({ ...i }), queue: () => {} })
  open.push(cm)
  const b: PermissionBroker = new PermissionBroker({ request: (r) => (cards.push(r), setImmediate(() => b.respond(r.id, 'once'))), resolved: () => {} })
  cm.permissions = b
  const set = { mode: 'auto' as ApprovalMode, asks: allAsks() as AskToggles }
  cm.modeOf = () => set.mode
  cm.approvalRule = () => approvalLine(set.asks)
  const got = (): any[] => (existsSync(join(dir, 'got.jsonl')) ? readFileSync(join(dir, 'got.jsonl'), 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : [])
  const texts = (): string[] => got().filter((g) => g.text !== undefined).map((g) => g.text)
  const chat = (agent: 'claude' | 'codex' | 'gemini' = 'claude', role: 'chat' | 'orchestrator' = 'chat') => cm.open({ agent, profile: 'default', cwd: P, injectRules: false, role }).id
  const idle = (id: string) => until(() => /done|failed/.test(cm.get(id)!.info.status), '턴 끝')
  const calls = (c: Call[]) => writeFileSync(join(dir, 'calls.json'), JSON.stringify(c))
  return { dir, P, cm, b, set, cards, events, infos, got, texts, chat, idle, calls }
}

test('자동·권한 무시: 흔한 명령과 브라우저·맥 앱 도구에서 마에로가 만드는 카드가 0장이다. 수동은 CLI가 물은 만큼만 카드가 뜬다', async () => {
  const cmds = commands(join(HOME, 'proj'), HOME)
  assert.ok(cmds.length >= 30)
  const all = [...cmds, ...tools(join(HOME, 'proj'), HOME)]
  for (const mode of APPROVAL_MODES) {
    const g = rig()
    g.set.mode = mode
    g.calls(all)
    const id = g.chat()
    g.cm.submit(id, 'CALLS')
    await g.idle(id)
    const r = g.got().filter((x) => x.tool)
    assert.equal(r.length, all.length, mode)
    assert.equal(g.cards.length, mode === 'manual' ? all.length : 0, mode)
    assert.ok(r.every((x) => x.r === (mode === 'manual' ? 'card:allow' : 'run')), `${mode} ${JSON.stringify(r.find((x) => x.r === 'deny'))}`)
  }
})

test('조용한 거부: 세 모드 모두 승인·서명·잠금 파일과 앱 자신의 키는 카드 없이 막는다', async () => {
  const no: Call[] = [
    ...['approval-mode.json', 'state.json', 'seal.key', 'remote-lock.json', 'remote-widget-tokens.json'].flatMap((f): Call[] => [['Read', { file_path: join(TMP_HOME, f) }], ['Write', { file_path: join(TMP_HOME, f), content: '{}' }]]),
    ['Edit', { file_path: join(TMP_HOME, 'sessions/a.json') }],
    sh(`security find-generic-password -s ${KEYCHAIN_SERVICE} -w`)
  ]
  for (const mode of APPROVAL_MODES) {
    const g = rig()
    g.set.mode = mode
    g.calls(no)
    const id = g.chat()
    g.cm.submit(id, 'CALLS')
    await g.idle(id)
    assert.deepEqual(g.got().filter((x) => x.tool).map((x) => x.r), no.map(() => 'deny'), mode)
    assert.equal(g.cards.length, 0)
    const { argv } = g.got()[0]
    assert.ok(argv[argv.indexOf('--disallowedTools') + 1].includes(`Read(/${join(TMP_HOME, 'approval-mode.json')})`), 'CLI 거부 규칙도 모든 모드에 있다')
  }
})

test('request_user_approval은 모드와 상관없이 늘 카드가 뜬다', async () => {
  const cards: PermissionRequest[] = []
  const b: PermissionBroker = new PermissionBroker({ request: (r) => (cards.push(r), setImmediate(() => b.respond(r.id, 'once', 'phone'))), resolved: () => {} })
  const ua = new UserApprovals({ ask: (c, r, ms) => b.askUser(c, r, ms), log: () => {} })
  assert.equal((await ua.request({ id: 'c', title: '대화' }, { kind: 'send', title: '메일 보내기', items: [{ label: '받는 사람', value: 'a@example.com' }] })).approved, true)
  assert.deepEqual([cards.length, cards[0].tool, cards[0].approval?.kind], [1, 'request_user_approval', 'send'])
})

test('모드 → CLI: Claude는 도중에 바뀌고, Codex·Gemini는 다음 메시지부터다', async () => {
  const g = rig()
  const id = g.chat()
  g.cm.submit(id, 'SLOW 하나')
  await until(() => g.texts().length === 1, '첫 메시지')
  g.set.mode = 'bypass'
  g.cm.applyModes()
  g.cm.enqueue(id, '둘')
  await until(() => g.texts().length === 2, '둘째 메시지')
  await g.idle(id)
  assert.deepEqual(g.got().filter((x) => x.text).map((x) => x.mode), ['auto', 'bypassPermissions'], '같은 프로세스에서 바뀐다')
  assert.equal(g.got().filter((x) => x.argv).length, 1)
  assert.ok(g.got()[0].argv.includes('--allow-dangerously-skip-permissions'))

  const c = g.chat('codex')
  const m = g.chat('gemini')
  const args = async (who: string, sid: string) => {
    g.cm.submit(sid, 'hello')
    await g.idle(sid)
    return g.got().filter((x) => x.me === who && x.argv?.some((a: string) => a === 'exec' || a === '-p')).at(-1)!.argv.join(' ') as string
  }
  assert.match(await args('codex', c), /danger-full-access/)
  assert.match(await args('gemini', m), /--approval-mode yolo/)
  g.set.mode = 'auto'
  assert.doesNotMatch(await args('codex', c), /danger-full-access/)
  assert.match(await args('gemini', m), /--approval-mode auto_edit/)
  g.set.mode = 'manual'
  assert.match(await args('gemini', m), /--approval-mode default/)
  // 읽기만 하는 세션은 모드로 넓어지지 않는다
  assert.equal(geminiApprovalMode('read-only', true), 'plan')
  assert.deepEqual(agyPermissionArgs('read-only'), ['--mode', 'plan'])
})

test('승인 규칙 한 줄: 체크를 끄면 그 말만 빠지고, 모두 끄면 목록이 빠진다. 맡은 일을 끝까지 하라는 두 줄은 늘 붙는다', () => {
  assert.equal(LINE, '다음은 하기 직전에 request_user_approval로 승인받는다: 결제·송금, 맥 암호 입력, 메일·메시지 발송과 게시, git push, 완전 삭제. 그 밖에는 묻지 말고 진행한다. ' + FINISH)
  assert.equal(ASK_TOGGLES.length, 5)
  const no = approvalLine({ ...allAsks(), push: false })
  assert.ok(!no.includes('git push') && no.includes('완전 삭제'))
  assert.equal(approvalLine(Object.fromEntries(ASK_TOGGLES.map((k) => [k, false])) as AskToggles), '묻지 말고 진행한다. ' + FINISH)
  for (const k of ASK_TOGGLES) for (const text of ['hello', '/compact', '두 줄\n글']) {
    const line = approvalLine({ ...allAsks(), [k]: false })
    assert.ok(!line.includes('\n'))
    assert.equal(stripApprovalLine(withApprovalLine(text, line)), text)
  }
  // 사용자가 쓴 비슷한 글은 건드리지 않는다
  for (const t of [LINE, `[Maero 승인 규칙] 내가 쓴 글 [/Maero 승인 규칙]\n\n안녕`, `앞 글\n\n[Maero 승인 규칙] ${LINE} [/Maero 승인 규칙]\n\n뒤`, `[Maero 승인 규칙] ${LINE} [/Maero 승인 규칙]`]) assert.equal(stripApprovalLine(t), t)
  // 붙인 것 하나만 뗀다: 사용자가 같은 표식을 그대로 붙여 넣었으면 그것은 남는다
  const own = withApprovalLine('안녕', LINE)
  assert.equal(stripApprovalLine(withApprovalLine(own, LINE)), own)
  assert.equal(userCopyText(withApprovalLine('복사할 글', LINE)), '복사할 글')
})

test('옛 대화(두 줄이 없던 표식)와 새 대화: 말풍선·복사·가져오기·폰 스크립트가 모두 표식만 뗀다', () => {
  const ctx = { window: {} as Record<string, any> }
  vm.runInNewContext(MSGSOURCE_JS + ';\n' + COPY_JS, Object.assign(ctx, { document: {}, navigator: {} }))
  const phone = ctx.window
  const lists = [allAsks(), { ...allAsks(), password: false }, Object.fromEntries(ASK_TOGGLES.map((k) => [k, false])) as AskToggles]
  for (const now of lists.map((a) => approvalLine(a))) {
    const old = now.replace(' ' + FINISH, '')
    assert.ok(old.endsWith('묻지 말고 진행한다.'))
    for (const line of [now, old]) {
      for (const text of ['안녕', '두 줄\n글', '/compact 앞부분만']) {
        const sent = withApprovalLine(text, line)
        assert.deepEqual([stripApprovalLine(sent), userCopyText(sent), cleanUserText(sent), phone.RideCopy.text({ kind: 'user', text: sent })], [text, text, text, text])
      }
      const auto = withApprovalLine('[마에로 자동 전달] 끝난 작업 1건입니다.', line)
      assert.deepEqual([messageSource({ text: auto }), phone.RideMsgSource.source({ text: auto })], ['auto-delivery', 'auto-delivery'])
    }
    // 글자가 하나라도 다르면 우리가 붙인 것이 아니다
    const near = withApprovalLine('안녕', now.replace('약관 동의', '약관'))
    assert.equal(stripApprovalLine(near), near)
  }
  // 음성 핸즈프리의 실행 담당도 같은 한 줄을 받는다
  const src = (f: string) => readFileSync(join(process.env.INIT_CWD ?? process.cwd(), f), 'utf8')
  assert.match(src('src/main/voice/conversation/hands-free-executor.ts'), /stream\.send\(withApprovalLine\(handoff, this\.o\.approvalRule\(\)\)\)/)
  assert.equal(src('src/main/index.ts').match(/approvalRule(?: =|:) \(\) => approvalLine\(approvalModes\.asks\(\)\)/g)?.length, 2)
})

test('한 줄 붙이기: 보내는 길마다 에이전트가 받는 글에 정확히 한 번 있고, 화면·제목·기록에는 없다', async () => {
  const g = rig()
  g.cm.chatLog = new ChatLogStore(join(g.dir, 'chats'))
  const ids: string[] = []
  const add = (id: string) => (ids.push(id), id)
  // 맥·폰의 보내기, 실행 중 끼워 넣기, 다른 출처의 글
  const a = add(g.chat())
  g.cm.submit(a, 'SLOW hello')
  await until(() => g.texts().length === 1, 'hello')
  g.cm.enqueue(a, '끼워 넣기')
  await until(() => g.texts().length === 2, '끼워 넣기')
  await g.idle(a)
  g.cm.enqueue(a, '음성에서 온 말', [], undefined, 'voice-handoff')
  await until(() => g.texts().length === 3, '음성')
  await g.idle(a)
  // 줄 세운 메시지 (끼워 넣지 못하는 Codex), Gemini
  const c = add(g.chat('codex'))
  g.cm.submit(c, 'codex 첫 글')
  g.cm.enqueue(c, 'codex 줄 세운 글')
  await until(() => g.texts().length === 5, 'codex 큐')
  await g.idle(c)
  const m = add(g.chat('gemini'))
  g.cm.submit(m, 'gemini 글')
  await until(() => g.texts().length === 6, 'gemini')
  await g.idle(m)
  // 지휘자가 작업자에게, 마에로 자동 전달, 재시작 뒤 이어 가는 대화
  const boss = add(g.chat('claude', 'orchestrator'))
  const w = add(g.cm.open({ agent: 'claude', profile: 'default', cwd: g.P, injectRules: false, role: 'worker' }, boss).id)
  g.cm.send(w, '작업 지시')
  await until(() => g.texts().some((t) => t.includes('[작업자 완료]')), '자동 전달')
  await g.idle(boss)
  const back = add(g.cm.open({ agent: 'claude', profile: 'default', cwd: g.P, injectRules: false, role: 'chat', resumeSessionId: 's' }).id)
  g.cm.submit(back, '이어서')
  await until(() => g.texts().some((t) => t.endsWith('이어서')), '이어 가기')
  await g.idle(back)

  const texts = g.texts()
  assert.equal(texts.length, 9)
  for (const t of texts) assert.deepEqual([count(t, LINE), t.startsWith('[Maero 승인 규칙] ')], [1, true], t.slice(0, 200))
  for (const s of ['hello', '끼워 넣기', '음성에서 온 말', 'codex 줄 세운 글', 'gemini 글', '작업 지시', '이어서']) assert.ok(texts.some((t) => t.includes(s)), s)
  // 시스템 지시문에도 한 번
  for (const x of g.got().filter((y) => y.argv?.includes('--append-system-prompt'))) assert.equal(count(x.argv[x.argv.indexOf('--append-system-prompt') + 1], LINE), 1)
  assert.ok(g.got().some((x) => x.me === 'codex' && x.argv?.some((y: string) => y.startsWith('developer_instructions=') && y.includes(LINE))))
  // 화면 이벤트·대화 정보(제목)·저장된 기록에는 없다
  for (const shown of [g.events, g.infos, ids.map((id) => g.cm.get(id)!.transcript), g.cm.chatLogList(), g.cm.chatLog.list()]) assert.ok(!JSON.stringify(shown).includes('승인 규칙]') && !JSON.stringify(shown).includes(LINE))
})

test('한 줄 붙이기: 슬래시 명령은 뒤에 붙고, "메시지마다 규칙"을 켜도 한 번이며, 체크를 바꾸면 다음 메시지부터 적용된다', async () => {
  const g = rig()
  const id = g.chat()
  const go = async (t: string) => {
    const n = g.texts().length
    g.cm.submit(id, t)
    await until(() => g.texts().length > n, t)
    await g.idle(id)
    return g.texts().at(-1)!
  }
  const cmd = await go('/compact')
  assert.ok(cmd.startsWith('/compact\n\n') && count(cmd, LINE) === 1)
  const before = loadState()
  saveState({ ...before, settings: { ...before.settings, prependRules: true } })
  try {
    assert.equal(count(await go('규칙 켬'), LINE), 1)
  } finally {
    saveState(before)
  }
  g.set.asks = { ...allAsks(), push: false }
  const next = await go('바꾼 뒤')
  assert.ok(!next.includes('git push') && count(next, approvalLine(g.set.asks)) === 1)
  g.set.asks = Object.fromEntries(ASK_TOGGLES.map((k) => [k, false])) as AskToggles
  assert.equal(await go('모두 끔'), `[Maero 승인 규칙] 묻지 말고 진행한다. ${FINISH} [/Maero 승인 규칙]\n\n모두 끔`)
})

test('바꾸는 길: 앱 창의 IPC와 인증된 폰 연결뿐이다. 에이전트 도구에는 없다', async () => {
  const call = makeCall({ permModes: () => ({ default: 'auto', asks: allAsks(), chats: {} }) } as any)
  // 폰이 부르는 이름은 perm.setMode·perm.setAsk 둘뿐이다 (검사와 출발지는 phone-approval-mode.test.ts)
  for (const m of ['perm.set-mode', 'perm:set-mode', 'perm:set-ask', 'permissions.setMode', 'perm.setDefault']) await assert.rejects(async () => call(m, ['bypass', null]), /unknown method/, m)
  const src = (f: string) => readFileSync(join(process.env.INIT_CWD ?? process.cwd(), 'src', f), 'utf8')
  for (const f of ['mcp/bridge-server.ts', 'main/orchestrator.ts']) assert.doesNotMatch(src(f).replace(/set_model\w*/g, ''), /set-?mode|set-?ask|approval-mode|setPerm|setDefault|setChat\(|setAsk|perm:respond|permissions\.respond|\.trust\(|untrust/i, f)
  const m = src('main/index.ts')
  assert.equal((m.match(/approvalModes\.set\w+\(/g) ?? []).length, 3)
  // setMode·setAsk를 부르는 곳: 앱 창의 IPC와 폰 backend 하나씩
  assert.deepEqual((m.match(/(?<![.\w])set(?:Mode|Ask)\([^()]*'(?:desktop|phone)'\)/g) ?? []).sort(), ["setAsk(what, on, 'desktop')", "setAsk(what, on, 'phone')", "setMode(mode, chatId, 'desktop')", "setMode(mode, chatId, 'phone')"])
  for (const h of ["'perm:set-mode'", "'perm:set-ask'"]) assert.match(m.split(h)[1].slice(0, 160), /!fromMain\(e\)/)
})

test('대화마다 고른 모드는 기본 모드가 바뀌어도 남고, 작업자는 지휘자를 따른다', () => {
  const m = new ApprovalModes(join(mkdtempSync(join(HOME, 'm-')), 'mode.json'))
  assert.equal(m.of('c'), 'auto')
  m.setChat('c', 'bypass')
  m.setDefault('manual')
  assert.deepEqual([m.of('c'), m.of('other'), m.of(undefined)], ['bypass', 'manual', 'manual'])
  const src = readFileSync(join(process.env.INIT_CWD ?? process.cwd(), 'src/main/index.ts'), 'utf8')
  assert.match(src, /chats\.modeOf = \(chatId\) => capMode\(chatId, approvalModes\.of\(modeKey\(rootOf\(chatId\)\)\)\)/)
})

// 마지막에 둔다: 서명 검사를 켜면 이 파일의 다른 시험에도 적용된다
test('저장: 서명해 남고, 앱 밖에서 바뀌거나 읽지 못하면 자동과 모두 켜짐으로 돌아간다', () => {
  const dir = join(HOME, 'seal')
  mkdirSync(dir)
  const file = join(dir, 'approval-mode.json')
  const o = { dir, files: [file], box: { available: () => true, encrypt: (s: string) => Buffer.from(s), decrypt: (b: Buffer) => b.toString() } }
  sealInit(o)
  const safe = (m: ApprovalModes, why: string) => assert.deepEqual([m.default, m.of('c'), m.asks()], ['auto', 'auto', allAsks()], why)
  const m = new ApprovalModes(file)
  safe(m, '처음')
  m.setDefault('bypass')
  m.setChat('c', 'manual')
  m.setAsk('push', false)
  const again = new ApprovalModes(file)
  assert.deepEqual([again.default, again.of('c'), again.asks()], ['bypass', 'manual', { ...allAsks(), push: false }], '재시작 뒤에도 남는다')
  again.noteTamper('/other')
  assert.equal(again.default, 'bypass')
  again.noteTamper(file)
  safe(again, '앱 밖 변경')
  again.setDefault('manual')
  assert.deepEqual([again.default, again.asks()], ['manual', allAsks()], '다시 고르면 거기서부터')
  const d = JSON.parse(readFileSync(file, 'utf8'))
  d.default = 'bypass'
  d.asks = Object.fromEntries(ASK_TOGGLES.map((k) => [k, false]))
  writeFileSync(file, JSON.stringify(d))
  sealInit(o)
  assert.ok(isUntrusted(file))
  safe(new ApprovalModes(file), '서명이 맞지 않음')
  writeFileSync(file, '{깨진')
  safe(new ApprovalModes(file), '깨진 파일')
})
