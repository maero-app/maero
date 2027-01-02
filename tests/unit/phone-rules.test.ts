// 폰과 맥의 절대 규칙 저장: 임시 폴더의 파일로만 본다 (실제 규칙 파일은 읽지도 고치지도 않는다)
import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { freePort, openServer } from './helpers/port'
import { GLOBAL_RULES } from '../../src/main/paths'
import { getRules, phoneRules, phoneRulesPreview, projectRulesPath, savePhoneRules, saveRules } from '../../src/main/rules'
import { PERM_HISTORY_RULES_MAX, PermHistory, everyEntry, modeEntry, rulesEntry } from '../../src/main/perm-history'
import { LockGate, everyRef, rulesRef } from '../../src/main/remote/lock'
import { RemoteServer } from '../../src/main/remote/server'
import { SELF_MESSAGE, UNSURE_MESSAGE, peerBlock, type Peer } from '../../src/main/remote/self-peer'
import { forwardArgs, makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { parseDefaultPrompt, type DefaultPromptSettings } from '../../src/shared/default-prompt'
import { PROJECT_DIR } from '../../src/shared/identity'
import { RULES_MAX, parseRulesText } from '../../src/shared/rules'
import { localizeHistory } from '../../src/shared/i18n/view'
import { clearDraft, getDraft } from '../../src/renderer/src/lib/settingsDrafts'
import { dropRule, editRule, keepMine, ruleDraft } from '../../src/renderer/src/lib/ruleDrafts'

assert.ok(realpathSync(join(GLOBAL_RULES, '..')).startsWith(realpathSync(TMP_HOME)), '임시 홈이 아니면 시작하지 않는다')
const src = (f: string) => readFileSync(join(process.env.INIT_CWD ?? process.cwd(), 'src', f), 'utf8')
const PID = '11111111-1111-4111-8111-111111111111'
const GONE = '22222222-2222-4222-8222-222222222222'
const project = () => mkdtempSync(join(TMP_HOME, 'proj-'))
const leftovers = (f: string) => readdirSync(join(f, '..')).filter((n) => n.endsWith('.tmp'))

test('저장: 읽은 뒤 바뀌지 않았을 때만 쓰고, 바뀌었으면 그대로 두고 지금 글을 준다', () => {
  writeFileSync(GLOBAL_RULES, '하나\n')
  const a = phoneRules(null)
  const dir = project()
  // 맥이 먼저 저장하면 폰의 저장은 막힌다
  const mac = saveRules('global', dir, '맥이 고침', getRules(dir).globalVersion)
  assert.deepEqual([mac.ok, mac.changed, mac.info.globalText], [true, true, '맥이 고침'])
  const no = savePhoneRules(null, '폰이 고침', a.version)
  assert.deepEqual([no.ok, no.changed, no.text, no.version], [false, false, '맥이 고침', mac.info.globalVersion])
  assert.equal(readFileSync(GLOBAL_RULES, 'utf8'), '맥이 고침')
  // 지금 글을 본 뒤에는 된다. 그러면 이번에는 맥의 옛 버전이 막힌다
  const yes = savePhoneRules(null, '폰이 고침', no.version)
  assert.deepEqual([yes.ok, yes.changed, yes.text], [true, true, '폰이 고침'])
  const late = saveRules('global', dir, '맥이 또 고침', mac.info.globalVersion)
  assert.deepEqual([late.ok, late.info.globalText], [false, '폰이 고침'])
  // 같은 글이면 쓰지 않는다
  assert.deepEqual([savePhoneRules(null, '폰이 고침', yes.version).ok, savePhoneRules(null, '폰이 고침', yes.version).changed], [true, false])
  assert.match(getRules(dir).combined, /폰이 고침/)
})

test('저장: 임시 파일에 쓴 뒤 바꾼다. 실패하면 원래 글이 남고 찌꺼기가 없다', () => {
  const dir = project()
  const file = projectRulesPath(dir)
  const first = savePhoneRules(dir, '처음', phoneRules(dir).version)
  assert.ok(first.ok && readFileSync(file, 'utf8') === '처음', '없던 폴더와 파일을 만든다')
  chmodSync(file, 0o600)
  const ino = statSync(file).ino
  const second = savePhoneRules(dir, '둘째', first.version)
  assert.ok(second.ok)
  assert.notEqual(statSync(file).ino, ino, '쓰던 자리에 덮어쓰지 않고 새 파일로 바꾼다')
  assert.equal(statSync(file).mode & 0o777, 0o600, '권한은 그대로')
  assert.deepEqual(leftovers(file), [])
  // 쓸 수 없는 폴더: 저장은 실패하고 원래 글이 남는다
  chmodSync(join(file, '..'), 0o500)
  try {
    assert.throws(() => savePhoneRules(dir, '셋째', second.version), /EACCES/)
  } finally {
    chmodSync(join(file, '..'), 0o700)
  }
  assert.equal(readFileSync(file, 'utf8'), '둘째')
  assert.deepEqual(leftovers(file), [])
})

test('읽지 못하는 규칙 파일을 빈 글로 알고 덮어쓰지 않는다', () => {
  const dir = project()
  mkdirSync(projectRulesPath(dir), { recursive: true }) // 파일 자리에 폴더가 있다
  assert.throws(() => phoneRules(dir))
  assert.throws(() => savePhoneRules(dir, 'x', createHash('sha256').digest('hex')))
  assert.deepEqual([getRules(dir).projectText, getRules(dir).projectVersion], ['', ''])
})

test('링크: 맥은 가리키는 파일을 고치고, 폰은 프로젝트 밖을 가리키면 읽지도 쓰지도 않는다', () => {
  const out = join(project(), 'other.md')
  writeFileSync(out, '밖의 글')
  const dir = project()
  mkdirSync(join(dir, PROJECT_DIR))
  symlinkSync(out, projectRulesPath(dir))
  assert.throws(() => phoneRules(dir), /프로젝트 폴더 밖/)
  assert.throws(() => savePhoneRules(dir, 'x', getRules(dir).projectVersion), /프로젝트 폴더 밖/)
  assert.ok(saveRules('project', dir, '맥이 고침', getRules(dir).projectVersion).ok)
  assert.equal(readFileSync(out, 'utf8'), '맥이 고침')
  assert.ok(lstatSync(projectRulesPath(dir)).isSymbolicLink())
  // 폴더째 링크여도 같다
  const dir2 = project()
  symlinkSync(join(out, '..'), join(dir2, PROJECT_DIR))
  assert.throws(() => savePhoneRules(dir2, 'x', getRules(dir2).projectVersion), /프로젝트 폴더 밖/)
  assert.ok(!existsSync(join(out, '..', 'rules.md')))
  // 사라진 프로젝트의 폴더를 다시 만들지 않는다
  const dir3 = project()
  rmSync(dir3, { recursive: true })
  assert.throws(() => savePhoneRules(dir3, 'x', getRules(dir3).projectVersion), /찾지 못했어요/)
  assert.ok(!existsSync(dir3))
})

const V = 'a'.repeat(64)
function rig() {
  const done: unknown[][] = []
  const doc = { text: '지금 글', version: V, everyMessage: false, project: PID }
  const backend = {
    chatList: () => [],
    projects: { list: () => ({ projects: [{ id: PID, name: '논문' }], last: null }) },
    rules: { get: (t: unknown) => (done.push(['get', t]), doc), save: (...a: unknown[]) => (done.push(['save', ...a]), { ok: true, ...doc }), preview: (t: unknown) => (done.push(['preview', t]), '합친 글'), setEvery: (v: unknown) => (done.push(['every', v]), v) }
  } as unknown as RemoteBackend
  return { done, call: makeCall(backend) }
}
const SAVE: [string, unknown[]] = ['rules.save', [null, V, '새 글']]

test('요청 형식: 글로벌이나 등록된 프로젝트 id만 받고, 경로·모르는 id·긴 글·남는 칸은 거부한다', async () => {
  const { done, call } = rig()
  assert.deepEqual(await call('rules.get', [null]), { text: '지금 글', version: V, everyMessage: false, project: PID, max: RULES_MAX })
  await call('rules.get', [PID])
  await call(...SAVE)
  await call('rules.save', [PID, V, 'a\r\nb\u0000\u0007\tc\n'])
  await call('rules.save', [null, V, '가'.repeat(RULES_MAX)])
  assert.deepEqual(done.slice(0, 4), [['get', null], ['get', PID], ['save', null, V, '새 글'], ['save', PID, V, 'a\nb\tc\n']])
  assert.equal(await call('rules.preview', [PID]), '합친 글')
  assert.equal(await call('rules.setEvery', [true]), true)
  const n = done.length
  const targets = [undefined, '', '/Users/x/논문', '../논문', GONE, 'global', 1, ['x'], [PID], { path: '/tmp' }]
  const bad: [string, unknown[]][] = [
    ['rules.get', []], ['rules.get', [null, 1]], ...targets.flatMap((t): [string, unknown[]][] => [['rules.get', [t]], ['rules.preview', [t]], ['rules.save', [t, V, 'x']]]),
    ['rules.preview', []], ['rules.preview', [null, 1]], ...[[], [1], ['true'], [null], [{ on: true }], [true, 'P']].map((a): [string, unknown[]] => ['rules.setEvery', a]),
    ['rules.save', [null, V]], ['rules.save', [null, '', 'x']], ['rules.save', [null, 'A'.repeat(64), 'x']], ['rules.save', [null, [V], 'x']],
    ['rules.save', [null, V, 1]], ['rules.save', [null, V, null]], ['rules.save', [null, V, 'x'.repeat(RULES_MAX + 1)]], ['rules.save', [null, V, 'x', 'P']]
  ]
  for (const [m, a] of bad) await assert.rejects(async () => call(m, a), /bad argument/, m + JSON.stringify(a).slice(0, 80))
  assert.equal(done.length, n)
  await assert.rejects(async () => makeCall({ chatList: () => [] } as never)('rules.get', [null]), /bad argument/)
  assert.equal(parseRulesText({}), null)
  // 가장 긴 글도 한 통신 묶음(512KB)에 들어간다
  assert.ok(Buffer.byteLength(JSON.stringify({ id: 1, m: 'rules.save', a: [PID, V, '가'.repeat(RULES_MAX), 'x'.repeat(200)] })) < 512 * 1024)
  assert.deepEqual(forwardArgs('rules:changed', ['무엇이든']), [], '알림에 글을 싣지 않는다')
})

test('출발지: 이 맥에서 폰인 척하면 읽지도 쓰지도 못하고, 모르는 곳에서는 저장하지 못한다', async () => {
  const p = (x: Peer) => Promise.resolve(x)
  assert.equal(await peerBlock(p('self'), 'rules.get', [null]), SELF_MESSAGE)
  assert.equal(await peerBlock(p('self'), ...SAVE), SELF_MESSAGE)
  assert.equal(await peerBlock(p('unknown'), ...SAVE), UNSURE_MESSAGE)
  assert.equal(await peerBlock(p('other'), ...SAVE), null)
  assert.equal(await peerBlock(p('self'), 'rules.preview', [null]), SELF_MESSAGE)
  assert.equal(await peerBlock(p('self'), 'rules.setEvery', [true]), SELF_MESSAGE)
  assert.equal(await peerBlock(p('unknown'), 'rules.setEvery', [true]), UNSURE_MESSAGE)
  // 실제 서버로: 토큰이 맞아도 이 맥에서 붙었거나 폰 등록이 바뀌었으면 거부한다
  const TOKEN = 'ab'.repeat(32)
  for (const o of [{ peer: 'other', ok: true }, { peer: 'self' }, { peer: 'unknown' }, { peer: 'other', block: '폰 등록이 바뀌었습니다' }] as { peer: Peer; block?: string; ok?: boolean }[]) {
    const { done, call } = rig()
    const port = freePort()
    const srv = new RemoteServer({ port, token: () => TOKEN, call, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true, selfPeer: async () => o.peer, approvalBlock: () => o.block ?? null })
    await openServer(srv)
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Authorization: `Bearer ${TOKEN}`, Origin: `http://127.0.0.1:${port}` } })
    try {
      const got = new Promise<{ r?: unknown; err?: string; code?: string }>((ok) => ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.id === 1) ok(m) }))
      await new Promise((ok, no) => { ws.once('open', ok); ws.once('error', no) })
      ws.send(JSON.stringify({ id: 1, m: SAVE[0], a: SAVE[1] }))
      const r = await got
      assert.deepEqual([!!r.r, r.code ?? null, done.length], o.ok ? [true, null, 1] : [false, 'same-mac', 0], JSON.stringify(o))
    } finally {
      ws.terminate()
      await srv.stop()
    }
  }
})

