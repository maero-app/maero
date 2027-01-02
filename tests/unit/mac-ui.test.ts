// "다른 맥 연결" 화면을 실제 Chrome으로 확인한다: 맥 앱 화면 → 진짜 MacHub → 127.0.0.1의 가짜 상대 맥까지 끝까지 간다.
// 연결 화면, 목록 나뉨, 나란히 놓인 두 맥의 대화, 보내기, 승인, 끊김과 이어 받기, 악의적인 글, 해제, 좁은 창, 영어.
// MAC_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { ChatEvent, PermissionRequest } from '../../src/shared/types'
import { chromeBin } from './helpers/cdp-chrome'
import { chatInfo, cleanUp, FakeMac, PROJECT, until, wait } from './helpers/fake-mac'
import { openApp, type MacApp } from './helpers/mac-app'

const bin = chromeBin()
const opt = { skip: !bin && 'Chrome 없음', timeout: 30_000 }
let app: MacApp
let mac: FakeMac
let key = ''
let agree = false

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
const ROW = '[data-mac-row]'
const PANE = '[data-mac]'
const has = (sel: string, text = '') => `[...document.querySelectorAll(${q(sel)})].some((e) => (e.innerText || e.getAttribute('aria-label') || '').includes(${q(text)}))`
const click = (sel: string, text = '') =>
  app.until(`(() => { const e = [...document.querySelectorAll(${q(sel)})].find((x) => !x.disabled && ((x.innerText || '') + (x.getAttribute('aria-label') || '')).includes(${q(text)})); e?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); e?.click(); return !!e })()`)
/** 진짜 키 입력처럼 글을 넣는다 */
async function fill(sel: string, text: string) {
  await app.until(`(() => { const e = document.querySelector(${q(sel)}); e?.focus(); return document.activeElement === e && !!e })()`)
  await app.type(text)
}
const text = (sel: string): Promise<string> => app.js(`[...document.querySelectorAll(${q(sel)})].map((e) => e.innerText).join('\\n')`)

before(async () => {
  if (!bin) return
  mac = await new FakeMac({ name: '맥미니' }).start()
  mac.chats = [chatInfo('c1', { title: '논문 3장 고치기', projectId: PROJECT }), chatInfo('c2', { title: '밤새 돌리는 분석', agent: 'codex', status: 'running' })]
  mac.events.set('c1', [
    { type: 'user', text: '3장 도입부를 짧게 줄여 줘', prepended: false },
    { type: 'tool', toolId: 't1', name: 'Read', input: '{"file_path":"paper/ch3.md"}', status: 'done', output: '...' },
    { type: 'text', msgId: 'm1', key: 'k1', text: '도입부를 두 문장으로 줄였습니다.\n\n- 연구 배경은 **한 문장**으로\n- 가설은 그대로 두었습니다' },
    { type: 'notice', text: '앞 내용을 요약했습니다', mark: 'compact' }
  ] as unknown as ChatEvent[])
  app = await openApp(bin, { shots: process.env.MAC_SHOTS, confirm: async () => agree })
}, { timeout: 40_000 })
after(async () => {
  await app?.close()
  await cleanUp()
})

step('연결 화면: 링크는 보이지 않고, 붙여 넣으면 상대 맥 이름을 보인 뒤 붙는다', async () => {
  assert.equal(await app.js(`!!document.querySelector('[data-mac-group]')`), false, '붙은 맥이 없으면 목록은 전과 같다')
  assert.equal(await app.js(`!!document.querySelector('[data-this-mac]')`), false)
  await click('button', '설정')
  await click('[role=tab]', '폰 연결')
  await click('button', '연결 링크 복사')
  await app.until(`!!document.querySelector('[role=timer]')`)
  assert.equal(app.remote.copied, 1)

  await fill('input[type=password]', 'maero-mac:아무 글')
  await app.until(`!!document.querySelector('#macs [role=alert], [role=alert]')`)
  await app.js(`document.querySelector('input[type=password]').select()`)
  const link = mac.link()
  await fill('input[type=password]', link)
  await app.until(has('[role=group]', '맥미니'))
  assert.equal(mac.called.length, 0, '이름을 보여 줄 때는 아직 붙지 않는다')
  assert.equal(await app.js(`document.documentElement.outerHTML.includes(${q(link.slice(-40))})`), false, '링크는 화면 글에 없다')
  await app.js(`document.querySelector('input[type=password]').scrollIntoView({ block: 'center' })`)
  await app.shot('01-연결-화면')
  await app.js(`document.querySelector('input[type=password]').focus()`)
  await app.key('Enter')
  await app.until(has('li', '맥미니'))
  await until(async () => (await app.c.hub.views())[0]?.state === 'online')
  await app.until(`document.querySelector('input[type=password]').value === ''`)
  await app.shot('02-연결됨')
  await app.key('Escape')
})

