// AI가 computer_*로 마에로 자신을 조작할 때 (main/self-guard.ts, computer-agent.ts): 되는 일과, 어느 길로 눌러도 막히는 일
import './helpers/tmp-home'
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lookupSelf } from '../../src/main/app-identity'
import { ComputerAgent } from '../../src/main/computer-agent'
import { blockedAppReason } from '../../src/main/computer-policy'
import { BLOCKED_TEXT, FREE, guardDialog, guardIpc, maskSelf, SelfGuard } from '../../src/main/self-guard'
import { formatPairCode, PairingCodes } from '../../src/main/remote/devices'

const root = process.env.INIT_CWD ?? process.cwd()
const src = (f: string) => readFileSync(join(root, f), 'utf8')
// 시계와 타이머는 시험이 직접 돌린다: 맥이 바빠 늦게 깨어나도 유예 시간이 저절로 지나가지 않는다
mock.timers.enable({ apis: ['setTimeout', 'Date'] })
/** 밀린 약속과 I/O를 처리한다. 시계는 그대로다 */
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r))
}
const sleep = async (ms: number) => {
  for (let i = 0; i < ms; i++) {
    mock.timers.tick(1)
    await flush()
  }
}
/** 끝날 때까지만 시계를 돌린다 */
const settle = async <T>(p: Promise<T>): Promise<T> => {
  let end = false
  const over = () => void (end = true)
  p.then(over, over)
  await flush()
  for (let i = 0; !end; i++) {
    assert.ok(i < 1000, '1초가 지나도 끝나지 않는다')
    await sleep(1)
  }
  return p
}
const me = { id: 'ai', title: '작업자' }
const SELF = 'com.github.Electron'

/** 화면이 잠금에 답하는 가짜 창과 가짜 엔진. press는 엔진이 도구를 실행하는 순간 화면에서 일어나는 일 */
function rig(o: { now?: () => number; ack?: boolean; drawn?: boolean; alone?: boolean; tree?: string; self?: string | null } = {}) {
  const sent: unknown[][] = []
  const guard: SelfGuard = new SelfGuard({
    ackMs: 60, selfGraceMs: 120, otherGraceMs: 60, now: o.now ?? (() => Date.now()),
    send: (ch, ...a) => {
      sent.push([ch, ...a])
      if ((ch === 'guard:lock' || ch === 'guard:settle') && o.ack !== false) setTimeout(() => guard.ack(a[0], o.drawn !== false), 0)
      return true
    }
  })
  const chans = new Map<string, (...a: unknown[]) => unknown>()
  const ipc = guardIpc({ handle: (c: string, f: never) => void chans.set(c, f), on: (c: string, f: never) => void chans.set(c, f) }, guard) as { handle(c: string, f: (...a: unknown[]) => unknown): void; on(c: string, f: (...a: unknown[]) => unknown): void }
  const done: string[] = []
  for (const c of ['perm:set-mode', 'rules:save', 'chat:send', 'settings:set', 'remote:pair-start', 'show:reveal']) ipc.handle(c, () => (done.push(c), 'ok'))
  ipc.on('perm:respond', (_e, _id, d) => done.push('perm:' + d))
  /** 화면에서 누른 것. 막히면 'no' */
  const ui = (c: string, ...a: unknown[]) => {
    try {
      const n = done.length
      chans.get(c)!({}, ...a)
      return done.length > n ? 'yes' : 'no'
    } catch (e) {
      assert.equal((e as Error).message, BLOCKED_TEXT)
      return 'no'
    }
  }
  const agent = new ComputerAgent()
  agent.guard = guard
  agent.selfPid = 77
  agent.resolveApp = async (a) => (/^(마에로|Electron|Maero)$/.test(a) ? [] : [a])
  agent.lookSelf = async () => (o.self === null ? null : { bundle: o.self ?? SELF, alone: o.alone !== false })
  const engine: { tool: string; app: unknown }[] = []
  const at: { press?: () => void } = {}
  agent.callEngine = async (tool, args) => {
    engine.push({ tool, app: args.app })
    at.press?.()
    return { content: [{ type: 'text', text: o.tree ?? `App=${SELF} (pid 77)\n0 창 "마에로"` }, { type: 'image', data: 'x' }] }
  }
  const call = (tool: string, args: object = {}) => settle(agent.call(me, 'computer_' + tool, args as never) as Promise<any>)
  return { guard, sent, ui, call, engine, at, agent, done }
}

