// 일 맡기기 화면을 실제 Chrome으로 확인한다: 맥 앱 화면 → 진짜 MacHub·WorkOut → 127.0.0.1의 가짜 상대 맥(진짜 WorkIn)까지 끝까지 간다.
// 양쪽 스위치와 확인 글, 그래프·탭, 상대 맥 칸, 멈춤, 받는 맥의 표시, 옛 판, 좁은 창, 영어. MAC_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { macWorkText } from '../../src/shared/message-source'
import { chromeBin } from './helpers/cdp-chrome'
import { chatInfo, cleanUp, FakeMac, PROJECT, until, wait } from './helpers/fake-mac'
import { CHAT, openPhone } from './helpers/phone-line'
import { openApp, type MacApp } from './helpers/mac-app'

const bin = chromeBin()
const opt = { skip: !bin && 'Chrome 없음', timeout: 40_000 }
let app: MacApp
let mac: FakeMac
let failed = false
/** 앞 단계의 화면에서 이어 가므로, 한 단계가 실패하면 나머지는 돌리지 않고 실패로 둔다 */
const step = (name: string, f: () => Promise<void>) =>
  test(name, opt, async () => {
    assert.ok(!failed, '앞 단계가 실패했다')
    failed = true
    await f()
    failed = false
  })
const q = (s: string) => JSON.stringify(s)
const has = (sel: string, text = '') => `[...document.querySelectorAll(${q(sel)})].some((e) => ((e.innerText || '') + (e.getAttribute('aria-label') || '')).includes(${q(text)}))`
const click = (sel: string, text = '') =>
  app.until(`(() => { const e = [...document.querySelectorAll(${q(sel)})].find((x) => !x.disabled && ((x.innerText || '') + (x.getAttribute('aria-label') || '')).includes(${q(text)})); e?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); e?.click(); return !!e })()`)
const text = (sel: string): Promise<string> => app.js(`[...document.querySelectorAll(${q(sel)})].map((e) => e.innerText).join('\\n')`)
/** 옆으로 넘쳐 잘리는 것이 없다 */
const fits = () => app.js('document.documentElement.scrollWidth <= innerWidth')
const settings = async () => {
  await click('button', '설정')
  await click('[role=tab]', '폰 연결')
}
const far = '[data-far-work]'

before(async () => {
  if (!bin) return
  mac = await new FakeMac({ name: '맥미니' }).start()
  mac.chats = [chatInfo('c1', { title: '논문 3장 고치기', projectId: PROJECT })]
  app = await openApp(bin, { shots: process.env.MAC_SHOTS, work: true, chats: [{ id: 'given', thread: 'given-t', agent: 'claude', profile: 'default', cwd: '/Users/me/work', title: '그림 다시 그리기', named: true, role: 'chat', status: 'running', from: '연구실 맥', commandLine: 'claude', rulesInjected: '' }] })
  assert.ok((await app.c.hub.connect(mac.link())).ok)
  await app.until(`!!document.querySelector('[data-mac-group]')`)
}, { timeout: 60_000 })
after(async () => {
  await app?.close()
  await cleanUp()
})

