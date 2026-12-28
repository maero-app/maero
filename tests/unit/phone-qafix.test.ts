import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeCall } from '../../src/main/remote/service'
import { parsePhoneMetrics, PhoneMetricsLog } from '../../src/main/remote/phone-metrics'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { MARKDOWN_JS, MARKDOWN_CSS } from '../../src/main/remote/markdown-client'
import { PUSH_JS, PUSH_CSS } from '../../src/main/remote/push-client'
import { SECRET_CSS } from '../../src/main/remote/secret-client'
import { ICONS } from '../../src/main/remote/icons'

// 폰 디자인 검수 수정을 지킨다.

const app = () => String(ASSETS['/app.js'].body)
const css = () => String(ASSETS['/app.css'].body)
const html = () => String(ASSETS['/index.html'].body)
const rule = (c: string, sel: string) => { const i = c.indexOf('\n' + sel + '{'); assert.ok(i >= 0, sel); return c.slice(i, c.indexOf('}', i)) }

test('C1: 키보드 판정은 폭으로 묶는다 (375x667에서 키보드 높이 287 < 폭 375를 가로로 잘못 보지 않게)', () => {
  const a = app()
  assert.ok(!/innerWidth > window\.innerHeight \? 'l' : 'p'/.test(a), '폭 > 높이로 방향을 고르지 않는다')
  assert.match(a, /var wk = 'w' \+ Math\.round\(window\.innerWidth\)/)
  assert.match(a, /h < fullH\[wk\] \* 0\.8/)
  // 같은 폭 기준으로 375x667 → 287을 다시 계산해 본다
  const fullH: Record<string, number> = {}
  const kb = (w: number, h: number, inner: number, focused: boolean) => {
    const k = 'w' + w
    fullH[k] = Math.max(fullH[k] || 0, h, focused ? 0 : inner)
    return h < fullH[k] * 0.8
  }
  assert.equal(kb(375, 667, 667, false), false)
  assert.equal(kb(375, 287, 287, true), true)
  assert.equal(kb(667, 375, 375, false), false, '가로로 돌리면 폭이 달라 따로 잰다')
})

