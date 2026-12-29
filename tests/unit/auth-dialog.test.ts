// macOS 인증창: 카드 없이 읽기·"암호 사용…" 클릭·computer_fill_auth만 되고, 값은 엔진 입력에만 간다
import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkAuthClick, fillAuth, isUsePasswordButton, type AuthDeps } from '../../src/main/computer-auth'
import { ComputerAgent } from '../../src/main/computer-agent'
import { makeCall } from '../../src/main/remote/service'

const SECRET = 'S3cr3t-Pa55-ZZ'
const USER = { username: 'tester', realName: 'Test User' }
const caller = { id: 'c1', title: '작업자 1' }

const TOUCH_TREE = ['창: "SecurityAgent"', '1 text "System Settings이(가) 변경하려고 합니다. Touch ID 또는 암호를 사용하세요."', '2 button "취소"', '3 button "암호 사용..."'].join('\n')
const PASS_TREE = ['창: "SecurityAgent"', '1 text "System Settings이(가) 변경하려고 합니다. 암호를 입력하세요."', '2 text field "사용자 이름" tester', '3 secure text field "암호"', '4 button "취소"', '5 button "확인"'].join('\n')

function rig(over: Partial<AuthDeps> = {}) {
  const logs: Record<string, unknown>[] = []
  const fills: unknown[][] = []
  const attention: string[] = []
  const st = { front: 'com.apple.SecurityAgent' as string | null, tree: PASS_TREE, reads: 0 }
  const deps: AuthDeps = {
    secrets: { allowed: (n) => n === 'MAC_LOGIN_PASSWORD', read: async () => (st.reads++, SECRET) },
    hasSecret: async () => true,
    frontmostBundle: async () => st.front,
    readDialog: async () => st.tree,
    fill: async (bundle, idx, secret) => (fills.push([bundle, idx, secret]), { ok: true }),
    stillOpen: async () => false,
    localAuth: { selfPid: '1', frontmostPid: async () => '2' } as AuthDeps['localAuth'],
    takeSeen: () => null,
    keychain: {} as AuthDeps['keychain'],
    takeKeychain: () => null,
    user: () => USER,
    log: (r) => logs.push(r),
    attention: (m) => attention.push(m),
    ...over
  }
  return { deps, logs, fills, attention, st }
}

/** 값이 어떤 출력에도 없어야 하는 곳 전부 */
const noSecret = (...xs: unknown[]) => xs.forEach((x) => assert.ok(!JSON.stringify(x).includes(SECRET), '비밀번호 값이 노출됨'))

