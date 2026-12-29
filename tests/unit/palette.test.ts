// Cmd+K: 명령과 함께 프로젝트와 대화를 찾는다. 찾는 범위는 왼쪽 "프로젝트와 대화 찾기"와 같다
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { ProjectInfo } from '../../src/shared/projects'
import type { ChatLogSummary, SessionSummary } from '../../src/shared/types'
import { PALETTE_PAGE, RECENT_CHATS, searchPalette, type CommandLike, type PaletteGroup } from '../../src/renderer/src/lib/paletteSearch'
import { convRows, groupRows } from '../../src/renderer/src/lib/projectRows'

const project = (id: string, name: string, extra: object = {}) => ({ id, name, path: `/p/${id}`, pinned: false, createdAt: 1, lastUsedAt: 1, ...extra }) as unknown as ProjectInfo
const chat = (n: number, title: string, extra: object = {}) => ({ id: `c${n}`, agent: 'claude', profile: 'default', title, createdAt: n, updatedAt: 10_000 - n, count: 2, lastText: '정리했습니다', lastRole: 'assistant', resumable: true, ...extra }) as unknown as ChatLogSummary
const projects = [project('a', '논문 조사'), project('b', '홈페이지 개편'), project('c', '마에로')]
const logs = [chat(1, '첫 화면 문구', { projectId: 'b' }), chat(2, '참고 문헌 모으기', { projectId: 'a', favorite: true }), chat(3, '환율 계산', { lastText: '논문 심사비도 넣었습니다' }), chat(4, '메일 답장'), chat(5, '논문 초록 다듬기'), chat(6, '여행'), chat(7, '장보기'), chat(8, '운동')]
const rows = convRows(logs, [], {}, projects)
const commands: CommandLike[] = [
  { id: 'n-claude', group: '새로 만들기', label: '새 Claude 채팅', keywords: ['chat'] },
  { id: 'settings', group: '설정', label: '설정 열기', keywords: ['settings'] },
  { id: 'restart-ide', group: '명령', label: '마에로 재시작', keywords: ['restart'] },
  { id: 'set-zoom', group: '설정', label: '일반 › 화면 크기', keywords: ['zoom'] }
]
const find = (query: string, o: object = {}) => searchPalette({ commands, rows, projects, query, ...o })
const chats = (g: PaletteGroup<CommandLike>[]) => g.flatMap((x) => (x.kind === 'chats' ? x.items : []))
const kinds = (g: PaletteGroup<CommandLike>[]) => g.map((x) => x.kind)

test('빈 상태: 최근 대화 몇 개와 자주 쓰는 명령만 보인다', () => {
  const g = find('')
  assert.deepEqual(kinds(g), ['chats', 'commands'])
  assert.deepEqual(chats(g).map((r) => r.id), logs.slice(0, RECENT_CHATS).map((c) => c.id))
  const ids = (x: PaletteGroup<CommandLike>[]) => x.flatMap((y) => (y.kind === 'commands' ? y.items.map((i) => i.id) : []))
  assert.deepEqual(ids(g), ['n-claude', 'settings'])
  assert.deepEqual(ids(find('', { used: { 'set-zoom': 4, settings: 1, gone: 9 } })), ['set-zoom', 'settings', 'n-claude'])
  // 지금 보고 있는 대화는 최근 대화에서 뺀다
  const open = convRows([{ ...logs[0], openChatId: 'live' }, ...logs.slice(1)], [], {}, projects)
  assert.ok(!chats(searchPalette({ commands, rows: open, projects, query: '', currentId: 'live' })).some((r) => r.id === 'c1'))
  assert.deepEqual(searchPalette({ commands: [], rows: [], projects: [], query: '' }), [])
})

