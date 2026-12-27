import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CHAT_SCALE_MAX, CHAT_SCALE_MIN, formatScale, scaleActionFor, snapScale, stepScale } from '../../src/renderer/src/lib/chatScale'

test('단계: 75%~150%, 100%에서 위아래로 한 칸씩', () => {
  assert.equal(CHAT_SCALE_MIN, 0.75)
  assert.equal(CHAT_SCALE_MAX, 1.5)
  assert.equal(stepScale(1, 1), 1.05)
  assert.equal(stepScale(1, -1), 0.95)
})

test('양 끝에서는 더 가지 않는다', () => {
  assert.equal(stepScale(1.5, 1), 1.5)
  assert.equal(stepScale(0.75, -1), 0.75)
})

test('이상한 저장 값은 가까운 단계 또는 100%로 맞춘다', () => {
  assert.equal(snapScale(1.07), 1.05)
  assert.equal(snapScale(5), 1.5)
  assert.equal(snapScale(0), 0.75)
  assert.equal(snapScale('x'), 1)
  assert.equal(snapScale(NaN), 1)
  assert.equal(formatScale(1.1), '110%')
  assert.equal(formatScale(0.9), '90%')
})

test('끝까지 키웠다 줄이면 모든 단계를 지난다', () => {
  let v = 1
  const seen = [v]
  for (let i = 0; i < 20; i++) seen.push((v = stepScale(v, 1)))
  assert.equal(v, 1.5)
  for (let i = 0; i < 20; i++) v = stepScale(v, -1)
  assert.equal(v, 0.75)
})

test('단축키는 Cmd+Option+물리 키(code)만: 앱 전체 확대(Cmd만)와 겹치지 않는다', () => {
  const k = (code: string, o: Partial<{ metaKey: boolean; altKey: boolean; ctrlKey: boolean }> = {}) => scaleActionFor({ code, metaKey: true, altKey: true, ctrlKey: false, ...o })
  assert.equal(k('Equal'), 'up')
  assert.equal(k('Minus'), 'down')
  assert.equal(k('Digit0'), 'reset')
  assert.equal(k('Equal', { altKey: false }), null) // Cmd+= 는 앱 전체 확대
  assert.equal(k('Minus', { altKey: false }), null)
  assert.equal(k('Digit0', { altKey: false }), null)
  assert.equal(k('Slash'), null) // Cmd+Option+/ 는 받아쓰기
  assert.equal(k('Equal', { ctrlKey: true }), null)
  assert.equal(k('Equal', { metaKey: false }), null)
})
