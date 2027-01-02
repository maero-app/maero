// 폰 화면을 진짜 크롬에서, 끊기고 늦는 회선 너머의 가짜 맥에 붙여 본다. 앱으로 돌아온 뒤의 복구를 화면에 보이는 것으로 확인한다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { chromeBin } from './helpers/cdp-chrome'
import { openPhone, sleep, type Assets } from './helpers/phone-line'

const skip = chromeBin() ? false : '크롬 없음'
const NEW = '나간 사이의 새 답'

test('돌아오면 끊긴 연결을 빨리 되살리고, 그동안 대화가 비거나 읽던 자리가 움직이지 않는다', { skip, timeout: 60_000 }, async () => {
  const p = await openPhone(ASSETS as Assets)
  try {
    await p.js(`document.querySelector('#msgs').scrollTop = 100`)
    await sleep(200)
    const at = await p.js(`document.querySelector('#msgs').scrollTop`)
    await p.leave()
    p.items.push({ type: 'text', key: 'new', msgId: 'new', text: NEW })
    await p.back()
    p.kill(false) // 폰은 끊긴 것을 모른다
    const ms = await p.until(p.has(NEW), 10_000)
    assert.ok(ms < 2800, `${ms}ms`) // 고치기 전에는 3초를 기다린 뒤에야 새로 붙었다
    await sleep(300)
    assert.deepEqual(await p.js('__bad'), [])
    assert.equal(await p.js(`document.querySelector('#msgs').scrollTop`), at)
    assert.equal(await p.js(`document.querySelector('#msgs').innerText.split('${NEW}').length - 1`), 1)
  } finally { await p.close() }
})

test('맥이 받은 뒤 답이 오기 전에 끊겨도 글은 한 번만 가고 입력창에 되돌아오지 않는다', { skip, timeout: 60_000 }, async () => {
  const p = await openPhone(ASSETS as Assets)
  try {
    p.set({ dropReply: true })
    await p.js(`(()=>{const i=document.querySelector('#input');i.value='한 번만';i.dispatchEvent(new Event('input'));document.querySelector('#composer').onsubmit({preventDefault(){}})})()`)
    for (let i = 0; i < 200 && !p.sent.length; i++) await sleep(20)
    p.set({ dropReply: false })
    p.kill(true)
    await p.until(`!localStorage.getItem('maero-outbox')`, 10_000)
    assert.deepEqual(p.sent, ['한 번만'])
    assert.equal(p.calls.filter(([m]) => m === 'chat.send').length, 2)
    assert.equal(await p.js(`document.querySelector('#input').value`), '')
    await p.until(p.has('한 번만'), 5000)
    await sleep(500)
    assert.equal(await p.js(`document.querySelector('#msgs').innerText.split('한 번만').length - 1`), 1)
  } finally { await p.close() }
})

test('앞서 나간 상태 요청이 답을 못 받고 있어도 새로 연 화면은 기다리지 않는다', { skip, timeout: 60_000 }, async () => {
  const p = await openPhone(ASSETS as Assets)
  try {
    // 떠나는 페이지가 낸 요청처럼, 새로고침해도 살아 있으면서 답이 오지 않는다. Chrome은 같은 주소의 다음 요청을 캐시 잠금 때문에 20초 세워 둔다
    p.set({ statusMs: 40_000 })
    await p.js(`void fetch('/api/status', { credentials: 'same-origin', keepalive: true }).catch(() => {})`)
    await sleep(200)
    p.set({ statusMs: 0 })
    const loads = await p.js('+sessionStorage.__loads')
    await p.js('location.reload()').catch(() => {})
    await p.until(`+sessionStorage.__loads > ${loads}`)
    await p.until(p.has('대화 하나'), 10_000)
  } finally { await p.close() }
})

test('새 WebSocket만 멈추면 쓰던 글을 지킨 채 한 번 새로고침해 되살아난다', { skip, timeout: 60_000 }, async () => {
  const p = await openPhone(ASSETS as Assets)
  try {
    await p.js(`(()=>{const i=document.querySelector('#input');i.value='쓰던 글';i.dispatchEvent(new Event('input'))})()`)
    const loads = await p.js('+sessionStorage.__loads')
    await p.leave()
    p.items.push({ type: 'text', key: 'new', msgId: 'new', text: NEW })
    p.set({ wsStuck: true })
    await p.back()
    p.kill(true)
    await p.until(p.has(NEW), 30_000)
    assert.equal(await p.js('+sessionStorage.__loads'), loads + 1)
    assert.equal(await p.js(`document.querySelector('#input').value`), '쓰던 글')
    await p.until(`!localStorage.getItem('maero-links')`, 5000)
    assert.deepEqual(p.links.map((l) => l.why), ['closed', 'reload'])
  } finally { await p.close() }
})
