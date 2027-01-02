import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserAgent, PAGE_HELPERS } from '../../src/main/browser-agent'
import { SecretSites } from '../../src/main/secret-sites'
import type { SecretStore } from '../../src/main/secrets'
import { chromeBin, launchChrome, serveSite, type Chrome } from './helpers/cdp-chrome'

// 다른 출처 iframe(OOPIF 포함) 안의 요소를 browser_* 도구로 다루는 통합 테스트.
// 헤드리스 Chrome + 로컬 서버 두 개(포트가 다름 = 다른 출처). Chrome이 없으면 건너뛴다.
// 실제 키체인·결제 페이지는 쓰지 않는다.

const FAKE_CVC = '9z7'
const bin = chromeBin()
const actor = { id: 'iframe-chat', title: 'iframe test' }
const all = (r: { content: { type: string; text?: string }[] }) => r.content.map((c) => c.text ?? '').join('\n')

let chrome: Chrome
let top: { port: number; close: () => void }
let child: { port: number; close: () => void }

const fakeStore = (): SecretStore => ({ allowed: (n) => n === 'TEST_CARD_CVC', read: async () => FAKE_CVC })

function agent(store = fakeStore()) {
  return new BrowserAgent(() => ({ name: 'builtin', tab: async () => chrome.tab }), () => {}, store, undefined, new SecretSites(join(mkdtempSync(join(tmpdir(), 'sites-')), 's.json')))
}

/** 스냅샷 줄에서 이름이 든 요소의 ref (예: "f1:e7") */
function refOf(text: string, name: string): string {
  const line = text.split('\n').find((l) => /^\[[^\]]+\] /.test(l.trim()) && l.includes(`"${name}"`))
  const m = line && /^\[([^\]]+)\]/.exec(line.trim())
  assert.ok(m, `요소 없음: ${name}\n${text}`)
  return m![1]
}

/** iframe 안 "입력 확인" 버튼을 눌러 페이지가 보는 값(길이만)을 읽는다 */
async function check(ag: BrowserAgent, snap: string): Promise<string> {
  const r = await ag.run(actor, 'browser_click', { ref: refOf(snap, '입력 확인') })
  assert.ok(!r.isError, all(r))
  const f = await ag.run(actor, 'browser_find', { text: '입력 결과' })
  return all(f)
}

const skip = !bin ? 'Chrome 없음' : false

before(async () => {
  if (!bin) return
  top = await serveSite()
  child = await serveSite()
  chrome = await launchChrome(bin)
})
after(async () => {
  await chrome?.close()
  top?.close()
  child?.close()
})

/** 127.0.0.1 위 페이지 + localhost iframe = 다른 사이트 → 별도 프로세스(OOPIF) */
const oopifUrl = () => `http://127.0.0.1:${top.port}/iframe-pay.html?child=http://localhost:${child.port}`