step('받는 맥: 일 받기는 기본으로 꺼져 있고, 무엇이 가능해지는지 보인 뒤 켠다', async () => {
  app.remote.devices = [{ id: 'dev1', kind: 'mac', name: '연구실 맥', createdAt: Date.now(), lastSeenAt: Date.now(), lastIp: '100.64.0.2', connected: true }]
  await app.setRemote({ devices: 1, macs: 1, paired: 1 })
  await settings()
  const sw = `[...document.querySelectorAll('[data-mac-grants] label')].find((e) => e.innerText.includes('일 받기')).querySelector('[role=switch]')`
  await app.until(`!!${sw}`)
  assert.equal(await app.js(`${sw}.getAttribute('aria-checked')`), 'false')
  await app.js(`${sw}.click()`)
  await app.until(has('[role=group],[role=alertdialog],[role=dialog]', '일 받기를 켤까요?'))
  for (const w of ['새 대화를 열어', '승인 카드는 사용자에게만', '“권한 무시”여도 맡은 일은 “자동”', '끄면 도는 일도 멈춰요']) assert.ok((await text('body')).includes(w), w)
  await app.shot('3-01-받는-맥-일-받기-확인')
  await click('button', '취소')
  assert.deepEqual(app.remote.grants, [])
  await app.js(`${sw}.click()`)
  await click('[data-inline-confirm]')
  await until(() => app.remote.grants.length === 1)
  assert.equal(await app.js(`${sw}.getAttribute('aria-checked')`), 'false', '본인 확인이 안 되면 꺼진 채다')
  app.remote.present = true
  await app.js(`${sw}.click()`)
  await click('[data-inline-confirm]')
  await app.until(`${sw}.getAttribute('aria-checked') === 'true'`)
  // 도는 맡은 일이 있으면 끌 때 알린다
  await app.js(`${sw}.click()`)
  await app.until(has('body', '지금 도는 일도 멈춰요'))
  await click('[data-inline-confirm]')
  await app.until(`${sw}.getAttribute('aria-checked') === 'false'`)
})

step('받는 맥: 위험한 승인도 기본으로 꺼져 있고, 무엇이 가능해지는지 보인 뒤 본인 확인을 거쳐 켠다. 끄기는 바로 된다', async () => {
  const sw = `[...document.querySelectorAll('[data-mac-grants] label')].find((e) => /위험한 승인|Risky/.test(e.innerText)).querySelector('[role=switch]')`
  const on = () => app.js(`${sw}.getAttribute('aria-checked')`)
  assert.equal(await on(), 'false')
  await app.js(`document.querySelector('[data-mac-grants]').scrollIntoView({ block: 'center' })`)
  await app.shot('4-01-받는-맥-스위치')
  app.remote.present = false
  await app.js(`${sw}.click()`)
  await app.until(has('body', '위험한 승인을 켤까요?'))
  for (const w of ['명령 실행, 프로젝트 밖 파일, 결제나 보내기', '“권한 무시”면 승인 없이', 'Touch ID나 맥 암호']) assert.ok((await text('body')).includes(w), w)
  await app.shot('4-02-켜기-확인')
  const n = app.remote.grants.length
  await click('[data-inline-confirm]')
  await until(() => app.remote.grants.length === n + 1)
  assert.equal(await on(), 'false', '본인 확인이 안 되면 꺼진 채다')
  app.remote.present = true
  await app.js(`${sw}.click()`)
  await click('[data-inline-confirm]')
  await app.until(`${sw}.getAttribute('aria-checked') === 'true'`)
  await app.js(`${sw}.click()`)
  await app.until(`${sw}.getAttribute('aria-checked') === 'false'`)
  assert.deepEqual(app.remote.grants.at(-1), ['dev1', 'approve', false])
})

step('보내는 맥: 맡겨도 되는지 따로 켜고, 상대가 꺼 두었으면 켜는 곳을 알린다', async () => {
  const sw = `document.querySelector('[data-mac-work] [role=switch]')`
  await app.until(`!!${sw}`)
  assert.equal(await app.js(`${sw}.getAttribute('aria-checked')`), 'false')
  await app.js(`${sw}.click()`)
  await app.until(has('body', '맥미니에 일을 맡겨도 될까요?'))
  assert.equal(app.sender!.out.names().length, 0)
  await click('[data-inline-confirm]')
  await app.until(`${sw}.getAttribute('aria-checked') === 'true'`)
  await app.until(has('[data-grant-off=work]', '맥미니의 설정에서 켜세요'))
  await app.js(`document.querySelector('[data-mac-work]').scrollIntoView({ block: 'center' })`)
  await app.shot('3-02-보내는-맥-켜기')
  mac.grant('work')
  await app.until(`!document.querySelector('[data-grant-off=work]')`)
  assert.match(await text('[data-mac-work]'), /새로 여는 오케스트레이션부터/)
  await until(() => app.sender!.out.names().length === 1)
  await app.key('Escape')
})

