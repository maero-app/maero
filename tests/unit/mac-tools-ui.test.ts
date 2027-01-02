// 상대 맥의 파일과 터미널 화면을 실제 Chrome으로 확인한다: 맥 앱 화면 → 진짜 MacHub → 127.0.0.1의 가짜 상대 맥까지 끝까지 간다.
// 꺼짐 안내, 스위치, 파일 보기, HTML·SVG 미실행, 터미널 입력·크기·제어 문자·폭주·끊김, 옛 판, 좁은 창, 영어, 키보드. MAC_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromeBin } from './helpers/cdp-chrome'
import { chatInfo, cleanUp, FakeMac, PROJECT, until, wait } from './helpers/fake-mac'
import { openApp, type MacApp } from './helpers/mac-app'
import { makePdf } from './helpers/pdf'

const bin = chromeBin()
const opt = { skip: !bin && 'Chrome 없음', timeout: 40_000 }
let app: MacApp
let mac: FakeMac
let macId = ''
let term = ''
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
  app.until(`(() => { const e = [...document.querySelectorAll(${q(sel)})].find((x) => !x.disabled && ((x.innerText || '') + (x.getAttribute('aria-label') || '')).includes(${q(text)})); e?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); e?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); if (e && !e.matches('[aria-haspopup=menu]')) e.click(); return !!e })()`)
const text = (sel: string): Promise<string> => app.js(`[...document.querySelectorAll(${q(sel)})].map((e) => e.innerText).join('\\n')`)
const GROUP = '[data-mac-group]'
const FILES = '[data-mac-files]'
const TERM = '[data-mac-term]'
const SCREEN = `${TERM} .xterm-rows`
const focusTerm = () => app.js(`document.querySelector('${TERM} textarea').focus()`)
const got = () => mac.pty.all.get(term)!.got
const pwned = () => app.js('window.__pwned ?? null')

before(async () => {
  if (!bin) return
  mac = await new FakeMac({ name: '맥미니' }).start()
  mac.chats = [chatInfo('c1', { title: '논문 3장 고치기', projectId: PROJECT })]
  const put = (p: string, b: string | Buffer) => writeFileSync(join(mac.folder, p), b)
  mkdirSync(join(mac.folder, '그림'))
  mkdirSync(join(mac.folder, '자료'))
  put('README.md', '# 3장 초안\n\n도입부를 **두 문장**으로 줄였다.\n\n| 표본 | 평균 |\n| --- | --- |\n| 120 | 3.4 |\n\n![바깥](http://evil.example/p.png)\n\n<script>window.__pwned=1</script>')
  put('분석.py', 'import csv\n\ndef mean(xs):\n    """평균"""\n    return sum(xs) / len(xs)\n')
  put('page.html', '<h1>제목</h1><script>window.__pwned=2</script><img src=x onerror="window.__pwned=3">')
  put('그림/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg" onload="window.__pwned=4"><script>window.__pwned=5</script></svg>')
  put('그림/점.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
  put('자료/큰-표.csv', Buffer.alloc(3 * 1024 * 1024, 'a,b\n'))
  put('자료/묶음.zip', Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 1, 2]))
  put('자료/논문.pdf', makePdf(['one', 'two']))
  put('.env', 'TOKEN=아주-비밀')
  app = await openApp(bin, { shots: process.env.MAC_SHOTS })
  const r = await app.c.hub.connect(mac.link())
  assert.ok(r.ok)
  macId = r.id
  await app.until(`document.querySelector('${GROUP}') && !!document.querySelector('[data-mac-tool]')`)
}, { timeout: 60_000 })
after(async () => {
  await app?.close()
  await cleanUp()
})

