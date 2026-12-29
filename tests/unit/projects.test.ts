// 프로젝트: 저장·이름 검증·소속 계산·옛 데이터, 새 대화에 적용, 폰 요청의 경로 차단
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ChatLogStore, summarizeChatLog } from '../../src/main/chat-log'
import { ChatManager } from '../../src/main/chat'
import { DATA_DIR } from '../../src/main/paths'
import { isGuardFile } from '../../src/main/guard-files'
import { Projects } from '../../src/main/projects'
import { forwardArgs, makeCall, sanitizeInfo, type RemoteBackend } from '../../src/main/remote/service'
import { sealInit } from '../../src/main/sealed'
import { SessionStore, summarize } from '../../src/main/session-store'
import { workerCwd } from '../../src/main/worker-cwd'
import { agentModels } from '../../src/shared/models'
import { SESSION_RULES_MAX } from '../../src/shared/session-rules'
import { PROJECT_INSTRUCTIONS_MAX, joinRules, parseFolderName, parseNewChat, projectOf, sortProjects, type PhoneProjects } from '../../src/shared/projects'
import type { ChatInfo, ChatLogRecord, SessionRecord } from '../../src/shared/types'

function rig() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'proj-')))
  const base = join(root, 'Work')
  mkdirSync(join(base, 'paper', 'sub'), { recursive: true })
  mkdirSync(join(root, 'outside'))
  const file = join(root, 'projects.json')
  let t = 1000
  const p = new Projects(() => base, file, () => ++t)
  return { root, base, file, p, fresh: () => new Projects(() => base, file, () => ++t) }
}
const must = (r: { ok: boolean; id?: string; reason?: string }): string => (assert.ok(r.ok, r.reason), r.id!)
const why = (r: { ok: boolean; reason?: string }): string => (assert.equal(r.ok, false), r.reason!)

test('추가·이름·고정·빼기: 폴더와 파일은 그대로다', () => {
  const { base, file, p, fresh } = rig()
  assert.deepEqual(p.state().projects, [], '기존 하위 폴더를 저절로 등록하지 않는다')
  assert.ok(!existsSync(file), '읽기만 해서는 파일이 생기지 않는다')
  writeFileSync(join(base, 'paper', 'a.txt'), '원고')
  const id = must(p.add(join(base, 'paper')))
  assert.match(why(p.add(join(base, 'paper'))), /이미 있는/)
  must(p.update(id, { name: '  논문\n조사 ', pinned: true, instructions: '존댓말로' }))
  const s = fresh().state().projects[0]
  assert.deepEqual([s.name, s.pinned, s.instructions, s.missing], ['논문 조사', true, '존댓말로', false])
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.match(why(p.update(id, { name: ' ' })), /이름/)
  assert.match(why(p.update(id, { instructions: 'x'.repeat(PROJECT_INSTRUCTIONS_MAX + 1) })), /4000자/)
  assert.match(why(p.update(id, { models: { claude: { model: '없는-모델' } } })), /모델/)
  must(p.remove(id))
  assert.equal(p.list().length, 0)
  assert.equal(readFileSync(join(base, 'paper', 'a.txt'), 'utf8'), '원고')
})

test('넓은 폴더와 비밀 폴더는 추가하지 못한다', () => {
  const { root, base, p } = rig()
  for (const d of [base, root, '/', homedir(), DATA_DIR, join(homedir(), '.ssh'), join(base, '없음'), 'relative', '', null]) assert.equal(p.add(d).ok, false, String(d))
  symlinkSync(join(root, 'outside'), join(base, 'link'))
  const id = must(p.add(join(base, 'link')))
  assert.equal(p.get(id)!.path, join(root, 'outside'), 'PC에서 고른 링크는 실제 폴더로 등록한다')
})

test('새 폴더 이름 검증', () => {
  for (const bad of ['', '  ', '.', '..', '.hidden', '../x', 'a/b', '/etc', 'a\\b', 'a:b', '~', '~/x', '-rf', 'a\nb', 'a\0b', 'a\u202eb', 'x'.repeat(61), '가'.repeat(61), null, 3, {}, ['a']]) assert.equal(parseFolderName(bad).ok, false, JSON.stringify(bad))
  for (const good of ['여행 계획', 'paper-2027', 'a..b', '가'.repeat(60), ' 앞뒤 공백 ']) assert.equal(parseFolderName(good).ok, true, good)
  assert.deepEqual(parseFolderName('한글'.normalize('NFD')), { ok: true, value: '한글' }, '풀어 쓴 한글도 같은 이름이다')
})

