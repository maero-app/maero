import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BELOW_MIN, GRAPH_MIN, GRAPH_RATIO_DEFAULT, KEY_STEP, KEY_STEP_BIG, clampGraphPx, graphMax, graphPx, keyResize, ratioFromPx, sanitizeRatio } from '../../src/renderer/src/lib/splitHeight'

test('기본 비율은 컨테이너 높이에 비례한다', () => {
  assert.equal(graphPx(GRAPH_RATIO_DEFAULT, 1000), 420)
  assert.equal(graphPx(NaN, 1000), 420)
})

test('최소 80px, 최대는 아래 영역 300px을 남긴 높이로 제한한다', () => {
  assert.equal(clampGraphPx(10, 900), GRAPH_MIN)
  assert.equal(clampGraphPx(9999, 900), 900 - BELOW_MIN)
  assert.equal(graphMax(900), 600)
  // 컨테이너가 너무 작으면 최소 높이가 우선
  assert.equal(graphMax(300), GRAPH_MIN)
})

test('창이 줄면 비율은 유지되고 px만 최대에 맞춰 줄어든다', () => {
  const r = ratioFromPx(500, 900)
  assert.equal(graphPx(r, 1200), Math.round(r * 1200))
  assert.equal(graphPx(r, 600), 300)
  assert.equal(graphPx(0.8, 600), 300)
})

test('ratioFromPx는 범위 밖 값을 먼저 맞춘다', () => {
  assert.equal(ratioFromPx(5, 1000), 0.08)
  assert.equal(ratioFromPx(5000, 1000), 0.7)
  assert.equal(ratioFromPx(100, 0), GRAPH_RATIO_DEFAULT)
})

test('저장 비율 검증', () => {
  assert.equal(sanitizeRatio(0.42), 0.42)
  assert.equal(sanitizeRatio(0.01), null)
  assert.equal(sanitizeRatio('0.4'), null)
  assert.equal(sanitizeRatio(Infinity), null)
})

test('키보드: 위/아래/Home/End, Shift는 큰 걸음, 경계에서 멈춘다', () => {
  assert.equal(keyResize('ArrowDown', 300, 900, false), 300 + KEY_STEP)
  assert.equal(keyResize('ArrowUp', 300, 900, true), 300 - KEY_STEP_BIG)
  assert.equal(keyResize('ArrowUp', 85, 900, false), GRAPH_MIN)
  assert.equal(keyResize('ArrowDown', 595, 900, false), 600)
  assert.equal(keyResize('Home', 300, 900, false), GRAPH_MIN)
  assert.equal(keyResize('End', 300, 900, false), 600)
  assert.equal(keyResize('a', 300, 900, false), null)
})
