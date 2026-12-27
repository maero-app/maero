import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import { addFillRules, DEFAULT_RULES } from './helpers/fill-rules'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ComputerAgent } from '../../src/main/computer-agent'
import { SecretPrints, maskFillApp, passwordRevealed } from '../../src/main/computer-secret'
import { SECRET_FILL_ALLOW } from '../../src/main/computer-policy'
import { DATA_DIR } from '../../src/main/paths'

addFillRules()

void TMP_HOME
const SECRET = 'F4ke/"Pa55\\-only-test'
const BUNDLE = 'com.microsoft.rdc.macos'
const caller = { id: 'c1', title: '작업자 1' }
const HOST = '192.0.2.10'

/** 실제 시트에서 읽힌 형식 (주소는 문서용 예약 주소) */
interface Sheet { bundle: string; pid: number; win: string; host: string; show: string; secure: string; cont: string }
const SHEET: Sheet = { bundle: BUNDLE, pid: 100, win: '500', host: HOST, show: 'off', secure: 'secure text field (settable) Description: Password', cont: 'button Continue ID: saveButton' }
const render = (s: Sheet) =>
  [
    `App=${s.bundle} (pid ${s.pid})`,
    'Window: "Windows App", App: Windows App.',
    '0 sheet Secondary Actions: Raise',
    '\t1 text Enter Your Credentials',
    `\t2 text These credentials will be used to connect to ${s.host} (remote PC).`,
    '\t3 text Username:',
    '\t4 text field (settable, string) Description: Username ID: credentialUserNameTextField, Value: tester, Placeholder: User@Domain or Domain\\User',
    '\t5 text Password:',
    `\t6 ${s.secure}`,
    `\t7 checkbox Show password Value: ${s.show}`,
    '\t8 button Cancel Description: Cancels ID: cancelButton',
    `\t9 ${s.cont}`,
    '10 menu bar',
    '',
    `The focused UI element is 6 ${s.secure}.`
  ].join('\n')

function rig(init: Partial<Sheet> = {}) {
  const agent = new ComputerAgent()
  agent.resolveApp = async (a) => [a] // 실제 앱 목록을 읽지 않는다
  const st = { ...SHEET, ...init }
  const reads: string[] = []
  /** 처음 확인한 뒤, 넣기 직전 확인 전에 화면이 바뀌는 경우를 흉내 낸다 */
  const between = { run: () => {} }
  agent.secrets = { allowed: () => true, read: async (n) => (reads.push(n), between.run(), SECRET) }
  agent.secretOverrides = { hasSecret: async () => true }
  const calls: { tool: string; args: any }[] = []
  // 실제 엔진처럼 가려진 칸은 대조에 실패해 오류를 내고, 오류 문구에 값이 섞이는 최악의 경우를 흉내 낸다
  const hooks = { setValue: async (v: string): Promise<any> => ((st.secure = `${SHEET.secure}, Value: ${'•'.repeat(v.length)}`), { isError: true, content: [{ type: 'text', text: `set_value could not verify the requested value for element 6: ${v}` }] }) }
  agent.callEngine = async (tool, args: any) => {
    calls.push({ tool, args })
    if (tool === 'query') return { content: [{ type: 'text', text: JSON.stringify({ elements: [], window_id: Number(st.win) }) }] }
    if (tool === 'set_value') return hooks.setValue(args.value)
    return { content: [{ type: 'text', text: render(st) }, { type: 'image', data: 'x', mimeType: 'image/png' }] }
  }
  const fill = (extra: Record<string, unknown> = {}) =>
    agent.call(caller, 'computer_fill_secret', { app: 'Windows App', name: 'PORTAL_PASSWORD', element_index: '6', ...extra }) as Promise<any>
  const sets = () => calls.filter((c) => c.tool === 'set_value')
  return { agent, st, reads, calls, hooks, between, fill, sets }
}
const logs = () => {
  const f = join(DATA_DIR, 'logs', 'computer.jsonl')
  return existsSync(f) ? readFileSync(f, 'utf8') : ''
}
const noSecret = (...vals: unknown[]) => {
  for (const v of [...vals, logs()]) {
    const s = typeof v === 'string' ? v : JSON.stringify(v)
    for (const form of [SECRET, JSON.stringify(SECRET).slice(1, -1), JSON.stringify(JSON.stringify(SECRET).slice(1, -1)).slice(1, -1)]) assert.ok(!s.includes(form), '값이 새면 안 된다')
  }
}
const untouched = (r: ReturnType<typeof rig>) => {
  assert.equal(r.sets().length, 0)
  assert.ok(!r.calls.some((c) => ['click', 'type_text', 'press_key'].includes(c.tool)))
}