test('한글 이름으로 프로젝트와 대화를 찾고, 왼쪽 찾기 칸과 같은 대화가 나온다', () => {
  for (const q of ['논문', '논문 ', '논문'.normalize('NFD'), '문구', '홈페이지', '정리', 'zzz']) {
    const left = groupRows(rows, projects, q)
    const want = [...left.favorites, ...left.pinned.flatMap((g) => g.rows), ...left.recent.flatMap((g) => g.rows), ...left.general].map((r) => r.id).sort()
    assert.deepEqual(chats(find(q)).map((r) => r.id).sort(), want, q)
  }
  const g = find('논문')
  assert.deepEqual(kinds(g), ['projects', 'chats'])
  assert.deepEqual(g[0].kind === 'projects' && g[0].items.map((p) => p.name), ['논문 조사'])
  // 이름이 맞는 대화가 먼저, 그다음 마지막 글이나 프로젝트 이름으로 찾은 것
  assert.deepEqual(chats(g).map((r) => r.id), ['c5', 'c2', 'c3'])
  assert.deepEqual(find('없는말없는말'), [])
})

test('닫힌 오케스트레이션도 이름과 마지막 글로 찾아진다', () => {
  const orch = [{ id: 'o1', agent: 'claude', profile: 'default', title: '3장 표와 그림 다시 만들기', updatedAt: 1, pinned: false, lastMessage: '그래프를 고쳤습니다' }] as unknown as SessionSummary[]
  const all = convRows(logs, orch, {}, projects)
  for (const q of ['3장', '그래프를']) assert.deepEqual(chats(searchPalette({ commands, rows: all, projects, query: q })).map((r) => [r.kind, r.id]), [['orchestrator', 'o1']], q)
})

test('명령 이름이 더 잘 맞을 때만 명령이 위다. 비슷하면 프로젝트와 대화가 먼저다', () => {
  assert.equal(kinds(find('설정'))[0], 'commands')
  assert.equal(kinds(find('화면 크기'))[0], 'commands')
  assert.equal(kinds(find('restart'))[0], 'commands')
  // "마에로"에서 Enter를 눌러 재시작이 되면 안 된다
  assert.equal(kinds(find('마에로'))[0], 'projects')
})

test('대화 5,000개: 화면에는 나누어 보이고 한 번 찾는 데 50ms를 넘지 않는다', () => {
  const many = Array.from({ length: 5000 }, (_, i) => chat(i, i % 10 ? `연구 기록 ${i}` : `논문 정리 ${i}`, { projectId: ['a', 'b', undefined][i % 3], lastText: '표와 그림을 다시 만들고 참고 문헌을 정리했습니다. '.repeat(3) }))
  const t0 = performance.now()
  const big = convRows(many, [], {}, projects)
  const build = performance.now() - t0
  const took: number[] = []
  for (const q of ['ㄴ', '노', '논', '논무', '논문', '논문 정', '논문 정리 4990', '없는말']) {
    const t = performance.now()
    const g = searchPalette({ commands, rows: big, projects, query: q })
    took.push(performance.now() - t)
    assert.ok(chats(g).length <= PALETTE_PAGE)
  }
  const g = searchPalette({ commands, rows: big, projects, query: '논문 정리' }).find((x) => x.kind === 'chats')!
  assert.ok(g.kind === 'chats' && g.more === 500 - PALETTE_PAGE)
  assert.equal(chats(searchPalette({ commands, rows: big, projects, query: '논문 정리', limit: 90 })).length, 90)
  assert.deepEqual(chats(searchPalette({ commands, rows: big, projects, query: '논문 정리 4990' })).map((r) => r.id), ['c4990'])
  const median = took.sort((a, b) => a - b)[took.length >> 1]
  console.log(`대화 5,000개: 목록 만들기 ${build.toFixed(1)}ms, 찾기 중간값 ${median.toFixed(1)}ms, 가장 오래 ${took.at(-1)!.toFixed(1)}ms`)
  assert.ok(median < 50, `${median}ms`)
})

test('한글 조합 중 Enter로 열리지 않는다: cmdk가 조합 중인 키를 무시하고, 우리 화면은 Enter를 따로 받지 않는다', () => {
  const cmdk = readFileSync(join(process.cwd(), 'node_modules/cmdk/dist/index.mjs'), 'utf8')
  assert.match(cmdk, /isComposing\|\|\w+\.keyCode===229;if\(!\(\w+\.defaultPrevented\|\|\w+\)\)switch\(\w+\.key\)/)
  const ui = readFileSync(join(process.cwd(), 'src/renderer/src/components/CommandPalette.tsx'), 'utf8')
  assert.doesNotMatch(ui, /onKeyDown|'Enter'/)
})