step('목록이 이 맥과 상대 맥으로 나뉘고, 두 맥의 대화가 나란히 열린다', async () => {
  await app.until(`document.querySelectorAll('${ROW}').length === 2`)
  assert.ok(await app.js(`!!document.querySelector('[data-this-mac]')`))
  await app.until(has('[data-mac-group] h4', '논문'))
  assert.match(await text('[data-mac-group]'), /맥미니[\s\S]*논문[\s\S]*논문 3장 고치기/)
  assert.doesNotMatch(await text('[data-mac-group]'), /맥북에서 쓰는 초록/)
  key = await app.js(`[...document.querySelectorAll('${ROW}')].find((e) => e.innerText.includes('논문 3장')).dataset.macRow`)
  await app.js(`document.querySelector('[data-mac-row="${key}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 90, clientY: 400 }))`)
  await click('[role=menuitem]', '옆에')
  await app.until(has(PANE, '두 문장으로'))
  assert.equal(await app.js(`document.querySelectorAll('[data-chat-id]').length`), 2)
  assert.match(await text(PANE), /도구 1개 실행[\s\S]*앞 내용을 요약했습니다/)
  assert.match(await text('[data-pane-place]'), /맥미니/)
  assert.match(await text('[data-mac-target]'), /맥미니/)
  await app.js(`document.activeElement?.blur()`)
  await app.shot('03-목록-나뉨과-나란히')
})

step('보낸 글은 상대 맥으로만 간다. 슬래시 명령과 진행 표시도 된다', async () => {
  await fill(`${PANE} textarea`, '결론도 줄여 줘')
  await app.key('Enter')
  await until(() => mac.sent.length === 1)
  assert.equal(mac.sent[0].text, '결론도 줄여 줘')
  await app.until(has(PANE, '결론도 줄여 줘'))
  assert.equal(await app.js(`document.querySelector('${PANE} textarea').value`), '')
  assert.deepEqual(await app.js(`window.__local.filter((c) => c[0] === 'chat' && /send|enqueue|create|stop/.test(c[1]))`), [], '이 맥의 대화에는 아무것도 가지 않는다')

  await fill(`${PANE} textarea`, '/rev')
  await app.until(has(`${PANE} [role=option]`, 'review'))
  await app.key('Escape')
  await app.js(`document.querySelector('${PANE} textarea').select()`)
  await app.type('')
  await app.key('Escape')

  mac.info(chatInfo('c1', { title: '논문 3장 고치기', projectId: PROJECT, status: 'running' }))
  await app.until(has(`${PANE} button`, '중지'))
  await click(`${PANE} button`, '중지')
  await until(() => mac.called.includes('stop c1'))
  mac.info(chatInfo('c1', { title: '논문 3장 고치기', projectId: PROJECT }))
})

