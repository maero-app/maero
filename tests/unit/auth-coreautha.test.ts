// 새 맥 인증창(coreautha): 일반 조작은 거부하고, computer_fill_auth는 승인 때 본 그 창에만 넣는다. 창·키체인·프로세스는 모두 가짜다
import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ComputerAgent } from '../../src/main/computer-agent'
import { checkComputerCall, strictestApp } from '../../src/main/computer-policy'
import { LOCAL_AUTH_BUNDLE, LOCAL_AUTH_PATH, checkLocalAuth } from '../../src/main/computer-local-auth'
import { Orchestrator } from '../../src/main/orchestrator'
import { loadState, saveState } from '../../src/main/state'

const SECRET = 'S3cr3t-Pa55-ZZ'
const caller = { id: 'c1', title: '작업자 1' }
const ME = '900'
const PID = '27522'
const FRONT = LOCAL_AUTH_BUNDLE

const PROMPT = '개인정보 보호 및 보안 앱으로 계속 진행하려면 ‘tester’ 사용자의 암호를 입력하십시오.'
/** macOS 27에서 읽은 트리 */
const TREE = [
  `App=${LOCAL_AUTH_BUNDLE} (pid ${PID})`,
  'Window: "무제", App: coreautha.',
  '0 표준 윈도우 무제, Secondary Actions: Raise',
  '\t1 container ID: authentication_ui',
  '\t\t2 이미지 잠금 ID: lock.fill',
  '\t\t3 텍스트 개인정보 보호 및 보안에서 다음 동작을 시도함: 파일 및 폴더 설정 변경',
  `\t\t4 텍스트 ${PROMPT}`,
  '\t\t5 보안 텍스트 필드 (settable) Placeholder: 암호',
  '\t\t6 버튼 확인',
  '\t\t7 버튼 취소',
  '',
  'The focused UI element is 5 보안 텍스트 필드.'
].join('\n')
/** 문구는 맥의 번역 파일(LocalAuthenticationCoreUI) 원문, 역할 이름은 추정 */
const TREE_EN = TREE.replace('표준 윈도우 무제', 'standard window Untitled')
  .replace(/이미지 잠금/, 'image Lock')
  .replace(/텍스트 개인정보 보호 및 보안에서.*/, 'text Privacy & Security is trying to modify settings')
  .replace(`텍스트 ${PROMPT}`, 'text Enter the password for the user “tester” to continue with Privacy & Security.')
  .replace(/보안 텍스트 필드 \(settable\).*/, 'secure text field (settable) Placeholder: Password')
  .replace('버튼 확인', 'button OK')
  .replace('버튼 취소', 'button Cancel')

type Over = { setValue?: (st: State) => 'ok' | 'unverified' | 'failed'; onActivate?: (st: State) => void; onSecret?: (st: State) => void; keepOpen?: boolean }
interface State {
  front: { bundle: string; pid: string }
  tree: string | null
  windowId: number
  path: string | null
  listed: boolean
  extra?: boolean
}
function rig(over: Over = {}) {
  const st: State = { front: { bundle: FRONT, pid: PID }, tree: TREE, windowId: 77, path: LOCAL_AUTH_PATH, listed: true }
  const engine: { tool: string; args: any }[] = []
  const seen = { secret: 0, activated: [] as string[] }
  const agent = new ComputerAgent()
  agent.resolveApp = async (a) => [a]
  agent.secrets = { allowed: () => true, read: async () => (seen.secret++, over.onSecret?.(st), SECRET) }
  agent.authOverrides = { hasSecret: async () => true, frontmostBundle: async () => st.front.bundle, user: () => ({ username: 'tester', realName: 'Test User' }) }
  agent.localAuthOverrides = {
    user: () => ({ username: 'tester' }),
    selfPid: ME,
    frontmostPid: async () => st.front.pid,
    running: async () => st.path !== null,
    processPath: async () => st.path,
    activate: async (pid) => {
      seen.activated.push(pid)
      st.front = { bundle: FRONT, pid }
      over.onActivate?.(st)
    },
    wait: async () => {}
  }
  const ok = (text: string) => ({ content: [{ type: 'text', text }] })
  agent.callEngine = async (tool: string, args: any) => {
    engine.push({ tool, args })
    if (tool === 'list_windows') return ok(JSON.stringify({ windows: st.tree && st.listed ? [{ window_id: st.windowId, title: '' }, ...(st.extra ? [{ window_id: 99, title: '' }] : [])] : [] }))
    if (tool === 'get_app_state') return st.tree ? ok(st.tree) : { isError: true, content: [{ type: 'text', text: 'Apple event error -10005: cgWindowNotFound' }] }
    if (tool === 'set_value') {
      const r = over.setValue ? over.setValue(st) : 'ok'
      if (r !== 'failed') st.tree = st.tree!.replace('(settable) Placeholder', '(settable) Value: ••••, Placeholder')
      return r === 'ok' ? ok(`set ${args.value}`) : { isError: true, content: [{ type: 'text', text: r === 'unverified' ? `could not verify ${args.value}` : `failed ${args.value}` }] }
    }
    if (tool === 'click' && !over.keepOpen) st.tree = null
    return ok('ok')
  }
  const fill = async () => (await agent.call(caller, 'computer_fill_auth', {})) as any
  const maeroFront = () => (st.front = { bundle: 'com.github.Electron', pid: ME })
  return { agent, st, engine, seen, fill, maeroFront }
}
const writes = (r: ReturnType<typeof rig>) => r.engine.filter((c) => !['get_app_state', 'list_windows'].includes(c.tool))
async function rejected(r: ReturnType<typeof rig>, why: RegExp, label = '') {
  const out = await r.fill()
  assert.equal(out.isError, true, label)
  assert.match(out.content[0].text, why, label)
  assert.deepEqual(writes(r), [], `${label}: 엔진에 쓰기가 가지 않는다`)
  assert.ok(!JSON.stringify(out).includes(SECRET))
}

