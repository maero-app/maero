// 폰 웹앱의 프로젝트별 보기와 새로 만들기, PC 왼쪽 목록의 나누기.
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { ICONS } from '../../src/main/remote/icons'
import { convRows, groupRows } from '../../src/renderer/src/lib/projectRows'
import type { ProjectInfo } from '../../src/shared/projects'

const APP = String(ASSETS['/app.js'].body)
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const cut = (a: string, b: string): string => {
  const i = APP.indexOf(a)
  const j = APP.indexOf(b, i)
  assert.ok(i >= 0 && j > i, `잘라 낼 곳을 찾지 못함: ${a}`)
  return APP.slice(i, j)
}
const flush = (): Promise<void> => new Promise((r) => setImmediate(r))
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const LAST = { projectId: A, kind: 'orchestrator', agent: 'codex', profiles: { codex: 'work' } }
const PROJECTS = [{ id: A, name: '논문', pinned: true, missing: false }, { id: B, name: '여행', pinned: false, missing: true }]
const PROFILES = { claude: { active: 'default', items: [{ id: 'default', name: '기본 계정' }] }, codex: { active: 'default', items: [{ id: 'default', name: '기본 계정' }, { id: 'work', name: 'work' }] }, gemini: { active: 'default', items: [{ id: 'default', name: '기본 계정' }] } }

function app(over: Any = {}) {
  const calls: Any[] = [], opened: string[] = [], toasts: string[] = []
  const st: Any = { projects: PROJECTS, projLast: LAST, profiles: PROFILES, proj: '', pick: null, chats: [], logs: [], dpSkip: false, ...over }
  const node = { classList: { add() {}, remove() {} }, hidden: true, textContent: '', querySelector: () => null }
  const env: Record<string, unknown> = {
    st, ACP: { grok: { name: 'Grok', company: 'xAI' } }, $: (q: string) => (q === '#newsheet .nform' ? null : node), el: () => node, ic: () => node, LK: { locked: () => false }, BT: null, document: { activeElement: null }, setTimeout: () => 0,
    rpc: (m: string, a: Any[]) => (calls.push([m, ...(a ?? [])]), Promise.resolve({ id: 'new', projectId: a?.[0]?.projectId ?? undefined })),
    toast: (t: string) => toasts.push(t), renderList() {}, renderAgents() {}, showTab() {}, openChat: (id: string) => opened.push(id), chatsSoon() {}
  }
  const api: Any = new Function(...Object.keys(env), cut("  function closeNew() {", "  $('#newBtn').onclick = openNew\n") + '\n;return { newAgents, fillPick, acctFor, projIn, startChat, setProjects }')(...Object.values(env))
  const pick = (p: Any = {}) => (st.pick = { proj: 'general', kind: 'chat', agent: 'claude', accts: {}, touched: false, busy: false, ...p })
  return { st, api, calls, opened, toasts, pick }
}

test('폰 새로 만들기: 마지막에 쓴 프로젝트·종류·AI가 먼저 골라져 있고, 계정은 앱 전체에서 쓰는 것이다', () => {
  const p = app()
  p.pick()
  p.api.fillPick()
  assert.deepEqual([p.st.pick.proj, p.st.pick.kind, p.st.pick.agent, p.api.acctFor('codex')], [A, 'orchestrator', 'codex', 'default'])
  // 프로젝트를 걸러 보던 중이면 그 프로젝트가 먼저다. 폴더가 없어진 프로젝트는 고르지 않는다
  p.st.proj = 'general'; p.pick(); p.api.fillPick()
  assert.equal(p.st.pick.proj, 'general')
  p.st.proj = B; p.pick(); p.api.fillPick()
  assert.equal(p.st.pick.proj, 'general')
  // 직접 고른 뒤에 목록이 다시 와도 덮어쓰지 않는다
  p.st.proj = ''; p.pick({ touched: true, agent: 'gemini' }); p.api.fillPick()
  assert.deepEqual([p.st.pick.proj, p.st.pick.agent], ['general', 'gemini'])
})

test('폰 새로 만들기: 다른 회사 AI는 맥에서 켠 것만 나오고 오케스트레이션에는 고를 수 없다', () => {
  const p = app({ agents: [{ agent: 'claude' }] })
  assert.deepEqual(p.api.newAgents(), ['claude', 'codex', 'gemini'])
  p.st.agents = [{ agent: 'claude' }, { agent: 'grok' }]
  assert.deepEqual(p.api.newAgents(), ['claude', 'codex', 'gemini', 'grok'])
  p.pick({ touched: true, kind: 'orchestrator', agent: 'grok' })
  p.api.fillPick()
  assert.equal(p.st.pick.agent, 'claude')
})

test('폰 새로 만들기: 계정은 맥에서 활성인 것이고, 계정을 받기 전에는 시작하지 않는다', () => {
  const p = app()
  p.pick({ agent: 'codex' })
  assert.equal(p.api.acctFor('codex'), 'default')
  p.st.profiles = null
  p.api.startChat()
  assert.deepEqual(p.calls, [])
})