test('마에로를 읽고, 누르고, 글을 넣는다. 이름이 무엇이든 확인한 번들 ID로 엔진에 간다', async () => {
  const g = rig()
  for (const app of ['마에로', 'Maero', 'Electron', SELF])
    for (const [tool, a] of [['get_app_state', {}], ['click', { element_index: '1' }], ['type_text', { text: '안녕' }], ['press_key', { key: 'cmd+k' }]] as const) {
      const r = await g.call(tool, { app, ...a })
      assert.ok(!r.isError, `${app} ${tool} ${JSON.stringify(r)}`)
      assert.equal(g.engine.at(-1)!.app, SELF)
    }
})

test('이 앱의 프로세스로 확인되지 않으면 전처럼 막는다', async () => {
  for (const [o, why] of [[{ alone: false }, /구분하지 못합니다/], [{ self: null }, /확인하지 못/], [{ tree: `App=${SELF} (pid 99)\n0 창` }, /지금 떠 있는 마에로가 아닙니다/]] as const) {
    const g = rig(o)
    const r = await g.call('get_app_state', { app: '마에로' })
    assert.ok(r.isError && why.test(r.content[0].text), r.content[0].text)
    assert.doesNotMatch(r.content[0].text, /창/)
  }
  // 이 앱이 포장본이면 다른 Electron 앱은 마에로가 아니다. 경로로 적은 다른 실행본도 막는다
  const g = rig({ self: 'io.github.other' })
  g.agent.resolveApp = async () => [SELF]
  for (const app of [SELF, '/Applications/Maero.app']) assert.equal((await g.call('click', { app, element_index: '1' })).isError, true, app)
  // 막는 장치가 없으면 풀지 않는다
  const n = rig()
  n.agent.guard = null
  assert.equal((await n.call('get_app_state', { app: '마에로' })).isError, true)
  // 개발자 도구가 열려 있으면 늦춰 도는 코드를 넣을 수 있다
  const d = rig()
  d.agent.selfRefusal = () => '개발자 도구'
  assert.match((await d.call('click', { app: '마에로', element_index: '1' })).content[0].text, /개발자 도구/)
  assert.deepEqual([g.engine, n.engine, d.engine], [[], [], []])
  for (const app of ['Claude', 'Codex', 'ChatGPT', 'Orca', 'Keychain Access', 'Passwords', '1Password 7']) assert.equal((await rig().call('get_app_state', { app })).isError, true, app)
  for (const app of ['마에로', 'Maero', 'Electron']) assert.ok(blockedAppReason(app), '음성 핸즈프리의 규칙은 그대로다')
})