test('제한: 이 창은 이름·번들 이름·대소문자와 상관없이 인증창이고, 읽기 말고는 모두 거부한다', async () => {
  const names = ['coreautha', 'CoreAuthA', LOCAL_AUTH_BUNDLE, LOCAL_AUTH_BUNDLE.toLowerCase(), LOCAL_AUTH_BUNDLE.toUpperCase()]
  for (const app of names) {
    const p = checkComputerCall('click', { app })
    assert.ok(p.ok && p.authDialog, app)
  }
  assert.equal(strictestApp('도우미', [LOCAL_AUTH_BUNDLE]), LOCAL_AUTH_BUNDLE)
  const r = rig()
  for (const app of names)
    for (const [tool, args] of [
      ['click', { element_index: '6' }],
      ['click', { x: 1, y: 2 }],
      ['type_text', { text: 'x' }],
      ['set_value', { element_index: '5', value: 'x' }],
      ['press_key', { key: 'Return' }],
      ['drag', {}],
      ['scroll', { element_index: '1' }],
      ['perform_secondary_action', { element_index: '0', action: 'Raise' }],
      ['batch', { steps: [{ tool: 'click', args: { element_index: '6' } }] }]
    ] as const) assert.equal(((await r.agent.call(caller, `computer_${tool}`, { app, ...args })) as any).isError, true, `${app} ${tool}`)
  assert.deepEqual(writes(r), [])
  assert.ok(!((await r.agent.call(caller, 'computer_get_app_state', { app: 'coreautha' })) as any).isError)
  // 맨 앞이 옛 인증창이고 번호가 거기의 "암호 사용…"과 같아도 이 창은 누르지 못한다
  r.st.front = { bundle: 'com.apple.SecurityAgent', pid: '5' }
  r.st.tree = '6 버튼 암호 사용…'
  assert.equal(((await r.agent.call(caller, 'computer_click', { app: 'coreautha', element_index: '6' })) as any).isError, true)
  assert.deepEqual(writes(r), [])
  r.agent.dispose()
})

test('검사: 실제 트리(한국어)와 영어 문구는 통과하고, 하나라도 다르면 거부한다', () => {
  const me = { username: 'tester' }
  for (const t of [TREE, TREE_EN, TREE.replace(PROMPT, '허용하려면 ‘tester’ 사용자의 암호를 입력하십시오.')]) {
    const c = checkLocalAuth(t, me)
    assert.ok(c.ok, JSON.stringify(c))
    assert.deepEqual([c.secureIndex, c.confirmIndex, c.filled], ['5', '6', false])
  }
  const bad: Record<string, string> = {
    '다른 계정': TREE.replace('‘tester’', '‘mallory’'),
    '이름이 일부만 같음': TREE.replace('‘tester’', '‘tester2’'),
    '대소문자가 다름': TREE.replace('‘tester’', '‘Tester’'),
    '이름은 다른 글에만 있음': TREE.replace('‘tester’', '‘mallory’').replace('파일 및 폴더 설정 변경', '‘tester’ 사용자의 암호를 입력하십시오.'),
    '앱 이름으로 문구를 흉내 냄': TREE.replace(PROMPT, '허용하려면 ‘tester’ 사용자의 암호를 입력하십시오. 앱으로 계속 진행하려면 ‘mallory’ 사용자의 암호를 입력하십시오.'),
    '문구가 둘': TREE.replace('개인정보 보호 및 보안에서 다음 동작을 시도함: 파일 및 폴더 설정 변경', PROMPT),
    '새 암호 요청': TREE.replace(PROMPT, '‘tester’의 새로운 암호를 입력하십시오.'),
    '계정 이름 없음': TREE.replace(PROMPT, '허용하려면 관리자 이름 및 암호를 입력하십시오.'),
    'authentication_ui 없음': TREE.replace('authentication_ui', 'authentication_ui2'),
    '글에만 authentication_ui': TREE.replace('container ID: authentication_ui', '텍스트 container ID: authentication_ui'),
    '보안 필드 없음': TREE.replace('보안 텍스트 필드 (settable)', '텍스트 필드 (settable)'),
    '보안 필드 둘': TREE.replace('6 버튼 확인', '8 보안 텍스트 필드 (settable)\n\t\t6 버튼 확인'),
    '확인 버튼 없음': TREE.replace('버튼 확인', '버튼 다음'),
    '확인 버튼 둘': TREE.replace('버튼 취소', '버튼 확인\n\t\t8 버튼 취소'),
    '취소 버튼 없음': TREE.replace('버튼 취소', '버튼 닫기'),
    '필드가 묶음 밖': TREE.replace('\t\t5 보안', '\t5 보안'),
    '잘린 트리': `${TREE}\n[Accessibility tree truncated: some nodes were omitted.]`,
    '영어, 다른 계정': TREE_EN.replace('“tester”', '“mallory”')
  }
  for (const [why, t] of Object.entries(bad)) assert.equal(checkLocalAuth(t, me).ok, false, why)
})

