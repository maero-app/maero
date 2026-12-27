import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ASSETS } from '../../src/main/remote/mobile-ui'

const css = () => String(ASSETS['/app.css'].body)
const rule = (sel: string) => {
  const c = css()
  const i = c.indexOf(sel + '{')
  assert.ok(i >= 0, sel)
  return c.slice(i, c.indexOf('}', i))
}

test('바텀 시트: 넘치면 시트 본문이 스크롤되고 높이는 보이는 화면(--vh)에 맞춘다', () => {
  const s = rule('.sheet')
  assert.match(s, /overflow-y:auto/)
  assert.match(s, /overscroll-behavior:contain/)
  assert.match(s, /max-height:min\(92dvh,calc\(var\(--vh/)
  assert.match(rule('#newsheet,#rulesheet,#perms,#snipsheet,#setsheet,#qsheet,#msheet,#confirmsheet'), /height:var\(--vh/)
})

test('긴 글 입력란(세션 규칙·프롬프트): 높이를 정하고 안에서 스크롤된다', () => {
  const t = rule('#rulesheet textarea,.sheet textarea')
  assert.match(t, /height:clamp\(/)
  assert.match(t, /overflow-y:auto/)
  assert.match(t, /touch-action:pan-y/)
  assert.ok(!/min-height:\d+dvh/.test(rule('.snp-f textarea')), '고정 최소 높이가 키보드 위 공간을 넘지 않게 한다')
})

test('프롬프트 목록은 시트 안에서 따로 스크롤된다', () => {
  const l = rule('.snp-list')
  assert.match(l, /overflow:auto/)
  assert.match(l, /min-height:0/)
  assert.match(l, /flex:1 1 auto/)
})

test('키보드가 올라오면 시트 안 포커스 입력란을 보이게 스크롤한다', () => {
  const app = String(ASSETS['/app.js'].body)
  assert.match(app, /function keepFocusVisible\(\)/)
  assert.match(app, /closest\('\.sheet'\)/)
  // 시트·목록에 touchmove preventDefault가 없다 (사진 뷰어 밖에서 스크롤을 막지 않는다)
  for (const k of ['/app.js', '/snippets.js']) assert.ok(!/touchmove[^\n]*preventDefault/.test(String(ASSETS[k].body)), k)
})