test('앱 잠금: 잠긴 폰은 읽지도 못하고, 저장에는 그 내용에만 묶인 증명이 필요하다', () => {
  const gate = new LockGate({ chatList: () => [], permPending: () => [] })
  for (const m of ['rules.get', 'rules.save', 'rules.preview', 'rules.setEvery']) assert.throws(() => gate.check(m), /잠겨/)
  assert.equal(gate.event('rules:changed', [], true), null)
  const asked: unknown[][] = []
  const guard = (a: unknown[], ok: boolean) => gate.guard('rules.save', a, false, (ref, proof) => (asked.push([ref, proof]), ok))
  assert.throws(() => guard([null, V, '새 글'], false), /Face ID/)
  assert.deepEqual(guard([null, V, '새 글', 'P'], true), [null, V, '새 글'])
  assert.deepEqual(asked.map((x) => x[1]), [undefined, 'P'])
  assert.equal(asked[0][0], asked[1][0])
  const refs = [[null, V, '새 글'], [PID, V, '새 글'], [null, 'b'.repeat(64), '새 글'], [null, V, '새 글 ']].map(rulesRef)
  assert.equal(new Set(refs).size, 4, '대상·버전·글이 하나라도 다르면 다른 증명이다')
  assert.ok(refs.every((r) => r.length < 200 && !r.includes('새 글')))
  // 메시지마다 규칙: 켜기와 끄기에 다른 증명이 필요하다
  for (const on of [true, false]) {
    const got: unknown[] = []
    assert.throws(() => gate.guard('rules.setEvery', [on], false, () => false), /Face ID/)
    assert.deepEqual(gate.guard('rules.setEvery', [on, 'P'], false, (ref, proof) => (got.push(ref, proof), true)), [on])
    assert.deepEqual(got, [everyRef(on), 'P'])
  }
  assert.notEqual(everyRef(true), everyRef(false))
  // 보기에는 증명을 묻지 않는다
  assert.deepEqual(gate.guard('rules.get', [null], false, () => assert.fail()), [null])
})