step('악의적인 글과 이름은 글로만 보인다', async () => {
  const bad = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>'
  mac.event('c2', { type: 'text', msgId: 'b', key: 'b', text: `${bad}\n\n[눌러 보세요](javascript:window.__pwned=3)\n\n![그림](http://evil.example/p.png)\n\n[파일](file:///etc/passwd)` } as ChatEvent)
  mac.info(chatInfo('c2', { title: `${bad}이름`, agent: 'codex' }))
  await app.until(has(ROW, '<img src=x'))
  await click(`${ROW} button`, '<img src=x')
  await app.until(has(PANE, '눌러 보세요'))
  await app.js(`[...document.querySelectorAll('${PANE} a, ${PANE} button')].filter((e) => /눌러 보세요|파일$/.test(e.innerText)).forEach((e) => e.click())`)
  await wait(150)
  assert.equal(await app.js('window.__pwned ?? null'), null)
  assert.equal(await app.js(`document.querySelectorAll('img[src*="evil.example"], ${PANE} script, a[href^="javascript"], a[href^="file"]').length`), 0)
  assert.equal(await app.js(`performance.getEntriesByType('resource').some((r) => r.name.includes('evil.example'))`), false, '바깥 그림을 받으러 가지 않는다')
  assert.match(app.js ? await app.js('location.href') : '', /^http:\/\/127\.0\.0\.1/)
  mac.info(chatInfo('c2', { title: '밤새 돌리는 분석', agent: 'codex' }))
  await app.js(`document.querySelector('[data-mac-row="${key}"] button').click()`)
  await app.until(has(PANE, '두 문장으로'))
})

step('승인: 어느 맥의 일인지 크게 보이고, 위험한 일은 확인을 그만두면 허용되지 않는다', async () => {
  const perm = { id: 'p1', chatId: 'c1', chatTitle: '논문 3장 고치기', agent: 'claude', tool: 'Bash', headline: '파일을 지우고 논문을 다시 만듭니다', summary: 'rm -rf build && make paper', detail: '' } as unknown as PermissionRequest
  mac.ask(perm)
  await app.until(has('[data-mac-perm]', '맥미니'))
  assert.match(await text('[data-mac-perm]'), /rm -rf build && make paper/)
  assert.doesNotMatch(await text('[data-mac-perm]'), /항상|모두/)
  await app.shot('04-승인')
  // 상대 맥이 위험한 승인을 켜 주지 않았다: 왜, 어디서 누르는지 보이고 허용만 막힌다
  const btn = (t: string) => `[...document.querySelectorAll('[data-mac-perm] button')].find((e) => e.innerText.includes(${q(t)})).disabled`
  assert.match(await text('[data-mac-perm] [data-grant-off=approve]'), /위험한 승인이라 여기서 허용할 수 없어요. 맥미니나 폰에서/)
  assert.deepEqual([await app.js(btn('이번만 허용')), await app.js(btn('거부'))], [true, false])
  await app.shot('4-03-막힌-승인')
  await app.size(820, 720)
  await app.until('innerWidth === 820')
  assert.ok(await app.js(`document.documentElement.scrollWidth <= innerWidth && document.querySelector('[data-mac-perm]').getBoundingClientRect().right <= innerWidth + 1`))
  await app.shot('4-04-막힌-승인-좁은-창')
  await app.size(1440, 900)
  mac.ask({ ...perm, id: 'p0' })
  await until(() => mac.perms.length === 2)
  await app.until(`document.querySelectorAll('[data-mac-perm]').length > 0`)
  await app.reload('en')
  await app.until(has('[data-grant-off=approve]', 'can’t allow it here'))
  await app.shot('4-05-막힌-승인-영어')
  await app.reload('ko')
  await click('[data-mac-perm="p0"] button', '거부')
  await until(() => mac.answered.length === 1)
  assert.deepEqual(mac.answered.splice(0), [['p0', 'deny']], '거부는 언제나 된다')
  mac.grant('approve')
  await app.until(`!document.querySelector('[data-grant-off=approve]') && ${has('[data-mac-perm]', '한 번 더 확인')}`)
  await click('[data-mac-perm] button', '이번만 허용')
  await until(() => app.c.asked.length === 1)
  await wait(100)
  assert.deepEqual(mac.answered, [], '확인을 그만두면 상대에 아무것도 가지 않는다')
  agree = true
  await click('[data-mac-perm] button', '이번만 허용')
  await until(() => mac.answered.length === 1)
  assert.deepEqual(mac.answered, [['p1', 'once']])
  await app.until(`!document.querySelector('[data-mac-perm]')`)
})