test('값은 엔진 set_value에만 가고 결과·로그에는 없다', async () => {
  const r = rig()
  const out = await r.fill()
  assert.equal(out.isError, false, JSON.stringify(out))
  assert.deepEqual(r.sets().map((c) => c.args), [{ app: BUNDLE, element_index: '6', value: SECRET }])
  assert.equal(r.calls.filter((c) => c.tool !== 'set_value').some((c) => JSON.stringify(c.args).includes('F4ke')), false)
  assert.ok(!r.calls.some((c) => ['click', 'type_text', 'press_key'].includes(c.tool)), 'submit 기본값은 false, 키 입력 대체 없음')
  const tree = out.content[1].text
  assert.match(tree, /6 secure text field .*Value: \[가림\]/)
  assert.ok(!tree.includes('•'), '가림점 개수(길이)도 돌려주지 않는다')
  assert.ok(!out.content.some((c: any) => c.type === 'image'))
  assert.match(logs(), /"event":"secret-fill".*"result":"filled"/)
  noSecret(out)
})

test('submit: 넣은 것이 확인되고 버튼이 켜져 있을 때만 saveButton을 누른다', async () => {
  const r = rig()
  const out = await r.fill({ submit: true })
  assert.equal(out.isError, false)
  assert.deepEqual(r.calls.filter((c) => c.tool === 'click').map((c) => c.args), [{ app: BUNDLE, element_index: '9' }])
  assert.equal(out.content.length, 1, '누르기 전 트리는 돌려주지 않는다')
  noSecret(out)
  const off = rig({ cont: 'button (disabled) Continue ID: saveButton' })
  assert.match((await off.fill({ submit: true })).content[0].text, /누르지 않았습니다/)
  assert.ok(!off.calls.some((c) => c.tool === 'click'))
  const blind = rig()
  blind.hooks.setValue = async () => ({ isError: true, content: [{ type: 'text', text: 'set_value could not verify the requested value' }] })
  const b = await blind.fill({ submit: true })
  assert.equal(b.isError, true, '들어갔는지 모르면 성공이라고 하지 않는다')
  assert.ok(!blind.calls.some((c) => c.tool === 'click'))
  assert.equal(blind.sets().length, 1, '자동 재시도 없음')
})

test('허용 목록 밖: 이름이 같아도 번들 ID가 다르거나 변수명이 다르면 거부', async () => {
  const fake = rig({ bundle: 'com.example.fake' })
  assert.match((await fake.fill()).content[0].text, /허용 목록에 없습니다/)
  const name = rig()
  assert.match((await name.fill({ name: 'MAC_LOGIN_PASSWORD' })).content[0].text, /허용 목록에 없습니다/)
  assert.equal(name.calls.length, 0)
  const unreg = rig()
  unreg.agent.secrets.allowed = () => false
  assert.equal((await unreg.fill()).isError, true)
  for (const r of [fake, name, unreg]) {
    untouched(r)
    assert.equal(r.reads.length, 0)
  }
})

test('기존 금지 앱은 화면도 읽지 않고 거부', async () => {
  for (const app of ['Keychain Access', 'Passwords', '1Password', 'Claude', 'Maero', 'SecurityAgent']) {
    const r = rig()
    assert.equal((await r.fill({ app })).isError, true, app)
    assert.equal(r.calls.length, 0, app)
  }
})

test('일반 텍스트 칸·없는 번호·Show password 켜짐·창 미확인은 거부', async () => {
  const cases: [ReturnType<typeof rig>, Record<string, unknown>][] = [
    [rig(), { element_index: '4' }],
    [rig(), { element_index: '99' }],
    [rig(), { element_index: '1000016' }],
    [rig({ show: 'on' }), {}],
    [rig({ show: '' }), {}],
    [rig({ secure: 'text field (settable, string) Description: secure text field' }), {}],
    [rig({ win: 'x' }), {}]
  ]
  for (const [r, extra] of cases) {
    assert.equal((await r.fill(extra)).isError, true, JSON.stringify(extra))
    assert.equal(r.reads.length, 0)
    untouched(r)
  }
})

