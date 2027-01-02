// AI가 마에로를 조작하는 동안의 화면을 실제 Chrome으로 확인한다: 사용자만 누를 것은 좌표·Tab+Return·팔레트로도 눌리지 않고, 비밀값은 보이지 않으며, 끝나면 돌아온다.
// 메인은 가짜라 잠금 신호를 직접 보낸다 (메인의 막기는 self-guard.test.ts). MAC_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, afterEach, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { chromeBin } from './helpers/cdp-chrome'
import { cleanUp } from './helpers/fake-mac'
import { openApp, type MacApp } from './helpers/mac-app'

const bin = chromeBin()
const opt = { skip: !bin && 'Chrome 없음', timeout: 40_000 }
let app: MacApp
const q = (s: string) => JSON.stringify(s)
const el = (sel: string, text = '') => `[...document.querySelectorAll(${q(sel)})].find((x) => ((x.innerText || '') + (x.getAttribute('aria-label') || '')).includes(${q(text)}))`
const fire = (name: string, ...a: unknown[]) => app.js(`void window.__on[${q('guard.' + name)}](...${JSON.stringify(a)})`)
let locks = 6
/** 잠그고, 바로 이 잠금의 답을 기다린다 (번호를 새로 써야 앞 잠금의 답을 보고 지나가지 않는다) */
const lock = async () => {
  await fire('onLock', ++locks)
  await app.until(`window.__local.some((c) => c[0] === 'guard' && c[1] === 'ack' && c[2][0] === ${locks})`)
}
const calls = (k: string): Promise<unknown[][]> => app.js(`window.__local.filter((c) => c[0] + '.' + c[1] === ${q(k)}).map((c) => c[2])`)
/** 그 부품의 가운데를 진짜 마우스로 누른다 */
const hit = async (e: string) => {
  const [x, y] = await app.js(`(() => { const r = ${e}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`)
  await app.press(x, y)
}
const PERM = { chatId: 'local-1', chatTitle: '맥북에서 쓰는 초록', tool: 'Bash', summary: 'rm -r build' }
const SECRET = 'show-me-not-1234'

before(async () => {
  if (!bin) return
  app = await openApp(bin, {
    shots: process.env.MAC_SHOTS,
    data: {
      'permissions.modes': { default: 'auto', chats: {}, asks: { pay: true, password: false, send: true, push: true, delete: true, restart: true } },
      'chat.page': { events: [{ type: 'user', text: '초록을 다듬어 줘', prepended: false }, { type: 'user', text: '표도 고쳐 줘', prepended: false, source: 'ai-typed' }, { type: 'text', msgId: 'm', key: 'k', text: '첫 문장을 짧게 고쳤어요.' }], cursor: null, seq: 0 },
      'show.open': { info: { id: 's1', kind: 'output', title: '연결 정보', source: 'cat x', expiresAt: Date.now() + 300_000 }, token: 't', view: 'v' },
      'show.reveal': { expiresAt: Date.now() + 300_000, text: { body: SECRET, cut: false } }
    }
  })
}, { timeout: 60_000 })
after(async () => {
  await app?.close()
  await cleanUp()
})

/** 한 시험이 실패해도 잠금·확인창·카드가 남아 다음 시험을 망치지 않게 한다 */
afterEach(async (t) => {
  if (!app || (t as { passed?: boolean }).passed !== false) return
  await fire('onUnlock')
  await app.reduceMotion(false)
  await app.js(`delete window.__local.push; document.querySelector('#late')?.remove(); if (window.__raf) window.requestAnimationFrame = window.__raf; window.__on['show.onResolved']?.('s1', 'closed')`)
  for (let i = 0; i < 3 && (await app.js(`!!document.querySelector('[role=menu], [role=dialog]')`)); i++) await app.key('Escape')
})