step('비밀값은 이 맥에서 받지 않고 상대 맥이나 폰으로 안내한다', async () => {
  mac.secrets = [{ id: 's1', name: 'X_PASSWORD' }]
  mac.server.broadcast('secret:request', [mac.secrets[0]])
  await app.until(has('[data-mac-group]', '폰에서'))
  assert.doesNotMatch(await app.js('document.body.innerText'), /X_PASSWORD/)
  mac.secrets = []
  mac.server.broadcast('secret:resolved', ['s1'])
  await app.until(`!(${has('[data-mac-group]', '폰에서')})`)
})

step('끊기면 까닭을 알리고 초안을 남기며, 다시 붙으면 놓친 답을 한 번만 보인다', async () => {
  await mac.stop()
  await app.until(`!!document.querySelector('${PANE} [role=status]') && ${has(PANE, '마에로')}`)
  await until(async () => !!(await app.c.hub.views())[0]?.issue)
  await fill(`${PANE} textarea`, '끊긴 동안 쓴 글')
  await app.key('Enter')
  await wait(100)
  assert.equal(await app.js(`document.querySelector('${PANE} textarea').value`), '끊긴 동안 쓴 글')
  assert.ok(await app.js(`${has(PANE, '두 문장으로')}`), '보던 내용은 남는다')
  await app.shot('05-끊김')
  mac.events.set('c1', [...mac.events.get('c1')!, { type: 'text', msgId: 'm9', key: 'k9', text: '끊긴 사이에 끝낸 답' } as ChatEvent])
  await mac.start()
  await app.until(has(PANE, '끊긴 사이에 끝낸 답'), 8000)
  assert.equal((await text(PANE)).split('끊긴 사이에 끝낸 답').length - 1, 1)
  assert.equal(mac.sent.length, 1, '끊긴 동안 누른 Enter는 나중에도 가지 않는다')
  await fill(`${PANE} textarea`, '')
  await app.key('Enter')
  await until(() => mac.sent.length === 2)
})

step('앱을 다시 켜도 상대 맥 칸이 그대로 열린다', async () => {
  await app.reload()
  await app.until(has(PANE, '끊긴 사이에 끝낸 답'))
  assert.equal(await app.js(`document.querySelectorAll('[data-chat-id]').length`), 2)
})

step('좁은 창과 영어에서도 어느 맥인지 보이고 넘치지 않는다', async () => {
  // 크기를 바꾼 뒤 배치가 끝나기를 기다린다. 정말 넘치면 끝내 참이 되지 않아 실패한다
  const fits = () => app.until(`document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('${PANE} [data-mac-target], ${PANE} textarea, [data-pane-place]')].every((e) => { const r = e.getBoundingClientRect(); return r.width > 20 && r.right <= innerWidth + 1 })`)
  await app.size(820, 720)
  await app.until(`innerWidth === 820`)
  await fits()
  await app.shot('06-좁은-창')
  await app.size(1440, 900)
  await app.reload('en')
  await app.until(has(PANE, '끊긴 사이에 끝낸 답'))
  assert.match(await text('[data-mac-target]'), /맥미니/)
  assert.doesNotMatch(await text('[data-mac-target]'), /보내/)
  await fits()
  await app.shot('07-영어')
  await app.reload('ko')
})

step('상대가 연결을 끊으면 내용을 지우고 알린다', async () => {
  await app.until(has(PANE, '끊긴 사이에 끝낸 답'))
  const d = mac.devices.list()[0]
  mac.devices.revoke(d.id)
  mac.server.disconnectDevice(d.id)
  await until(async () => (await app.c.hub.views())[0]?.issue === 'revoked')
  await app.until(`!(${has('body', '끊긴 사이에 끝낸 답')})`)
  await app.shot('08-해제됨')
  assert.deepEqual(await app.js('window.__errors'), [])
})