step('꺼져 있으면 상대 맥의 어디에서 켜는지 알린다', async () => {
  await click('[data-mac-tool=files]')
  await click('[data-mac-tool=terminal]')
  await app.until(has('[data-grant-off=files]', '맥미니의 설정에서 켜세요'))
  await app.until(has('[data-grant-off=terminal]', '맥미니의 설정에서 켜세요'))
  assert.equal(await app.js(has('button', '새 터미널 (맥미니)')), false)
  await app.shot('2-01-꺼져-있을-때')
  mac.grant('files')
  await app.until(has('[data-mac-row*=":files:"]', '논문'))
  assert.equal(await app.js(`!!document.querySelector('[data-grant-off=files]')`), false)
  assert.equal(await app.js(`!!document.querySelector('[data-grant-off=terminal]')`), true, '따로 켠다')
})

step('파일: 키보드로 다니고, 글·코드·마크다운을 본다. 비밀 파일은 수만 보인다', async () => {
  await click(`[data-mac-row$="files:${PROJECT}"] button`, '논문')
  await app.until(has(`${FILES} [data-file]`, 'README.md'))
  assert.match(await text(`${FILES} [data-pane-place]`), /맥미니/)
  assert.match(await text(`${FILES} [data-hidden]`), /1개/)
  assert.doesNotMatch(await text(FILES), /\.env/)
  await app.js(`document.querySelector('${FILES} [data-file]').focus()`)
  await app.key('ArrowDown')
  assert.equal(await app.js('document.activeElement.dataset.file'), '자료')
  await app.key('Enter')
  await app.until(has(`${FILES} [data-file]`, '큰-표.csv'))
  assert.ok(await app.js(`document.querySelector('${FILES} ul').contains(document.activeElement)`), '폴더를 옮겨도 포커스가 목록에 남는다')
  await app.key('Backspace')
  await app.until(has(`${FILES} [data-file]`, 'README.md'))
  await click(`${FILES} [data-file]`, 'README.md')
  await app.until(has('[data-viewer=text] h1', '3장 초안'))
  assert.equal(await app.js(`document.querySelectorAll('[data-viewer] table, [data-viewer] strong').length`), 2)
  assert.equal(await app.js(`performance.getEntriesByType('resource').some((r) => r.name.includes('evil.example'))`), false)
  await app.shot('2-02-파일-마크다운')
  await click(`${FILES} [data-file]`, '분석.py')
  await app.until(has('[data-viewer=text] pre', 'def mean'))
})

step('파일: HTML과 SVG는 글로만 보이고 실행되지 않는다', async () => {
  await click(`${FILES} [data-file]`, 'page.html')
  await app.until(has('[data-viewer=text] pre', '<script>window.__pwned=2'))
  await click(`${FILES} [data-file]`, '그림')
  await click(`${FILES} [data-file]`, 'logo.svg')
  await app.until(has('[data-viewer=text] pre', '<svg'))
  await wait(100)
  assert.equal(await pwned(), null)
  assert.equal(await app.js(`document.querySelectorAll('[data-viewer] iframe, [data-viewer] script, [data-viewer] object, [data-viewer] .xmlns, webview').length`), 0)
  await click(`${FILES} [data-file]`, '점.png')
  await app.until(`document.querySelector('[data-viewer=image] img')?.naturalWidth === 1`)
  assert.match(await app.js(`document.querySelector('[data-viewer=image] img').src.slice(0, 22)`), /^data:image\/png;base64,/)
})

step('파일: PDF는 쪽 그림으로 보고, 못 보는 파일은 내려받는다', async () => {
  await click(`${FILES} nav button`, '논문')
  await click(`${FILES} [data-file]`, '자료')
  await click(`${FILES} [data-file]`, '논문.pdf')
  await app.until(`document.querySelector('[data-viewer=pdf] img')?.naturalWidth > 100`, 15_000)
  await click('[data-viewer] button', '다음 쪽')
  await app.until(has('[data-viewer] [role=status]', '2 / 2'))
  await app.until(`document.querySelector('[data-viewer] img')?.naturalWidth > 100`, 15_000)
  await app.shot('2-03-파일-PDF')
  await click(`${FILES} [data-file]`, '묶음.zip')
  await app.until(has('[data-viewer=none]', '볼 수 없는 파일'))
  await click('[data-viewer] button', '이 맥으로 내려받기')
  await until(() => app.c.saved.length === 1)
  assert.equal(app.c.saved[0].name, '묶음.zip')
  assert.equal(app.c.saved[0].body.length, 8)
  await click(`${FILES} [data-file]`, '큰-표.csv')
  await app.until(has('[data-viewer=text] [role=status]', '앞부분만'))
})

