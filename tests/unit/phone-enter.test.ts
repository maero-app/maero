// 폰 입력칸 Enter: 외부 키보드는 보내기, 화면 키보드는 줄바꿈, 한글 조합 중에는 글자를 끝낸 뒤 한 번만 보내기
import test from 'node:test'
import assert from 'node:assert/strict'
import { ENTER_JS } from '../../src/main/remote/enter-client'
import { ASSETS } from '../../src/main/remote/mobile-ui'

type Ev = Record<string, unknown> & { stopped?: boolean; preventDefault?: () => void }
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function field(value = '', kb = false) {
  const on: Record<string, ((e: Ev) => void)[]> = {}
  const t = { value, addEventListener: (k: string, f: (e: Ev) => void) => { (on[k] ??= []).push(f) } }
  const sent: string[] = []
  const win: { RideEnter?: { bind: (t: unknown, f: () => void) => void } } = {}
  new Function('window', 'document', ENTER_JS)(win, { documentElement: { classList: { contains: (c: string) => c === 'kb' && kb } } })
  // 실제 보내기처럼 빈 글은 무시하고 칸을 비운다
  win.RideEnter!.bind(t, () => { if (t.value.trim()) { sent.push(t.value); t.value = '' } })
  const fire = (k: string, e: Ev = {}): boolean => { e.preventDefault = () => { e.stopped = true }; for (const f of on[k] ?? []) f(e); return !!e.stopped }
  const enter = (o: Ev = {}): boolean => fire('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, ...o })
  return { t, sent, fire, enter }
}

test('외부 키보드 Enter와 Cmd+Enter는 보내고, Shift·Option+Enter는 줄바꿈으로 남긴다', () => {
  const f = field('안녕')
  assert.equal(f.enter({ shiftKey: true }), false)
  assert.equal(f.enter({ altKey: true }), false)
  assert.deepEqual(f.sent, [])
  assert.equal(f.enter(), true)
  f.t.value = '둘째'
  assert.equal(f.enter({ metaKey: true }), true)
  assert.deepEqual(f.sent, ['안녕', '둘째'])
})

test('화면 키보드가 떠 있으면(.kb) Enter는 줄바꿈이고 Cmd+Enter만 보낸다', () => {
  // iOS는 화면 키보드의 Enter도 code 'Enter'로 보낸다. 화면 높이로만 가를 수 있다
  const f = field('글', true)
  assert.equal(f.enter(), false)
  assert.equal(f.fire('beforeinput', { inputType: 'insertLineBreak' }), false)
  assert.deepEqual(f.sent, [])
  assert.equal(f.enter({ metaKey: true }), true)
  assert.deepEqual(f.sent, ['글'])
})

test('화면이 줄지 않아도 글자 키의 code가 비었으면 화면 키보드로 보고, 칸을 떠나면 다시 판단한다', () => {
  const f = field('글')
  f.fire('keydown', { key: 'ㅎ', code: 'Unidentified', keyCode: 0 })
  assert.equal(f.enter(), false)
  f.fire('keydown', { key: 'ㅎ', code: 'KeyG', keyCode: 71 })
  assert.equal(f.enter(), true)
  f.t.value = '다음'
  f.fire('keydown', { key: 'ㅎ', code: '', keyCode: 0 }); f.fire('blur')
  assert.equal(f.enter(), true)
  assert.equal(f.enter({ code: '' }), false)
  assert.deepEqual(f.sent, ['글', '다음'])
})

test('빈 글과 길게 누른 반복 Enter는 줄도 넣지 않고 다시 보내지도 않는다', () => {
  const f = field('')
  assert.equal(f.enter(), true)
  f.t.value = '한 번'
  f.enter()
  f.t.value = '이어 쓴 글'
  assert.equal(f.enter({ repeat: true }), true)
  assert.deepEqual(f.sent, ['한 번'])
})

test('한글 조합 중 Enter: 글자가 끝난 뒤 한 번만 보내고 줄을 넣지 않는다', async () => {
  const f = field('안녀')
  f.fire('compositionstart')
  f.fire('compositionupdate', { data: '녕' })
  assert.equal(f.enter({ keyCode: 229, isComposing: true }), true)
  assert.equal(f.fire('beforeinput', { inputType: 'insertLineBreak' }), true)
  assert.deepEqual(f.sent, [])
  f.t.value = '안녕'
  f.fire('compositionend', { data: '녕' })
  f.enter()
  await wait(160)
  assert.deepEqual(f.sent, ['안녕'])
  assert.equal(f.t.value, '')
})

test('compositionend가 Enter보다 먼저 와도 한 번만 보낸다', async () => {
  const f = field('안녕')
  f.fire('compositionstart')
  f.fire('compositionupdate', { data: '녕' })
  f.fire('compositionend', { data: '녕' })
  f.enter({ keyCode: 229 })
  await wait(20)
  assert.deepEqual(f.sent, ['안녕'])
})

test('일본어·중국어 조합 중 Enter는 입력기에 맡긴다', async () => {
  const f = field('日本')
  f.fire('compositionstart')
  f.fire('compositionupdate', { data: 'にほん' })
  assert.equal(f.enter({ keyCode: 229, isComposing: true }), false)
  f.fire('compositionend', { data: '日本' })
  await wait(160)
  assert.deepEqual(f.sent, [])
})

test('채팅 입력칸이 공통 Enter 처리를 쓰고, 화면 키보드 표시는 줄바꿈이다', () => {
  const html = String(ASSETS['/index.html'].body)
  assert.ok(html.indexOf('/enter.js') > 0 && html.indexOf('/enter.js') < html.indexOf('/app.js'))
  assert.equal(String(ASSETS['/enter.js'].body), ENTER_JS)
  assert.ok(!html.includes('enterkeyhint="send"'))
  assert.match(String(ASSETS['/app.js'].body), /RideEnter\.bind\(\$\('#input'\)/)
})

test('확인 시트가 떠 있으면 Esc가 뒤의 저장소를 닫지 않고, iOS 기본 확인창을 쓰지 않는다', () => {
  assert.match(String(ASSETS['/snippets.js'].body), /e\.key === 'Escape' && [^\n]*\(!cf \|\| cf\.hidden\)/)
  assert.doesNotMatch(String(ASSETS['/push.js'].body), /[^.\w]confirm\(/)
})

test('저장소 이름 칸 Enter는 내용 칸으로 가고, 한글 조합을 끝내는 Enter는 넘기지 않는다', () => {
  const src = String(ASSETS['/snippets.js'].body)
  const at = src.indexOf('name.onkeydown = '), code = src.slice(at, src.indexOf('\n', at))
  let moved = 0
  const name: { onkeydown?: (e: Ev) => void } = {}
  new Function('name', 'ta', code)(name, { focus: () => { moved++ } })
  const key = (o: Ev): void => name.onkeydown!({ key: 'Enter', keyCode: 13, preventDefault: () => {}, ...o })
  key({ isComposing: true }); key({ keyCode: 229 }); key({ key: 'a' })
  assert.equal(moved, 0)
  key({})
  assert.equal(moved, 1)
})

test('새 대화 안내가 지금 모델을 고르는 자리(제목 아래 줄)를 가리킨다', () => {
  assert.doesNotMatch(String(ASSETS['/app.js'].body), /입력창 위에서 고를 수/)
})
