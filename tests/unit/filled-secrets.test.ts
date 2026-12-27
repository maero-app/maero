import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FilledSecrets, KEEP_MS, SECRET_MASK as M, guardSelector, needlesOf } from '../../src/main/filled-secrets'
import { PASSWORD, PHONE, all, child, fill, leak, open, page, skip } from './helpers/filled'

// 가짜 값과 로컬 시험 페이지만 쓴다. 키체인·실제 사이트는 쓰지 않는다.
// ── 비교만 ──

const mem = (...values: string[]) => {
  const f = new FilledSecrets()
  for (const v of values) f.add(v)
  return f
}

test('전화번호: 공백·하이픈·+82·앞 0·전각·인코딩이 달라도 같은 값으로 본다', () => {
  const f = mem(PHONE)
  for (const t of ['01055501234', '010-5550-1234', '010 5550 1234', '010.5550.1234', '+82 10-5550-1234', '821055501234', '+82 (0)10-5550-1234', '1055501234', '０１０５５５０１２３４', '010\n5550\n1234', '1,055,501,234'])
    assert.ok(!leak(f.mask(`가 ${t} 나`)) && f.mask(`가 ${t} 나`).includes(M), t)
  assert.ok(!leak(f.mask('https://a.b/?t=%2B82%2010%2D5550%2D1234&n=1')))
  assert.ok(!leak(f.mask(encodeURIComponent('https://a.b/?t=' + encodeURIComponent('010 5550-1234')))))
  assert.equal(f.mask('010-5550-9999 / 2026-12-24 / 12,345,678원'), '010-5550-9999 / 2026-12-24 / 12,345,678원')
  assert.equal(mem('+82 10-5550-1234').mask('번호 01055501234.'), `번호 ${M}.`)
  assert.equal(mem('+1 415 555 0123').mask('(415) 555-0123'), `(${M}`)
})

test('비밀번호: 대소문자·공백·URL·JSON 표기까지 가리고, 다른 글은 그대로 둔다', () => {
  const f = mem(PASSWORD, 'a"b\\c-long')
  assert.equal(f.mask(`x ${PASSWORD} y`), `x ${M} y`)
  assert.equal(f.mask('?p=' + encodeURIComponent(PASSWORD) + '&q=1'), `?p=${M}&q=1`)
  assert.equal(f.mask(new URLSearchParams({ p: PASSWORD }).toString()), `p=${M}`)
  assert.equal(f.mask(JSON.stringify('a"b\\c-long')), `"${M}"`)
  assert.equal(f.mask('ZQ81!XT PW/가%'), M)
  assert.equal(f.mask('100% 안전한 글, 50%'), '100% 안전한 글, 50%')
})

test('짧은 값은 값으로 찾지 않는다 (오탐과 짐작 방지)', () => {
  for (const v of ['47', '123', '900101', 'ab12', '-- --']) assert.equal(needlesOf(v), null, v)
  const f = mem('47')
  assert.equal(f.mask('47번 창구 1470원'), '47번 창구 1470원')
  assert.equal(f.active, false)
})

test('자르기: 잘린 자리에 걸친 값도 앞부분이 남지 않는다', () => {
  const f = mem(PHONE)
  assert.equal(f.mask('abcd' + PHONE + 'zz', 8), 'abcd' + M)
  assert.equal(f.mask('abcdefgh' + PHONE, 8), 'abcdefgh')
  assert.ok(f.pad >= 256 && f.pad % 256 === 0)
  assert.equal(f.maskTail('안내 010-555'), '안내 ' + M)
  assert.deepEqual(f.maskPieces(['010', '메모', '010', '5550', '1234']), [[], [], [[0, 3]], [[0, 4]], [[0, 4]]])
})

