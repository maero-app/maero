import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { MARKDOWN_JS } from '../../src/main/remote/markdown-client'
import { PERMSUM_JS } from '../../src/main/remote/permsum-client'
import { listPhoneAgents } from '../../src/main/remote/agents'
import { makeCall } from '../../src/main/remote/service'
import type { RemoteBackend } from '../../src/main/remote/service'
import type { QueueItem } from '../../src/shared/types'

// 폰 UX 2차 수정의 동작을 지킨다

type Tok = { t: string; v?: string; href?: string; c?: Tok[] }
type Block = { t: string; n?: number; c?: Tok[] | Block[]; items?: Tok[][]; lang?: string; v?: string; head?: Tok[][]; rows?: Tok[][][] }
function load<T>(src: string, key: string): T {
  const window: Record<string, unknown> = {}
  runInNewContext(src, { window })
  return window[key] as T
}
const MD = load<{ parse(t: string): Block[]; inline(t: string): Tok[] }>(MARKDOWN_JS, 'RideMarkdown')
const PS = load<{ summarize(t: string): { tool: string; text: string; raw: string } }>(PERMSUM_JS, 'RidePermSum')
const app = () => String(ASSETS['/app.js'].body)
const css = () => String(ASSETS['/app.css'].body)
const html = () => String(ASSETS['/index.html'].body)
const BT = String.fromCharCode(96)

test('마크다운: 굵게·기울임·인라인 코드가 토큰이 되고 ** 글자는 남지 않는다', () => {
  const t = MD.inline('두 사진은 **색 대비**가 다르고 *조금* 밝아요. ' + BT + 'a**b' + BT + ' snake_case_name')
  const kinds = t.map((x) => x.t)
  assert.equal(JSON.stringify(kinds), JSON.stringify(['text', 'strong', 'text', 'em', 'text', 'code', 'text']))
  assert.equal(t[5].v, 'a**b')
  assert.ok(!t.filter((x) => x.t === 'text').some((x) => x.v!.includes('**')))
  assert.ok(t[6].v!.includes('snake_case_name'), '단어 안의 _는 기울임이 아니다')
})

test('마크다운: 제목·목록·인용·표·코드 블록을 블록으로 나눈다', () => {
  const src = ['## 비교', '', '- 하나', '- 둘', '', '1. 첫째', '2. 둘째', '', '> 참고', '', '| a | b |', '|---|---|', '| 1 | **2** |', '', BT + BT + BT + 'ts', 'const x = 1', BT + BT + BT, '끝'].join('\n')
  const b = MD.parse(src)
  assert.equal(JSON.stringify(b.map((x) => x.t)), JSON.stringify(['h', 'ul', 'ol', 'quote', 'table', 'code', 'p']))
  assert.equal(b[1].items!.length, 2)
  assert.equal(b[5].lang, 'ts')
  assert.equal(b[5].v, 'const x = 1')
  assert.equal(b[4].rows![0][1][0].t, 'strong')
})

test('마크다운: http/https만 링크가 되고 javascript: 같은 주소는 글자로 남는다', () => {
  const ok = MD.inline('[문서](https://example.com/a) 와 https://x.test/p?q=1.')
  assert.equal(ok.filter((x) => x.t === 'link').length, 2)
  assert.equal(ok.find((x) => x.t === 'link' && x.href!.startsWith('https://x.test'))!.href, 'https://x.test/p?q=1', '문장 끝 마침표는 주소에서 뺀다')
  const bad = MD.inline('[눌러](javascript:alert(1)) data:text/html,x')
  assert.equal(bad.filter((x) => x.t === 'link').length, 0)
})

test('마크다운 렌더러는 innerHTML을 쓰지 않고, 채팅 답은 마크다운으로 그린다', () => {
  assert.ok(!/innerHTML/.test(MARKDOWN_JS))
  assert.match(MARKDOWN_JS, /rel = 'noopener noreferrer'/)
  assert.match(app(), /RideMarkdown\.render\(a, x\.text\)/)
  assert.match(html(), /<script src="\/markdown\.js"><\/script>/)
  assert.ok(ASSETS['/markdown.js'] && ASSETS['/permsum.js'])
})

test('승인 내역 요약: 도구별로 사람이 읽는 한 줄, 원문 JSON은 raw로 따로', () => {
  const q = PS.summarize('AskUserQuestion: {"questions":[{"question":"어느 쪽으로 할까요?","options":[]},{"question":"둘째"}]}')
  assert.equal(q.tool, '질문하기')
  assert.equal(q.text, '질문: 어느 쪽으로 할까요? 외 1개')
  assert.match(q.raw, /"questions"/)
  assert.equal(PS.summarize('Bash: {"command":"npm run build"}').text, '명령: npm run build')
  assert.equal(PS.summarize('Edit: {"file_path":"/Users/x/Documents/Maero/ide/src/a.ts"}').text, '고치기: …/src/a.ts')
  assert.equal(PS.summarize('mcp__srv__do_thing: {"note":"hello"}').text, 'hello')
  const plain = PS.summarize('손쉬운 사용 › Maero')
  assert.equal(plain.raw, '')
  assert.equal(PS.summarize('Bash: {깨진').text, '{깨진')
  assert.ok(PS.summarize('Bash: {"command":"' + 'x'.repeat(400) + '"}').text.length <= 140)
  assert.match(app(), /window\.RidePermSum\.summarize/)
  assert.match(app(), /'원문 보기'/)
})

