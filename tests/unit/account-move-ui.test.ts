// 계정 바꾸기가 뒤에서 도는 명령 때문에 미뤄질 때의 안내와 "명령을 멈추고 지금 바꾸기"를 맥 화면(실제 Chrome, 지어낸 대화)으로 확인한다. 폰은 phone-account-ui.test.ts.
// MAC_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { chromeBin } from './helpers/cdp-chrome'
import { cleanUp } from './helpers/fake-mac'
import { openApp, type MacApp } from './helpers/mac-app'

const bin = chromeBin()
const opt = { skip: !bin && 'Chrome 없음', timeout: 40_000 }
let app: MacApp
const chat = { id: 'local-1', thread: 'local-thread', agent: 'claude', profile: 'default', cwd: '/Users/me/work', title: '3D 작업', named: true, role: 'chat', status: 'failed', commandLine: 'claude', rulesInjected: '', nextAccount: 'work', background: [{ id: 'b1', kind: 'command', title: '모형 그리기', startedAt: Date.now() }, { id: 'b2', kind: 'command', title: '', startedAt: Date.now() }] }

before(async () => {
  if (!bin) return
  app = await openApp(bin, { shots: process.env.MAC_SHOTS, data: { 'chat.list': [chat], 'chat.moveNow': { ok: true } } })
}, { timeout: 90_000 })
after(async () => {
  await app?.close()
  await cleanUp()
})

const bar = `document.querySelector('[data-account-move]')`
const button = (root: string, text: string) => `[...${root}.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(text)})`
const info = (o: object) => app.js(`window.__on['chat.onInfo'](${JSON.stringify({ ...chat, ...o })})`)
const moved = (): Promise<unknown[]> => app.js(`window.__local.filter((c) => c[1] === 'moveNow').map((c) => c[2])`)

for (const [lang, t] of [
  ['ko', { wait: '뒤에서 도는 명령이 끝나면 고른 계정(work)으로 바꿉니다.', hold: '지금 계정은 한도가 차서', now: '명령을 멈추고 지금 바꾸기', cmd: '백그라운드 명령', cancel: '취소' }],
  ['en', { wait: 'Switches to work when the background commands finish.', hold: 'This account is at its limit', now: 'Stop commands and switch now', cmd: 'Background command', cancel: 'Cancel' }]
] as const)
  test(`미뤄지는 동안 안내가 보이고, 누르면 멈출 명령을 보여 준 뒤에만 보낸다 (${lang})`, opt, async () => {
    await app.reload(lang)
    await app.until(`!!${bar}`)
    assert.ok((await app.js(`${bar}.innerText`)).includes(t.wait))
    assert.ok(!(await app.js(`${bar}.innerText`)).includes(t.hold))
    await info({ accountHold: true })
    await app.until(`${bar}.innerText.includes(${JSON.stringify(t.hold)})`)
    await app.shot(`account-move-${lang}-1`)
    await app.js(`${button(bar, t.now)}.click()`)
    await app.until(`!!document.querySelector('[role=dialog]')`)
    assert.deepEqual(await app.js(`[...document.querySelectorAll('[role=dialog] li')].map((e) => e.innerText)`), ['모형 그리기', t.cmd])
    await app.shot(`account-move-${lang}-2`)
    await app.js(`${button(`document.querySelector('[role=dialog]')`, t.cancel)}.click()`)
    await app.until(`!document.querySelector('[role=dialog]')`)
    assert.deepEqual(await moved(), [], '취소하면 아무것도 보내지 않는다')
    await app.js(`${button(bar, t.now)}.click()`)
    await app.until(`!!document.querySelector('[role=dialog]')`)
    // 확인 창이 떠 있는 사이 시작한 명령은 보여 주지 않았으므로 보내지 않는다 (메인이 거절한다)
    await info({ background: [...chat.background, { id: 'b3', kind: 'command', title: '새 명령', startedAt: 1 }] })
    await app.js(`${button(`document.querySelector('[role=dialog]')`, t.now)}.click()`)
    await app.until(`window.__local.some((c) => c[1] === 'moveNow')`)
    assert.deepEqual(await moved(), [['local-1', ['b1', 'b2']]])
  })

test('AI가 화면을 조작하는 동안은 잠기고, 답하는 중이거나 옮긴 뒤에는 안내가 없다', opt, async () => {
  await app.reload('ko')
  await app.until(`!!${bar}`)
  await app.js(`void window.__on['guard.onLock'](7)`)
  await app.until(`${bar}.querySelector('button').inert`)
  await app.js(`window.__on['guard.onUnlock']()`)
  await app.until(`!${bar}.querySelector('button').inert`)
  await info({ status: 'running' })
  await app.until(`!${bar}`)
  await info({})
  await app.until(`!!${bar}`)
  await info({ profile: 'work', nextAccount: undefined })
  await app.until(`!${bar}`)
})