test('24시간 동안 넣지도 가리지도 않으면 지운다. 가리면 다시 센다', () => {
  let now = 0
  const f = new FilledSecrets(() => now)
  f.add(PHONE, { o: 'https://a.b', p: '/', n: 'number', i: '', l: '', h: '', x: '' })
  now = KEEP_MS - 1
  assert.equal(f.mask(PHONE), M)
  now += KEEP_MS - 1
  assert.equal(f.mask(PHONE), M)
  assert.equal(f.marks().length, 0)
  now += KEEP_MS
  assert.equal(f.active, false)
  assert.equal(f.pad, 0)
  assert.equal(f.mask(PHONE), PHONE)
})

test('selector의 값 비교: 단추에는 되고 글자 칸·복합 selector에는 안 된다', () => {
  assert.equal(guardSelector('input[name="number"]'), 'input[name="number"]')
  assert.equal(guardSelector('.md\\:flex > a[href^="/x"]'), '.md\\:flex > a[href^="/x"]')
  assert.match(guardSelector('input[value="검색"]')!, /^input\[value="검색"\]:not\(textarea\):not\(/)
  for (const s of ['form:has([value^="01"])', 'input[value^="0"] + button', 'a, [value^="0"]', '[\\76 alue^="0"]:enabled', '[/**/value^="0"] b', 'input[ VALUE ^= "0"]~a']) assert.equal(guardSelector(s), null, s)
})

// ── 실제 페이지 (헤드리스 Chrome) ──

test('평범한 칸에 넣은 값: 다시 그리기·모양 바꾸기·잠그기 뒤에도 모든 결과에서 가린다', { skip }, async () => {
  const s = open()
  await s.good('navigate', { url: page() })
  assert.match(await s.good('fill_secret', fill), /input:text "number" value="\[비밀값\]"/)
  for (const b of ['redraw', 'nozero']) assert.match(await s.good('click', { selector: '#' + b, snapshot: 'full' }), /"number" value="\[비밀값\]"/)
  for (const b of ['hyphen', 'intl', 'off']) {
    await s.good('navigate', { url: page() })
    await s.good('fill_secret', fill)
    assert.match(await s.good('click', { selector: '#' + b, snapshot: 'full' }), /"number" value="\[비밀값\]"/)
  }
  assert.match(await s.good('find', { text: 'number' }), /value="\[비밀값\]" disabled/)
  s.noLeak()
})

test('칸을 누르거나 일반 글을 넣을 때: 칸 이름에 값이 안 나오고, 일반 글은 그대로 보인다', { skip }, async () => {
  const s = open()
  await s.good('navigate', { url: page() })
  await s.good('fill_secret', fill)
  assert.match(await s.good('click', { selector: '[name=number]' }), /클릭함: "input"/)
  const t = await s.good('type', { selector: '#memo', text: '일반 글 777' })
  assert.match(t, /입력함: "메모" ← "일반 글 777"/)
  assert.match(t, /value="일반 글 777"/)
  assert.match(await s.good('batch', { actions: [{ action: 'click', selector: '[name=number]' }, { action: 'type', selector: '#memo', text: '둘째 글' }, { action: 'wait', text: '본인 확인' }], snapshot: 'full' }), /value="둘째 글"/)
  s.noLeak()
})

test('확인 화면: 본문·제목·주소·링크·긴 이름·나뉜 칸에 다시 나와도 가린다', { skip }, async () => {
  const s = open()
  await s.good('navigate', { url: page() })
  await s.good('fill_secret', fill)
  await s.good('click', { selector: '#confirm' })
  const t = await s.good('snapshot')
  assert.match(t, /입력한 번호: \[비밀값\]/)
  assert.match(t, /title="확인 \[비밀값\]"/)
  assert.match(t, /tel=[^"]*\[비밀값\]"/)
  assert.match(t, /href=\/edit\?phone=\[비밀값\]/)
  assert.match(t, /가{74}\[비밀값\]"/) // 80자에서 잘리는 이름에 걸친 값
  assert.match(await s.good('find', { text: '입력한 번호' }), /\[비밀값\]/)
  await s.good('click', { selector: '#split' })
  const p = await s.good('snapshot')
  assert.match(p, /selected="\[비밀값\]"/)
  assert.match(p, /"끝" value="\[비밀값\]"/)
  s.noLeak()
  // 다른 문서로 넘어간 뒤에도
  await s.good('navigate', { url: page('?phone=' + PHONE) })
  await s.good('snapshot', { max_chars: 500 })
  s.noLeak()
})

test('오류 글과 알림·확인창: 가려서 보여 주고, 가린 글 그대로 accept_dialog에 쓸 수 있다', { skip }, async () => {
  const notes: string[] = []
  const s = open(notes)
  await s.good('navigate', { url: page() })
  await s.good('fill_secret', fill)
  await s.good('click', { selector: '#fail' })
  const covered = await s.run('click', { selector: '#memo' })
  assert.equal(covered.isError, true)
  assert.match(all(covered), /가려져 있습니다: button "\[비밀값\] 로 보낼 수 없음"/)
  const raw = '010-5550-1234 맞습니까?'
  notes.push(`확인창: ${JSON.stringify(raw)} → 취소함.`, `알림창: ${JSON.stringify('가'.repeat(490) + '010-5550-1')} → 닫음`)
  const t = await s.good('snapshot')
  assert.match(t, /확인창: "\[비밀값\] 맞습니까\?"/)
  assert.match(t, /가\[비밀값\]" → 닫음/)
  s.noLeak()
  await s.good('press_key', { key: 'Escape', accept_dialog: `${M} 맞습니까?` })
  assert.equal(s.expected[0], raw)
  s.noLeak()
})

test('짐작 막기: wait와 selector로 값의 앞부분을 맞혀 볼 수 없다', { skip }, async () => {
  const s = open()
  await s.good('navigate', { url: page() })
  await s.good('fill_secret', fill)
  await s.good('click', { selector: '#confirm' })
  await s.good('wait', { text: '입력한 번호' })
  for (const p of [{ text: '010-5' }, { selector: '[name=number][value^="0"]' }, { selector: 'div:has([value^="0"])' }]) assert.equal((await s.run('wait', { ...p, timeout_sec: 1 })).isError, true, JSON.stringify(p))
  assert.equal((await s.run('click', { selector: '[name=number][value^="0"]' })).isError, true)
})

test('짧은 값: 넣은 칸만(다시 그려도) 가리고 같은 숫자의 다른 글은 둔다', { skip }, async () => {
  const s = open()
  await s.good('navigate', { url: page() })
  assert.match(await s.good('fill_secret', { selector: '[name=two]', name: 'TEST_CARD_PW2' }), /"two" value="\[비밀값\]"/)
  await s.good('type', { selector: '#memo', text: '47번 창구' })
  const t = await s.good('click', { selector: '#redraw', snapshot: 'full' })
  assert.match(t, /"two" value="\[비밀값\]"/)
  assert.match(t, /value="47번 창구"/)
  assert.match(await s.good('click', { selector: '[name=two]' }), /클릭함: "input"/)
})

test('iframe(다른 출처) 안의 칸과 본문도 가린다', { skip }, async () => {
  const s = open()
  const t = await s.good('navigate', { url: page(`?child=http://localhost:${child.port}/filled-secret.html`) })
  const ref = /\[(f\d+:e\d+)\] input:text "number"/.exec(t)![1]
  const frame = ref.split(':')[0]
  assert.match(await s.good('fill_secret', { ref, name: 'TEST_PHONE' }), /value="\[비밀값\]"/)
  await s.good('click', { selector: '#redraw', frame })
  await s.good('click', { selector: '#confirm', frame })
  assert.match(await s.good('snapshot'), /iframe 본문[\s\S]*입력한 번호: \[비밀값\]/)
  assert.equal((await s.run('wait', { text: '010 5', timeout_sec: 1 })).isError, true)
  s.noLeak()
})
