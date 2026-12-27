import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, child, fill, open, page, skip } from './helpers/filled'

// 화면 캡처 가림과 shadow DOM 비밀번호 칸 (가짜 값, 로컬 시험 페이지)

test('화면 캡처: 값이 달라도 그림이 같다 (칸·본문·모달), 판은 남지 않는다', { skip }, async () => {
  const shot = async (name: string, button: string, q = '') => {
    const s = open()
    const t = await s.good('navigate', { url: page(q) })
    const ref = q ? /\[(f\d+:e\d+)\] input:text "number"/.exec(t)![1] : undefined
    const at = ref ? { frame: ref.split(':')[0] } : {}
    await s.good('fill_secret', { ...(ref ? { ref } : { selector: '[name=number]' }), name })
    await s.good('click', { selector: '#' + button, ...at })
    // 누른 자리 표시(분홍 테두리)는 기다리지 않고 치운다. iframe 안을 누르면 표시도 iframe 문서에 있다
    const clear = { expression: 'document.querySelectorAll("html > div").forEach((d) => d.remove())' }
    await s.tab.cdp('Runtime.evaluate', clear)
    for (const f of await s.tab.frames!.list()) await s.tab.frames!.cdp(f, 'Runtime.evaluate', clear)
    const raw = await s.tab.cdp('Page.captureScreenshot', { format: 'jpeg', quality: 60 })
    const r = await s.run('screenshot')
    assert.ok(!r.isError, all(r))
    const left = await s.tab.cdp('Runtime.evaluate', { expression: 'document.querySelectorAll("[popover]").length', returnByValue: true })
    assert.equal(left.result.value, 0)
    return { raw: raw.data, img: r.content.find((c) => c.type === 'image')!.data }
  }
  for (const [button, q] of [['redraw', ''], ['modal', ''], ['redraw', `?child=http://localhost:${child.port}/filled-secret.html`]]) {
    const a = await shot('TEST_PHONE', button, q)
    const b = await shot('TEST_PHONE_B', button, q)
    assert.notEqual(a.raw, b.raw, '시험이 성립하지 않음: 가리지 않은 그림도 같다')
    assert.equal(a.img, b.img, `${button} ${q}: 그림에 값이 보인다`)
  }
})

test('화면 캡처: 칸이 계속 움직여 가리지 못하면 그림을 주지 않는다', { skip }, async () => {
  const s = open()
  await s.good('navigate', { url: page() })
  await s.good('fill_secret', fill)
  await s.good('click', { selector: '#spin' })
  const r = await s.run('screenshot')
  assert.equal(r.isError, true)
  assert.ok(!r.content.some((c) => c.type === 'image'))
})

test('열린 shadow DOM 안의 비밀번호 칸에 넣어도 값을 되풀이하지 않는다', { skip }, async () => {
  // #host는 겉 상자: 누른 뒤에야 안쪽 비밀번호 칸이 포커스를 받는다
  for (const selector of ['#flow', '#host']) {
    const s = open()
    await s.good('navigate', { url: page('?shadow=1') })
    const ok = await s.good('type', { selector, text: 'typed-by-user' })
    assert.match(ok, /13자, 값은 가림/)
    assert.match(ok, /길이 13/)
    assert.ok(!ok.includes('typed-by-user'))
  }
})