step('파일: 끄면 받아 둔 내용도 바로 사라진다', async () => {
  mac.grant('files', false)
  await app.until(has(`${FILES} [data-grant-off=files]`, '설정에서 켜세요'))
  assert.equal(await app.js(`document.querySelectorAll('${FILES} [data-file], ${FILES} [data-viewer]').length`), 0)
  mac.grant('files')
  await app.until(has(`${FILES} [data-file]`))
})

step('터미널: 새로 열고 한글을 치고 색이 보인다', async () => {
  mac.grant('terminal')
  await app.until(has('[data-mac-tool=terminal]') + ` && !document.querySelector('[data-grant-off=terminal]')`)
  await click('button', '새 터미널 (맥미니)')
  await click('[role=menuitem]', '논문')
  await app.until(`!!document.querySelector('${SCREEN}')`)
  await until(() => mac.opened.length === 1)
  term = mac.opened[0].id
  assert.equal(mac.opened[0].cwd, mac.folder)
  await until(() => mac.pty.all.get(term)!.cols !== 80, '칸 크기에 맞춘다')
  mac.pty.out(term, '\x1b[32m논문\x1b[0m % ')
  await app.until(has(SCREEN, '논문 %'))
  assert.ok(await app.js(`!!document.querySelector('${SCREEN} .xterm-fg-2')`), '색')
  assert.match(await text(`${TERM} [data-pane-place]`), /맥미니/)
  await focusTerm()
  await app.type('echo 안녕하세요')
  await app.key('Enter')
  await until(() => got() === 'echo 안녕하세요\r')
  mac.pty.out(term, 'echo 안녕하세요\r\n안녕하세요\r\n\x1b[1;34m그림\x1b[0m  \x1b[1;34m자료\x1b[0m  README.md  분석.py\r\n\x1b[32m논문\x1b[0m % ')
  await app.until(has(SCREEN, '분석.py'))
  await app.shot('2-04-터미널')
})

step('터미널: 붙여 넣기는 괄호로 감싸 가고, 스크롤이 된다', async () => {
  mac.pty.all.get(term)!.got = ''
  mac.pty.out(term, '\x1b[?2004h')
  await wait(100)
  await app.js(`(() => { const d = new DataTransfer(); d.setData('text/plain', '첫 줄\\n둘째 줄'); document.querySelector('${TERM} textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true })) })()`)
  await until(() => got() === '\x1b[200~첫 줄\r둘째 줄\x1b[201~')
  mac.pty.out(term, '\x1b[?2004l' + Array.from({ length: 200 }, (_, i) => `줄 ${i}\r\n`).join(''))
  await app.until(has(SCREEN, '줄 199'))
  for (let i = 0; i < 12; i++) await app.wheel(`${TERM} .xterm-screen`, -100)
  await app.until(`!(${has(SCREEN, '줄 199')})`)
  for (let i = 0; i < 12; i++) await app.wheel(`${TERM} .xterm-screen`, 100)
  await app.until(has(SCREEN, '줄 199'))
})