test('확인한 뒤 앱·프로세스·창·연결 대상·칸·표시 상태가 바뀌면 넣지 않는다', async () => {
  const changes: Partial<Sheet>[] = [{ bundle: 'com.example.fake' }, { pid: 101 }, { win: '501' }, { host: '192.0.2.99' }, { secure: 'secure text field (settable) Description: Other' }, { secure: 'text field (settable, string) Description: Password' }, { show: 'on' }]
  for (const c of changes) {
    const r = rig()
    r.between.run = () => void Object.assign(r.st, c)
    const out = await r.fill()
    assert.equal(out.isError, true, JSON.stringify(c))
    assert.match(out.content[0].text, /바뀌어 넣지 않았습니다/)
    untouched(r)
    noSecret(out)
  }
})

test('값·모르는 인자는 받지 않고 되풀이하지도 않는다. batch로도 못 쓴다', async () => {
  const r = rig()
  const out = await r.fill({ value: 'leak-me' })
  assert.equal(out.isError, true)
  assert.ok(!JSON.stringify(out).includes('leak-me'))
  assert.equal((await r.fill({ reason: 'x' })).isError, true)
  assert.equal((await r.fill({ submit: 'yes' })).isError, true)
  const b: any = await r.agent.call(caller, 'computer_batch', { app: 'Windows App', steps: [{ tool: 'fill_secret', args: { name: 'PORTAL_PASSWORD', element_index: '6' } }] })
  assert.equal(b.isError, true)
  untouched(r)
})

test('엔진 실패·예외·값 노출에도 결과와 로그에 값이 없고 재시도하지 않는다', async () => {
  const thrown = rig()
  thrown.hooks.setValue = async (v) => {
    throw new Error(`boom ${v}`)
  }
  const failed = rig()
  failed.hooks.setValue = async (v) => ({ isError: true, content: [{ type: 'text', text: `Cannot set ${v}` }] })
  const shown = rig()
  shown.hooks.setValue = async (v) => (Object.assign(shown.st, { show: 'on', secure: `text field (settable, string) Description: Password, Value: ${v}` }), { content: [] })
  for (const r of [thrown, failed, shown]) {
    const out = await r.fill({ submit: true })
    assert.equal(out.isError, true)
    assert.equal(out.content.length, 1, '트리를 돌려주지 않는다')
    assert.equal(r.sets().length, 1)
    assert.ok(!r.calls.some((c) => c.tool === 'click'))
    noSecret(out)
  }
})

test('넣은 뒤 Show password를 켜고 읽어도 값과 스크린샷이 나오지 않는다 (트리·query·엔진 오류)', async () => {
  const r = rig()
  await r.fill()
  Object.assign(r.st, { show: 'on', secure: `text field (settable, string) Description: Password, Value: ${SECRET}` })
  const read: any = await r.agent.call(caller, 'computer_get_app_state', { app: 'Windows App', include_screenshot: true })
  assert.match(read.content.map((c: any) => c.text ?? '').join('\n'), /Value: \[가림\]/)
  assert.ok(!read.content.some((c: any) => c.type === 'image'))
  noSecret(read)
  // 이름표가 없는 칸이나 다른 앱에 붙은 값도 지문으로 가린다
  r.agent.callEngine = async () => ({ content: [{ type: 'text', text: JSON.stringify({ elements: [{ role: 'AXTextField', value: SECRET }] }) }] })
  noSecret(await r.agent.call(caller, 'computer_query', { app: 'Windows App', role: 'AXTextField' }))
  noSecret(await r.agent.call(caller, 'computer_query', { app: 'Notes', text: 'x' }))
  r.agent.callEngine = async () => {
    throw new Error(`stderr ${SECRET}`)
  }
  noSecret(await r.agent.call(caller, 'computer_get_app_state', { app: 'Notes' }))
})

