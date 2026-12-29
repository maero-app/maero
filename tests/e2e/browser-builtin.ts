import { app, BrowserWindow, dialog, session } from 'electron'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { builtinProvider } from '../../src/main/agent-tab'
import { BuiltinBrowser } from '../../src/main/browser'
import { DOWNLOAD_DIR } from '../../src/main/browser-files'
import { hardenSession } from '../../src/main/browser-session'
import { filledTests } from './filled-scenario'
import { pinTests } from './pin-scenario'
import { PIN_CSS, PIN_JS } from '../../src/main/remote/pin-client'
import { pinSpeed } from './pin-speed'
import { pinPhone } from './pin-phone'
import { BASE, PORT, TMP, kit, ok, runAll, sleep, test } from './browser-kit'

app.setName('maero')
app.setActivationPolicy?.('accessory')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1400, height: 900, webPreferences: { contextIsolation: true, sandbox: true } })
  hardenSession(session.defaultSession, (wc) => wc === win.webContents, ['maero', 'Maero', 'Maero'])
  await win.loadURL('data:text/html,<input id=chat autofocus>')
  win.showInactive()
  const visits: string[] = []
  const b = new BuiltinBrowser(win, { visit: (u) => void visits.push(u) })
  const raw = b as any
  await b.webContents.loadURL('about:blank')
  const slot = { x: 700, y: 80, width: 680, height: 780 }
  b.setBounds(slot)
  const k = kit(() => builtinProvider(() => b, 2500))
  const { ag, call } = k
  const tabsOf = (id: string) => [...raw.tabs.values()].filter((t: any) => t.owner?.chatId === 'e2e-' + id)
  const done = (...ids: string[]) => ids.forEach((i) => b.release('e2e-' + i))
  const has = async (id: string, text: string, why: string) => {
    const r = await call(id, 'snapshot')
    ok(r.text.includes(text), `${why}: ${r.text.slice(-300)}`)
  }

  test('1 스스로 닫히는 팝업 뒤에도 모든 에이전트가 계속된다', async () => {
    await call('other', 'navigate', { url: BASE + '/page?i=7' })
    await call('a', 'navigate', { url: BASE + '/popup' })
    const c = await call('a', 'click', { selector: '#self' })
    ok(/새 탭이 열려/.test(c.text) && /KID-self/.test(c.text), '팝업으로 옮기지 않음: ' + c.text.slice(0, 300))
    await sleep(900)
    const s = await call('a', 'snapshot')
    ok(!s.err && /MSG-self/.test(s.text) && /원래 탭으로 돌아옴/.test(s.text), '원래 탭으로 돌아오지 않음: ' + s.text.slice(0, 300))
    await has('other', 'WHO-7', '다른 에이전트가 멈춤')
    // 사용자 탭이 스스로 닫혀도 하나는 남는다
    raw.userTabs()[0].wc.close()
    await sleep(200)
    ok(raw.userTabs().length === 1, '사용자 탭이 없어짐')
    await has('other', 'WHO-7', '사용자 탭이 닫힌 뒤 멈춤')
    done('a', 'other')
  })

  test('2 열 명이 동시에 해도 남의 탭을 보지 않고, 닫은 대화의 탭만 닫힌다', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => 'w' + i)
    const bad = await Promise.all(ids.map(async (id, i) => {
      for (const [m, p] of [['navigate', { url: `${BASE}/page?i=${i}` }], ['click', { selector: '#btn' }], ['snapshot', {}]] as const) {
        const r = await call(id, m, p)
        if (r.err || !r.text.includes(m === 'navigate' ? `WHO-${i}\n` : `HIT-${i}`)) return `${id} ${m}: ${r.text.slice(0, 200)}`
      }
      return ''
    }))
    ok(!bad.some(Boolean), bad.filter(Boolean).join('; '))
    b.release('e2e-w3')
    ok(!tabsOf('w3').length && tabsOf('w4').length === 1, '닫은 대화의 탭 정리가 잘못됨')
    await has('w4', 'WHO-4', '다른 대화의 탭이 바뀜')
    done(...ids)
  })

  test('2 탭이 가득 차면 남의 탭을 뺏지 않고 오류로 알린다', async () => {
    const ids = Array.from({ length: 24 }, (_, i) => 'f' + i)
    await Promise.all(ids.map((id, i) => call(id, 'navigate', { url: `${BASE}/page?i=${i}` })))
    const r = await call('late', 'navigate', { url: BASE + '/page?i=99' })
    ok(r.err && /가득 찼습니다/.test(r.text), '오류가 아님: ' + r.text.slice(0, 200))
    await has('f0', 'WHO-0', '첫 탭을 빼앗김')
    done(...ids, 'late')
  })

  test('3 렌더러가 죽으면 바로 알리고 다시 열 수 있다', async () => {
    await call('c', 'navigate', { url: BASE + '/page?i=1' })
    const wait = call('c', 'wait', { text: '안 나오는 글', timeout_sec: 10 })
    await sleep(200)
    ;(tabsOf('c')[0] as any).wc.forcefullyCrashRenderer()
    const w = await wait
    ok(w.err && w.ms < 2000, '죽은 뒤에도 계속 기다림 ' + w.ms)
    const s = await call('c', 'snapshot')
    ok(s.ms < 3000, '오래 걸림 ' + s.ms)
    const n = await call('c', 'navigate', { url: BASE + '/page?i=2' })
    ok(!n.err && /WHO-2/.test(n.text) && n.ms < 3000, '다시 열지 못함: ' + n.text.slice(0, 200))
    ;(tabsOf('c')[0] as any).wc.forcefullyCrashRenderer()
    await sleep(300)
    const l = await call('c', 'snapshot')
    ok(l.err && l.text.includes('/page?i=2'), '마지막 주소를 알리지 않음: ' + l.text.slice(0, 200))
    done('c')
  })

  test('3 무한 반복에 빠진 페이지도 시간 안에 끝나고 다시 열 수 있다', async () => {
    await call('h', 'navigate', { url: BASE + '/hang' })
    const c = await call('h', 'click', { selector: '#b' })
    const s = await call('h', 'snapshot')
    ok(c.ms + s.ms < 15000, `오래 걸림 ${c.ms}+${s.ms}`)
    const n = await call('h', 'navigate', { url: BASE + '/page?i=5' })
    ok(!n.err && /WHO-5/.test(n.text), '다시 열지 못함: ' + n.text.slice(0, 300))
    done('h')
  })

  const cover = new BrowserWindow({ show: false, frame: false, focusable: false })
  const states: [string, () => void, () => void][] = [
    ['패널 숨김', () => b.setBounds(null), () => b.setBounds(slot)],
    ['창 가림', () => { const r = win.getBounds(); cover.setBounds({ x: r.x - 20, y: r.y - 20, width: r.width + 40, height: r.height + 40 }); cover.showInactive(); cover.moveTop() }, () => cover.hide()],
    ['최소화', () => win.minimize(), () => win.restore()]
  ]
  for (const [name, on, off] of states) {
    test(`4 ${name} 상태에서 새로 열고 조작해도 멈추지 않는다`, async () => {
      on()
      try {
        await sleep(900)
        const times: string[] = []
        for (const [m, p, x] of [['navigate', { url: BASE + '/page?i=3' }, /WHO-3/], ['click', { selector: '#btn' }, /HIT-3/], ['type', { selector: '#t', text: '가나' }, /입력함/], ['scroll', { direction: 'down' }, /스크롤/], ['screenshot', {}, /\[image \d{4,}\]/]] as const) {
          const r = await call('v', m, p)
          times.push(`${m} ${r.ms}`)
          ok(!r.err && x.test(r.text) && r.ms < 1500, `${m} ${r.ms}ms ${r.text.slice(0, 200)}`)
        }
        if (name === '최소화') ok(win.isMinimized(), '창이 다시 나타남')
        ok(!win.isFocused(), '창이 포커스를 가져감')
      } finally {
        off()
        done('v')
        await sleep(300)
      }
    })
  }

  test('4 에이전트가 조작해도 사용자가 쓰던 입력칸의 포커스가 남는다', async () => {
    win.webContents.focus()
    await win.webContents.executeJavaScript('chat.focus()')
    await sleep(400) // 앞 시험의 창 바꾸기가 가라앉은 뒤의 상태를 기준으로 삼는다
    const look = () => ({ win: win.isFocused(), ide: win.webContents.isFocused(), tab: [...raw.tabs.values()].filter((t: any) => t.wc.isFocused()).map((t: any) => t.id) })
    const seen: string[] = [JSON.stringify(look())]
    const stolen: string[] = []
    // 사용자가 다른 앱으로 옮기면 창 포커스는 스스로 빠질 수 있다. 막아야 하는 것은 에이전트 탭이나 창이 포커스를 얻는 일이다
    const winBefore = win.isFocused()
    for (const [m, p] of [['navigate', { url: BASE + '/page?i=3' }], ['click', { selector: '#t' }], ['type', { selector: '#t', text: '에이전트 글' }], ['navigate', { url: BASE + '/popup' }], ['click', { selector: '#blank' }]] as const) {
      await call('v', m, p)
      const l = look()
      seen.push(m + JSON.stringify(l))
      if (l.tab.length || (l.win && !winBefore)) stolen.push(m)
    }
    ok(!stolen.length, `포커스를 가져감 (${stolen.join()}): ${seen.join(' ')}`)
    ok((await win.webContents.executeJavaScript('document.activeElement.id')) === 'chat', '입력칸이 바뀜: ' + seen.join(' '))
    if (process.env.E2E_FOCUS) console.log(seen.join(' '))
    ok((await win.webContents.executeJavaScript('chat.value')) === '', '사용자 칸에 글이 들어감')
    done('v')
  })

  test('4 숨은 탭도 오래 쉬었다 다시 쓸 수 있고, 10분 지나면 닫힌다', async () => {
    await call('v', 'navigate', { url: BASE + '/page?i=3' })
    b.setBounds(null)
    await sleep(1500)
    const c = await call('v', 'click', { selector: '#btn' })
    b.setBounds(slot)
    ok(!c.err && /HIT-3/.test(c.text) && c.ms < 1500, `${c.ms}ms ${c.text.slice(0, 200)}`)
    const t = tabsOf('v')[0] as any
    t.lastUsed = Date.now() - 11 * 60_000
    b.show(raw.userTabs()[0].id)
    raw.sweep()
    ok(!tabsOf('v').length, '10분 지난 탭이 남음')
    done('v')
  })

  for (const hidden of [false, true]) {
    test(`5 alert·confirm이 멈추지 않고 confirm은 취소된다${hidden ? ' (패널 숨김)' : ''}`, async () => {
      if (hidden) b.setBounds(null)
      try {
        await call('d', 'navigate', { url: BASE + '/dialog' })
        const a = await call('d', 'click', { selector: '#al' })
        ok(/AFTER-ALERT/.test(a.text) && /알림창: "안녕"/.test(a.text) && a.ms < 1500, `alert ${a.ms}ms ${a.text.slice(0, 300)}`)
        const c = await call('d', 'click', { selector: '#go' })
        ok(/C-false/.test(c.text) && /계속할까요\?" → 취소함/.test(c.text), 'confirm이 취소되지 않음: ' + c.text.slice(0, 300))
        ok(c.text.indexOf('<page-data kind="events">') < c.text.indexOf('확인창'), '알림이 페이지 데이터로 감싸이지 않음')
      } finally {
        b.setBounds(slot)
        done('d')
      }
    })
  }

  test('5 확인은 글이 같을 때만 누른다', async () => {
    await call('d', 'navigate', { url: BASE + '/dialog' })
    ok(/C-false/.test((await call('d', 'click', { selector: '#go', accept_dialog: '다른 글' })).text), '글이 다른데 확인을 누름')
    ok(/C-true/.test((await call('d', 'click', { selector: '#go', accept_dialog: '계속할까요?' })).text), '글이 같은데 취소됨')
    ok(/C-false/.test((await call('d', 'click', { selector: '#go' })).text), '허락이 다음 확인창까지 남음')
    ok(/D-true/.test((await call('d', 'click', { selector: '#del', accept_dialog: '파일을 삭제할까요?' })).text), '확인이 안 눌림')
    ok((await call('d', 'batch', { actions: [{ action: 'click', selector: '#go', accept_dialog: '계속할까요?' }] })).err, 'batch에서 확인을 누름')
    await call('d', 'click', { selector: '#late', accept_dialog: '늦은 창' })
    await sleep(1600)
    ok(/L-false/.test((await call('d', 'snapshot')).text), '동작이 끝난 뒤의 확인창을 허락함')
    done('d')
  })

  test('5 나가기 확인: 기본은 머무르고 leave로만 나간다', async () => {
    await call('u', 'navigate', { url: BASE + '/draft' })
    await call('u', 'click', { selector: '#b' })
    const s = await call('u', 'navigate', { url: BASE + '/page?i=1' })
    ok(/DRAFT/.test(s.text) && /나가기를 막아/.test(s.text), '머무르지 않음: ' + s.text.slice(0, 300))
    const l = await call('u', 'navigate', { url: BASE + '/page?i=1', leave: true })
    ok(/WHO-1/.test(l.text), '나가지 못함: ' + l.text.slice(0, 300))
    done('u')
  })

  test('5 사용자 탭의 확인창은 IDE 창의 시트로 묻고 고른 답을 준다', async () => {
    const real = dialog.showMessageBox
    const shown: any[] = []
    let answer = 0
    ;(dialog as any).showMessageBox = async (w: unknown, o: any) => (shown.push({ w, ...o }), { response: answer, checkboxChecked: false })
    try {
      const wc = raw.userTabs()[0].wc
      await wc.loadURL(BASE + '/dialog')
      ok((await wc.executeJavaScript("confirm('계속할까요?')")) === true, '확인을 골랐는데 false')
      answer = 1
      ok((await wc.executeJavaScript("confirm('계속할까요?')")) === false, '취소를 골랐는데 true')
      ok(shown.length === 2 && shown[0].w === win && shown[0].message === '계속할까요?' && shown[0].detail.startsWith('127.0.0.1'), JSON.stringify(shown.map((x) => x.message)))
    } finally {
      dialog.showMessageBox = real
    }
  })

  test('6 팝업: opener·POST가 이어지고, 뒤로 가면 원래 탭', async () => {
    await call('p', 'navigate', { url: BASE + '/popup' })
    const c = await call('p', 'click', { selector: '#blank' })
    ok(/KID-blank/.test(c.text) && /OPENER-YES/.test(c.text), c.text.slice(0, 300))
    const l = await call('p', 'tabs')
    ok((l.text.match(/^\[a\d+\]/gm) ?? []).length === 2 && /지금 탭/.test(l.text), l.text.slice(-300))
    const k = await call('p', 'back')
    ok(/\/popup"/.test(k.text) && /MSG-blank/.test(k.text), k.text.slice(-400))
    ok(/ECHO-POST-v=POSTED/.test((await call('p', 'click', { selector: '#post' })).text), 'POST가 GET으로 바뀜')
    done('p')
  })

  test('6 새 탭에도 같은 보안 규칙: 주소·비밀값', async () => {
    await call('p', 'navigate', { url: BASE + '/popup' })
    for (const id of ['js', 'data', 'file']) await call('p', 'click', { selector: '#' + id })
    ok(tabsOf('p').every((t: any) => /^http|^about:blank$|^$/.test(t.wc.getURL())), '막아야 할 주소가 열림: ' + tabsOf('p').map((t: any) => t.wc.getURL()))
    done('p')
    await call('p', 'navigate', { url: BASE + '/popup' })
    await call('p', 'click', { selector: '#blank' })
    const kid = tabsOf('p').find((t: any) => /kid/.test(t.wc.getURL())) as any
    const wp = kid.wc.getLastWebPreferences?.() ?? {}
    ok(wp.sandbox !== false && wp.contextIsolation !== false && !wp.nodeIntegration, '새 탭의 하드닝이 풀림')
    const s = await call('p', 'fill_secret', { selector: '#pw', name: 'TEST_PASSWORD' })
    ok(!s.err && !s.text.includes('s3cret'), '새 탭의 비밀값 입력: ' + s.text.slice(0, 200))
    done('p')
  })

  test('6 대화마다 탭은 4개까지', async () => {
    await call('p', 'navigate', { url: BASE + '/popup' })
    for (let i = 0; i < 6; i++) {
      await call('p', 'click', { selector: '#blank' })
      await call('p', 'tabs', { action: 'select', tab: (tabsOf('p')[0] as any).id })
    }
    ok(tabsOf('p').length <= 4, '탭이 쌓임 ' + tabsOf('p').length)
    done('p')
    // 새 탭에서 또 새 탭을 여는 일이 이어져도 막히지 않고, 뒤로 가면 첫 탭까지 돌아온다
    await call('p', 'navigate', { url: BASE + '/page?i=1' })
    const first = (tabsOf('p')[0] as any).id
    for (let i = 0; i < 7; i++) {
      await call('p', 'navigate', { url: BASE + '/popup' })
      const c = await call('p', 'click', { selector: '#blank' })
      ok(/KID-blank/.test(c.text), `${i + 1}번째 새 탭이 안 열림: ` + c.text.slice(0, 200))
    }
    ok(tabsOf('p').length <= 4 && tabsOf('p').some((t: any) => t.id === first), '첫 탭이 닫힘')
    const roots = tabsOf('p').filter((t: any) => t.parent && !tabsOf('p').some((x: any) => x.id === t.parent))
    ok(!roots.length, '연 탭이 사라져 뒤로 갈 곳이 없음')
    done('p')
  })

  test('8 권한 조회는 거부, 브라우저 이름에 앱·Electron 표시가 없다', async () => {
    await call('e', 'navigate', { url: BASE + '/env' })
    const t = (await call('e', 'find', { text: 'UA[' })).text
    ok(/geolocation=denied/.test(t) && /notifications=denied/.test(t) && !/=granted/.test(t), t.slice(-400))
    ok(!/Electron|maero|Maero/i.test(/UA\[[^\]]*\]/.exec(t)![0]) && /Chrome\/\d+/.test(t), t.slice(-400))
    done('e')
  })

  test('9 내려받기: 정한 폴더에만, 격리 속성, 실행 권한 없음, 같은 이름은 번호', async () => {
    await call('g', 'navigate', { url: BASE + '/files' })
    const r = await call('g', 'click', { selector: '#dl' })
    ok(/내려받음: .*evil\.command/.test(r.text), r.text.slice(0, 300))
    await call('g', 'click', { selector: '#dl' })
    const n = await call('g', 'click', { selector: '#dlnew' })
    const files = readdirSync(DOWNLOAD_DIR)
    ok(files.length === 3 && files.every((f) => !f.endsWith('.part')), files.join(','))
    ok(files.includes('new.txt') && tabsOf('g').length === 1, '새 탭 내려받기 처리: ' + n.text.slice(0, 200))
    for (const f of files) {
      const p = join(DOWNLOAD_DIR, f)
      ok(/com\.apple\.quarantine: 0081;/.test(execFileSync('/usr/bin/xattr', ['-l', p]).toString()), f + ' 격리 속성 없음')
      ok((statSync(p).mode & 0o111) === 0, f + ' 실행 권한 있음')
    }
    done('g')
  })

  test('10 올리기: 묻지 않고 올리고, 숨김·비밀·링크는 막는다', async () => {
    const dir = join(TMP, 'u')
    mkdirSync(join(dir, '.hide'), { recursive: true })
    writeFileSync(join(dir, 'a.txt'), 'hello')
    writeFileSync(join(dir, '.hide', 'x.txt'), 'hidden')
    writeFileSync(join(dir, 'my.pem'), 'key')
    symlinkSync(join(dir, '.hide', 'x.txt'), join(dir, 'link.txt'))
    symlinkSync('/etc/hosts', join(dir, 'hosts.txt'))
    await call('q', 'navigate', { url: BASE + '/files' })
    for (const f of ['.hide/x.txt', 'my.pem', 'link.txt', 'hosts.txt']) {
      const r = await call('q', 'upload', { selector: '#pick', paths: [join(dir, f)] })
      ok(r.err && !/UP-/.test(r.text), f + ' 통과: ' + r.text.slice(0, 200))
    }
    ok((await call('q', 'upload', { selector: '#pick', paths: [join(homedir(), 'Library')] })).err, '라이브러리 폴더 통과')
    const r = await call('q', 'upload', { selector: '#pick', paths: [join(dir, 'a.txt')] })
    ok(/UP-a\.txt:hello/.test(r.text), r.text.slice(0, 400))
    const f = await call('q', 'navigate', { url: BASE + '/upframe' })
    const ref = /\[(f\d+:e\d+)\] button "파일 선택"/.exec(f.text)?.[1]
    ok(ref, 'iframe 단추 없음')
    const g = await call('q', 'upload', { ref, paths: [join(dir, 'a.txt')] })
    ok(/UP-a\.txt:hello/.test(g.text), g.text.slice(0, 300))
    done('q')
  })

  test('11 넘겨받기: 기다렸다가 돌려주면 이어 가고, 그사이 동작은 하지 않는다', async () => {
    await call('t', 'navigate', { url: BASE + '/page?i=8' })
    const tab = tabsOf('t')[0] as any
    b.hold(tab.id, true)
    let ended = false
    const job = call('t', 'click', { selector: '#btn' }).then((r) => ((ended = true), r))
    const read = ag.run({ id: 'e2e-t', title: 't' }, 'browser_snapshot', {})
    await sleep(600)
    ok(!ended, '넘겨받은 동안 동작함')
    await tab.wc.executeJavaScript("document.querySelector('#t').value='사용자'; 1")
    b.hold(tab.id, false)
    const r = await job
    ok(!r.err && /돌려주었습니다/.test(r.text) && !/HIT-8/.test(r.text), r.text.slice(0, 300))
    ok(!(await read).isError, '돌려준 뒤 읽기 실패')
    ok(/HIT-8/.test((await call('t', 'click', { selector: '#btn' })).text), '돌려준 뒤 조작 실패')
    // 하던 동작 중간에 넘겨받아도 다음 단계는 하지 않는다
    const mid = call('t', 'batch', { actions: [{ action: 'wait', text: '없는 글', timeout_sec: 1 }, { action: 'type', selector: '#t', text: 'NO' }], stop_on_error: false })
    await sleep(300)
    b.hold(tab.id, true)
    await sleep(1200)
    const v = await tab.wc.executeJavaScript("document.querySelector('#t').value")
    b.hold(tab.id, false)
    await mid
    ok(v === '사용자', '넘겨받은 뒤 입력함: ' + v)
    done('t')
  })

  test('12 사용자 탭: 여러 개, 쪽 안 찾기, 이 탭만 확대, 방문은 사용자 탭만 알린다', async () => {
    visits.length = 0
    b.show(raw.userTabs()[0].id)
    b.newTab()
    ok(raw.userTabs().length === 2, '새 탭이 안 열림')
    const wc = raw.shown.wc
    await wc.loadURL(BASE + '/text')
    const found = new Promise<any>((r) => wc.on('found-in-page', (_e: unknown, x: any) => x.finalUpdate && r(x)))
    b.find('사과')
    ok((await found).matches === 3, '찾은 수가 다름')
    b.stopFind()
    await call('z', 'navigate', { url: BASE + '/page?i=4' })
    b.show(raw.userTabs()[1].id)
    b.zoom(0.1)
    b.zoom(0.1)
    ok(Math.abs(wc.getZoomFactor() - 1.2) < 0.01, '확대 안 됨 ' + wc.getZoomFactor())
    ok((tabsOf('z')[0] as any).wc.getZoomFactor() === 1, '에이전트 탭도 확대됨')
    ok(/HIT-4/.test((await call('z', 'click', { selector: '#btn' })).text), '확대 뒤 클릭이 어긋남')
    ok(visits.some((u) => u.endsWith('/text')) && !visits.some((u) => u.includes('/page')), '방문 알림: ' + visits.join(' '))
    ok(raw.active === raw.userTabs()[1].id, '사용자가 보던 탭을 바꿈')
    b.closeTab(raw.userTabs()[1].id)
    ok(raw.userTabs().length === 1, '탭이 안 닫힘')
    done('z')
  })

  test('14 구글이 로그인을 막은 화면에서만 알리고, 열 주소에 토큰이 없다', async () => {
    // 구글에 접속하지 않는다: https 요청을 모두 가짜 페이지로 답한다
    const ses = session.defaultSession
    const states: any[] = []
    const send = win.webContents.send
    win.webContents.send = (ch: string, d: any) => void (ch === 'browser:state' && states.push(d))
    ses.protocol.handle('https', () => new Response('<title>fake</title>', { headers: { 'content-type': 'text/html' } }))
    try {
      b.show(raw.userTabs()[0].id)
      const wc = b.webContents
      await wc.loadURL('https://app.example.com/start?code=SECRET')
      ok(!states.at(-1).loginBlocked && b.outsidePage() === null, '보통 페이지에서 알림')
      await wc.loadURL('https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fmail.google.com%2Fmail%2F')
      ok(!states.at(-1).loginBlocked && b.outsidePage() === null, '로그인 첫 화면에서 알림')
      // 구글 화면은 문서를 새로 열지 않고 주소만 바꾸기도 한다
      await wc.executeJavaScript(`history.pushState(0, '', '/v3/signin/rejected?continue=https%3A%2F%2Fmail.google.com%2Fmail%2F&TL=SECRET')`)
      await sleep(100)
      ok(states.at(-1).loginBlocked === 'default', '거부 화면에서 알리지 않음')
      ok(b.outsidePage() === 'https://mail.google.com/mail/', '가려던 곳이 아님: ' + b.outsidePage())
      await wc.loadURL('https://accounts.google.com/signin/rejected?rrk=46')
      ok(b.outsidePage() === 'https://app.example.com/start', '로그인을 시작한 페이지가 아님: ' + b.outsidePage())
      await wc.loadURL('https://app.example.com/start')
      ok(!states.at(-1).loginBlocked, '다른 사이트로 가도 알림이 남음')
      // 로그인 팝업은 연 페이지를 물려받는다
      await wc.executeJavaScript(`void window.open('https://accounts.google.com/signin/rejected')`, true)
      await sleep(400)
      ok(raw.userTabs().length === 2 && b.outsidePage() === 'https://app.example.com/start', '팝업: ' + b.outsidePage())
      b.closeTab(raw.userTabs()[1].id)
    } finally {
      ses.protocol.unhandle('https')
      win.webContents.send = send
      await b.webContents.loadURL('about:blank')
    }
  })

  filledTests(call, done)
  const inPage = async (id: string, expr: string) => (await (await builtinProvider(() => b, 2500).tab({ id: 'e2e-' + id, title: 'e2e ' + id })).cdp<{ result: { value: unknown } }>('Runtime.evaluate', { expression: expr, returnByValue: true })).result.value
  pinTests(k, inPage, done)
  test('15 폰 시트: 누르는 순간 표시가 잠깐 보이고, 준비 전에 누른 것은 보내지 않고 알린다', async () => {
    const w = new BrowserWindow({ show: false, width: 390, height: 800, webPreferences: { contextIsolation: true, sandbox: true } })
    try {
      await w.loadURL('data:text/html,<meta charset=utf-8><body>')
      const r = await w.webContents.executeJavaScript(`(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms))
        const st = document.createElement('style'); st.textContent = ${JSON.stringify(PIN_CSS)}; document.head.append(st)
        const s = document.createElement('script'); s.textContent = ${JSON.stringify(PIN_JS)}; document.head.append(s)
        const cv = document.createElement('canvas'); cv.width = 300; cv.height = 400
        const image = cv.toDataURL(), sent = []
        let seq = 1
        RidePin.init({ rpc: async (m, a) => {
          if (m === 'pin.open') return { info: { id: 'i', mode: 'pad', origin: 'https://a.example', purpose: 'x', expiresAt: Date.now() + 60000 }, token: 't', view: 'v', frame: { seq, image, w: 300, h: 400 } }
          if (m === 'pin.press') { sent.push(a); await wait(100); return { state: 'pressed', frame: { seq: ++seq, image, w: 300, h: 400 } } }
          return { ok: true }
        } })
        RidePin.event('pin:request', [{ id: 'i', mode: 'pad', origin: 'https://a.example', purpose: 'x', expiresAt: Date.now() + 60000 }])
        await wait(300)
        const img = document.querySelector('.pin-pad img'), b = img.getBoundingClientRect()
        const tap = () => ['pointerdown', 'click'].forEach((t) => img.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: b.left + b.width / 2, clientY: b.top + b.height / 4 })))
        const marks = () => document.querySelectorAll('.pin-tap').length, msg = () => document.querySelector('.pin-msg').textContent
        const o = {}
        tap(); o.now = marks()
        tap(); o.early = msg(); o.sent1 = sent.length
        await wait(130); tap(); o.sent2 = sent.length; o.after = msg()
        await wait(400); o.gone = marks(); tap(); o.sent3 = sent.length
        await wait(300); o.end = msg()
        return o
      })()`)
      ok(r.now === 1 && r.gone === 0, '표시: ' + JSON.stringify(r))
      ok(r.sent1 === 1 && r.sent2 === 1 && r.sent3 === 2, '보낸 수: ' + JSON.stringify(r))
      ok(/들어가지 않았/.test(r.early) && /들어가지 않았/.test(r.after) && !/들어가지 않았/.test(r.end), '안내: ' + JSON.stringify(r))
    } finally {
      w.destroy()
    }
  })
  pinSpeed(() => builtinProvider(() => b, 2500), inPage, done, (src) => win.webContents.executeJavaScript(`(async () => { const t = performance.now(), i = new Image(); i.src = ${JSON.stringify(src)}; await i.decode(); return performance.now() - t })()`))
  pinPhone(() => builtinProvider(() => b, 2500), done)
  test('13 패널을 숨긴 채로도 비밀값을 가리고 찍는다', async () => {
    await call('k', 'navigate', { url: BASE + '/filled' })
    await call('k', 'fill_secret', { selector: '[name=number]', name: 'TEST_PHONE' })
    b.setBounds(null)
    try {
      await sleep(600)
      const r = await call('k', 'screenshot')
      ok(!r.err && /\[image \d{4,}\]/.test(r.text) && r.ms < 3000, `${r.ms}ms ${r.text.slice(0, 200)}`)
    } finally {
      b.setBounds(slot)
      done('k')
    }
  })

  const bad = await runAll()
  app.exit(bad ? 1 : 0)
})
