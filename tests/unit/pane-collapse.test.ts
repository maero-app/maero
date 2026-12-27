import { test } from 'node:test'
import assert from 'node:assert/strict'
import { currentPane, touchPane } from '../../src/renderer/src/lib/paneFocus'
import { closingText, closingWork, expandedKeys, fold, paneBusy, stripStatus, unfold, usableTermSize } from '../../src/renderer/src/lib/paneCollapse'
import { setLanguage } from '../../src/renderer/src/lib/i18n'
import { foregroundGroup } from '../../src/main/pty-foreground'
import type { BackgroundCommandInfo, ChatInfo, SubagentInfo } from '../../src/shared/types'

// setLanguage가 문서 언어를 적는다: 시험에는 화면이 없다
;(globalThis as Record<string, unknown>).document ??= { documentElement: {} }

const chat = (o: Partial<ChatInfo> = {}) => ({ id: 'c', status: 'done', title: '대화', ...o }) as ChatInfo
const worker = (o: Partial<ChatInfo> = {}) => chat({ id: 'w', parentId: 'c', status: 'running', ...o })
const sub = (o: Partial<SubagentInfo> = {}) => ({ id: 's', ownerId: 'c', status: 'running', startedAt: 1, lastActivity: '', title: '', ...o }) as SubagentInfo
const cmd = (o: Partial<BackgroundCommandInfo> = {}): BackgroundCommandInfo => ({ id: 'b', taskId: 't', ownerId: 'c', title: '', status: 'running', startedAt: 1, ...o })
const none = { workers: [], subagents: [], commands: [] }

test('접으면 그 전에 보던 펼친 창으로 가고, 펼치면 돌아온다', () => {
  const open = ['a', 'b', 'c']
  const log = ['a', 'b', 'c'].reduce(touchPane, [] as string[])
  const at = (folded: string[]) => currentPane(log, expandedKeys(open, folded))
  assert.equal(at([]), 'c')
  assert.equal(at(['c']), 'b')
  assert.equal(at(['b', 'c']), 'a')
  assert.equal(at(['a']), 'c', '보지 않던 창을 접으면 보던 창은 그대로')
  assert.equal(at(['a', 'b', 'c']), null, '모두 접으면 보고 있는 창이 없다')
  assert.equal(at(unfold(['b', 'c'], 'c')), 'c')
})

test('접힌 목록: 중복 없이 넣고, 바뀐 것이 없으면 같은 배열', () => {
  const f = fold([], 'a')
  assert.deepEqual(f, ['a'])
  assert.equal(fold(f, 'a'), f)
  assert.equal(unfold(f, 'x'), f)
})

test('세로줄 상태: 실행 중 > 오류 > 접힌 동안 끝난 것만', () => {
  assert.equal(stripStatus('running', true, true), 'running')
  assert.equal(stripStatus('done', true, true), 'background', '답을 마쳤어도 아래에서 돌면 백그라운드 실행 중')
  assert.equal(stripStatus('done', false, true), 'done')
  assert.equal(stripStatus('done', false, false), null, '접기 전에 끝난 것은 알리지 않는다')
  assert.equal(stripStatus('failed', false, false), 'failed')
  assert.equal(stripStatus('stopped', false, true), 'stopped')
  assert.equal(stripStatus('idle', false, false), null)
})

test('실행 중 판단은 작업자와 작업자가 띄운 것까지 본다', () => {
  assert.equal(paneBusy(chat(), none), false)
  assert.equal(paneBusy(chat({ status: 'running' }), none), true)
  assert.equal(paneBusy(chat(), { ...none, workers: [worker()] }), true)
  assert.equal(paneBusy(chat(), { workers: [worker({ status: 'done' })], subagents: [sub({ ownerId: 'w' })], commands: [] }), true)
  assert.equal(paneBusy(chat(), { workers: [worker({ parentId: 'other' })], subagents: [sub({ ownerId: 'other' })], commands: [cmd({ status: 'failed' })] }), false)
})

test('닫기 확인: 도는 일이 없으면 묻지 않는다', () => {
  assert.equal(closingWork(chat(), none, 0), null)
  assert.equal(closingWork(chat({ status: 'idle' }), { workers: [worker({ status: 'done' })], subagents: [sub({ status: 'done' })], commands: [cmd({ status: 'stopped' })] }, 0), null)
})

test('닫기 확인: 응답·작업자·서브에이전트·명령·줄 세운 메시지마다 묻고 개수를 적는다', () => {
  setLanguage('ko')
  assert.ok(closingWork(chat({ status: 'running' }), none, 0)?.replying)
  assert.equal(closingWork(chat(), { ...none, subagents: [sub({ ownerId: 'c' })] }, 0)?.subagents, 1)
  const w = closingWork(chat(), { workers: [worker(), worker({ id: 'w2' })], subagents: [sub({ ownerId: 'w' })], commands: [cmd()] }, 3)!
  assert.deepEqual(w, { replying: false, workers: 2, subagents: 1, commands: 1, queued: 3 })
  assert.deepEqual(closingText(w), { title: '실행 중인 작업이 멈춥니다. 끝낼까요?', lines: ['작업자 2개', '서브에이전트 1개', '백그라운드 명령 1개', '보내려고 줄 세운 메시지 3개'] })
  const q = closingWork(chat(), none, 1)!
  assert.equal(closingText(q).title, '보내려던 메시지가 사라집니다. 끝낼까요?')
  assert.deepEqual(closingText({ ...q, queued: 0, program: 'vim' }).lines, ['터미널에서 실행 중인 프로그램: vim'])
  setLanguage('en')
  assert.deepEqual(closingText(w).lines, ['2 workers', '1 subagent', '1 background command', '3 queued messages'])
  setLanguage('ko')
})

test('터미널: 0에 가까운 크기는 알리지 않고, 앞에서 도는 프로그램만 센다', () => {
  assert.ok(usableTermSize({ cols: 80, rows: 24 }))
  for (const d of [undefined, { cols: 2, rows: 24 }, { cols: 80, rows: 1 }, { cols: NaN, rows: NaN }]) assert.ok(!usableTermSize(d))
  assert.equal(foregroundGroup('  501   733\n'), 733)
  assert.equal(foregroundGroup('  501   501\n'), null, '셸이 쉬는 중')
  for (const s of ['', '501 0', '501 -1', '?? 3']) assert.equal(foregroundGroup(s), null)
})