test('승인 카드: 허용은 좌표로도 Tab+Return으로도 눌리지 않고 거부는 된다. 끝나면 사용자가 허용한다', opt, async () => {
  await app.until(`!!window.__on?.['permissions.onRequest'] && !!window.__on['guard.onLock']`)
  await app.js(`for (const id of ['p1', 'p2']) window.__on['permissions.onRequest']({ id, ...${JSON.stringify(PERM)} })`)
  await app.until(`!!${el('button', '허용')}`)
  await lock()
  assert.deepEqual(await calls('guard.ack'), [[7, true]])
  await app.shot('5-1-승인카드-잠금')
  assert.ok(await app.js(`document.querySelector('[role=region]').innerText.includes('AI가 마에로를 조작하는 중')`))
  await hit(el('button[data-guard]'))
  await app.js(`${el('button', '거부')}.focus()`)
  for (let i = 0; i < 4; i++) {
    await app.key('Tab')
    assert.ok(!(await app.js(`document.activeElement.closest('[data-guard]')`)), '허용에 초점이 가지 않는다')
  }
  await app.js(`${el('button[data-guard]')}.focus()`)
  await app.key('Enter')
  await app.key(' ')
  assert.deepEqual((await calls('permissions.respond')).filter((a) => a[1] !== 'deny'), [])
  await hit(el('button', '거부'))
  await app.until(`window.__local.some((c) => c[1] === 'respond' && c[2][1] === 'deny')`)
  // 사용자가 그때 누른 것이 막히면 까닭을 보인다
  await fire('onRefused', 'perm:respond', 'AI가 화면을 조작하는 중이라 막았어요. 잠시 뒤 다시 눌러 주세요')
  await app.until(`document.body.innerText.includes('잠시 뒤 다시 눌러 주세요')`)
  await fire('onUnlock')
  await hit(el('button[data-guard]'))
  await app.until(`window.__local.some((c) => c[1] === 'respond' && c[2][1] === 'once')`)
})

test('팔레트로 가도, 메뉴를 열어도 승인 등급과 물어볼 일은 못 바꾼다. 안전한 설정은 된다', opt, async () => {
  await lock()
  await hit('document.querySelector("[data-approval-mode]")')
  await app.until(`document.querySelectorAll('[role=menuitem][data-guard]').length === 3`)
  await app.until(`[...document.querySelectorAll('[role=menuitem][data-guard]')].every((e) => e.inert)`)
  await app.shot('5-2-등급메뉴-잠금')
  await hit(el('[role=menuitem]', '권한 무시'))
  for (const k of ['ArrowDown', 'Enter']) await app.key(k)
  assert.equal(await app.js(`!!document.querySelector('[data-mode-confirm]')`), false)
  await app.key('Escape')
  await app.until(`!document.querySelector('[role=menu]')`)
  await app.js(`${el('button', '대화 찾기')}.click()`)
  await app.until(`!!document.querySelector('[cmdk-input], [role=combobox]')`)
  await app.type('승인 모드')
  await app.until(`document.querySelectorAll('[role=option]').length > 0`)
  await app.key('Enter')
  await app.until(`!!document.querySelector('[data-setting=askRule] input')`)
  await app.until(`[...document.querySelectorAll('[data-setting=askRule] input, [data-setting=approvalMode] button')].every((e) => e.inert)`)
  await app.shot('5-3-승인설정-잠금')
  await hit(`${el('[role=radio]', '권한 무시')}`)
  await hit(`document.querySelector('[data-ask=pay]')`)
  assert.equal(await app.js(`!!document.querySelector('[data-mode-confirm]')`), false)
  assert.deepEqual([await calls('permissions.setMode'), await calls('permissions.setAsk')], [[], []])
  assert.ok(await app.js(`[...document.querySelectorAll('[role=tab]')].every((e) => !e.inert)`), '탭은 옮길 수 있다')
  await fire('onUnlock')
  assert.equal(await app.js(`document.querySelectorAll('[inert]').length`), 0)
  await hit(`document.querySelector('[data-ask=pay]')`)
  await app.until(`window.__local.some((c) => c[1] === 'setAsk')`)
  await app.key('Escape')
  await app.until(`!document.querySelector('[data-setting]')`)
})