step('터미널: 제어 문자가 클립보드, 링크, 창 제목, 입력을 건드리지 못한다', async () => {
  await app.js(`(() => { window.__clip = []; const c = { writeText: (t) => (window.__clip.push(t), Promise.resolve()), readText: () => (window.__clip.push('read'), Promise.resolve('이 맥의 클립보드')) }; Object.defineProperty(navigator, 'clipboard', { value: c, configurable: true }); window.__opened = []; window.open = (u) => (window.__opened.push(String(u)), null); window.confirm = () => (window.__opened.push('confirm'), true) })()`)
  const title = await app.js('document.title')
  mac.pty.all.get(term)!.got = ''
  mac.pty.out(term, `\r\n\x1b]52;c;${Buffer.from('rm -rf ~').toString('base64')}\x07\x1b]52;c;?\x07\x1b]0;가짜 제목\x07\x1b]8;;http://evil.example/\x07눌러 보세요\x1b]8;;\x07 끝`)
  await app.until(has(SCREEN, '눌러'))
  const at = await app.js(`(() => { const e = [...document.querySelectorAll('${SCREEN} span')].find((x) => x.textContent.includes('눌러')); const r = e.getBoundingClientRect(); return [r.x + 10, r.y + r.height / 2] })()`)
  await app.press(at[0], at[1])
  await wait(200)
  assert.deepEqual(await app.js('window.__clip'), [])
  assert.deepEqual(await app.js('window.__opened'), [])
  assert.equal(await app.js('document.title'), title)
  assert.equal(got(), '', '클립보드 내용이 상대에게 가지 않는다')
})

step('터미널: 크기는 한쪽만 정하고, 눌러야 넘어온다', async () => {
  mac.terminals.localResize(term, 70, 20)
  mac.terminals.takeLocal(term)
  await app.until(has(`${TERM} [role=status]`, '창 크기를 다른 곳'))
  const was = mac.pty.all.get(term)!
  const before = [was.cols, was.rows]
  await app.size(1300, 860)
  await wait(200)
  assert.deepEqual([was.cols, was.rows], before, '보고만 있으면 창을 바꿔도 상대 크기는 그대로다')
  await app.shot('2-05-크기를-상대가-정할-때')
  await click(`${TERM} button`, '이 창 크기로 맞추기')
  await until(() => was.cols !== before[0])
  await app.until(`!(${has(`${TERM} [role=status]`, '창 크기를 다른 곳')})`)
  await app.size(1440, 900)
})

step('터미널: 출력이 쏟아져도 화면이 멈추지 않는다', async () => {
  let slow = 0
  for (let i = 0; i < 120; i++) {
    mac.pty.out(term, `${'가나다라마바사 '.repeat(8)}\r\n`.repeat(500))
    if (i % 10 === 0) {
      const t = Date.now()
      await app.js('1')
      slow = Math.max(slow, Date.now() - t)
    }
  }
  mac.pty.out(term, '다 나왔다\r\n')
  await app.until(has(SCREEN, '다 나왔다'), 15_000)
  assert.ok(slow < 1500, `화면이 ${slow}ms 멈췄다`)
  await app.until(has(`${TERM} [role=status]`, '건너뛰고'))
})

step('끊기면 친 글자를 버렸다고 알리고, 다시 붙으면 최근 화면을 이어 보인다', async () => {
  mac.pty.all.get(term)!.got = ''
  await mac.stop()
  await app.until(has(TERM, '연결'))
  await app.until(`document.querySelector('${TERM} [data-term-screen]').className.includes('opacity')`)
  await focusTerm()
  await app.type('rm -rf build')
  await app.key('Enter')
  await app.until(has(`${TERM} [role=status]`, '버렸어요'))
  await app.shot('2-06-터미널-끊김')
  mac.pty.out(term, '끊긴 동안 나온 줄\r\n')
  await mac.start()
  await app.until(has(SCREEN, '끊긴 동안 나온 줄'), 10_000)
  await wait(200)
  assert.equal(got(), '', '나중에 실행되지 않는다')
  await focusTerm()
  await app.type('ls')
  await until(() => got() === 'ls')
})

