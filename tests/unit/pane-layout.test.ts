import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dropIn, firstLayout, fitLayout, GAP, layoutRects, MIN_PANE_W, paneKeys, parseLayout, putPane, removePanes, reviveLayout, roomy, saveLayout, savedPanes, showIn, splitPane, STRIP, zoneAt, zoneRect, type PaneNode, type SavedPane } from '../../src/renderer/src/lib/paneLayout'
import { draftOf, dropDrafts, hasDraft, setDraft } from '../../src/renderer/src/lib/drafts'
import { answeredUnseen } from '../../src/renderer/src/lib/unread'
import type { ChatInfo } from '../../src/shared/types'

const box = { x: 0, y: 0, w: 1201, h: 800 }
const row = (...items: PaneNode[]): PaneNode => ({ dir: 'row', items })
const col = (...items: PaneNode[]): PaneNode => ({ dir: 'col', items })

test('목록에서 고르면 칸이 늘지 않고 보고 있는 칸의 내용만 바뀐다', () => {
  let n: PaneNode | null = null
  for (const k of ['a', 'b', 'c', 'd', 'e']) n = showIn(n, k, paneKeys(n)[0] ?? null)
  assert.equal(n, 'e')
  assert.deepEqual(showIn(row('a', 'b'), 'c', 'b'), row('a', 'c'))
  const two = row('a', 'b')
  assert.equal(showIn(two, 'a', 'b'), two, '이미 보이면 배치는 그대로 (초점만 옮긴다)')
  assert.deepEqual(showIn('a', 'b', null), row('a', 'b'), '모두 접혀 있으면 옆 빈자리에 연다')
})

test('나누기: 네 방향, 같은 방향은 한 묶음으로, 이미 있는 칸은 옮겨 온다', () => {
  assert.deepEqual(splitPane('a', 'a', 'left', 'b'), row('b', 'a'))
  assert.deepEqual(splitPane('a', 'a', 'bottom', 'b'), col('a', 'b'))
  assert.deepEqual(splitPane(row('a', 'b'), 'a', 'right', 'c'), row('a', 'c', 'b'))
  assert.deepEqual(splitPane(row('a', 'b'), 'b', 'top', 'c'), row('a', col('c', 'b')))
  assert.deepEqual(splitPane(row('a', 'b'), 'b', 'top', 'a'), col('a', 'b'))
  assert.deepEqual(putPane(row('a', col('b', 'c')), 'c', 'a'), row('c', col('b', 'a')), '보이는 칸끼리는 자리를 바꾼다')
})

test('닫기: 빈 묶음은 벗겨지고 남은 칸이 자리를 채운다', () => {
  assert.deepEqual(removePanes(row('a', col('b', 'c')), ['b']), row('a', 'c'))
  assert.equal(removePanes(row('a', 'b'), ['a']), 'b')
  assert.equal(removePanes('a', ['a']), null)
  const n = row('a', 'b')
  assert.equal(removePanes(n, ['x']), n)
})

test('칸 자리: 서로 겹치지 않고 영역을 채우며, 접은 칸은 줄만큼만 쓴다', () => {
  const r = layoutRects(row('a', col('b', 'c')), box)
  assert.deepEqual(r.get('a'), { x: 0, y: 0, w: 600, h: 800 })
  assert.deepEqual(r.get('b'), { x: 601, y: 0, w: 600, h: 399.5 })
  assert.equal(r.get('c')!.y, 399.5 + GAP)
  const f = layoutRects(row('a', 'b'), box, ['a'])
  assert.equal(f.get('a')!.w, STRIP)
  assert.equal(f.get('b')!.w, box.w - STRIP - GAP)
  assert.equal(layoutRects('a', box, ['a']).get('a')!.w, STRIP)
})

test('끌어 놓기: 자리가 있으면 나누고 없으면 그 칸을 바꾼다', () => {
  assert.deepEqual(dropIn('a', 'b', 'a', 'right', box, []), { layout: row('a', 'b'), zone: 'right' })
  assert.deepEqual(dropIn('a', 'b', 'a', 'center', box, []), { layout: 'b', zone: 'center' })
  const narrow = { ...box, w: MIN_PANE_W * 2 } // 사이 선 때문에 1px 모자란다
  assert.deepEqual(dropIn('a', 'b', 'a', 'right', narrow, []), { layout: 'b', zone: 'center' })
  assert.deepEqual(dropIn('a', 'b', 'a', 'bottom', narrow, []), { layout: col('a', 'b'), zone: 'bottom' })
  assert.deepEqual(dropIn(null, 'b', null, 'left', box, []), { layout: 'b', zone: 'center' })
  assert.deepEqual(dropIn('a', 'a', 'a', 'left', box, []), { layout: 'a', zone: 'center' }, '자기 자신에게 놓으면 그대로')
  for (let i = 0, n: PaneNode = 'k'; i < 12; i++) {
    n = dropIn(n, `k${i}`, paneKeys(n)[0], (['left', 'bottom', 'right', 'top'] as const)[i % 4], box, []).layout
    assert.ok(roomy(n, box), '아무리 놓아도 최소 크기를 지킨다')
  }
})