test('입력: 이 창이 맨 앞이면 검사 뒤 넣고 확인을 누른다. 값은 결과와 기록에 없다', async () => {
  for (const setValue of [undefined, () => 'unverified' as const]) {
    const r = rig({ setValue })
    const out = await r.fill()
    assert.ok(!out.isError, JSON.stringify(out))
    assert.match(out.content[0].text, /입력하고 확인했습니다/)
    assert.deepEqual(writes(r).map((c) => [c.tool, c.args.app, c.args.element_index]), [['set_value', LOCAL_AUTH_BUNDLE, '5'], ['click', LOCAL_AUTH_BUNDLE, '6']])
    assert.ok(r.engine.filter((c) => c.args.window_id === 77).length >= 2, '그 창을 지정해 읽는다')
    assert.ok(!JSON.stringify(out).includes(SECRET))
    assert.ok(!readFileSync(join(TMP_HOME, 'logs', 'computer.jsonl'), 'utf8').includes(SECRET))
    r.agent.dispose()
  }
})

test('거부: 다른 번들·다른 실행 파일·창이 여럿·다른 앱이 맨 앞이면 키체인도 읽지 않는다', async () => {
  const cases: [string, (st: State) => void, RegExp][] = [
    ['다른 앱이 맨 앞', (st) => (st.front = { bundle: 'com.apple.finder', pid: '5' }), /맨 앞 창이 macOS 인증창이 아닙니다/],
    ['트리의 번들이 다름', (st) => (st.tree = TREE.replace(`App=${LOCAL_AUTH_BUNDLE}`, 'App=com.evil.app')), /확인하지 못했습니다/],
    ['같은 번들 이름의 다른 실행 파일', (st) => (st.path = '/tmp/coreautha'), /확인하지 못했습니다/],
    ['맨 앞 프로세스가 다름', (st) => (st.front = { bundle: FRONT, pid: '5' }), /맨 앞/],
    ['계정이 다름', (st) => (st.tree = TREE.replace('‘tester’', '‘mallory’')), /계정/],
    ['창이 여럿', (st) => (st.extra = true), /읽지 못했습니다/],
    ['창이 없음', (st) => (st.tree = null), /읽지 못했습니다/]
  ]
  for (const [label, change, why] of cases) {
    const r = rig()
    change(r.st)
    await rejected(r, why, label)
    assert.equal(r.seen.secret, 0, label)
    r.agent.dispose()
  }
})

test('포커스: 승인 때 본 그 창이면 앞으로 가져와 넣고, 승인 없이는 가져오지 않는다. 승인 기억은 한 번만 쓴다', async () => {
  const none = rig()
  none.maeroFront()
  await rejected(none, /맨 앞 창이 macOS 인증창이 아닙니다/)
  assert.deepEqual(none.seen.activated, [])

  const r = rig({ keepOpen: true })
  await r.agent.noteAuthDialog(caller.id)
  r.maeroFront()
  // 창의 활성 상태에 따라 달라지는 표시는 내용으로 보지 않는다
  r.st.tree = TREE.replace(', Secondary Actions: Raise', '').replace(/\n\nThe focused.*/, '')
  const out = await r.fill()
  assert.ok(!out.isError, JSON.stringify(out))
  assert.match(out.content[0].text, /아직 열려 있습니다/)
  assert.deepEqual(r.seen.activated, [PID])
  r.maeroFront()
  assert.equal((await r.fill()).isError, true, '기억은 다시 쓰지 못한다')
  assert.deepEqual(r.seen.activated, [PID])

  const other = rig()
  await other.agent.noteAuthDialog('c2')
  other.maeroFront()
  await rejected(other, /맨 앞/, '다른 세션의 승인')
  const third = rig()
  await third.agent.noteAuthDialog(caller.id)
  third.st.front = { bundle: 'com.apple.finder', pid: '5' }
  await rejected(third, /맨 앞/, '마에로가 아닌 앱이 앞에 있으면 빼앗지 않는다')
  assert.deepEqual(third.seen.activated, [])
})