test('폰 새로 만들기: 프로젝트 id·종류·AI·계정 id만 보내고 폴더 경로는 없다', async () => {
  const p = app({ proj: 'general' })
  p.pick({ proj: A, kind: 'orchestrator', agent: 'codex' })
  p.st.profiles.codex.active = 'work'
  p.api.startChat()
  p.api.startChat() // 두 번 눌러도 한 번만
  await flush()
  assert.deepEqual(p.calls, [['chat.new', { projectId: A, kind: 'orchestrator', agent: 'codex', profile: 'work', useDefaultPrompt: true }]])
  assert.deepEqual(p.opened, ['new'])
  assert.equal(p.st.proj, '', '다른 곳을 걸러 보던 중이면 새 대화가 보이게 푼다')
  assert.ok(!APP.includes("rpc('chat.create'"))
})

test('폰 프로젝트별 보기: 목록에 없는 프로젝트의 대화는 일반에 보이고, 지울 채팅은 보이는 것만 고른다', () => {
  const p = app()
  const seen = (proj: string) => { p.st.proj = proj; return [{ projectId: A }, { projectId: undefined }, { projectId: 'gone' }].map((x) => p.api.projIn(x)) }
  assert.deepEqual(seen(''), [true, true, true])
  assert.deepEqual(seen(A), [true, false, false])
  assert.deepEqual(seen('general'), [false, true, true])
  p.st.proj = A
  p.api.setProjects({ projects: [], last: null })
  assert.equal(p.st.proj, '', '보던 프로젝트가 빠지면 모든 대화로')
  const logs = [{ id: '1', projectId: A }, { id: '2' }]
  const pickable = new Function('st', 'projIn', 'logRunning', cut('  function pickable() {', '  function syncPick() {') + ';return pickable()')
  assert.deepEqual(pickable({ logs }, (c: Any) => c.projectId === A, () => false).map((c: Any) => c.id), ['1'])
})

test('폰 화면이 쓰는 프로젝트 아이콘이 스프라이트에 있다', () => {
  for (const k of ['folder', 'folder-plus', 'folder-x', 'circle', 'check-circle', 'check', 'list', 'chat']) assert.ok(ICONS[k], k)
})

const info = (id: string, name: string, o: Partial<ProjectInfo> = {}): ProjectInfo => ({ id, name, path: `/w/${name}`, addedAt: 0, lastUsedAt: 0, missing: false, ...o })
const log = (id: string, updatedAt: number, projectId?: string, title = id): Any => ({ id, agent: 'claude', profile: 'default', projectId, title, createdAt: 0, updatedAt, count: 1, lastText: '', lastRole: 'user', resumable: true })

test('PC 목록: 고정·최근·일반으로 나누고 어떤 대화도 빠지지 않는다', () => {
  const ps = [info(A, '논문'), info(B, '여행'), info('c', '집', { pinned: true })]
  const orch: Any = { id: 'o1', title: '정리', updatedAt: 9, projectId: B, agent: 'codex', profile: 'work', lastMessage: '표 만들기', openChatId: 'live1' }
  const live: Any = { live1: { id: 'live1', role: 'orchestrator', title: '정리', cwd: '/w/여행', agent: 'codex', profile: 'work', status: 'running' }, live2: { id: 'live2', role: 'orchestrator', title: '새 오케스트레이션', cwd: '/w/논문/sub', agent: 'claude', profile: 'default', status: 'idle' }, w: { id: 'w', role: 'worker', parentId: 'live1', cwd: '/w/여행' } }
  const rows = convRows([log('1', 5, A), log('2', 7), log('3', 3, 'gone')], [orch], live, ps)
  assert.equal(rows.length, 5, '채팅 3 + 이력 1 + 기록 전인 열린 오케스트레이션 1 (작업자는 뺀다)')
  const g = groupRows(rows, ps)
  assert.deepEqual(g.pinned.map((x) => x.project.name), ['집'])
  assert.deepEqual(g.recent.map((x) => x.project.name), ['논문', '여행'], '대화한 때가 최근인 순')
  assert.deepEqual(g.general.map((r) => r.id), ['2', '3'])
  assert.equal([...g.pinned, ...g.recent].reduce((n, x) => n + x.rows.length, g.general.length), rows.length)
  assert.equal(g.recent[1].rows[0].status, 'running')
})

test('PC 찾기: 프로젝트 이름이 맞으면 대화를 모두, 아니면 맞는 대화만', () => {
  const ps = [info(A, '논문'), info(B, '여행')]
  const rows = convRows([log('1', 5, A, '참고 문헌'), log('2', 4, A, '표'), log('3', 3, B, '논문 발표 일정'), log('4', 2, undefined, '잡담')], [], {}, ps)
  const g = groupRows(rows, ps, ' 논문'.normalize('NFD'))
  assert.deepEqual(g.recent.map((x) => [x.project.name, x.rows.map((r) => r.id)]), [['논문', ['1', '2']], ['여행', ['3']]])
  assert.deepEqual(g.general, [])
})