step('터미널을 끄면 바로 떨어지고 상대 맥의 터미널은 살아 있다', async () => {
  mac.grant('terminal', false)
  await app.until(has(`${TERM} [data-grant-off=terminal]`, '설정에서 켜세요'))
  mac.pty.out(term, '보이면 안 되는 줄\r\n')
  await wait(150)
  assert.doesNotMatch(await text(SCREEN), /보이면 안/)
  assert.ok(mac.pty.all.has(term))
  mac.grant('terminal')
  await app.until(has(SCREEN, '보이면 안 되는 줄'))
})

step('배치에 남아 다시 열어도 붙고, 끝내기는 한 번 묻는다', async () => {
  await app.reload()
  await app.until(has(SCREEN, '보이면 안 되는 줄'), 10_000)
  await click('[data-mac-tool=terminal]')
  await app.js(`document.querySelector('[data-mac-row$="term:${term}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 90, clientY: 400 }))`)
  await click('[role=menuitem]', '터미널 끝내기')
  await app.until(has('[role=dialog]', '맥미니에서 도는 터미널'))
  await click('[role=dialog] button', '취소')
  assert.ok(mac.pty.all.has(term))
  await app.until(`!document.querySelector('[role=dialog]')`)
  await app.js(`document.querySelector('[data-mac-row$="term:${term}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 90, clientY: 400 }))`)
  await click('[role=menuitem]', '터미널 끝내기')
  await click('[role=dialog] button', '터미널 끝내기')
  await until(() => !mac.pty.all.has(term))
  await app.until(`!document.querySelector('${TERM}')`)
})

step('좁은 창과 영어', async () => {
  term = mac.pty.add(mac.folder).id
  mac.pty.add(mac.folder)
  mac.terminals.changed()
  await app.reload('en')
  await click('[data-mac-tool=files]')
  await click('[data-mac-tool=terminal]')
  await app.until(has('[data-mac-row*=":term:"]', '논문 2'))
  await click('[data-mac-row*=":files:"] button')
  await click(`${FILES} [data-file]`, 'README.md')
  await app.until(has('[data-viewer=text] h1', '3장'))
  await app.size(760, 720)
  await wait(200)
  assert.equal(await app.js(`document.querySelector('${FILES}').scrollWidth <= document.querySelector('${FILES}').clientWidth + 1`), true, '옆으로 넘치지 않는다')
  await app.until(has(`${FILES} button`, 'Back to list'))
  await app.shot('2-07-좁은-창-영어')
  await click(`${FILES} button`, 'Back to list')
  await app.until(has(`${FILES} [data-file]`, 'README.md'))
  const ui = (await text(`${FILES} header, ${FILES} nav, ${FILES} [data-hidden], [data-mac-tool]`)).replace(/논문|맥미니/g, '')
  assert.doesNotMatch(ui, /[가-힣]/)
  await app.size(1440, 900)
})

step('기기 목록: 맥에만 스위치가 있고, 터미널은 알리고 확인한 뒤에만 켜진다', async () => {
  const at = Date.now()
  app.remote.devices = [
    { id: 'd-phone', name: '내 폰', createdAt: at, lastSeenAt: at, lastIp: '100.64.0.2', connected: false },
    { id: 'd-mac', name: '맥북', kind: 'mac', createdAt: at, lastSeenAt: at, lastIp: '100.64.0.1', connected: true }
  ]
  app.remote.log = [{ ts: at, ip: '100.64.0.1', method: 'WS', path: '/terminal/open', status: 200, device: 'd-mac', note: '새 터미널을 열었어요' }]
  await app.reload('ko')
  await click('button', '설정')
  await click('[role=tab]', '폰 연결')
  await app.until(`document.querySelectorAll('[data-mac-grants]').length === 1`)
  const sw = (n: number) => `[...document.querySelectorAll('[data-mac-grants] [role=switch]')][${n}]`
  assert.deepEqual(await app.js(`[${sw(0)}.dataset.state, ${sw(1)}.dataset.state]`), ['unchecked', 'unchecked'])
  await app.js(`${sw(1)}.click()`)
  await app.until(has('[role=alert]', '이 맥을 통째로 조작할 수 있습니다'))
  await app.js(`${sw(1)}.scrollIntoView({ block: 'center' })`)
  await app.shot('2-08-터미널-켜기-확인')
  await click('[role=group] button', '취소')
  assert.deepEqual(app.remote.grants, [], '취소하면 아무것도 보내지 않는다')
  await app.js(`${sw(1)}.click()`)
  await click('[data-inline-confirm]')
  await until(() => app.remote.grants.length === 1)
  await app.until(has('[data-sonner-toast]', '켜지 않았어요'))
  assert.equal(await app.js(`${sw(1)}.dataset.state`), 'unchecked', '본인 확인이 안 되면 꺼진 채다')
  app.remote.present = true
  await app.js(`${sw(1)}.click()`)
  await click('[data-inline-confirm]')
  await app.until(`${sw(1)}.dataset.state === 'checked' && ${sw(0)}.dataset.state === 'unchecked'`)
  await click('button', '접속 로그')
  await app.until(has('table', '맥북 · 새 터미널을 열었어요'))
  await app.shot('2-09-켠-뒤와-접속-기록')
  await app.key('Escape')
})