step('그래프와 탭에 맥 이름이 붙은 작업자로 보이고, 누르면 상대 맥 칸이 열린다', async () => {
  await click('[data-row] button, aside button', '논문 총괄')
  await app.until(`!!document.querySelector('.react-flow')`)
  const s = app.sender!
  // 탭은 상대의 답보다 먼저 뜬다. 답이 늦을 때 누른 것도 잃지 않고, 답이 오면 열린다
  let answer = () => {}
  mac.hold = new Promise<void>((r) => (answer = r))
  const sent = s.spawn('3장의 표를 다시 계산해 줘')
  await app.until(has(far, '표 계산'))
  await app.until(has('[data-node-mac]', '맥미니'))
  await app.shot('3-03-그래프와-탭')
  await click(`${far} button`, '표 계산')
  await app.until(has('[data-sonner-toast]', '일을 받았는지 확인하고 있어요'))
  assert.equal(await app.js(has('[data-mac]', '3장의 표를')), false)
  mac.hold = null
  answer()
  await sent
  await app.until(has('[data-mac]', '3장의 표를 다시 계산해 줘'))
  assert.ok(await app.js(has('[data-from-mac]', '다른 맥의 AI가 보낸 지시')))
  assert.ok(!(await text('[data-mac]')).includes('사용자가 직접 쓴 글이 아니다'), '출처 머리말은 모델만 읽는다')
  assert.match(await text('[data-mac]'), /맥북에서 맡긴 일/)
  await wait(100)
  await app.shot('3-04-상대-맥-칸')
})

step('끝나면 전달 표시가 붙고, 닫을 수 있다. 도는 일은 물어보고 멈춘다', async () => {
  const s = app.sender!
  await click('[data-row] button, aside button', '논문 총괄')
  mac.finish('w1', 'done', '표 3개를 다시 계산했습니다. 평균 3.4')
  await until(() => s.told.length === 1)
  await app.until(`!!document.querySelector('.react-flow [aria-label*="전달"]')`)
  await click(`${far} button`, '맡긴 일 닫기')
  await app.until(`!document.querySelector('${far}')`)
  await s.spawn('그림을 다시 그려 줘')
  await click(`${far} button`, '맡긴 일 멈추기')
  await app.until(has('[role=dialog]', '맥미니에서 도는 일을 멈춰요'))
  assert.ok(!mac.called.some((x) => x.startsWith('work-stop')))
  await app.shot('3-05-멈추기')
  await click('[role=dialog] button', '중지')
  await until(() => mac.called.includes('work-stop w2'))
  await until(() => s.told.length === 2)
})

step('끊긴 동안에는 확인 중으로 두고, 다시 붙으면 이어진다', async () => {
  const s = app.sender!
  mac.cutAfter = 'work.start'
  await s.spawn('끊긴 사이에 맡긴 일')
  await until(() => s.views.some((v) => v.state === 'running'))
  await mac.stop()
  await until(async () => (await app.c.hub.views())[0].state !== 'online')
  const id = s.views.find((v) => v.state === 'running')!.id
  await click(`[data-far-work="${id}"] button`, '맡긴 일 멈추기')
  await click('[role=dialog] button', '중지')
  await app.until(has('[data-sonner-toast]', '끊겨 멈추지 못했'))
  mac.finish('w3', 'done', '끊긴 동안 끝남')
  await mac.start()
  await until(() => s.told.length === 3)
})

step('받는 맥의 목록과 머리에 어디서 맡긴 일인지 보인다', async () => {
  await app.until(has('[data-work-from]', '연구실 맥에서 맡긴 일'))
  await app.js(`window.__on['chat.onEvent']?.('given', ${JSON.stringify({ type: 'user', text: macWorkText('연구실 맥', '그림 2를 다시 그려 줘'), prepended: false, source: 'mac-work' })})`)
  await click('[data-row] button', '그림 다시 그리기')
  await app.until(has('[data-chat-id=given]', '연구실 맥에서 맡긴 일'))
  await app.shot('3-06-받는-맥의-목록')
})