test('채팅 헤더: 닫기 버튼 대신 더보기 메뉴, 세션 종료는 앱 확인 시트(네이티브 confirm 아님)', () => {
  const h = html()
  assert.ok(!/id="close"/.test(h))
  assert.ok(!/id="rulesBtn"|id="snipBtn"/.test(h))
  assert.match(h, /id="moreBtn"[^>]*aria-haspopup="menu"/)
  const a = app()
  assert.match(a, /menuItem\('end', 'x-circle', '채팅 닫기'/)
  assert.match(a, /ok: '채팅 닫기', danger: true/)
  assert.ok(!/confirm\('"' \+ c\.title/.test(a))
  assert.match(a, /window\.RideConfirm = confirmSheet/)
})

test('목록 화살표는 오른쪽, 작업자 행은 부제(.sub)와 이름이 겹치지 않는 child 클래스', () => {
  const a = app()
  assert.ok(!/chevron-left', 'go'/.test(a))
  assert.match(a, /'row' \+ \(child \? ' child' : ''\)/)
  assert.ok(!/\.row\.sub/.test(css()))
  assert.ok(!/transform:rotate\(180deg\)/.test(css()))
})

test('입력란·모델 선택은 16px 이상(iOS 확대 없음)과 44px 터치 영역', () => {
  const c = css()
  const rule = (sel: string) => { const i = c.indexOf('\n' + sel + '{'); assert.ok(i >= 0, sel); return c.slice(i, c.indexOf('}', i)) }
  // 모델 선택은 입력창 위 줄 대신 헤더 상태 줄 → 모델 시트의 라디오 행(phone-qafix)
  // 07 Linear 레이어(linear-css.ts)가 뒤에서 덮어쓰므로 마지막 규칙도 본다
  const last = (sel: string) => { const i = c.lastIndexOf('\n' + sel + '{'); assert.ok(i >= 0, sel); return c.slice(i, c.indexOf('}', i)) }
  assert.match(rule('.mopt'), /min-height:52px/)
  assert.match(last('.mopt'), /min-height:48px/)
  assert.match(last('.mopt'), /font-size:var\(--fs-callout\)/)
  // 입력란은 글자 토큰과 따로 --fs-input(16px)을 써서 본문을 줄여도 iOS가 확대하지 않는다
  assert.match(rule('#input'), /font-size:var\(--fs-input\)/)
  assert.match(last('#input'), /font-size:var\(--fs-input\)/)
  assert.match(rule('#input'), /max-height:min\(170px/)
  assert.match(rule('#rulesheet textarea'), /font-size:var\(--fs-input\)/)
  assert.match(rule('.field input'), /font-size:var\(--fs-input\)/)
  assert.match(c, /--fs-input:16px/)
  assert.match(c, /--tap:44px/)
})

test('시트 저장·취소 줄은 시트 아래에 붙어(sticky) 키보드가 올라와도 보인다', () => {
  assert.match(css(), /#rulesheet \.acts,\.sheet \.sticky\{position:sticky;bottom:/)
  assert.match(app(), /el\('div', 'acts sticky'\)/)
  assert.match(String(ASSETS['/snippets.js'].body), /el\('div', 'snp-row sticky'\)/)
})

test('세션 규칙·저장소 편집은 내용이 있으면 자동 포커스하지 않는다', () => {
  assert.match(app(), /if \(!saved\) ta\.focus\(\)/)
  const sn = String(ASSETS['/snippets.js'].body)
  assert.match(sn, /if \(!e\.name && !e\.text\) name\.focus\(\)/)
  assert.ok(!/\(e\.name \? ta : name\)\.focus\(\)/.test(sn))
})

test('저장소 이름은 "저장소" 하나로 통일한다', () => {
  const all = app() + String(ASSETS['/snippets.js'].body) + html()
  for (const old of ['글 조각 저장소', '규칙 저장소', '저장소 항목']) assert.ok(!all.includes(old), old)
})

test('한도 화면에는 한도만: 알림·잠금은 설정 탭으로', () => {
  const a = app()
  const usage = a.slice(a.indexOf('function renderUsage()'), a.indexOf('function emptyBox('))
  assert.ok(!/RidePush\.card\(\)/.test(usage))
  const set = a.slice(a.indexOf('function renderSettings()'), a.indexOf('  function paintPush()'))
  assert.match(set, /RidePush\.card\(\)/)
  assert.match(set, /LK\.card/)
  // 테스트 알림은 보조 버튼
  assert.match(String(ASSETS['/push.js'].body), /btn\('테스트 알림 보내기', false/)
})

test('디자인 토큰: 토큰 블록 밖 CSS에 px 글자 크기·16진 색을 직접 쓰지 않는다', () => {
  const c = css()
  const end = c.indexOf('*{box-sizing')
  const body = c.slice(end)
  assert.deepEqual(body.match(/font-size:\d+(\.\d+)?px/g) ?? [], [])
  assert.deepEqual(body.match(/font:[^;}]*\b\d+(\.\d+)?px/g) ?? [], [])
  assert.deepEqual(body.match(/#[0-9a-fA-F]{3,6}\b/g) ?? [], [])
  assert.deepEqual(body.match(/var\(--mute\)/g) ?? [], [])
})

test('디자인 토큰: 글자·강조·상태 색 대비가 WCAG AA(4.5:1)를 넘는다 (라이트·다크)', () => {
  const c = css()
  const light = c.slice(c.indexOf(':root{'), c.indexOf('@media (prefers-color-scheme:dark)'))
  const dark = c.slice(c.indexOf('@media (prefers-color-scheme:dark)'), c.indexOf('*{box-sizing'))
  const tok = (blk: string, n: string) => { const m = new RegExp('--' + n + ':(#[0-9a-f]{3,6})', 'i').exec(blk); assert.ok(m, n); return m![1] }
  const hex = (h: string) => (h.length === 4 ? '#' + [...h.slice(1)].map((x) => x + x).join('') : h)
  const lum = (h: string) => { const v = [1, 3, 5].map((i) => parseInt(hex(h).slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2] }
  const ratio = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  for (const [mode, blk] of [['light', light], ['dark', dark]] as const) {
    const t = (n: string) => tok(blk, n)
    const pairs: [string, string, number][] = [['ink', 'bg', 4.5], ['ink', 'raise', 4.5], ['ink-2', 'bg', 4.5], ['ink-2', 'surface', 4.5], ['ink-2', 'raise', 4.5], ['ink-3', 'bg', 4.5], ['ink-3', 'surface', 4.5], ['acc-text', 'bg', 4.5], ['acc-text', 'surface', 4.5], ['acc-ink', 'acc', 4.5], ['acc-text', 'acc-soft', 4.5], ['acc', 'bg', 3], ['me-ink', 'me', 4.5], ['ok', 'ok-soft', 4.5], ['warn', 'warn-soft', 4.5], ['bad', 'bad-soft', 4.5], ['bad', 'bg', 4.5], ['line-strong', 'surface', 3], ['line-strong', 'me', 3], ['run', 'bg', 4.5], ['run', 'surface', 4.5]]
    for (const [a, b, min] of pairs) {
      const blkA = /--me-ink|--acc-ink/.test('--' + a) && !new RegExp('--' + a + ':#').test(blk) ? light : blk
      const r = ratio(tok(blkA, a), t(b))
      assert.ok(r >= min, `${mode} ${a}/${b} = ${r.toFixed(2)} < ${min}`)
    }
  }
})

test('대기열 취소: chat.queueRemove는 id 두 개만 받고, 대기열에 있는 항목만 지운다', async () => {
  const removed: string[] = []
  const q: QueueItem[] = [{ id: 'q1', text: '끝나면 빌드' } as QueueItem]
  const b = {
    chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {},
    chatQueue: () => q, chatQueueRemove: (_id: string, item: string) => { removed.push(item) },
    permPending: () => [], permRespond: () => {}
  } as unknown as RemoteBackend
  const call = makeCall(b)
  assert.deepEqual(await call('chat.queueRemove', ['c1', 'q1']), { ok: true })
  assert.deepEqual(removed, ['q1'])
  await assert.rejects(() => Promise.resolve(call('chat.queueRemove', ['c1', 'nope'])), /없는 항목/)
  await assert.rejects(() => Promise.resolve(call('chat.queueRemove', ['c1'])), /bad argument/)
  await assert.rejects(() => Promise.resolve(call('chat.queueRemove', ['c1', 'q1', 'x'])), /bad argument/)
  await assert.rejects(() => Promise.resolve(call('chat.queueRemove', ['c1', { id: 'q1' }])), /bad argument/)
  const noRemove = makeCall({ ...b, chatQueueRemove: undefined } as RemoteBackend)
  await assert.rejects(() => Promise.resolve(noRemove('chat.queueRemove', ['c1', 'q1'])), /not allowed/)
  assert.match(app(), /rpc\('chat\.queueRemove', \[id, q\.id\]\)/)
})

test('새 대화 에이전트 목록은 이미지 생성 가능 여부(gen)를 서버가 알려 준다', () => {
  const l = listPhoneAgents({ enabled: () => true, installed: () => true, login: () => 'ok' })
  assert.deepEqual(l.map((a) => [a.agent, a.gen]), [['claude', false], ['codex', true], ['gemini', true], ['muse', false], ['grok', false]])
  assert.match(app(), /function canGen\(agent\)/)
})
