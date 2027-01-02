import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, child, fill, open, page, skip } from './helpers/filled'

// 화면 캡처 가림과 shadow DOM 비밀번호 칸 (가짜 값, 로컬 시험 페이지)

type Tab = ReturnType<typeof open>['tab']
/**
 * 두 그림에서 다른 점을 센다. iframe 테두리 줄은 페이지를 열 때마다 두 가지 색 중 하나로 그려지고(값과 상관없고, 다시 찍어도 그대로다)
 * JPEG가 그 차이를 8줄 묶음으로 번지게 한다. 그래서 border(테두리가 걸친 묶음)에서만 EDGE 이하의 색 차이를 빼고, 나머지는 한 점도 달라서는 안 된다
 */
const EDGE = 8
async function differs(tab: Tab, a: string, b: string, border: [number, number] | null): Promise<number> {
  if (a === b) return 0
  const r = await tab.cdp('Runtime.evaluate', {
    expression: `(async () => {
      const px = async (d) => { const i = new Image(); i.src = 'data:image/jpeg;base64,' + d; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height) }
      const [a, b] = [await px('${a}'), await px('${b}')], [top, end] = ${JSON.stringify(border ?? [0, 0])}
      if (a.width !== b.width || a.height !== b.height) return -1
      let n = 0
      for (let i = 0; i < a.data.length; i++) { const d = Math.abs(a.data[i] - b.data[i]), y = Math.floor(i / 4 / a.width); if (d > (y >= top && y < end ? ${EDGE} : 0)) n++ }
      return n
    })()`,
    awaitPromise: true,
    returnByValue: true
  })
  assert.equal(typeof r.result.value, 'number', '그림을 풀지 못했다: ' + JSON.stringify(r))
  return r.result.value
}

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
    // iframe 위 테두리(2px)가 걸친 JPEG 묶음. 값이 보일 수 있는 칸은 여기에 들지 않아야 한다
    const edge = await s.tab.cdp('Runtime.evaluate', { expression: '(() => { const f = document.querySelector("iframe"), n = document.querySelector("[name=number]"); return f && [f.getBoundingClientRect().top, n.getBoundingClientRect().bottom, innerWidth, innerHeight] })()', returnByValue: true })
    let border: [number, number] | null = null
    if (edge.result.value) {
      const [y, field, w, h] = edge.result.value as number[]
      assert.ok(Math.max(w, h) <= 1280, '그림이 줄어들면 줄 번호가 맞지 않는다')
      border = [Math.floor(y / 8) * 8, Math.ceil((y + 2) / 8) * 8]
      const inner = await s.tab.frames!.cdp((await s.tab.frames!.list())[0], 'Runtime.evaluate', { expression: 'document.querySelector("[name=number]").getBoundingClientRect().top', returnByValue: true })
      assert.ok(field < border[0] && y + 2 + inner.result.value > border[1], '값 칸이 테두리 줄과 겹친다')
    }
    return { raw: raw.data as string, img: r.content.find((c) => c.type === 'image')!.data!, border, tab: s.tab }
  }
  for (const [button, q] of [['redraw', ''], ['modal', ''], ['redraw', `?child=http://localhost:${child.port}/filled-secret.html`]]) {
    const a = await shot('TEST_PHONE', button, q)
    const b = await shot('TEST_PHONE_B', button, q)
    assert.deepEqual(a.border, b.border)
    assert.notEqual(await differs(b.tab, a.raw, b.raw, b.border), 0, '시험이 성립하지 않음: 가리지 않은 그림도 같다')
    assert.equal(await differs(b.tab, a.img, b.img, b.border), 0, `${button} ${q}: 그림에 값이 보인다`)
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