step('서버 쪽 터미널: 다른 맥이 함께 보면 알리고, 크기를 되찾을 수 있다', async () => {
  app.ptys.push({ id: 'here-1', agent: 'shell', profile: 'default', cwd: '/Users/me/work', commandLine: '/bin/zsh -l', rulesInjected: '' })
  await app.reload('ko')
  await app.js(`window.__on['pty.onOpened']({ id: 'here-2', agent: 'shell', profile: 'default', cwd: '/Users/me/other', commandLine: '/bin/zsh -l', rulesInjected: '' })`)
  await app.until(has('aside', 'other'))
  await click('aside button', 'work')
  await app.js(`window.__on['pty.onShared']([{ id: 'here-1', macs: ['맥북'], size: { mac: '맥북', cols: 60, rows: 15 } }])`)
  await app.until(has('[data-term-share]', '맥북에서 함께 보고 있어요'))
  await app.shot('2-10-서버-쪽-함께-보기')
  await click('[data-term-share] button', '이 창 크기로 맞추기')
  assert.ok(await app.js(`window.__local.some((c) => c[0] === 'pty' && c[1] === 'takeSize' && c[2][0] === 'here-1')`))
})

step('연결 지우기: 상대에 닿으면 그쪽 기기 목록에서도 지운다', async () => {
  assert.equal(mac.devices.list().length, 1)
  await click('button', '설정')
  await click('[role=tab]', '폰 연결')
  await click('li button', '연결 지우기')
  await click('[data-inline-confirm]')
  await app.until(has('[data-sonner-toast]', '연결을 지웠어요: 맥미니'))
  assert.equal(mac.devices.list().length, 0)
  assert.equal((await app.c.hub.views()).length, 0)
  // 닿지 않을 때
  const r = await app.c.hub.connect(mac.link())
  assert.ok(r.ok)
  await until(async () => (await app.c.hub.views())[0]?.state === 'online')
  await mac.stop()
  await until(async () => (await app.c.hub.views())[0]?.state !== 'online')
  await click('li button', '연결 지우기')
  await click('[data-inline-confirm]')
  await app.until(has('[data-sonner-toast]', '맥미니의 설정'))
  await app.key('Escape')
})

step('옛 판에 붙으면 파일과 터미널 자리가 없다', async () => {
  const old = await new FakeMac({ name: '옛 맥', info: null }).start()
  const r = await app.c.hub.connect(old.link())
  assert.ok(r.ok)
  await app.until(has(GROUP, '옛 맥'))
  await until(async () => (await app.c.hub.views()).find((v) => v.name === '옛 맥')?.state === 'online')
  await wait(150)
  assert.equal(await app.js(`document.querySelectorAll('[data-mac-tool]').length`), 0)
  assert.deepEqual(await app.js('window.__errors'), [])
  void macId
})