test('C1: 키보드 중에는 헤더를 제목 한 줄(44px)로 접고 대기 칩을 숨긴다', () => {
  const c = css(), a = app()
  assert.match(c, /\.kb \.chat-bar\{min-height:calc\(var\(--top\) \+ 44px\)\}/)
  assert.match(c, /\.kb #headBtn\{display:none\}/)
  assert.match(a, /qb\.hidden = inView\('\.mwrap\.queued'\) \|\| document\.documentElement\.classList\.contains\('kb'\)/)
  assert.match(a, /document\.documentElement\.classList\.toggle\('kb', kb\); syncStrip\(\)/)
  // 보이는 것이 없으면 작업 줄을 접는다(빈 44px 줄이 남지 않게)
  assert.match(html(), /<div id="strip" class="none" role="status">/)
  assert.match(c, /#strip:not\(\.none\)\{min-height:44px\}/)
  assert.match(c, /#strip \.qbtn\[hidden\]\{display:none\}/)
})

test('제목 줄·연결 띠의 글자는 iOS 상단 흐림 구역(약 105pt) 아래에서 시작한다', () => {
  const c = css()
  assert.match(c, /--top:calc\(var\(--sat\) \+ clamp\(min\(var\(--sat\) \* 9,34px\),var\(--sat\),44px\)\)/)
  const top = (sat: number) => sat + Math.max(Math.min(sat * 9, 34), Math.min(sat, 44))
  assert.equal(top(62), 106)
  assert.equal(top(20), 54, 'iPhone SE: 흐림이 50px 근처까지 내려온다')
  assert.equal(top(0), 0, '사파리 탭·가로 화면에서는 내리지 않는다')
  // 같은 선택자가 여러 번 나오면(linear-css가 덮어씀) 모두 --top을 써야 한다
  const bars = c.match(/\n\.bar\{[^}]*\}/g) ?? []
  assert.equal(bars.length, 2)
  for (const b of bars) assert.match(b, /padding:max\(var\(--top\),1\dpx\)/)
  assert.match(rule(c, '#net'), /padding:max\(var\(--top\),8px\)/)
  assert.match(rule(c, '.chat-bar'), /min-height:calc\(var\(--top\) \+ 52px\);padding:var\(--top\)/)
  assert.match(rule(c, '#moremenu'), /top:calc\(var\(--top\) \+ 52px\)/)
  // 띠가 보이면 띠가 여백을 맡고 머리 줄은 겹쳐 내리지 않는다
  assert.match(c, /#net:not\(\[hidden\]\) ~ \.view \.bar\{padding-top:10px\}/)
  assert.match(c, /#net:not\(\[hidden\]\) ~ \.view \.chat-bar\{padding-top:0;min-height:52px\}/)
  assert.ok(!/\.bar,#net\{position:sticky/.test(c), '효과 없던 sticky는 뺀다')
})

test('바닥: 홈 화면 앱은 키보드가 닫히면 화면 끝까지 채우고, 막대 아래에는 홈 표시줄 여백만 남긴다', () => {
  const c = css()
  assert.match(c, /\n\.full #app\{height:min\(100lvh,calc\(100dvh \+ var\(--sat\)\)\)\}/)
  assert.match(rule(c, '#app'), /height:var\(--vh,100dvh\)/)
  for (const s of ['#tabs', '#pickbar', '#composer']) assert.match(c, new RegExp('\\n' + s + '\\{margin:0 [^;]* max\\(var\\(--sab\\),8px\\)'))
})

// app.js의 fit()만 떼어 가짜 화면으로 돌린다
function runFit(standalone: boolean) {
  const a = app()
  const src = a.slice(a.indexOf('  var fullH = {}'), a.indexOf('  // 시트 안 입력란에 포커스가'))
  const cls = new Set<string>(), vars: Record<string, string> = {}
  const on: Record<string, () => void> = {}, clock = { now: 10_000 }
  const document = {
    addEventListener: (k: string, f: () => void) => { on[k] = f },
    activeElement: null as { tagName: string } | null,
    documentElement: {
      style: { setProperty: (k: string, v: string) => { vars[k] = v } },
      classList: { contains: (k: string) => cls.has(k), toggle: (k: string, on: boolean) => void (on ? cls.add(k) : cls.delete(k)) }
    }
  }
  const window = { innerWidth: 402, innerHeight: 812, visualViewport: { height: 812, offsetTop: 0 }, scrollTo() {} }
  const ctx: Record<string, unknown> = { window, document, navigator: { standalone }, syncStrip() {}, keepFocusVisible() {}, $: () => ({ content: '' }), setTimeout() {}, Date: { now: () => clock.now } }
  runInNewContext(src + '\nthis.fit = fit', ctx)
  return (h: number, focused: boolean, sinceFocus?: number) => {
    window.visualViewport.height = h
    document.activeElement = focused ? { tagName: 'TEXTAREA' } : null
    if (sinceFocus !== undefined) { on.focusin(); clock.now += sinceFocus; (ctx.fit as () => void)(); return { full: cls.has('full'), kb: cls.has('kb'), vh: vars['--vh'], hw: cls.has('hw'), low: cls.has('low') } }
    ;(ctx.fit as () => void)()
    return { full: cls.has('full'), kb: cls.has('kb'), vh: vars['--vh'] }
  }
}

test('바닥: .full은 홈 화면 앱에서 키보드가 닫혔을 때만 켜지고 키보드 중에는 --vh를 따른다', () => {
  const pwa = runFit(true)
  assert.deepEqual(pwa(812, false), { full: true, kb: false, vh: '812px' })
  assert.deepEqual(pwa(476, true), { full: false, kb: true, vh: '476px' })
  assert.deepEqual(pwa(757, true), { full: false, kb: false, vh: '757px' }, '외장 키보드의 입력 보조 막대')
  assert.equal(pwa(812, true).full, true, '포커스만 있고 줄지 않았으면 바닥까지')
  assert.equal(pwa(874, false).full, true)
  assert.equal(pwa(812, false).full, true, '뷰포트가 다시 짧아져도 바닥까지')
  const tab = runFit(false)
  assert.deepEqual(tab(700, false), { full: false, kb: false, vh: '700px' }, '사파리 탭은 보이는 높이 그대로')
})

test('화면 치수 로그: 알려진 숫자·버전만 남기고 잦은 기록은 버린다', async () => {
  const good = { standalone: true, os: '18_7', safari: '27.2', innerHeight: 812, vvHeight: 812, vvTop: 0, screenHeight: 874, sat: 62, sab: 34, appTop: 0, appBottom: 874, tabsTop: null, tabsBottom: null }
  assert.deepEqual(parsePhoneMetrics({ ...good, token: 'x', text: '대화' }), good)
  assert.equal(parsePhoneMetrics({ ...good, os: 'iPhone 이름' }).os, '')
  for (const bad of [null, [], 'x', { ...good, standalone: 1 }, { ...good, sat: '62' }, { ...good, sat: 1e9 }]) assert.throws(() => parsePhoneMetrics(bad))
  const got: unknown[] = []
  const call = makeCall({ phoneMetrics: (m: unknown) => got.push(m) } as never)
  await call('ui.metrics', [good])
  await assert.rejects(async () => call('ui.metrics', [good, 1]))
  assert.deepEqual(got, [good])
  const dir = mkdtempSync(join(tmpdir(), 'phone-metrics-'))
  try {
    let t = 0
    const log = new PhoneMetricsLog(join(dir, 'logs', 'm.jsonl'), () => t)
    log.write(good); log.write(good); t = 11_000; log.write(good)
    assert.equal(readFileSync(join(dir, 'logs', 'm.jsonl'), 'utf8').trim().split('\n').length, 2)
  } finally { rmSync(dir, { recursive: true, force: true }) }
  const a = app()
  assert.match(a, /if \(metricsSent \|\|/)
  assert.match(a, /\/OS \(\\d\+/, '정규식 역슬래시가 살아 있다')
})

test('C2: 입력창 위 모델 줄을 없애고 헤더 상태 줄을 누르면 모델 시트가 열린다', () => {
  const a = app(), c = css(), h = html()
  assert.ok(!/modelbar|selModel|selEffort/.test(h + c + a), '모델 줄이 남지 않는다')
  assert.match(h, /<button id="headBtn" type="button" aria-haspopup="dialog" aria-controls="msheet"><span id="chatSub" class="sub"><\/span><\/button>/)
  assert.match(h, /<div id="msheet" hidden><\/div>/)
  assert.match(a, /\$\('#headBtn'\)\.onclick = openModelSheet/)
  // 터치 영역은 제목 블록 전체
  assert.match(c, /#headBtn::after\{content:"";position:absolute;inset:0\}/)
  assert.match(rule(c, '.chat-bar .bt'), /position:relative/)
  // 선택지는 라디오 행, 고르면 chat.setModel(세션, 모델, 추론)
  assert.match(a, /r\.setAttribute\('role', 'radio'\); r\.setAttribute\('aria-checked', String\(on\)\)/)
  assert.match(a, /rpc\('chat\.setModel', \[c\.id, model, effort\]\)/)
  assert.match(rule(c, '.mopt'), /min-height:52px/)
  // 실패하면 이전 값으로 되돌린다
  assert.match(a, /c\.model = prev\[0\]; c\.effort = prev\[1\]/)
  // 상태 줄에 모델·추론을 보여 준다
  assert.match(a, /sub\.appendChild\(el\('span', 'mdl', modelLabel\(c, cat\)\)\)/)
  assert.ok(ICONS['chevron-down'])
})

test('C2: 대기 메시지가 대화 화면에 보이면 대기 칩을 숨긴다', () => {
  const a = app()
  assert.match(a, /qb\.hidden = inView\('\.mwrap\.queued'\)/)
  assert.match(a, /\$\('#msgs'\)\.addEventListener\('scroll', syncStrip, \{ passive: true \}\)/)
})

// markdown.js render()를 돌릴 만큼만 흉내 낸 DOM
type FakeEl = { tagName: string; className: string; children: FakeEl[]; attrs: Record<string, string>; textContent: string; type?: string; tabIndex?: number; onclick?: () => void; listeners: Record<string, () => void>; classList: { add(c: string): void; toggle(c: string, on?: boolean): void; contains(c: string): boolean } }
function fakeDoc() {
  const make = (tag: string): FakeEl => {
    const e: FakeEl = {
      tagName: tag.toUpperCase(), className: '', children: [], attrs: {}, listeners: {},
      classList: {
        add: (c) => { if (!e.className.split(' ').includes(c)) e.className = (e.className + ' ' + c).trim() },
        toggle: (c, on) => { const has = e.className.split(' ').includes(c); const want = on === undefined ? !has : on; if (want && !has) e.classList.add(c); if (!want && has) e.className = e.className.split(' ').filter((x) => x !== c).join(' ') },
        contains: (c) => e.className.split(' ').includes(c)
      }
    }
    Object.defineProperty(e, 'textContent', { get: () => e.children.map((k) => k.textContent).join('') || (e as unknown as { _t: string })._t || '', set: (v: string) => { e.children = []; (e as unknown as { _t: string })._t = v } })
    Object.assign(e, {
      appendChild: (k: FakeEl) => { e.children.push(k); return k },
      setAttribute: (k: string, v: string) => { e.attrs[k] = v },
      getAttribute: (k: string) => e.attrs[k],
      addEventListener: (k: string, fn: () => void) => { e.listeners[k] = fn }
    })
    return e
  }
  return { createElement: make, createElementNS: (_ns: string, tag: string) => make(tag), createTextNode: (t: string) => { const n = make('#text'); n.textContent = t; return n } }
}
const find = (e: FakeEl, cls: string): FakeEl | undefined => e.className.split(' ').includes(cls) ? e : e.children.map((k) => find(k, cls)).find(Boolean)

test('C3: 코드 블록에 언어 이름·복사 버튼 머리 줄, 넘치면 오른쪽 페이드', async () => {
  const document = fakeDoc()
  const frames: (() => void)[] = []
  const copied: string[] = []
  const window: Record<string, unknown> = { RideCopy: { copy: (t: string) => { copied.push(t); return Promise.resolve(true) } } }
  runInNewContext(MARKDOWN_JS, { window, document, requestAnimationFrame: (f: () => void) => frames.push(f), setTimeout: () => 0 })
  const MD = window.RideMarkdown as { render(box: FakeEl, t: string): FakeEl }
  const BT = String.fromCharCode(96).repeat(3)
  const box = MD.render(document.createElement('div'), BT + 'ts\nconst x = 1 // 아주 긴 줄\n' + BT)
  const cb = find(box, 'cb')!
  assert.ok(find(cb, 'cbh'), '머리 줄')
  assert.equal(find(cb, 'lang')!.textContent, 'ts')
  const cp = find(cb, 'cb-copy')!
  assert.equal(cp.attrs['aria-label'], '코드 복사')
  cp.onclick!()
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(copied, ['const x = 1 // 아주 긴 줄'])
  assert.equal(cp.attrs['aria-label'], '복사됨')
  // 그려진 뒤 넘침을 재서 .over를 붙이고, 끝까지 밀면 .end
  const pre = cb.children.find((k) => k.tagName === 'PRE')! as FakeEl & { scrollWidth: number; clientWidth: number; scrollLeft: number }
  Object.assign(pre, { scrollWidth: 600, clientWidth: 300, scrollLeft: 0 })
  frames.forEach((f) => f())
  assert.ok(cb.classList.contains('over') && !cb.classList.contains('end'))
  pre.scrollLeft = 300; pre.listeners.scroll()
  assert.ok(cb.classList.contains('end'))
  // 언어가 없으면 "코드"
  const b2 = MD.render(document.createElement('div'), BT + '\nx\n' + BT)
  assert.equal(find(find(b2, 'cb')!, 'lang')!.textContent, '코드')
  // 복사 버튼 터치 영역 44px, 페이드는 토큰 없이 mask(currentColor)
  assert.match(MARKDOWN_CSS, /\.md \.cb \.cb-copy\{[^}]*min-height:var\(--tap\);min-width:var\(--tap\)/)
  assert.match(MARKDOWN_CSS, /\.md \.cb\.over:not\(\.end\) pre\{-webkit-mask-image:linear-gradient\(90deg,currentColor/)
})

test('C4: 세션 상태 "대기"는 "준비됨"(빈 원), "대기"는 대기열에만 쓴다', () => {
  const a = app()
  assert.match(a, /idle: \{ t: '준비됨', i: 'circle-dot' \}/)
  assert.ok(!/t: '대기'/.test(a))
  assert.ok(ICONS['circle-dot'])
})

test('A1·A2: 승인 내역 그룹 안 행·상세가 flex로 눌려 잘리지 않는다', () => {
  assert.match(css(), /\n\.group,\.group > \*\{flex-shrink:0\}/)
  assert.match(app(), /var g = el\('div', 'group'\)/)
  assert.match(rule(css(), '.hdet .sysrows'), /max-height:none/)
})

test('L1: 한도 조회 중이면 배지도 "조회 중"(스피너), 실패면 다시 시도', () => {
  const a = app()
  assert.match(a, /pend \? 'spinner' : 'info'/)
  assert.match(a, /pend \? '조회 중' :/)
  assert.match(a, /pend \? '한도를 조회하고 있어요'/)
  assert.match(a, /if \(a\.state === 'error'\) \{\n\s+var rb = el\('button', 'btn retry', '다시 시도'\)/)
})

test('L2: 브라우저로 열렸으면 "알림 받기" 주 버튼 대신 홈 화면 추가 방법(보조), 버튼은 본문과 같은 왼쪽 끝', () => {
  // 주 버튼은 홈 화면 앱(standalone)일 때만
  assert.match(PUSH_JS, /if \(standalone\) \{\n[^\n]*\n\s+var eb = btn\('알림 받기', true, enable\)/)
  assert.match(PUSH_JS, /fill\(\[howTo\(\), btn\('이 브라우저에서 켜기', false, enable\), said, offNote\(\)\]\)/)
  assert.match(PUSH_JS, /el\('button', 'btn howto', '홈 화면에 추가하는 방법'\)/)
  // 전역 .row, .prow(목록 행, 안쪽 여백·테두리 있음)와 이름이 겹쳐 모양이 새던 문제. 겹침 전체는 phone-css-names.test.ts가 본다
  assert.ok(!/el\('\w+', 'p?row[ ']/.test(PUSH_JS))
  assert.match(PUSH_CSS, /\.push-body\{display:flex/)
})

test('외부 키보드: 입력 중인데 화면이 그대로면 iOS 보조 막대 자리를 비우고, 화면 키보드면 비우지 않는다', () => {
  const pwa = runFit(true)
  pwa(874, false)
  assert.equal(pwa(874, true, 100).hw, false, '화면 키보드가 올라오는 중일 수 있어 기다린다')
  assert.equal(pwa(874, true, 500).hw, true)
  assert.equal(pwa(478, true, 500).hw, false, '화면 키보드')
  assert.equal(pwa(874, false, 500).hw, false, '입력을 마침')
  assert.equal(runFit(false)(700, true, 500).hw, false, '사파리 탭')
  assert.match(css(), /:root\.hw\{--sab:66px\}/)
})

test('불러오기 전에는 "없어요"라고 하지 않는다: 세션·한도는 불러오는 중, 실패하면 다시 불러오기', () => {
  const a = app()
  const i = a.indexOf('function renderChats()'), body = a.slice(i, i + 5000)
  assert.ok(body.indexOf('!st.listOk') > 0 && body.indexOf('!st.listOk') < body.indexOf('아직 채팅이 없어요'))
  assert.match(a, /st\.listOk = true; st\.listErr = false; renderList\(\)/)
  assert.match(a, /retry\('오케스트레이터와 작업자를 불러오지 못했어요\.'/)
  assert.match(a, /st\.usageErr \? emptyBox\('error', '한도를 불러오지 못했어요'[^\n]+: loading\('한도를 불러오는 중'\)/)
})

test('알림 카드: 구독 확인이 답하지 않아도 빈 상자로 남지 않는다', () => {
  const i = PUSH_JS.indexOf('알림 상태를 확인하는 중')
  assert.ok(i > 0)
  const b = PUSH_JS.slice(i, i + 2600)
  assert.match(b, /no\(new Error\('late'\)\) \}, 8000\)/)
  assert.match(b, /Promise\.race\(\[current\(\), late\]\)/)
  assert.match(b, /알림 등록을 확인하지 못했어요/)
})

test('목록이 길어도 남은 한도 줄이 눌리지 않고, 낮은 화면의 첨부 메뉴는 입력창을 밀어내지 않는다', () => {
  const c = css()
  assert.match(c, /\.uline\{[^}]*flex:none/)
  assert.match(c, /#attachMenu:not\(\[hidden\]\)\{flex:0 1 auto;min-height:0;overflow-y:auto\}/)
  assert.match(c, /#v-chat #composer\{flex-shrink:0\}/)
  assert.match(c, /\.mopt:focus-visible\{outline-offset:-3px\}/)
})

test('작은 화면: 비밀값 시트는 키보드 위에 서고, 상태 줄의 모델 이름은 폭 0으로 사라지지 않는다', () => {
  assert.match(SECRET_CSS, /#secsheet\{position:fixed;inset:0;bottom:auto;height:var\(--vh,100dvh\)/)
  assert.match(css(), /\.chat-bar \.sub>\.mdl\{flex:0 1 auto;min-width:2\.6em/)
  assert.match(css(), /\.chat-bar \.sub>\.eff\{flex:0 999 auto;min-width:0/)
})

test('작은 폰을 눕히고 키보드를 띄우면 제목 줄을 접어 입력창이 보인다. 세로에서는 접지 않는다', () => {
  const pwa = runFit(true)
  pwa(375, false)
  assert.equal(pwa(101, true, 500).low, true, 'SE 가로 실측 101px')
  assert.equal(pwa(375, false, 500).low, false)
  assert.equal(pwa(300, true, 500).low, false)
  assert.match(css(), /\n\.low \.chat-bar\{display:none\}/)
})

// ── 키보드가 닫혔는데 iOS가 줄어든 높이를 계속 알리는 경우 (2026-12 아이폰 신고: 입력창이 화면 가운데에 남음) ──
/** 키보드 처리 전체를 가짜 시계·가짜 화면으로 돌린다. go(ms)가 시간을 흘리고 그 사이 바뀐 화면을 차례로 돌려준다 */
function runKeyboard() {
  const a = app()
  const from = a.indexOf('  var fullH = {}')
  const src = a.slice(from, a.indexOf('\n  fit()\n', from) + 9)
  const cls = new Set<string>(), vars: Record<string, string> = {}
  const on: Record<string, ((e?: unknown) => void)[]> = {}
  const listen = (k: string, f: (e?: unknown) => void) => void (on[k] ??= []).push(f)
  const fire = (k: string, e?: unknown) => (on[k] ?? []).forEach((f) => f(e))
  let now = 10_000, seq = 0
  let timers: { id: number; at: number; f: () => void }[] = []
  const seen: string[] = []
  const look = () => `${vars['--vh']}${['kb', 'full', 'hw', 'low'].filter((k) => cls.has(k)).map((k) => ' ' + k).join('')}`
  const note = () => { if (seen.at(-1) !== look()) seen.push(look()) }
  const field = { tagName: 'TEXTAREA', blur: () => focus(null) }
  const document = {
    addEventListener: listen, hidden: false, activeElement: null as { tagName: string } | null,
    documentElement: {
      style: { setProperty: (k: string, v: string) => { vars[k] = v } },
      classList: { contains: (k: string) => cls.has(k), toggle: (k: string, v: boolean) => void (v ? cls.add(k) : cls.delete(k)) }
    }
  }
  const vv = { height: 793, offsetTop: 0, addEventListener: (k: string, f: () => void) => listen('vv.' + k, f) }
  const window = { innerWidth: 393, innerHeight: 793, visualViewport: vv, scrollTo() {}, addEventListener: (k: string, f: () => void) => listen('win.' + k, f) }
  const meta = { content: 'width=device-width, interactive-widget=resizes-content' }
  function focus(e: { tagName: string } | null) {
    const had = document.activeElement
    document.activeElement = e
    if (had) fire('focusout')
    if (e) fire('focusin')
  }
  runInNewContext(src, {
    window, document, navigator: { standalone: true }, syncStrip() {}, requestAnimationFrame() {},
    $: () => meta,
    setTimeout: (f: () => void, ms: number) => (timers.push({ id: ++seq, at: now + ms, f }), seq),
    clearTimeout: (id: number) => { timers = timers.filter((t) => t.id !== id) },
    Date: { now: () => now }
  })
  const go = (ms: number): string[] => {
    seen.length = 0
    const end = now + ms
    for (;;) {
      const t = timers.filter((x) => x.at <= end).sort((x, y) => x.at - y.at || x.id - y.id)[0]
      if (!t) break
      timers = timers.filter((x) => x !== t)
      now = t.at
      t.f()
      note()
    }
    now = end
    return [...seen]
  }
  /** iOS가 새 높이를 알린다 (iOS 27.3은 innerHeight도 함께 바뀐다). quiet면 값만 바뀌고 resize가 오지 않는다 */
  const height = (h: number, quiet = false) => { vv.height = window.innerHeight = h; if (!quiet) fire('vv.resize') }
  const open = () => { focus(field); go(100); height(550); go(1000); assert.equal(look(), '550px kb') }
  return { focus, go, height, open, look, fire, field, document, meta }
}

test('키보드가 닫혔는데 높이가 줄어든 채 남아도 입력창은 한 번만 움직여 바닥으로 간다', () => {
  const k = runKeyboard()
  k.open()
  k.focus(null)
  assert.deepEqual(k.go(3000), ['550px kb', '100dvh full'], '새 높이가 끝내 오지 않는다')
  assert.match(k.meta.content, /resizes-visual/, '줄어 있던 dvh와 터치 범위를 되돌린다')
  k.height(550)
  assert.equal(k.look(), '100dvh full', '옛 높이를 다시 알려도 줄지 않는다')
  // 다시 누르면 새 높이가 올 때까지 기다렸다가 키보드 바로 위로 한 번에 붙는다
  k.focus(k.field)
  assert.deepEqual(k.go(600), ['100dvh full'])
  k.height(470)
  assert.deepEqual(k.go(3000), ['470px kb'])
  k.focus(null)
  k.height(793)
  assert.equal(k.look(), '793px full')
  assert.match(k.meta.content, /resizes-content/)
  // 새 높이가 옛 높이와 같아 resize가 오지 않아도 1초 안에 붙는다
  k.open()
  k.focus(null)
  k.go(3000)
  k.focus(k.field)
  assert.deepEqual(k.go(1000), ['100dvh full', '550px kb'])
})

test('키보드가 제때 닫히면 알려 준 높이로 한 번만 움직인다', () => {
  const k = runKeyboard()
  k.open()
  k.focus(null)
  k.go(120)
  k.height(793)
  assert.equal(k.look(), '793px full')
  assert.deepEqual(k.go(3000), ['793px full'])
  // resize 없이 늦게 바뀌어도 자리는 그대로다
  k.open()
  k.focus(null)
  k.go(700)
  k.height(793, true)
  assert.equal(k.go(3000).at(-1), '793px full')
})

test('칸을 옮기면 키보드 자리를 지킨다', () => {
  const k = runKeyboard()
  k.open()
  k.focus({ ...k.field })
  assert.deepEqual(k.go(3000), ['550px kb'])
})

test('초점은 남고 키보드만 없으면: 돌아온 뒤 다시 재고, 대화를 눌러 초점이 풀리면 바닥으로 간다', () => {
  const k = runKeyboard()
  k.open()
  k.height(793, true)
  k.fire('visibilitychange')
  assert.equal(k.look(), '793px full hw', '돌아왔을 때 높이가 맞으면 바로 따른다')
  k.height(550)
  k.fire('win.pageshow')
  k.go(3000)
  assert.equal(k.look(), '550px kb', '초점이 있으면 진짜 키보드일 수 있어 그대로 둔다')
  k.focus(null)
  k.go(3000)
  assert.equal(k.look(), '100dvh full')
  // 초점이 사라졌다는 신호 없이(칸이 지워짐) 줄어 있던 경우는 다음 터치에서 바로잡는다
  k.open()
  k.document.activeElement = null
  k.fire('touchstart')
  k.go(10)
  assert.equal(k.look(), '100dvh full')
})