test('잠기는 순간 포커스가 있던 부품은 Enter를 받지 못한다: 여는 키와 고르는 키가 이어 와도 확인창이 열리지 않는다', opt, async () => {
  const trigger = `document.querySelector('[data-approval-mode]')`
  const before = (await calls('permissions.setMode')).length
  await lock()
  for (let i = 0; i < 5; i++) {
    await app.js(`${trigger}.focus()`)
    // 메뉴는 ↓로 열리며 첫 항목(권한 무시)에 포커스를 준다. 그리기를 기다리지 않고 Enter를 바로 잇는다
    await Promise.all([app.key('ArrowDown'), app.key('Enter')])
    await app.until(`document.querySelectorAll('[role=menuitem][data-guard]').length === 3 || !!document.querySelector('[data-mode-confirm]')`)
    assert.equal(await app.js(`!!document.querySelector('[data-mode-confirm]')`), false)
    assert.equal(await app.js(`!!document.activeElement.closest('[data-guard]')`), false)
    await app.key('Escape')
    await app.until(`!document.querySelector('[role=menu]')`)
  }
  await fire('onUnlock')
  // 잠그기 전부터 포커스가 있던 부품: 화면을 한 번도 그리지 않아도 그 자리에서 빠진다
  await app.js(`window.__on['permissions.onRequest']({ id: 'p3', ...${JSON.stringify(PERM)} })`)
  await app.until(`!!${el('button[data-guard]', '허용')}`)
  assert.deepEqual(
    await app.js(`(() => { const b = ${el('button[data-guard]', '허용')}; b.focus(); const had = document.activeElement === b; window.__on['guard.onLock'](${++locks}); return [had, document.activeElement === b, b.inert] })()`),
    [true, false, true]
  )
  await app.key('Enter')
  assert.deepEqual((await calls('permissions.respond')).filter((a) => a[0] === 'p3'), [])
  assert.equal((await calls('permissions.setMode')).length, before)
  await hit(el('button', '거부'))
  await app.until(`window.__local.some((c) => c[1] === 'respond' && c[2][0] === 'p3' && c[2][1] === 'deny')`)
  await fire('onUnlock')
})

const card = `document.querySelector('[data-secret][role=dialog]')`
const openSecret = async () => {
  await app.js(`window.__on['show.onRequest']({ id: 's1', kind: 'output', expiresAt: Date.now() + 300000 })`)
  await app.until(`!!${card}`)
  await app.js(`${el('[data-secret] button', '보기')}.click()`)
  await app.until(`${card}.textContent.includes(${q(SECRET)})`)
}
/** 카드와 그 안의 모든 것(::before·::after까지) 가운데 아직 보이는 수 */
const seen = `[${card}, ...${card}.querySelectorAll('*')].flatMap((e) => ['', '::before', '::after'].map((p) => getComputedStyle(e, p).visibility)).filter((v) => v !== 'hidden').length`

for (const reduce of [false, true])
  test(`비밀값은 잠그는 그 순간 숨고, 숨은 화면을 그린 뒤에만 잠갔다고 답한다 (동작 줄이기 ${reduce ? '켬' : '끔'})`, opt, async () => {
    await app.reduceMotion(reduce)
    await openSecret()
    assert.ok((await app.js(seen)) > 0)
    // 잠그는 일과 재는 일을 한 번에 한다: 그리기가 한 번도 없었을 때, 그리고 답하는 바로 그때
    const id = ++locks
    const now = await app.js(`(() => {
      const log = window.__local, push = log.push
      window.__atAck = []
      log.push = function (c) { if (c[0] === 'guard' && c[1] === 'ack' && c[2][0] === ${id}) window.__atAck.push([c[2], ${seen}]); return push.call(this, c) }
      window.__on['guard.onLock'](${id})
      return ${seen}
    })()`)
    assert.equal(now, 0, '전환 없이 바로 숨는다')
    await app.until(`window.__atAck.length > 0`)
    assert.deepEqual(await app.js('window.__atAck'), [[[id, true], 0]])
    await app.js('delete window.__local.push')
    await fire('onUnlock')
    await app.js(`window.__on['show.onResolved']('s1', 'closed')`)
    await app.until(`!${card}`)
    await app.reduceMotion(false)
  })

