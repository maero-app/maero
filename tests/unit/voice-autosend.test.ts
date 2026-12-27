import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { VOICE_JS, VOICE_CSS } from '../../src/main/remote/voice-client'
import { ASSETS } from '../../src/main/remote/mobile-ui'

/** voice.js를 가짜 브라우저에서 돌린다. 녹음은 가짜 MediaRecorder, 변환은 가짜 fetch */
function harness(opts: { reply?: () => Promise<{ status: number; json: () => Promise<unknown> }>; auto?: string | null; submit?: boolean } = {}) {
  let now = 1_000_000
  const store: Record<string, string> = {}
  if (opts.auto != null) store['maero.voiceAutoSend'] = opts.auto
  const mkEl = (tag: string) => {
    const e: Record<string, unknown> = { tagName: tag, hidden: false, textContent: '', className: '', attrs: {} as Record<string, string>, children: [] as unknown[] }
    e.setAttribute = (k: string, v: string) => ((e.attrs as Record<string, string>)[k] = v)
    e.appendChild = (c: unknown) => (e.children as unknown[]).push(c)
    return e
  }
  const listeners: ((e: unknown) => void)[] = []
  const sent: string[] = []
  const input = {
    value: '',
    form: { parentNode: { insertBefore: () => {} } },
    oninput: () => {},
    addEventListener: (t: string, f: (e: unknown) => void) => { if (t === 'input') listeners.push(f) },
    /** 사용자가 직접 입력한 것처럼 input 이벤트를 낸다 */
    type(v: string) { this.value = v; listeners.forEach((f) => f({})) }
  }
  const mic = mkEl('button') as Record<string, unknown> & { onclick: () => void }
  const status: { text: string; kind: string }[] = []
  class Rec {
    static isTypeSupported() { return true }
    mimeType = 'audio/mp4'
    state = 'inactive'
    ondataavailable: (e: unknown) => void = () => {}
    onstop: () => void = () => {}
    start() { this.state = 'recording' }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: { size: 4000 } }); this.onstop() }
  }
  class FakeBlob { size: number; constructor(parts: { size: number }[]) { this.size = parts.reduce((a, p) => a + p.size, 0) } }
  const reply = opts.reply ?? (() => Promise.resolve({ status: 200, json: () => Promise.resolve({ text: '안녕하세요' }) }))
  const win: Record<string, unknown> = {
    isSecureContext: true,
    MediaRecorder: Rec,
    localStorage: { getItem: (k: string) => (k in store ? store[k] : null), setItem: (k: string, v: string) => (store[k] = v) }
  }
  const doc = {
    createElement: (t: string) => {
      const e = mkEl(t)
      // 상태 줄(#voiceStatus)의 글자를 기록한다(say()는 글자 다음에 class를 정한다)
      return new Proxy(e, { set(o, k, v) { (o as Record<string | symbol, unknown>)[k] = v; if (k === 'textContent' && v) status.push({ text: String(v), kind: String(o.className || '') }); if (k === 'className' && status.length) status[status.length - 1].kind = String(v); return true } })
    },
    addEventListener: () => {},
    hidden: false
  }
  const ctx = vm.createContext({
    window: win,
    document: doc,
    navigator: { mediaDevices: { getUserMedia: () => Promise.resolve({ getTracks: () => [] }) } },
    localStorage: win.localStorage,
    MediaRecorder: Rec,
    Blob: FakeBlob,
    Event: class {},
    fetch: () => reply(),
    Date: { now: () => now },
    setTimeout: (f: () => void, ms: number) => (ms >= 1000 ? 0 : setTimeout(f, ms)),
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {}
  })
  vm.runInContext(VOICE_JS, ctx)
  const RV = win.RideVoice as { attach: (o: unknown) => void; card: () => Record<string, unknown>; autoSend: () => boolean }
  RV.attach({ mic, input, submit: opts.submit === false ? undefined : () => sent.push(input.value) })
  const tick = () => new Promise((r) => setImmediate(r))
  return {
    input, sent, status, store, RV,
    /** 마이크 켜기, 말하기(2초), 마이크 끄기 */
    async speak() { mic.onclick(); await tick(); await tick(); now += 2000; mic.onclick() },
    tick: async () => { for (let i = 0; i < 6; i++) await tick() }
  }
}