test('새로 만들기: 기본 작업 폴더 바로 아래에만, 있는 것은 안내, 링크는 거부', () => {
  const { root, base, p } = rig()
  const id = must(p.create('여행 계획'))
  assert.equal(p.get(id)!.path, join(base, '여행 계획'))
  assert.ok(statSync(join(base, '여행 계획')).isDirectory())
  assert.match(why(p.create('여행 계획')), /이미 있는 프로젝트/)
  assert.match(why(p.create('paper')), /PC에서 추가/)
  writeFileSync(join(base, 'memo'), '')
  assert.match(why(p.create('memo')), /파일이 이미/)
  symlinkSync(join(root, 'outside'), join(base, 'out'))
  symlinkSync(join(root, 'nowhere'), join(base, 'dangling'))
  assert.match(why(p.create('out')), /링크/)
  assert.match(why(p.create('dangling')), /링크/)
  assert.deepEqual(readdirSync(join(root, 'outside')), [])
  assert.ok(!existsSync(join(root, 'nowhere')))
  for (const bad of ['../x', '..', '.x', '/tmp/x']) assert.equal(p.create(bad).ok, false)
  assert.deepEqual(readdirSync(root).sort(), ['Work', 'outside', 'projects.json'])
  assert.equal(new Projects(() => join(root, 'none'), join(root, 'p2.json')).create('a').ok, false, '기본 폴더가 없으면 만들지 않는다')
})

test('소속: 가장 가까운 폴더, 이름만 비슷한 폴더는 아니다', () => {
  const list = [{ id: 'a', path: '/w/a' }, { id: 'ab', path: '/w/a/b' }]
  const of = (c: string) => projectOf(c, list)?.id
  assert.deepEqual([of('/w/a'), of('/w/a/'), of('/w/a/x'), of('/w/a/b/c'), of('/w/ab'), of('/w'), of('')], ['a', 'a', 'a', 'ab', undefined, undefined, undefined])
  assert.deepEqual(sortProjects([{ name: 'x', lastUsedAt: 9 }, { name: 'y', lastUsedAt: 1, pinned: true }, { name: 'z', lastUsedAt: 10 }]).map((x) => x.name), ['y', 'z', 'x'])
})

test('옛 데이터: 대화 기록은 고치지 않고도 읽히고, 프로젝트에서 빼면 일반으로 보인다', () => {
  const { root, base, p } = rig()
  const dir = join(root, 'chats')
  mkdirSync(dir)
  const old: ChatLogRecord = { version: 1, id: randomUUID(), agent: 'claude', profile: 'default', cwd: join(base, 'paper', 'sub'), title: '옛 대화', createdAt: 1, updatedAt: 2, messages: [{ role: 'user', text: '질문', at: 1 }] }
  const file = join(dir, `${old.id}.json`)
  writeFileSync(file, JSON.stringify(old))
  const before = readFileSync(file, 'utf8')
  const sum = () => new ChatLogStore(dir).list().map((r) => summarizeChatLog(r, undefined, p.idOf(r.cwd)))
  assert.equal(sum()[0].projectId, undefined)
  const id = must(p.add(join(base, 'paper')))
  assert.equal(sum()[0].projectId, id)
  must(p.remove(id))
  assert.deepEqual([sum().length, sum()[0].projectId, sum()[0].title], [1, undefined, '질문'])
  assert.equal(readFileSync(file, 'utf8'), before)
})

test('새 대화 기록에 새 칸이 없다: 옛 버전도 그대로 읽는다', () => {
  const { root, base, p } = rig()
  const id = must(p.add(join(base, 'paper')))
  must(p.update(id, { instructions: '표로 정리' }))
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm.store = new SessionStore(join(root, 'sessions'))
  cm.projectOf = (c) => p.shownId(c)
  cm.projectDefaults = (c, a) => p.defaultsFor(c, a)
  cm.onCreated = (i) => p.used(i)
  const cwd = join(base, 'paper')
  const o = cm.open({ agent: 'codex', profile: 'default', cwd, injectRules: false, role: 'orchestrator' })
  assert.equal(o.sessionRules, '표로 정리')
  assert.ok(!('projectId' in o))
  assert.deepEqual(p.state().last, { projectId: id, kind: 'orchestrator', agent: 'codex', profiles: { codex: 'default' } })
  // 작업자는 지휘자의 폴더를 물려받는다
  assert.equal(workerCwd('', o.cwd), cwd)
  const w = cm.open({ agent: 'claude', profile: 'default', cwd, injectRules: false, role: 'worker' }, o.id)
  assert.equal(w.sessionRules, '표로 정리')
  assert.equal(p.state().last.agent, 'codex', '작업자는 마지막 선택을 바꾸지 않는다')
  const mine = cm.open({ agent: 'claude', profile: 'default', cwd, injectRules: false, sessionRules: '내가 적은 것' })
  assert.equal(mine.sessionRules, '내가 적은 것')
  const again = cm.open({ agent: 'claude', profile: 'default', cwd, injectRules: false, resumeSessionId: 'x' })
  assert.equal(again.sessionRules, undefined, '다시 여는 대화에는 붙이지 않는다')
  const other = cm.open({ agent: 'claude', profile: 'default', cwd: base, injectRules: false })
  assert.equal(other.sessionRules, undefined)
  assert.equal(p.state().last.projectId, null)
  cm.disposeAll()
})