test('비밀값이 숨지 않았거나 숨은 화면을 그리지 못하면 잠갔다고 답하지 않는다. 비밀값이 없으면 그리지 못했다고 답한다', opt, async () => {
  const acks = async (id: number) => (await calls('guard.ack')).filter((a) => a[0] === id)
  const quiet = async (why: string) => {
    const id = ++locks
    await fire('onLock', id)
    // 메인이 기다리는 1.5초가 지날 때까지 답이 없어야 한다
    await app.js('new Promise((r) => setTimeout(r, 1700))')
    assert.deepEqual(await acks(id), [], why)
    await fire('onUnlock')
  }
  await openSecret()
  await app.js(`document.head.insertAdjacentHTML('beforeend', '<style id="late">[data-ai-holding] [data-secret] pre[aria-hidden] { visibility: visible !important }</style>')`)
  await quiet('값이 아직 보인다')
  await app.js(`document.querySelector('#late').remove()`)
  // 가려진 창: 그리기가 멈춘다
  await app.js(`window.__raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0`)
  await quiet('숨은 화면을 그리지 못했다')
  await app.js(`window.__on['show.onResolved']('s1', 'closed')`)
  await app.until(`!${card}`)
  await lock()
  assert.deepEqual(await acks(locks), [[locks, false]])
  await app.js('window.requestAnimationFrame = window.__raf')
  await fire('onUnlock')
})

test('값을 보여 주는 카드는 숨기고, 풀리면 돌아온다', opt, async () => {
  await openSecret()
  await lock()
  assert.equal(await app.js(seen), 0)
  assert.ok(!(await app.js('document.body.innerText')).includes(SECRET))
  await app.shot('5-4-비밀값카드-숨김')
  const n = (await calls('show.copy')).length
  await hit(el('[data-secret] button', ''))
  assert.equal((await calls('show.copy')).length, n)
  await app.key('Escape') // 숨은 카드 뒤의 것이 눌려 메뉴가 열렸을 수 있다
  await app.until(`!document.querySelector('[role=menu]')`)
  await fire('onUnlock')
  await app.until(`document.body.innerText.includes(${q(SECRET)})`)
  await app.js(`window.__on['show.onResolved']('s1', 'closed')`)
  await app.until(`!${card}`)
})

test('AI가 써서 보낸 글: 말풍선에 표시가 있고, 잠근 동안 써 둔 글은 풀린 뒤에 보내도 AI의 글로 간다', opt, async () => {
  assert.equal(await app.js(`document.querySelectorAll('[data-from-ai]').length`), 1)
  assert.ok(await app.js(`document.querySelector('[data-from-ai]').innerText.includes('AI가 마에로를 조작해 보낸 글')`))
  await app.shot('5-5-AI가-보낸-글')
  const box = `document.querySelector('textarea[aria-label="메시지"]')`
  const sends = () => app.js(`window.__local.filter((c) => c[0] === 'chat' && /^(send|enqueue)$/.test(c[1])).map((c) => [c[2][1], c[2][4]])`)
  await lock()
  assert.equal(await app.js(`${box}.inert`), false, '글은 쓸 수 있다')
  await app.js(`${box}.focus()`)
  await app.type('AI가 쓴 글')
  await fire('onUnlock')
  await app.key('Enter')
  await app.until(`window.__local.some((c) => c[0] === 'chat' && /^(send|enqueue)$/.test(c[1]))`)
  await app.type('사용자가 쓴 글')
  await app.key('Enter')
  await app.until(`window.__local.filter((c) => c[0] === 'chat' && /^(send|enqueue)$/.test(c[1])).length === 2`)
  const [a, b] = await sends()
  assert.deepEqual([a[0], a[1], b[0], !!b[1]], ['AI가 쓴 글', true, '사용자가 쓴 글', false])
  assert.deepEqual(await app.js('window.__errors'), [])
})