test('스냅샷: 다른 출처 iframe 안 요소가 [fN:eM] ref와 출처 머리줄로 나온다 (OOPIF)', { skip }, async () => {
  const ag = agent()
  const r = await ag.run(actor, 'browser_navigate', { url: oopifUrl() })
  const t = all(r)
  assert.ok(!r.isError, t)
  assert.ok(chrome.oopifSeen() >= 1, 'OOPIF 경로를 타지 않았다')
  assert.match(t, /### \[frame f\d+\] 다른 출처 iframe · 출처 http:\/\/localhost:\d+/)
  assert.match(t, /\[f\d+:e\d+\] input:text "cardnumber" 민감정보칸/)
  assert.match(t, /\[f\d+:e\d+\] input:text "주민등록번호 앞 7자리" 민감정보칸/)
  assert.match(t, /\[f\d+:e\d+\] input:text "otp" 민감정보칸/)
  assert.match(t, /\[f\d+:e\d+\] input:text "cardholder"\n/)
  assert.match(refOf(t, '구매 확정'), /^f\d+:e\d+$/)
  assert.match(refOf(t, 'project'), /^e\d+$/)
  // 신뢰할 수 없는 데이터 감싸기 안에 있다
  const start = t.indexOf('<page-data'),
    end = t.indexOf('</page-data>')
  assert.ok(start >= 0 && end > t.indexOf('[frame f'))
  assert.match(t, /iframe 본문/)
})

test('iframe 안 일반 칸 입력·select·민감 칸·fill_secret', { skip }, async () => {
  const ag = agent()
  const snap = all(await ag.run(actor, 'browser_navigate', { url: oopifUrl() }))

  // 일반 칸(이름)
  const holder = await ag.run(actor, 'browser_type', { ref: refOf(snap, 'cardholder'), text: '홍길동' })
  assert.ok(!holder.isError, all(holder))
  assert.match(all(holder), /\(iframe f\d+ · http:\/\/localhost:\d+\)/)

  // select
  const sel = await ag.run(actor, 'browser_select', { ref: refOf(snap, '선택 국민은행 신한은행'), value: '국민은행' })
  assert.ok(!sel.isError, all(sel))

  // 카드 번호: 결과에는 값 대신 글자 수만
  const ok = await ag.run(actor, 'browser_type', { ref: refOf(snap, 'cardnumber'), text: '4111111111111111' })
  assert.ok(!ok.isError, all(ok))
  assert.ok(!all(ok).includes('4111111111111111'))
  assert.match(all(ok), /16자/)

  // fill_secret: 키체인 대신 가짜 저장소. 값은 결과에 없다
  const cvcRef = refOf(snap, 'cvc')
  const fs = await ag.run(actor, 'browser_fill_secret', { ref: cvcRef, name: 'TEST_CARD_CVC' })
  assert.ok(!fs.isError, all(fs))
  assert.match(all(fs), /비밀값\(TEST_CARD_CVC\)/)
  assert.ok(!all(fs).includes(FAKE_CVC))
  const nope = await ag.run(actor, 'browser_fill_secret', { ref: cvcRef, name: 'NOT_REGISTERED' })
  assert.equal(nope.isError, true)

  // 페이지가 본 값: 이름·카드 16자리·CVC 3자리·은행, 주민번호는 비어 있음
  const res = await check(ag, snap)
  assert.match(res, /holder=홍길동 rrnLen=0 ccLen=16 cvcLen=3 bank=kb/)
  assert.ok(!res.includes(FAKE_CVC))
})

test('iframe 안 결제 버튼도 그대로 눌린다', { skip }, async () => {
  const ag = agent()
  const snap = all(await ag.run(actor, 'browser_navigate', { url: oopifUrl() }))
  const r = await ag.run(actor, 'browser_click', { ref: refOf(snap, '구매 확정') })
  assert.ok(!r.isError, all(r))
  await ag.run(actor, 'browser_wait', { text: '상위 결과: PAID' })
  assert.match(all(await ag.run(actor, 'browser_find', { text: '상위 결과' })), /상위 결과: PAID/)
})

test('같은 사이트 다른 포트(같은 프로세스 iframe)와 find·wait·사라진 프레임 ref', { skip }, async () => {
  const ag = agent()
  const snap = all(await ag.run(actor, 'browser_navigate', { url: `http://127.0.0.1:${top.port}/iframe-pay.html?child=http://127.0.0.1:${child.port}` }))
  assert.match(snap, /### \[frame f\d+\] 다른 출처 iframe · 출처 http:\/\/127\.0\.0\.1:\d+/)
  const holder = await ag.run(actor, 'browser_type', { ref: refOf(snap, 'cardholder'), text: '김철수' })
  assert.ok(!holder.isError, all(holder))
  const f = all(await ag.run(actor, 'browser_find', { text: '카드 번호' }))
  assert.match(f, /카드 번호/)
  const w = await ag.run(actor, 'browser_wait', { text: '본인 확인 및 카드 정보' })
  assert.ok(!w.isError, all(w))
  const stale = await ag.run(actor, 'browser_click', { ref: 'f999:e1' })
  assert.equal(stale.isError, true)
  assert.match(all(stale), /STALE_REF: iframe f999/)
  // selector + frame
  const key = /^\[(f\d+):/.exec(snap.split('\n').find((l) => /^\[f\d+:/.test(l.trim()))!.trim())![1]
  const bySel = await ag.run(actor, 'browser_type', { selector: '#holder', frame: key, text: '이영희' })
  assert.ok(!bySel.isError, all(bySel))
  assert.match(await check(ag, snap), /holder=이영희/)
})

test('민감 칸 분류: 주민번호·인증번호·결제 대행 출처의 입력칸', () => {
  const mk = (host: string) => new Function('location', `${PAGE_HELPERS}; return { isSecret }`)({ hostname: host }) as { isSecret: (el: unknown) => boolean }
  const el = (o: Record<string, string>, tag = 'INPUT') => ({
    tagName: tag,
    type: o.type ?? 'text',
    name: o.name ?? '',
    id: o.id ?? '',
    placeholder: o.placeholder ?? '',
    getAttribute: (k: string) => o[k] ?? null
  })
  const plain = mk('example.com')
  for (const o of [{ 'aria-label': '주민등록번호 앞 7자리' }, { name: 'rrn' }, { autocomplete: 'cc-csc' }, { placeholder: '휴대폰 인증번호' }] as Record<string, string>[]) assert.equal(plain.isSecret(el(o)), true, JSON.stringify(o))
  for (const o of [{ name: 'cardholder' }, { name: 'email' }]) assert.equal(plain.isSecret(el(o)), false, JSON.stringify(o))
  const pay = mk('payments.google.com')
  assert.equal(pay.isSecret(el({ name: 'postal' })), true)
  assert.equal(pay.isSecret(el({ type: 'checkbox', name: 'agree' })), false)
  assert.equal(mk('notpayments.google.com.evil.io').isSecret(el({ name: 'postal' })), false)
})