test('음성 자동 전송: 마이크를 끄고 변환된 글자가 들어오면 바로 보낸다 (기본 켜짐)', async () => {
  const h = harness()
  assert.equal(h.RV.autoSend(), true)
  await h.speak()
  await h.tick()
  assert.deepEqual(h.sent, ['안녕하세요'])
  assert.ok(h.status.some((s) => s.text === '보냈어요.'))
})

test('음성 자동 전송: 변환 중에 입력창을 직접 고치면 보내지 않고 글자만 넣는다', async () => {
  let done: (v: { status: number; json: () => Promise<unknown> }) => void = () => {}
  const h = harness({ reply: () => new Promise((r) => (done = r)) })
  await h.speak()
  await h.tick()
  h.input.type('잠깐 고칠게')
  done({ status: 200, json: () => Promise.resolve({ text: '안녕하세요' }) })
  await h.tick()
  assert.deepEqual(h.sent, [])
  assert.equal(h.input.value, '잠깐 고칠게 안녕하세요')
  assert.ok(h.status.some((s) => s.text.includes('자동으로 보내지 않아요')))
})

test('음성 자동 전송: 빈 결과·변환 실패·네트워크 오류면 보내지 않고 안내만', async () => {
  const empty = harness({ reply: () => Promise.resolve({ status: 200, json: () => Promise.resolve({ text: '   ' }) }) })
  await empty.speak(); await empty.tick()
  assert.deepEqual(empty.sent, [])
  assert.equal(empty.input.value, '')
  assert.ok(empty.status.some((s) => s.kind === 'bad' && s.text.includes('알아듣지 못했어요')))

  const bad = harness({ reply: () => Promise.resolve({ status: 500, json: () => Promise.resolve({ message: '변환 엔진 오류' }) }) })
  await bad.speak(); await bad.tick()
  assert.deepEqual(bad.sent, [])
  assert.ok(bad.status.some((s) => s.kind === 'bad' && s.text.includes('변환 엔진 오류')))

  const off = harness({ reply: () => Promise.reject(new Error('net')) })
  await off.speak(); await off.tick()
  assert.deepEqual(off.sent, [])
  assert.ok(off.status.some((s) => s.kind === 'bad'))
})

test('음성 자동 전송: 설정을 끄면 예전처럼 입력창에 넣기만 한다, 설정 카드 토글이 값을 저장한다', async () => {
  const h = harness({ auto: '0' })
  assert.equal(h.RV.autoSend(), false)
  await h.speak(); await h.tick()
  assert.deepEqual(h.sent, [])
  assert.equal(h.input.value, '안녕하세요')
  assert.ok(h.status.some((s) => s.text.includes('확인하고 보내세요')))

  const card = h.RV.card()
  const label = (card.children as Record<string, unknown>[])[0]
  const cb = (label.children as Record<string, unknown>[])[0] as { checked: boolean; onchange: () => void; type: string }
  assert.equal(cb.type, 'checkbox')
  assert.equal(cb.checked, false)
  cb.checked = true; cb.onchange()
  assert.equal(h.store['maero.voiceAutoSend'], '1')
  assert.equal(h.RV.autoSend(), true)
})

test('음성 자동 전송: 폰 화면이 보내기 버튼과 같은 경로(composer submit)로 보내고, 설정 시트에 토글을 둔다', () => {
  const js = ASSETS['/app.js'].body.toString()
  assert.match(js, /RideVoice\.attach\(\{ mic: \$\('#mic'\), input: \$\('#input'\), submit: function \(\) \{ \$\('#composer'\)\.onsubmit\(/)
  assert.match(js, /voice: \['음성 입력', function \(\) \{ return RideVoice\.card\(\) \}\]/)
  // 토글 줄은 44px 터치 영역, 이모지·템플릿 문법 없음
  assert.match(VOICE_CSS, /\.vset \.vrow\{[^}]*min-height:var\(--tap\)/)
  assert.ok(!VOICE_JS.includes('`') && !VOICE_JS.includes('${'))
})