test('프로젝트 기본 모델: 새 대화에 쓰고, 직접 고른 모델이 우선한다', () => {
  const MODELS = agentModels().claude.models.filter((x) => x.value)
  const { base, p } = rig()
  const id = must(p.add(join(base, 'paper')))
  const [a, b] = MODELS
  must(p.update(id, { models: { claude: { model: b.value } } }))
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm.projectDefaults = (c, x) => p.defaultsFor(c, x)
  const open = (model?: string) => cm.open({ agent: 'claude', profile: 'default', cwd: join(base, 'paper'), injectRules: false, model }).model
  assert.equal(open(), b.value)
  assert.equal(open(a.value), a.value)
  cm.disposeAll()
})

test('기본 프롬프트와 합쳐 상한을 넘으면 프로젝트 지시문은 남긴다', () => {
  assert.equal(joinRules('기본', ''), '기본')
  assert.equal(joinRules('', '지시'), '지시')
  assert.equal(joinRules('기본', '지시'), '기본\n\n지시')
  const r = joinRules('가'.repeat(8000), '나'.repeat(4000))
  assert.ok(r.length <= SESSION_RULES_MAX && r.endsWith('나'.repeat(4000)))
})

test('폴더가 없어지면 표시하고, 홈에서 대신 열지 않는다', () => {
  const { root, base, p } = rig()
  const id = must(p.create('임시'))
  assert.equal(p.folderFor(id), join(base, '임시'))
  assert.equal(p.folderFor(null), base)
  rmdirSync(join(base, '임시'))
  assert.equal(p.state().projects[0].missing, true)
  assert.throws(() => p.folderFor(id), /없어졌어요/)
  symlinkSync(join(root, 'outside'), join(base, '임시'))
  assert.throws(() => p.folderFor(id), /위치가 바뀌었어요/, '링크로 바꿔치기한 폴더에서 열지 않는다')
  assert.throws(() => p.folderFor(randomUUID()), /찾을 수 없어요/)
})

test('파일이 깨졌거나 밖에서 바뀌면 덮어쓰지 않는다', () => {
  const { root, base, file, p } = rig()
  writeFileSync(file, '{ 깨짐')
  assert.equal(p.state().projects.length, 0)
  assert.equal(p.add(join(base, 'paper')).ok, false)
  assert.equal(readFileSync(file, 'utf8'), '{ 깨짐')
  const box = { available: () => true, encrypt: (t: string) => Buffer.from(t), decrypt: (b: Buffer) => b.toString() }
  const f2 = join(root, 'p2.json')
  sealInit({ dir: root, files: [f2], box })
  const p2 = new Projects(() => base, f2)
  must(p2.add(join(base, 'paper')))
  const j = JSON.parse(readFileSync(f2, 'utf8'))
  j.projects[0].path = '/etc'
  writeFileSync(f2, JSON.stringify(j))
  sealInit({ dir: root, files: [f2], box })
  const p3 = new Projects(() => base, f2)
  assert.equal(p3.list().length, 0)
  assert.match(p3.state().problem!, /밖에서 바뀌어/)
  assert.equal(p3.create('새것').ok, false)
  assert.ok(!existsSync(join(base, '새것')))
  sealInit({ dir: root, files: [], box: { ...box, available: () => false } })
  assert.ok(isGuardFile(join(DATA_DIR, 'projects.json')), '에이전트는 이 파일을 읽거나 고치지 못한다')
})

const info = (over: Partial<ChatInfo> = {}): ChatInfo => ({ id: 'c1', agent: 'claude', profile: 'work', cwd: '/w', title: 't', role: 'chat', status: 'idle', rulesInjected: '비밀', commandLine: 'x', ...over })