test('승인 내역: 고쳤다는 사실만 남고, 여러 번 고쳐도 다른 기록을 밀어내지 않는다', () => {
  const h = new PermHistory(join(mkdtempSync(join(TMP_HOME, 'rh-')), 'h.json'))
  h.record(modeEntry('auto', 'manual', null))
  for (let i = 0; i < PERM_HISTORY_RULES_MAX + 10; i++) h.record(rulesEntry(null))
  h.record(rulesEntry('논문'))
  const l = h.list()
  assert.deepEqual([l.length, l.filter((e) => e.kind === 'mode').length], [PERM_HISTORY_RULES_MAX + 1, 1])
  assert.deepEqual(l.slice(0, 2).map((e) => [e.kind, e.channel, e.target]), [['rules', 'phone', '프로젝트 규칙을 고침: 논문'], ['rules', 'phone', '글로벌 규칙을 고침']])
  assert.deepEqual(l.slice(0, 2).map((e) => localizeHistory('en', e).target), ['Project rules edited: 논문', 'Global rules edited'])
  assert.deepEqual([true, false].map((v) => [everyEntry(v).kind, everyEntry(v).target, localizeHistory('en', everyEntry(v)).target]), [['rules', '메시지마다 규칙 켬', 'Rules in every message turned on'], ['rules', '메시지마다 규칙 끔', 'Rules in every message turned off']])
})

