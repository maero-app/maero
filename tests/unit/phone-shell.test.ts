// 폰 화면 뼈대: 하단 탭 3개, 첫 화면, 입력란 두 줄·크게 쓰기, 알림 묶음, 승인 카드의 도구 이름, 바뀐 말
import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { RemoteServer } from '../../src/main/remote/server'
import { makeCall } from '../../src/main/remote/service'
import { freePort, openServer } from './helpers/port'

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const APP = String(ASSETS['/app.js'].body)
const HTML = String(ASSETS['/index.html'].body)
const CSS = String(ASSETS['/app.css'].body)
const cut = (a: string, b: string): string => {
  const i = APP.indexOf(a), j = APP.indexOf(b, i)
  assert.ok(i >= 0 && j > i, `잘라 낼 곳을 찾지 못함: ${a}`)
  return APP.slice(i, j)
}
const nop = (): void => {}

test('하단 탭은 채팅·승인·설정 세 개이고 이 순서다', () => {
  const nav = HTML.slice(HTML.indexOf('id="tabs"'), HTML.indexOf('</nav>'))
  assert.deepEqual([...nav.matchAll(/id="tab-(\w+)"/g)].map((m) => m[1]), ['chats', 'perms', 'settings'])
  assert.deepEqual([...nav.matchAll(/<span[^>]*>([가-힣]+)<\/span>/g)].map((m) => m[1]), ['채팅', '승인', '설정'])
  assert.match(APP, /tab: 'chats'/)
})

function composer(lines: number, value: string) {
  const cls = new Set<string>()
  const sel: number[] = [3, 5]
  const input: Any = { value, style: {}, get scrollHeight() { return lines * 22 + 20 }, get selectionStart() { return sel[0] }, get selectionEnd() { return sel[1] }, focus: nop, setSelectionRange: (a: number, z: number) => { sel[0] = a; sel[1] = z } }
  const form: Any = { classList: { toggle: (k: string, on: boolean) => void (on ? cls.add(k) : cls.delete(k)), contains: (k: string) => cls.has(k) } }
  const msgs: Any = { scrollHeight: 1000, scrollTop: 600, clientHeight: 400 }
  const big: Any = { hidden: true, attrs: {} as Any, setAttribute(k: string, v: string) { this.attrs[k] = v }, querySelector: () => ({ setAttribute: nop }) }
  const at: Any = { '#input': input, '#composer': form, '#msgs': msgs, '#bigBtn': big, '#stop': { hidden: true } }
  const st: Any = { mode: '' }
  const api = new Function('$', 'st', 'getComputedStyle', 'document', cut('  function nearEnd() {', '  function noteScroll() {') + 'var prog = { el: {} };' + cut('  function growInput() {', '  // 버튼을 눌러도 입력란이') + '\nreturn { growInput, setBig }')(
    (q: string) => at[q], st, () => ({ maxHeight: '170px', lineHeight: '22px', paddingTop: '10px', paddingBottom: '10px' }), { activeElement: input })
  return { api, cls, input, msgs, big, st, sel, stop: at['#stop'] }
}

test('입력란: 비면 한 줄, 쓰면 두 줄, 네 줄을 넘으면 크게 쓰기 버튼. 읽던 자리를 지킨다', () => {
  const e = composer(1, '')
  e.api.growInput()
  assert.deepEqual([...e.cls], [])
  e.st.mode = 'image'
  e.api.growInput()
  assert.deepEqual([...e.cls], ['two'], '켠 기능 이름이 보이게')
  const r = composer(1, '')
  r.stop.hidden = false
  r.api.growInput()
  assert.deepEqual([...r.cls], ['two'], '실행 중에는 비어 있어도 두 줄이라 안내 글과 중단이 함께 보인다')
  const a = composer(1, '가')
  a.api.growInput()
  assert.deepEqual([[...a.cls], a.big.hidden], [['two'], true])
  a.msgs.scrollHeight = 1040
  a.api.growInput()
  assert.equal(a.msgs.scrollTop, 1040, '맨 아래를 보던 중이면 따라간다')
  a.msgs.scrollTop = 100
  a.api.growInput()
  assert.equal(a.msgs.scrollTop, 100, '위를 읽는 중이면 그대로')
  const four = composer(4, 'x'), five = composer(5, 'x')
  four.api.growInput(); five.api.growInput()
  assert.deepEqual([four.big.hidden, five.big.hidden], [true, false])
})