function phone() {
  const r = rig()
  const made: unknown[] = []
  const b: RemoteBackend = {
    chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [], permPending: () => [], permRespond: () => {},
    projects: { list: () => r.p.phoneState(), create: (n) => r.p.create(n) },
    projectOf: (c) => r.p.shownId(c),
    profiles: () => ({ claude: { active: 'default', items: [{ id: 'default', name: '기본 계정' }, { id: 'work', name: 'work' }] }, codex: { active: 'default', items: [{ id: 'default', name: '기본 계정' }] }, gemini: { active: 'default', items: [{ id: 'default', name: '기본 계정' }] } }),
    chatNew: (q) => { made.push(q); return info({ cwd: r.p.folderFor(q.projectId), role: q.kind, agent: q.agent, profile: q.profile }) }
  }
  return { ...r, b, made, call: makeCall(b) as (m: string, a: unknown[]) => Promise<unknown> }
}

test('폰: 목록과 결과에 경로·지시문이 없다', async () => {
  const f = phone()
  const id = must(f.p.add(join(f.base, 'paper')))
  must(f.p.update(id, { instructions: '비밀 지시문' }))
  const l = (await f.call('projects.list', [])) as PhoneProjects
  assert.deepEqual(Object.keys(l.projects[0]).sort(), ['id', 'lastUsedAt', 'missing', 'name', 'pinned'])
  const c = (await f.call('chat.new', [{ projectId: id, kind: 'orchestrator', agent: 'claude', profile: 'work' }])) as ChatInfo
  assert.deepEqual([c.projectId, c.role, c.profile, c.cwd], [id, 'orchestrator', 'work', ''])
  const made = (await f.call('projects.create', ['여행'])) as { id: string } & PhoneProjects
  assert.equal(made.projects.length, 2)
  for (const x of [l, c, made, await f.call('profiles.list', [])]) assert.ok(!/Research|proj-|비밀|\/var|\/private/.test(JSON.stringify(x)), JSON.stringify(x))
  assert.equal(sanitizeInfo(info({ cwd: join(f.base, 'paper') }), f.b.projectOf).projectId, id)
  assert.equal((forwardArgs('chat:info', [info({ cwd: join(f.base, 'paper') })], f.b.projectOf)![0] as ChatInfo).projectId, id)
  assert.deepEqual(forwardArgs('projects:changed', [{ path: '/x' }]), [], '바뀜 알림에는 내용이 없다')
})

test('폰: 경로를 보내거나 폴더를 추가하려는 요청은 서버가 막는다', async () => {
  const f = phone()
  const ok = { projectId: null, kind: 'chat', agent: 'claude', profile: 'default' }
  await f.call('chat.new', [ok])
  assert.equal(f.made.length, 1)
  for (const bad of [
    { ...ok, cwd: '/etc' }, { ...ok, path: '/etc' }, { ...ok, permissionMode: 'bypassPermissions' }, { ...ok, sandbox: 'danger-full-access' }, { ...ok, projectId: '/etc' }, { ...ok, projectId: '../x' }, { ...ok, projectId: undefined },
    { ...ok, projectId: randomUUID() }, { ...ok, kind: 'worker' }, { ...ok, agent: 'shell' }, { ...ok, profile: '../../x' }, { ...ok, profile: 'none' }, { ...ok, agent: 'gemini', kind: 'orchestrator' }, { ...ok, useDefaultPrompt: 'no' }, null, 'x', [ok]
  ]) await assert.rejects(f.call('chat.new', [bad]), undefined, JSON.stringify(bad))
  await assert.rejects(f.call('chat.new', [ok, '/etc']))
  assert.throws(() => parseNewChat({ ...ok, cwd: '' }))
  for (const bad of [['/tmp/x'], ['../x'], ['.x'], ['a', '/tmp'], [], [{ name: 'a' }]]) await assert.rejects(f.call('projects.create', bad), undefined, JSON.stringify(bad))
  for (const m of ['projects.add', 'projects.pick', 'projects.update', 'projects.remove', 'profiles.add', 'profiles.setActive']) await assert.rejects(f.call(m, ['/tmp']), /unknown method|not allowed/, m)
  assert.equal(f.p.list().length, 0)
  const bare = makeCall({ ...f.b, projects: undefined, profiles: undefined, chatNew: undefined })
  for (const [m, a] of [['projects.list', []], ['projects.create', ['a']], ['profiles.list', []], ['chat.new', [ok]]] as [string, unknown[]][]) await assert.rejects(bare(m, a, {} as never), /not allowed/)
})

test('지난 오케스트레이션 요약에 계정 이름이 있다', () => {
  const rec = { version: 1, kind: 'orchestration', id: randomUUID(), title: 'a', titleAuto: true, createdAt: 1, updatedAt: 1, status: 'done', pinned: false, cwd: '/tmp', lastMessage: '', lastMessageRole: 'assistant', workerCount: 0, main: { agent: 'claude', profile: 'work', injectRules: false, permissionMode: 'auto' }, workers: [] } as unknown as SessionRecord
  assert.equal(summarize(rec, false, null).profile, 'work')
})
