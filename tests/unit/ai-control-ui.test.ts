// AI가 마에로를 조작하는 동안의 화면을 실제 Chrome으로 확인한다: 사용자만 누를 것은 좌표·Tab+Return·팔레트로도 눌리지 않고, 비밀값은 보이지 않으며, 끝나면 돌아온다.
// 메인은 가짜라 잠금 신호를 직접 보낸다 (메인의 막기는 self-guard.test.ts). MAC_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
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
const lock = async () => {
  await fire('onLock', 7)
  await app.until(`window.__local.some((c) => c[0] === 'guard' && c[1] === 'ack' && c[2][0] === 7)`)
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

test('값을 보여 주는 카드는 숨기고, 풀리면 돌아온다', opt, async () => {
  await app.js(`window.__on['show.onRequest']({ id: 's1', kind: 'output', expiresAt: Date.now() + 300000 })`)
  const card = `document.querySelector('[data-secret][role=dialog]')`
  await app.until(`!!${card}`)
  await app.js(`${el('[data-secret] button', '보기')}.click()`)
  await app.until(`${card}.textContent.includes(${q(SECRET)})`)
  await lock()
  assert.equal(await app.js(`[${card}, ...${card}.querySelectorAll('*')].every((e) => getComputedStyle(e).visibility === 'hidden')`), true)
  assert.ok(!(await app.js('document.body.innerText')).includes(SECRET))
  await app.shot('5-4-비밀값카드-숨김')
  const n = (await calls('show.copy')).length
  await hit(el('[data-secret] button', ''))
  assert.equal((await calls('show.copy')).length, n)
  await app.key('Escape') // 숨은 카드 뒤의 것이 눌려 메뉴가 열렸을 수 있다
  await app.until(`!document.querySelector('[role=menu]')`)
  await fire('onUnlock')
  assert.ok((await app.js('document.body.innerText')).includes(SECRET))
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