step('좁은 창과 영어에서도 깨지지 않는다', async () => {
  await click('[data-row] button, aside button', '논문 총괄')
  await app.sender!.spawn('아주 긴 제목의 일')
  await app.size(860, 640)
  await wait(300)
  assert.ok(await fits())
  assert.ok(await app.js(`[...document.querySelectorAll('${far}')].every((e) => e.getBoundingClientRect().width <= 241)`))
  await app.shot('3-07-좁은-창')
  await app.size(1440, 900)
  await app.reload('en')
  await app.until(has('[data-work-from]', 'Work from 연구실 맥'))
  await click('[data-row] button, aside button', '논문 총괄')
  await app.until(has(`${far} button`, 'Stop work on 맥미니'))
  await click('button', 'Settings')
  await click('[role=tab]', 'Phone')
  await app.until(has('[data-mac-work]', 'Let this Mac’s AI hand off work'))
  assert.ok(await fits())
  await app.js(`document.querySelector('details').open = true`)
  await app.until(has('details', 'hand off work'))
  assert.ok(await fits())
  await app.js(`document.querySelector('[data-mac-work]').scrollIntoView({ block: 'center' })`)
  await app.shot('3-08-영어')
  assert.deepEqual(await app.js('window.__errors'), [])
})

test('폰: 받는 맥의 목록·머리·말풍선에 어디서 맡긴 일인지 보이고 넘치지 않는다', opt, async () => {
  const from = '연구실에서 쓰는 이름이 아주 긴 맥북 프로 십육 인치'
  const c = { id: CHAT, thread: CHAT, title: '그림 다시 그리기 대화 하나', role: 'chat', agent: 'claude', profile: 'default', status: 'running', cwd: '/x', from }
  const p = await openPhone(ASSETS, { delay: 2, stall: 0, stallMs: 0 }, (m) => {
    if (m === 'chat.list') return [c]
    if (m === 'chats.list') return [{ id: CHAT, title: c.title, named: true, agent: 'claude', profile: 'default', status: 'running', openChatId: CHAT, count: 2, createdAt: 1, updatedAt: Date.now(), lastText: '표를 고쳤어요', lastRole: 'assistant', resumable: true, from }]
    if (m === 'chat.page') return { events: [{ type: 'user', text: macWorkText('연구실 맥', '그림 2를 다시 그려 줘'), prepended: false, source: 'mac-work' }, { type: 'text', key: 'k', msgId: 'm', text: '본문입니다 29' }], cursor: null }
    return undefined
  })
  try {
    await p.until(p.has('다른 맥의 AI가 보낸 지시'))
    assert.equal(await p.js(`document.querySelector('.msg.user').textContent`), '그림 2를 다시 그려 줘')
    assert.match(await p.js(`document.querySelector('#chatSub').innerText`), /맡긴 일/)
    const fit = `document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#chatSub, .row')].every((e) => e.getBoundingClientRect().right <= innerWidth + 1)`
    assert.ok(await p.js(fit))
    const shot = async (name: string) => {
      if (!process.env.MAC_SHOTS) return
      await wait(300)
      writeFileSync(join(process.env.MAC_SHOTS, `${name}.png`), Buffer.from(((await p.cdp('Page.captureScreenshot', { format: 'png' })) as { data: string }).data, 'base64'))
    }
    await shot('3-09-폰-대화')
    await p.js(`document.querySelector('#back').click()`)
    await p.until(`[...document.querySelectorAll('.row.log')].some((e) => e.offsetParent && e.innerText.includes('맡긴 일'))`)
    assert.ok(await p.js(fit))
    await shot('3-10-폰-목록')
  } finally {
    await p.close()
  }
})