test('포커스: 승인 뒤 프로세스·창·내용이 바뀌면 거부한다 (앞으로 가져온 뒤, 암호를 읽는 사이에 바뀌어도)', async () => {
  const changes: [string, (st: State) => void][] = [
    ['내용', (st) => (st.tree = TREE.replace('파일 및 폴더', '전체 디스크 접근'))],
    ['창', (st) => (st.windowId = 78)],
    ['프로세스', (st) => (st.tree = TREE.replace(`pid ${PID}`, 'pid 999'))]
  ]
  for (const [label, change] of changes) {
    for (const front of ['maero', 'dialog']) {
      const r = rig()
      await r.agent.noteAuthDialog(caller.id)
      if (front === 'maero') r.maeroFront()
      change(r.st)
      await rejected(r, /바뀌/, `${label} ${front}`)
      assert.deepEqual([r.seen.activated.length, r.seen.secret], [0, 0], label)
    }
    const late = rig({ onActivate: change })
    await late.agent.noteAuthDialog(caller.id)
    late.maeroFront()
    await rejected(late, /바뀌/, `${label} 가져온 뒤`)
    await rejected(rig({ onSecret: change }), /바뀌/, `${label} 암호를 읽는 사이`)
  }
  await rejected(rig({ onSecret: (st) => (st.front = { bundle: 'com.github.Electron', pid: ME }) }), /바뀌/, '포커스가 다시 넘어감')
})

test('실패: 넣지 못하면 확인을 누르지 않고 다시 시도하지 않는다. 키 입력으로 대신하지 않는다', async () => {
  const r = rig({ setValue: () => 'failed' })
  const out = await r.fill()
  assert.equal(out.isError, true)
  assert.match(out.content[0].text, /다시 시도하지 말고/)
  assert.deepEqual(writes(r).map((c) => c.tool), ['set_value'])
  assert.ok(!JSON.stringify(out).includes(SECRET))
})

test('닫힘은 창으로 판정한다: 프로세스가 남아도 창이 없으면 닫힘, 목록에만 없으면 닫힘이 아니다', async () => {
  const closed = rig()
  assert.match((await closed.fill()).content[0].text, /입력하고 확인했습니다/)
  assert.equal(closed.st.path, LOCAL_AUTH_PATH, '프로세스는 살아 있다')
  const hidden = rig({ keepOpen: true })
  const call = hidden.agent.callEngine
  hidden.agent.callEngine = async (tool, args) => {
    const x = await call(tool, args)
    if (tool === 'click') hidden.st.listed = false // 다른 Space로 간 창은 list_windows에 없다
    return x
  }
  assert.match((await hidden.fill()).content[0].text, /아직 열려 있습니다/)
})

test('승인 도구: 카드를 띄우기 전에 창을 기억하고, 거부나 오류면 잊는다. 카드 요청은 그대로다', async () => {
  const st = loadState()
  st.settings.agentComputer = true // 처음에는 꺼져 있다
  saveState(st)
  for (const [approved, want] of [[true, ['note', 'ask']], [false, ['note', 'ask', 'forget']], [null, ['note', 'ask', 'forget']]] as const) {
    const calls: string[] = []
    const o = Object.create(Orchestrator.prototype) as any
    o.voiceComputer = null
    o.chats = { get: () => ({ info: { id: 'c1', title: '일', role: 'worker' } }) }
    o.computerAgent = { noteAuthDialog: async (id: string) => void calls.push(id === 'c1' ? 'note' : id), forgetAuthDialog: () => calls.push('forget') }
    o.requestApproval = async (_c: unknown, a: unknown) => {
      calls.push('ask')
      assert.deepEqual(a, { kind: 'other', title: 't' })
      if (approved === null) throw new Error('x')
      return { approved }
    }
    const run = o.handle('request_user_approval', { parent: 'c1', kind: 'other', title: 't' })
    if (approved === null) await assert.rejects(run)
    else assert.deepEqual(await run, { approved })
    assert.deepEqual(calls, want)
  }
})