test('놓을 자리: 가장자리 4분의 1과 가운데', () => {
  const r = { x: 100, y: 0, w: 400, h: 400 }
  assert.deepEqual([zoneAt(r, 120, 200), zoneAt(r, 480, 200), zoneAt(r, 300, 10), zoneAt(r, 300, 390), zoneAt(r, 300, 200)], ['left', 'right', 'top', 'bottom', 'center'])
  assert.deepEqual(zoneRect(r, 'right'), { x: 300, y: 0, w: 200, h: 400 })
  assert.equal(zoneRect(r, 'center'), r)
})

test('좁아지면 오래전에 본 칸부터 잠시 감추고, 넓어지면 돌아온다', () => {
  const n = row('a', 'b', 'c')
  assert.equal(fitLayout(n, { ...box, w: 1300 }, [], ['a', 'b', 'c']), n)
  assert.deepEqual(fitLayout(n, { ...box, w: 900 }, [], ['b', 'c', 'a']), row('a', 'c'))
  assert.equal(fitLayout(n, { ...box, w: 500 }, [], ['b', 'c', 'a']), 'a')
  assert.equal(fitLayout('a', { ...box, w: 100 }, [], []), 'a', '마지막 칸은 남긴다')
  assert.deepEqual(fitLayout(n, { ...box, w: 900 }, ['b'], ['b', 'c', 'a']), n, '접은 칸은 자리를 거의 쓰지 않는다')
})

test('배치 저장과 되살리기: 앱을 다시 켜 열쇠가 바뀌어도 돌아온다', () => {
  const refs: Record<string, SavedPane> = { a: { kind: 'orchestrator', id: 'A' }, b: { kind: 'chat', id: 'B', folded: true }, t: { kind: 'terminal', id: 't' } }
  const saved = parseLayout(JSON.stringify(saveLayout(row('a', col('b', 't'), 'new'), (k) => refs[k] ?? null, 'a')))!
  assert.deepEqual(savedPanes(saved.layout).map((p) => p.id), ['A', 'B', 't'], '아직 기록이 없는 대화는 빠진다')
  const back: Record<string, string> = { A: 'a2', B: 'b2' }
  assert.deepEqual(reviveLayout(saved, (p) => back[p.id]), { layout: row('a2', 'b2'), folded: ['b2'], focus: 'a2' }, '사라진 터미널 칸은 빠진다')
  assert.deepEqual(reviveLayout(saved, () => 'same').layout, 'same', '한 대화가 두 칸에 나오지 않는다')
  const none = parseLayout(JSON.stringify(saveLayout(null, () => null, null)))
  assert.deepEqual(none, { v: 1, layout: null }, '모두 닫아 둔 것은 저장한 적 없음과 다르다')
})

test('예전 형식이나 깨진 글은 저장한 적 없음으로 읽고, 최근 대화 둘만 칸에 둔다', () => {
  for (const raw of [null, '', '{', '[]', '["a","b"]', '{"v":2,"layout":null}', '{"v":1}', '{"v":1,"layout":{"kind":"x","id":"a"}}', '{"v":1,"layout":{"dir":"row","items":[]}}']) assert.equal(parseLayout(raw), null, String(raw))
  assert.equal(savedPanes(parseLayout(JSON.stringify({ v: 1, layout: { dir: 'row', items: Array.from({ length: 40 }, (_, i) => ({ kind: 'chat', id: `c${i}` })) } }))!.layout).length <= 12, true)
  assert.deepEqual(firstLayout([1, 5, 3, 4, 2].map((at) => ({ key: `c${at}`, at }))), row('c5', 'c4'))
  assert.equal(firstLayout([{ key: 'a', at: 0 }]), 'a')
  assert.equal(firstLayout([]), null)
})

test('초안은 칸이 없어도 대화마다 남고, 대화가 끝나면 버린다', () => {
  setDraft('a', { text: '쓰던 글' })
  setDraft('b', { text: '다른 글' })
  assert.equal(draftOf('a').text, '쓰던 글')
  assert.ok(hasDraft('a'))
  setDraft('b', { text: '' })
  assert.ok(!hasDraft('b'))
  dropDrafts(['a'])
  assert.equal(draftOf('a').text, '')
})

test('새 답 표시: 보이지 않는 대화의 답이 막 끝났을 때만', () => {
  const c = (o: Partial<ChatInfo>) => ({ id: 'c', status: 'running', title: '', ...o }) as ChatInfo
  assert.ok(answeredUnseen(c({}), c({ status: 'done' }), false))
  assert.ok(answeredUnseen(c({}), c({ status: 'failed' }), false))
  assert.ok(!answeredUnseen(c({}), c({ status: 'done' }), true), '보고 있다')
  assert.ok(!answeredUnseen(c({}), c({ status: 'stopped' }), false), '사용자가 멈췄다')
  assert.ok(!answeredUnseen(c({ parentId: 'p' }), c({ parentId: 'p', status: 'done' }), false), '작업자는 지휘자가 받는다')
  assert.ok(!answeredUnseen(undefined, c({ status: 'done' }), false))
})