test('입력: 값은 엔진에만 가고 결과·기록에는 값도 길이도 없다', async () => {
  const r = rig()
  const out = await fillAuth(r.deps, caller, {})
  assert.equal(out.ok, true)
  assert.deepEqual(r.fills, [['com.apple.securityagent', '3', SECRET]])
  noSecret(out, r.logs, r.attention)
  assert.ok(!JSON.stringify(r.logs).match(/"len|length|chars/))
})

test('대상 창 검증 실패면 키체인도 읽지 않는다: 인증창이 아님·사용자 불일치·보안 칸 없음', async () => {
  const cases: [ReturnType<typeof rig>, RegExp][] = [
    [rig({ frontmostBundle: async () => 'com.apple.finder' }), /맨 앞 창이 macOS 인증창이 아닙니다/],
    [rig({ user: () => ({ username: 'someoneelse', realName: 'Other Person' }) }), /사용자 이름이 이 맥의 사용자 계정과 일치하지 않습니다/],
    [rig({ readDialog: async () => TOUCH_TREE }), /보안 텍스트\) 필드를 찾지 못했습니다/]
  ]
  for (const [r, why] of cases) {
    assert.match((await fillAuth(r.deps, caller, {})).text, why)
    assert.deepEqual([r.fills.length, r.st.reads], [0, 0])
  }
})

test('키체인에 값이 없으면 등록 안내, 인자로 값을 줄 수 없고 이름은 고정, 입력 오류에도 값은 새지 않는다', async () => {
  const none = rig({ hasSecret: async () => false })
  assert.match((await fillAuth(none.deps, caller, {})).text, /security add-generic-password .*-a MAC_LOGIN_PASSWORD .*-w /)
  assert.ok(none.attention.length)
  const r = rig()
  for (const a of [{ value: SECRET }, { password: SECRET }, { text: 'x' }, { reason: SECRET }, { name: 'GMAIL_PASSWORD' }]) {
    const out = await fillAuth(r.deps, caller, a)
    assert.equal(out.ok, false)
    noSecret(out, r.logs)
  }
  assert.equal(r.st.reads, 0)
  const bad = rig({ fill: async () => { throw new Error(`engine echoed ${SECRET}`) } })
  const out = await fillAuth(bad.deps, caller, {})
  assert.equal(out.ok, false)
  noSecret(out, bad.logs)
})

test('인증창 클릭: "암호 사용…" 버튼만 되고 좌표·다른 버튼은 거부', async () => {
  const r = rig()
  r.st.tree = TOUCH_TREE
  assert.equal(await checkAuthClick(r.deps, caller, { element_index: '3' }), null)
  assert.match((await checkAuthClick(r.deps, caller, { x: 10, y: 20 })) ?? '', /좌표 클릭 불가/)
  assert.match((await checkAuthClick(r.deps, caller, { element_index: '2' })) ?? '', /버튼이 아닙니다/)
  r.st.front = 'com.apple.finder'
  assert.match((await checkAuthClick(r.deps, caller, { element_index: '3' })) ?? '', /인증창이 아닙니다/)
  assert.ok(isUsePasswordButton(TOUCH_TREE, '3') && !isUsePasswordButton(TOUCH_TREE, '2'))
})

test('폰은 설정을 바꾸지 못한다', async () => {
  const call = makeCall({ chatList: () => [], chatHistory: () => [], chatQueue: () => [], permPending: () => [], permRespond: () => {} } as any)
  for (const m of ['settings.set', 'settings.get', 'authDialog.set', 'settings:set']) await assert.rejects(Promise.resolve(call(m, [{}])), /unknown method/)
})

test('ComputerAgent: 인증창은 읽기와 "암호 사용…" 클릭, computer_fill_auth만. 값은 결과와 기록에 없다', async () => {
  const agent = new ComputerAgent()
  agent.resolveApp = async (a) => [a] // 실제 앱 목록을 읽지 않는다
  agent.secrets = { allowed: () => true, read: async () => SECRET }
  const st = { tree: TOUCH_TREE }
  const engine: { tool: string; args: any }[] = []
  agent.authOverrides = { hasSecret: async () => true, frontmostBundle: async () => 'com.apple.SecurityAgent', user: () => USER, stillOpen: async () => false }
  agent.callEngine = async (tool: string, args: any) => {
    engine.push({ tool, args })
    // 엔진이 값을 되돌려 말해도 에이전트 결과에는 없어야 한다
    return { content: [{ type: 'text', text: tool === 'get_app_state' ? st.tree : `ok ${JSON.stringify(args.value ?? args.text ?? '')}` }] }
  }
  const app = 'SecurityAgent'
  const run = async (t: string, a: object) => (await agent.call(caller, t, a)) as any
  assert.match((await run('computer_get_app_state', { app })).content[0].text, /app-data/)
  for (const [tool, args] of [
    ['computer_type_text', { text: 'x' }],
    ['computer_set_value', { element_index: '3', value: 'x' }],
    ['computer_press_key', { key: 'Return' }],
    ['computer_batch', { steps: [{ tool: 'click', args: { element_index: '3' } }] }],
    ['computer_click', { x: 1, y: 2 }],
    ['computer_click', { element_index: '2' }]
  ] as const) assert.equal((await run(tool, { app, ...args })).isError, true, tool)
  assert.equal(engine.filter((c) => c.tool !== 'get_app_state').length, 0, '엔진에는 읽기만 갔다')
  assert.ok(!(await run('computer_click', { app, element_index: '3' })).isError)
  assert.ok(engine.some((c) => c.tool === 'click' && c.args.element_index === '3'))
  st.tree = PASS_TREE
  const r = await run('computer_fill_auth', {})
  assert.ok(!r.isError, JSON.stringify(r))
  assert.equal(engine.find((c) => c.tool === 'set_value')?.args.value, SECRET, '엔진에는 값이 간다')
  const log = readFileSync(join(TMP_HOME, 'logs', 'computer.jsonl'), 'utf8')
  noSecret(r, log)
  assert.match(log, /"action":"fill-password"/)
  for (const a of ['Keychain Access', 'Passwords', 'Claude', 'Maero']) assert.equal((await run('computer_click', { app: a, element_index: '1' })).isError, true, a)
  agent.dispose()
})

test('차례: "암호 사용…"을 확인하고 누르는 사이와 값을 넣는 동안, 다른 세션의 엔진 호출은 끝날 때까지 기다린다', async () => {
  const agent = new ComputerAgent()
  agent.resolveApp = async (a) => [a]
  agent.secrets = { allowed: () => true, read: async () => SECRET }
  agent.authOverrides = { hasSecret: async () => true, frontmostBundle: async () => 'com.apple.SecurityAgent', user: () => USER, stillOpen: async () => false }
  const st = { tree: TOUCH_TREE }
  const engine: string[] = []
  const later: Promise<unknown>[] = []
  // 다른 세션의 호출은 지금 흐름 밖에서 온다
  const outside = AsyncLocalStorage.snapshot()
  let cut = false
  const inner = agent as any
  inner.ensure = async () => {}
  inner.request = async (_m: string, p: { name: string; arguments: any }) => {
    engine.push(p.arguments.app === 'Finder' ? 'other' : p.name)
    // 창을 읽은 직후 끼어든다
    if (p.name === 'get_app_state' && !cut && p.arguments.app !== 'Finder') {
      cut = true
      outside(() => later.push(agent.callEngine('get_app_state', { app: 'Finder' })))
      await new Promise((r) => setTimeout(r, 5))
    }
    return { content: [{ type: 'text', text: p.name === 'get_app_state' ? st.tree : 'ok' }] }
  }
  const run = async (t: string, a: object) => (await agent.call(caller, t, a)) as any
  assert.ok(!(await run('computer_click', { app: 'SecurityAgent', element_index: '3' })).isError)
  await Promise.all(later)
  assert.equal(later.length, 1)
  assert.ok(engine.indexOf('click') < engine.indexOf('other'), engine.join())
  st.tree = PASS_TREE
  engine.length = 0
  cut = false
  assert.ok(!(await run('computer_fill_auth', {})).isError)
  await Promise.all(later)
  assert.equal(later.length, 2)
  assert.ok(engine.includes('set_value') && engine.lastIndexOf('set_value') < engine.indexOf('other'), engine.join())
  agent.dispose()
})