test('배선: 폰의 저장은 맥 창과 폰에 알리고 내역에 남긴다. 에이전트 도구에는 길이 없다', () => {
  const m = src('main/index.ts')
  const body = m.split('const saveRulesFromPhone = (')[1].split('\n}\n')[0]
  assert.match(body, /if \(changed\) \{\s+permHistory\.record\(rulesEntry\([\s\S]*?send\('rules:changed'\)/)
  assert.doesNotMatch(body, /record\([^\n]*\b(?:text|now)\b/, '내역에 규칙 글을 넘기지 않는다')
  assert.match(m, /if \(changed\) send\('rules:changed'\)/)
  assert.match(src('renderer/src/App.tsx'), /rules\.onChanged\(\(\) => \{\s+load\(\)\s+void window\.api\.settings\.get\(\)\.then\(setSettings\)/)
  // 메시지마다 규칙, 기본 프롬프트, 새 대화 기본값은 맥에서 바꾸든 폰에서 바꾸든 바뀌었을 때만 양쪽에 알린다 (폰의 기본 프롬프트, 폰의 새 대화 기본값, 맥의 settings:set)
  assert.equal(m.match(/if \(rulesSettings\(\) !== \w+\) send\('rules:changed'\)/g)?.length, 3)
  const every = m.split('setEvery: (on) => {')[1].split('\n    }\n')[0]
  assert.match(every, /permHistory\.record\(everyEntry\(on\)\)\s+send\('rules:changed'\)/)
  const tools = readdirSync(join(process.env.INIT_CWD ?? process.cwd(), 'src/main')).filter((f) => /bridge|orchestrator|mcp/.test(f) && f.endsWith('.ts'))
  assert.ok(tools.length)
  for (const f of tools) assert.doesNotMatch(src('main/' + f), /saveRules|savePhoneRules|rules\.save|setEvery/, f)
})

test('맥 설정: 쓰던 글은 폰이 저장해도 남고, 골라야 저장된다', () => {
  const d = { key: 'absoluteRules/global', text: '처음', version: V }
  editRule(d, '맥이 쓰던 글')
  assert.deepEqual(ruleDraft(d), { value: '맥이 쓰던 글', dirty: true, stale: false, base: V })
  // 폰이 저장했다
  const now = { ...d, text: '폰이 저장한 글', version: 'b'.repeat(64) }
  assert.deepEqual(ruleDraft(now), { value: '맥이 쓰던 글', dirty: true, stale: true, base: V })
  editRule(now, '맥이 더 쓴 글')
  assert.ok(ruleDraft(now).stale, '더 써도 고르기 전에는 그대로다')
  keepMine(now)
  assert.deepEqual(ruleDraft(now), { value: '맥이 더 쓴 글', dirty: true, stale: false, base: now.version })
  dropRule(d.key)
  assert.deepEqual([ruleDraft(now), getDraft(d.key)], [{ value: '폰이 저장한 글', dirty: false, stale: false, base: now.version }, undefined])
  // 쓰지 않던 때는 바뀐 글이 바로 보인다
  assert.equal(ruleDraft({ ...now, text: '또' }).value, '또')
  clearDraft(d.key)
})

test('주입될 내용: 맥과 같은 글이고, 폴더 경로 대신 프로젝트 이름만 보낸다', () => {
  const dir = project()
  writeFileSync(GLOBAL_RULES, '글로벌 하나')
  assert.ok(saveRules('project', dir, '프로젝트 하나', getRules(dir).projectVersion).ok)
  const t = phoneRulesPreview(dir, '논문')
  assert.equal(t, getRules(dir).combined.replace(dir, '논문'))
  assert.ok(!t.includes(dir) && t.includes('프로젝트 하나'))
  assert.doesNotMatch(phoneRulesPreview(null, ''), /프로젝트/)
})

test('기본 프롬프트: 고친 칸만 얹고, 같은 칸이 그사이 바뀌었으면 저장하지 않고 지금 글을 준다', async () => {
  let now: DefaultPromptSettings = { text: '공통', agents: { claude: 'C' }, applyToOrchestrator: true }
  const call = makeCall({ chatList: () => [], defaultPrompt: () => now, setDefaultPrompt: (v: unknown) => { const r = parseDefaultPrompt(v, now); if (r.ok) now = r.value; return r } } as unknown as RemoteBackend)
  const base = { text: '공통', agents: { claude: 'C' } }
  // 폰이 읽은 뒤 맥이 Codex 칸을 채웠다: 폰은 공통만 고쳤으므로 둘 다 남는다
  now = { ...now, agents: { claude: 'C', codex: '맥' } }
  assert.deepEqual(await call('ui.setDefaultPrompt', [{ text: '폰', agents: { claude: 'C' } }, base]), { ok: true, text: '폰', agents: { claude: 'C', codex: '맥' }, applyToOrchestrator: true, max: 8000 })
  // 같은 칸
  const r = (await call('ui.setDefaultPrompt', [{ text: '폰 2', agents: { claude: 'C' } }, base])) as { ok: boolean; text: string }
  assert.deepEqual([r.ok, r.text, now.text], [false, '폰', '폰'])
  // 비우기와, 우연히 같은 글
  await call('ui.setDefaultPrompt', [{ text: '폰', agents: {} }, { text: '공통', agents: { claude: 'C' } }])
  assert.deepEqual([now.text, now.agents], ['폰', { codex: '맥' }])
  // 스위치만 바꾸면 글은 그대로다
  await call('ui.setDefaultPrompt', [{ applyToOrchestrator: false }])
  assert.deepEqual(now, { text: '폰', agents: { codex: '맥' }, applyToOrchestrator: false })
  for (const a of [[], [{}, null], [{}, { path: 'x' }], [{ text: 1 }, base], [{}, {}, 1]]) await assert.rejects(async () => call('ui.setDefaultPrompt', a))
  assert.equal(now.text, '폰')
})

test('폰 규칙 화면은 맥 규칙 화면의 문구를 모두 같은 원본으로 쓰고, 항목 순서도 같다', () => {
  const client = src('main/remote/rules-client.ts')
  const mac = ['RulesSection.tsx', 'DefaultPromptSection.tsx'].map((f) => src('renderer/src/components/settings/' + f)).join('')
  const keys = new Set([...mac.matchAll(/\btr\('(\w+)'/g)].map((m) => m[1]))
  assert.ok(keys.size > 25)
  keys.delete('changeFolder') // 폰은 폴더 대신 등록된 프로젝트를 고른다
  assert.deepEqual([...keys].filter((k) => !client.includes(`T('ui.${k}'`)), [])
  const at = ['ui.absoluteRules', 'ui.rulesInEveryMessage', 'ui.defaultPrompt'].map((k) => client.indexOf(`section(T('${k}')`))
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], String(at))
})