test('크게 쓰기: 켜고 꺼도 커서 자리가 그대로이고, 누르는 동안 키보드가 내려가지 않는다', () => {
  const c = composer(6, '긴 글'.repeat(20))
  c.api.setBig(true)
  assert.ok(c.cls.has('big'))
  assert.deepEqual(c.sel, [3, 5])
  assert.equal(c.big.attrs['aria-pressed'], 'true')
  c.api.setBig(false)
  assert.ok(!c.cls.has('big'))
  assert.deepEqual(c.sel, [3, 5])
  assert.match(APP, /\$\('#bigBtn'\)\.addEventListener\('mousedown', function \(e\) \{ e\.preventDefault\(\) \}\)/)
  assert.match(CSS, /#composer\.big\{/)
})

test('알림 종류: 읽기만 해서는 바뀌지 않고, 묶은 줄은 일부만 켜진 것을 알린다', () => {
  const js = String(ASSETS['/push.js'].body)
  assert.match(js, /\[\['quit'\], '/)
  assert.match(js, /indeterminate = on > 0 && on < r\.keys\.length/)
  assert.equal(js.split("api('POST', '/api/push/prefs'").length, 2)
  assert.match(js, /i\.onchange = function \(\) \{\s+var patch/)
  assert.ok(!/__[A-Z_]+__/.test(js))
})

test('승인 카드: 이 앱의 도구만 사람 말로 바꾸고, 명령은 자르지 않으며 원문은 접어 둔다', () => {
  const win: Any = {}
  vm.runInNewContext(String(ASSETS['/permsum.js'].body), { window: win })
  const PS = win.RidePermSum
  assert.equal(PS.name('Bash'), '명령 실행')
  assert.equal(PS.name('mcp__maero__browser_click'), '웹에서 누르기')
  assert.equal(PS.name('mcp__other__browser_click'), 'other__browser_click', '다른 서버의 도구를 우리 것처럼 보이지 않는다')
  assert.equal(PS.name('constructor'), 'constructor')
  const long = 'echo ' + 'x'.repeat(500) + ' && rm -rf build'
  assert.ok(PS.card('Bash', long).text.endsWith('rm -rf build'))
  const j = PS.card('Edit', JSON.stringify({ file_path: '/a/b/c/d.ts', old_string: 'x', new_string: 'y' }))
  assert.match(j.text, /고치기: …\/c\/d\.ts/)
  assert.match(j.raw, /new_string/)
  assert.match(PS.card('mcp__other__pay', '{"amount":5}').text, /"amount": 5/, '모르는 도구는 원문이 바로 보인다')
})

test('늦게 뜬 이미지: 맨 아래를 보던 중이면 다시 맞추고, 위로 올려 읽는 중이면 그대로 둔다', () => {
  const box: Any = { scrollHeight: 1000, scrollTop: 600, clientHeight: 400 }
  let more = 0
  const api = new Function('$', 'st', 'moreMsgs', cut('  var stuck = true, lastTop = 0', '  function renderStrip() {') + '\nvar prog = { el: {} }\nreturn { noteScroll, lateImage }')(() => box, {}, () => more++)
  api.noteScroll()
  box.scrollHeight = 1500
  api.noteScroll() // 이미지가 먼저 뜨고 스크롤 이벤트가 뒤늦게 와도 맨 아래로 본다
  api.lateImage()
  assert.equal(box.scrollTop, 1500)
  box.scrollTop = 300
  api.noteScroll()
  box.scrollHeight = 2000
  api.lateImage()
  assert.equal(box.scrollTop, 300, '읽던 자리를 옮기지 않는다')
  assert.equal(more, 1, '맨 위 가까이 올리면 이전 대화를 더 받는다')
  assert.match(APP, /addEventListener\('load', lateImage, true\)/)
  assert.match(APP, /new ResizeObserver\(lateImage\)\.observe\(\$\('#msgs'\)\)/, '대화 칸 높이가 바뀔 때도 맞춘다')
})

test('뺀 기능: 스크립트·화면이 없고 서버도 그 주소와 요청을 모른다', async () => {
  for (const p of ['/album.js', '/screen.js', '/conv.js', '/batch.js', '/worklet.js']) assert.ok(!(p in ASSETS), p)
  assert.doesNotMatch(HTML, /id="(tab-screen|albumBtn|convBtn)"/)
  const call = makeCall({ chatList: () => [], permPending: () => [] } as never)
  for (const m of ['album.list', 'album.add', 'images.list', 'screen.start', 'screen.input', 'conv.start', 'chats.batchSend', 'ide.restart', 'widget.tokens']) await assert.rejects(call(m, []), /unknown method/, m)
  const port = freePort(), token = 'ab'.repeat(32)
  const srv = new RemoteServer({ port, token: () => token, call, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true })
  await openServer(srv)
  try {
    const get = (path: string, method = 'GET') => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { Authorization: `Bearer ${token}`, Origin: `http://127.0.0.1:${port}` } }).then((r) => r.status)
    assert.equal(await get('/api/status'), 200)
    for (const p of ['/api/album', '/api/album/thumb/x', '/api/widget/summary', '/api/widget/tokens', '/api/file/a/b', '/api/screen/x', '/api/conv']) assert.equal(await get(p), 404, p)
    assert.equal(await get('/api/album?name=a.png', 'POST'), 404)
  } finally {
    await srv.stop()
  }
})