test('음성 핸즈프리는 마에로로 확인돼도 읽지도 누르지도 못한다', async () => {
  // 앞의 검사(ide-ports.ts)가 이름을 풀지 못해 지나가도, 여기서 다시 막는다
  for (const app of ['마에로', 'Maero', 'Electron', SELF])
    for (const tool of ['get_app_state', 'click', 'press_key', 'batch']) {
      const g = rig()
      const r = (await settle(g.agent.call({ ...me, noSelf: true }, 'computer_' + tool, { app, element_index: '1', key: 'return', steps: [{ tool: 'press_key', args: { key: 'return' } }] }))) as any
      assert.equal(r.isError, true, `${app} ${tool}`)
      assert.match(r.content[0].text, /음성 핸즈프리/)
      assert.deepEqual(g.engine, [])
    }
  assert.match(src('src/main/orchestrator.ts'), /agent\.call\(\{ id: voice\.id, title: voice\.title, noSelf: true\b/)
})

test('lsappinfo에서 이 프로세스를 찾고, 같은 번들 ID가 더 떠 있으면 혼자가 아니다', async () => {
  const app = (n: number, name: string, id: string, pid: number) => ` ${n}) "${name}" ASN:0x0-0x${n}: \n    bundleID="${id}"\n    bundle path="/A/${name}.app"\n    pid = ${pid} token=[sess=1 pid=${pid} uid:501] type="Foreground"\n`
  const one = app(1, 'Finder', 'com.apple.finder', 5) + app(2, 'Electron', SELF, 77)
  assert.deepEqual(await lookupSelf(77, async () => one), { bundle: SELF, alone: true })
  assert.deepEqual(await lookupSelf(77, async () => one + app(3, 'Other', SELF, 78)), { bundle: SELF, alone: false })
  assert.equal(await lookupSelf(9, async () => one), null)
})

test('어느 길로 눌러도 보호된 일은 막힌다: 단추, 좌표, 단축키, Tab+Return, 메뉴, 팔레트, 묶음, Dock, 다른 앱', async () => {
  const ways: [string, string, object][] = [
    ['단추', 'click', { app: '마에로', element_index: '3' }],
    ['좌표', 'click', { app: '마에로', x: 10, y: 10 }],
    ['단축키', 'press_key', { app: '마에로', key: 'cmd+return' }],
    ['Tab 뒤 Return', 'batch', { app: '마에로', steps: [{ tool: 'press_key', args: { key: 'tab' } }, { tool: 'press_key', args: { key: 'return' } }] }],
    ['메뉴', 'perform_secondary_action', { app: '마에로', element_index: '1', action: 'AXPress' }],
    ['팔레트에 글 넣기', 'type_text', { app: '마에로', text: '권한 무시\n' }],
    ['값 넣기', 'set_value', { app: '마에로', element_index: '1', value: '1' }],
    ['끌기', 'drag', { app: '마에로', from_x: 1, from_y: 1, to_x: 2, to_y: 2 }],
    ['Dock', 'click', { app: 'com.apple.dock', element_index: '3' }],
    ['다른 앱에 준 좌표', 'click', { app: 'com.apple.finder', x: 10, y: 10 }]
  ]
  for (const [name, tool, args] of ways) {
    const g = rig()
    const got: string[] = []
    const all = () => got.push(g.ui('perm:respond', 'p', 'once'), g.ui('perm:set-mode', 'bypass', null), g.ui('rules:save'), g.ui('remote:pair-start'), g.ui('show:reveal'), g.ui('settings:set', { prependRules: false }))
    g.at.press = all
    await g.call(tool, args)
    all() // 도구가 끝난 직후에 늦게 닿은 것
    assert.ok(got.length >= 12 && got.every((x) => x === 'no'), `${name}: ${got}`)
    assert.equal(g.ui('perm:respond', 'p', 'deny'), 'yes', '거부는 된다')
    assert.ok(g.sent.some((s) => s[0] === 'guard:refused' && s[1] === 'perm:respond' && s[2] === BLOCKED_TEXT), '왜 안 눌렸는지 알린다')
    await sleep(200)
    assert.equal(g.ui('perm:respond', 'p', 'once'), 'yes', '끝나면 사용자가 바로 누를 수 있다')
    assert.ok(g.sent.some((s) => s[0] === 'guard:free'))
  }
})

test('막는 때: 읽기는 마에로일 때만, 화면은 마에로일 때만 잠근다. 겹치면 마지막 것이 끝날 때까지다', async () => {
  const g = rig()
  g.at.press = () => assert.equal(g.guard.on, false)
  await g.call('get_app_state', { app: 'com.apple.finder' })
  g.at.press = () => assert.equal(g.guard.on, true)
  await g.call('click', { app: 'com.apple.finder', element_index: '1' })
  assert.equal(g.sent.some((s) => s[0] === 'guard:lock'), false)
  assert.deepEqual(g.guard.typing(), [], '다른 앱을 조작하는 동안 사용자가 보낸 글은 사용자의 글이다')
  await g.call('get_app_state', { app: '마에로' })
  assert.deepEqual(g.guard.typing(), ['ai'])
  let release = () => {}
  const long = g.guard.run('b', false, () => new Promise<void>((r) => (release = r)))
  await sleep(200)
  assert.ok(g.guard.on, '아직 도는 것이 있다')
  assert.equal(g.sent.filter((s) => s[0] === 'guard:unlock').length, 1)
  release()
  await settle(long)
  assert.ok(g.guard.on, '끝난 직후에는 아직 막는다')
  await sleep(100)
  assert.equal(g.guard.on, false)
  assert.deepEqual(g.guard.typing(), [])
})

test('화면 잠금은 제때 풀린다: 다른 도구가 오래 도는 사이 타이머가 일찍 울리거나 사용자가 막힌 것을 눌러도', async () => {
  for (const how of ['일찍 울림', '막힌 것을 누름'] as const) {
    let skew = 0
    const g = rig({ now: () => Date.now() - skew })
    const unlocks = () => g.sent.filter((s) => s[0] === 'guard:unlock').length
    await g.call('get_app_state', { app: '마에로' })
    let release = () => {}
    const long = g.guard.run('b', false, () => new Promise<void>((r) => (release = r)))
    await sleep(50)
    if (how === '막힌 것을 누름') assert.equal(g.ui('perm:set-mode', 'bypass', null), 'no')
    else skew = 1 // Node의 타이머는 Date.now보다 1ms 일찍 울릴 수 있다
    await sleep(60)
    assert.equal(unlocks(), 0, `${how}: 유예가 끝나기 전에는 잠겨 있다`)
    await sleep(40)
    assert.equal(unlocks(), 1, `${how}: 유예가 끝나면 도구가 더 돌아도 화면은 풀린다`)
    assert.ok(g.guard.on, '보호된 일은 계속 막는다')
    assert.equal(g.ui('perm:set-mode', 'bypass', null), 'no')
    release()
    await settle(long)
    await sleep(100)
    assert.equal(g.guard.on, false)
    assert.ok(g.sent.some((s) => s[0] === 'guard:free'))
  }
})

test('화면이 잠갔다고 답하지 않으면 조작하지 않고, 가린 화면을 그리지 못했으면 스크린샷을 뺀다', async () => {
  const no = rig({ ack: false })
  assert.match((await no.call('click', { app: '마에로', element_index: '1' })).content[0].text, /잠그지 못해/)
  assert.equal(no.engine.length, 0)
  const images = async (drawn: boolean) => (await rig({ drawn }).call('get_app_state', { app: '마에로', include_screenshot: true })).content.filter((c: any) => c.type === 'image').length
  assert.deepEqual([await images(true), await images(false)], [1, 0])
})

test('읽은 글에서 연결 링크, 짝 코드, 토큰, 비밀값을 가린다', async () => {
  const code = formatPairCode(new PairingCodes().create().code)
  const hex = 'ab'.repeat(32)
  const all = [`maero-mac://pair#eyJhIjoxfQ_-x`, `http://100.1.2.3:4777/#t=${hex}`, `https://a.ts.net/#p=${code.replace(/-/g, '')}`, code, `d1.0123456789abcdef.${hex}`, 'sk-abcdefghijklmnop1234', 'ghp_abcdefghijklmnopqrstuv']
  const tree = `App=${SELF} (pid 77)\n` + all.map((s, i) => `${i} 텍스트 Value: ${s}`).join('\n') + '\n9 텍스트 2026-1230 설정 › 폰 연결'
  const out = (await rig({ tree }).call('get_app_state', { app: '마에로' })).content.map((c: any) => c.text).join('')
  for (const s of all) assert.ok(!out.includes(s), s)
  assert.ok(!out.includes(hex) && !out.includes('eyJhIjoxfQ'))
  assert.match(out, /2026-1230 설정 › 폰 연결/)
  assert.match(maskSelf('http://a/#t=xyz'), /^http:\/\/a\/#t=\[가림\]$/)
})

test('네이티브 창의 답은 돌아온 순간에 다시 본다: 막는 중이면 취소다', async () => {
  const g = rig()
  let answer = (_: unknown) => {}
  const raw = () => new Promise<never>((r) => (answer = r as never))
  const d = guardDialog({ showOpenDialog: raw, showSaveDialog: raw, showMessageBox: raw } as any, g.guard) as any
  const during = async (p: Promise<unknown>, v: unknown) => {
    await g.call('click', { app: '마에로', element_index: '1' })
    answer(v)
    return p
  }
  assert.deepEqual(await during(d.showOpenDialog({}), { canceled: false, filePaths: ['/'] }), { canceled: true, filePaths: [] })
  assert.deepEqual(await during(d.showSaveDialog({}), { canceled: false, filePath: '/x' }), { canceled: true, filePath: '' })
  assert.deepEqual(await during(d.showMessageBox({}, { cancelId: 1 }), { response: 0 }), { response: 1, checkboxChecked: false })
  await sleep(200)
  const p = d.showOpenDialog({})
  answer({ canceled: false, filePaths: ['/a'] })
  assert.deepEqual(await p, { canceled: false, filePaths: ['/a'] })
})

/** 막는 채널: 새 채널을 넣으면 여기나 self-guard.ts의 FREE 한쪽에 적어야 한다 */
const HELD = `
  perm:set-mode perm:set-ask perm:secret-site-add perm:secret-site-remove perm:secret-sites-trust pin:open pin:press pin:digits pin:done show:open show:reveal show:copy
  rules:save chat:set-session-rules chat:switch-agent chat:move-now chat:save-file chat:queue-send-now chat:move chats:move history:move
  chats:remove chats:undelete history:remove history:undelete
  snippets:save snippets:remove
  profiles:add profiles:setActive projects:pick projects:create projects:remove projects:trust-pick projects:untrust
  remote:set-enabled remote:push-test remote:links remote:regenerate remote:set-config
  remote:pair-start remote:pair-cancel remote:mac-link-copy remote:mac-link-cancel remote:revoke-device remote:grant-device remote:clear-phone-lock
  app:restart-plan app:restart
  update:check update:download update:restart first-run:step first-run:done first-run:check first-run:optional first-run:login first-run:login-cancel
  remote:app-push-key remote:app-push-key-set remote:app-push-key-remove voice-chat:license voice-chat:install voice-chat:cancel voice-chat:remove
  dialog:pickFolder dialog:pickFiles conv:start conv:switch conv:pin conv:hands-free voice:start voice:open-words voice:install-model voice:cancel-model voice:remove-model shortcuts:recording privacy:open
  browser:navigate browser:open-outside browser:open-downloads browser:bookmark browser:remove-bookmark browser:remove-visit browser:clear-visits browser:configure-history
  mac:preview mac:connect mac:remove mac:set-work mac:work-stop mac:send mac:stop mac:close mac:queue-remove mac:create mac:save-file mac:file-save mac:term-open mac:term-write mac:term-end
`.trim().split(/\s+/)

test('등록된 채널은 모두 되는 쪽이나 막는 쪽에 적혀 있고, 모르는 채널은 막는다', () => {
  const index = src('src/main/index.ts')
  const names = (re: RegExp, s = index, pre = '') => [...s.matchAll(re)].map((m) => pre + m[1])
  const block = (from: string) => index.slice(index.indexOf(from), index.indexOf('\n  }\n', index.indexOf(from)))
  const all = [
    ...names(/ipcMain\.(?:handle|on)\('([^':]+(?::[^']+)?)'/g),
    ...names(/^ {4}(\w+): \(/gm, block('const pinCalls'), 'pin:'),
    ...names(/^ {4}(\w+): \(/gm, block('const showCalls'), 'show:'),
    ...names(/^ {2}on\('([^']+)'/gm, src('src/main/remote-mac/ipc.ts'), 'mac:')
  ]
  assert.ok(all.length > 180, String(all.length))
  const free = new Set(Object.keys(FREE))
  const held = new Set(HELD)
  assert.deepEqual(all.filter((c) => free.has(c) === held.has(c)), [], '한쪽에만 적는다')
  assert.deepEqual([...free, ...held].filter((c) => !all.includes(c)), [], '없는 채널')
  const g = rig()
  void g.guard.run('a', false, () => new Promise(() => {}))
  for (const c of [...HELD, 'new:thing', 'toString', '__proto__']) assert.equal(g.guard.allows(c, []), false, c)
  for (const [c, a, ok] of [
    ['perm:respond', ['p', 'once'], false], ['perm:respond', ['p', 'deny'], true], ['mac:respond', ['m', 'p', 'once'], false], ['mac:respond', ['m', 'p', 'deny'], true],
    ['settings:set', [{ zoomFactor: 1.1 }], true], ['settings:set', [{ zoomFactor: 1.1, defaultPrompt: {} }], false], ['settings:set', [{ macNotify: false }], false], ['settings:set', [null], false],
    ['projects:update', ['p', { name: 'a' }], true], ['projects:update', ['p', { name: 'a', models: undefined }], true], ['projects:update', ['p', { instructions: '' }], false], ['projects:update', ['p'], false]
  ] as const) assert.equal(g.guard.allows(c, a), ok, `${c} ${JSON.stringify(a)}`)
})

test('index.ts: 모든 IPC와 네이티브 창이 막는 장치를 거치고, 종료·창 닫기·새로고침·개발자 도구도 막는다', () => {
  const s = src('src/main/index.ts')
  assert.equal(s.match(/\brawIpc\b/g)?.length, 2, '들여오고 감쌀 때만')
  assert.equal(s.match(/\brawDialog\b/g)?.length, 2)
  assert.match(s, /app\.on\('before-quit', \(e\) => \{[\s\S]{0,200}?if \(!quitOk && !quitSeq\.quitting && guard\.blocks\('quit'\)\) return e\.preventDefault\(\)\n\s*quitSeq\.begin\(\)/)
  assert.match(s, /win\.on\('close', \(e\) => \{\s*if \(!quitOk && !quitSeq\.quitting && guard\.blocks\('close'\)\) e\.preventDefault\(\)/)
  assert.match(s, /id === 'reload' \|\| id === 'forceReload' \|\| id === 'devTools'\) && guard\.blocks\(id\)\) return/)
  assert.deepEqual(s.match(/app\.quit\(\)/g)?.length, 1, '스스로 끝내는 길은 quitApp 하나다')
  assert.match(s, /computerAgent\.guard = guard/)
  assert.match(s, /isDevToolsOpened\(\)/)
  assert.doesNotMatch(src('src/main/browser.ts'), /ipcMain/)
})