test('넣는 동안 다른 세션의 엔진 호출은 기다린다', async () => {
  const r = rig()
  const order: string[] = []
  let other: Promise<unknown> | undefined
  const engine = r.agent.callEngine.bind(r.agent)
  r.agent.callEngine = async (tool, args: any, ms) => {
    order.push(`${tool}:${args.app}`)
    if (tool === 'set_value') {
      other = r.agent.call({ id: 'c2', title: '다른 세션' }, 'computer_click', { app: 'Finder', element_index: '1' })
      await new Promise((res) => setTimeout(res, 20))
    }
    return engine(tool, args, ms)
  }
  await r.fill()
  await other
  assert.equal(order.at(-1), 'click:Finder')
  assert.equal(order.indexOf('click:Finder'), order.length - 1)
})

test('가림 함수: 다른 앱은 그대로, query JSON의 비밀번호 칸은 가린다, 지문은 여러 번·경계에서도 맞는다', () => {
  assert.equal(maskFillApp('Finder', '1 secure text field Value: ab').text, '1 secure text field Value: ab')
  const q = JSON.parse(maskFillApp('Windows App', JSON.stringify({ e: [{ role: 'AXTextField', description: 'Password', value: 'zz' }, { role: 'AXTextField', description: 'Username', value: 'u' }] })).text)
  assert.deepEqual(q.e.map((n: any) => n.value), ['[가림]', 'u'])
  assert.equal(passwordRevealed('7 checkbox Show password Value: off'), false)
  assert.equal(passwordRevealed('7 checkbox Show password Value: on'), true)
  const p = new SecretPrints()
  p.add('abab')
  assert.equal(p.scrub('abababab xabab baba abab'), '[가림][가림] x[가림] baba [가림]')
  assert.equal(p.scrub(''), '')
})

test('도구 목록: 인자에 값이 없다', async () => {
  const { agent } = rig()
  ;(agent as any).toolCache = []
  const t: any = (await agent.tools()).find((x) => x.name === 'computer_fill_secret')
  assert.deepEqual(Object.keys(t.inputSchema.properties).sort(), ['app', 'element_index', 'name', 'submit'])
})

test('메신저: CHAT_PASSWORD만 넣고, submit은 지원하지 않고, 다른 짝은 거부한다', async () => {
  const CHAT = 'com.example.messenger'
  const r = rig({ bundle: CHAT })
  const out = await r.fill({ app: CHAT, name: 'CHAT_PASSWORD' })
  assert.equal(out.isError, false, JSON.stringify(out))
  assert.deepEqual(r.sets().map((c) => c.args), [{ app: CHAT, element_index: '6', value: SECRET }])
  noSecret(out)
  for (const [init, args] of [
    [{ bundle: CHAT }, { app: CHAT, name: 'PORTAL_PASSWORD' }],
    [{ bundle: CHAT }, { app: CHAT, name: 'GITHUB_TOKEN' }],
    [{}, { name: 'CHAT_PASSWORD' }],
    [{ bundle: 'com.example.other' }, { app: 'Messenger', name: 'CHAT_PASSWORD' }],
    [{ bundle: CHAT }, { app: CHAT, name: 'CHAT_PASSWORD', submit: true }],
    [{ bundle: CHAT, secure: 'text field (settable, string) Description: Password' }, { app: CHAT, name: 'CHAT_PASSWORD' }]
  ] as [Partial<Sheet>, Record<string, unknown>][]) {
    const x = rig(init)
    const o = await x.fill(args)
    assert.equal(o.isError, true, JSON.stringify(args))
    assert.deepEqual(x.reads, [])
    untouched(x)
  }
})

test('메신저 화면을 읽은 결과에서도 비밀번호 칸 값을 가린다', () => {
  const t = render({ ...SHEET, bundle: 'com.example.messenger', secure: `${SHEET.secure}, Value: ••••` })
  for (const app of ['com.example.messenger', 'Messenger', '메신저']) assert.ok(!maskFillApp(app, t).text.includes('•'), app)
})

test('배포판: 허용 목록이 비어 있어 도구를 내놓지 않고, 부르면 거부한다', async () => {
  assert.deepEqual(DEFAULT_RULES, [])
  const kept = SECRET_FILL_ALLOW.splice(0)
  try {
    const r = rig()
    ;(r.agent as any).toolCache = []
    assert.ok(!(await r.agent.tools()).some((x: any) => x.name === 'computer_fill_secret'))
    assert.equal((await r.fill()).isError, true)
    assert.deepEqual(r.reads, [])
    untouched(r)
  } finally {
    SECRET_FILL_ALLOW.push(...kept)
  }
})
