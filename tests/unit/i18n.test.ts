import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SLOT, fill, lookup, resolveLang } from '../../src/shared/i18n/core'
import { uiKo } from '../../src/shared/i18n/ui.ko'
import { uiEn } from '../../src/shared/i18n/ui.en'
import { phoneKo } from '../../src/shared/i18n/phone.ko'
import { phoneEn } from '../../src/shared/i18n/phone.en'
import { wireKo } from '../../src/shared/i18n/wire.ko'
import { wireEn } from '../../src/shared/i18n/wire.en'
import { wire } from '../../src/shared/i18n/wire'
import { approvalLine, localizeEvent, localizeRequest, localizeTitle, localizeTitles, money } from '../../src/shared/i18n/view'
import { compilePhone } from '../../src/main/remote/phone-i18n'
import { langCookie, localizeArgs, localizeResult, phoneLang } from '../../src/main/remote/phone-lang'
import { ASSETS_BY_LANG } from '../../src/main/remote/mobile-ui'
import { PermissionBroker } from '../../src/main/permissions'
import { loadState } from '../../src/main/state'
import { STATE_FILE } from '../../src/main/paths'
import type { PermissionRequest } from '../../src/shared/types'

const HANGUL = /[가-힣]/
// 숫자나 단추 뒤에 붙는 한국어 조각. 영어 문장에는 자리가 없다
const EMPTY_OK = ['text2', 'text3']
// 영어 화면에서도 그대로 보여야 하는 것: 시스템 설정의 앱 이름, 음성 대화에 하는 한국어 말
const REAL = /Maero 받아쓰기|"멈춰" \(stop\)/g
const slots = (s: string) => [...new Set([...s.matchAll(SLOT)].map((m) => m[1]))].sort()

for (const [name, ko, en] of [['ui', uiKo, uiEn], ['phone', phoneKo, phoneEn], ['wire', wireKo, wireEn]] as [string, Record<string, string>, Record<string, string>][])
  test(`${name} 사전: 두 언어의 열쇠와 자리표시자가 같다`, () => {
    assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort())
    const bad = Object.keys(ko).filter((k) => {
      const a = slots(ko[k]), b = slots(en[k])
      // 영어는 복수형 때문에 같은 값을 여러 번 써도 된다. 한국어 조사(josa)만 뺄 수 있다
      return a.filter((x) => !/^(josa|eul|ro|iga)/.test(x)).some((x) => !b.includes(x)) || b.some((x) => !a.includes(x))
    })
    assert.deepEqual(bad.map((k) => `${k}: ${ko[k]} / ${en[k]}`), [])
    assert.deepEqual(Object.keys(en).filter((k) => !en[k].trim() && ko[k].trim() && !EMPTY_OK.includes(k)), [])
  })

test('영어 문구에 한글이 남지 않았다 (실제 이름만 예외)', () => {
  const left = [uiEn, phoneEn, wireEn].flatMap((d) => Object.values(d as Record<string, string>).filter((v) => HANGUL.test(v.replace(REAL, ''))))
  assert.deepEqual(left, [])
})

test('없는 문구는 한국어로, 복수형은 수에 맞게', () => {
  assert.equal(lookup({ a: '가' }, {}, 'en', 'a'), '가')
  assert.equal(lookup({ a: '가' }, { a: 'A' }, 'en', 'a'), 'A')
  assert.equal(lookup({ a: '가' }, { a: 'A' }, 'ko', 'a'), '가')
  assert.equal(fill('{n} {n|item|items}', { n: 1 }), '1 item')
  assert.equal(fill('{n} {n|item|items}', { n: '1,001' }), '1,001 items')
  assert.equal(fill('{a}', { a: '{b}', b: 'x' }), '{b}')
})

test('언어 고르기: 시스템 언어', () => {
  assert.equal(resolveLang('system', ['ko-KR', 'en-US']), 'ko')
  assert.equal(resolveLang('system', 'en-US,en;q=0.9,ko;q=0.8'), 'en')
  assert.equal(resolveLang('en', ['ko']), 'en')
  assert.equal(resolveLang('이상한 값', ['en']), 'ko')
})

test('언어를 고르지 않았으면 시스템 언어를 따르고, 고른 값은 남는다', () => {
  rmSync(STATE_FILE, { force: true })
  assert.deepEqual([loadState().settings.language, loadState().settings.phoneLanguage], ['system', 'system'])
  mkdirSync(join(STATE_FILE, '..'), { recursive: true })
  writeFileSync(STATE_FILE, JSON.stringify({ settings: { zoomFactor: 1.2 }, active: {} }))
  assert.deepEqual([loadState().settings.language, loadState().settings.phoneLanguage, loadState().settings.zoomFactor], ['system', 'system', 1.2])
  writeFileSync(STATE_FILE, JSON.stringify({ settings: { language: 'en' }, active: {} }))
  assert.equal(loadState().settings.language, 'en')
  writeFileSync(STATE_FILE, '{깨진 파일')
  assert.equal(loadState().settings.language, 'system')
  rmSync(STATE_FILE, { force: true })
})

test('폰 언어: 쿠키가 먼저, 없으면 맥의 기본값', () => {
  assert.equal(phoneLang({ cookie: 'a=b; maero_lang=en' }).lang, 'en')
  assert.equal(phoneLang({ cookie: 'xmaero_lang=en' }).lang, 'ko')
  assert.equal(phoneLang({ 'accept-language': 'en-US' }).lang, 'ko')
  assert.equal(phoneLang({ 'accept-language': 'en-US' }, 'system').lang, 'en')
  assert.equal(phoneLang({ cookie: 'maero_lang=system', 'accept-language': 'en-US' }).lang, 'en')
  assert.equal(phoneLang({ cookie: 'maero_lang=evil' }).chosen, false)
  assert.match(langCookie('en', true), /HttpOnly.*SameSite=Strict.*Secure/)
})

test('폰 자산: 두 언어 모두 문법이 맞고 영어판에는 정해진 표식 말고 한글이 없다', () => {
  const allow = /사용자 메시지|마에로 자동 전달|음성 대화 전달|다른 맥의 AI가 보낸 지시|맡긴 일|마에로를 조작한 AI가 보낸 글|보낸 글|한국어|Maero/
  for (const [path, a] of Object.entries(ASSETS_BY_LANG.en)) {
    if (/\.(png|ico|jpe?g)$/.test(path)) continue
    const body = String((a as { body: string | Buffer }).body)
    assert.ok(!/\bT\('\w+'|\{\{\w+\}\}/.test(body), path)
    if (path.endsWith('.js')) assert.doesNotThrow(() => new Function(body), path)
    const left = (body.replace(/가-힣/g, '').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$|\s\/\/ .*$/gm, '').match(/'[^'\n]*[가-힣][^'\n]*'|>[^<>{}]*[가-힣][^<>{}]*</g) ?? []).filter((s) => !allow.test(s) && s !== "'원'")
    assert.deepEqual(left, [], path)
  }
  assert.throws(() => compilePhone("T('noSuchKeyAtAll')", 'en'))
  assert.throws(() => compilePhone("T(on ? 'startVoiceChatNow' : 'startDictationNow')", 'ko'), /열쇠를 바로/)
})

test('승인 카드: 쉬운 한 줄은 영어로 바뀌고, 명령과 남이 쓴 글은 그대로다', () => {
  const got: PermissionRequest[] = []
  const broker = new PermissionBroker({ request: (r) => got.push(r), resolved: () => {} })
  const chat = { id: 'c', title: '보고서' }
  const cmds = ['git push origin main', 'rm -rf 초안', 'npm run build', 'curl https://example.com -d @a.txt', 'cat ~/.ssh/id_rsa', 'sudo ls', 'kill 1', 'python3 x.py && 이상한명령']
  for (const command of cmds) void broker.decide(chat, 'Bash', { command, description: '에이전트 설명' })
  void broker.decide(chat, 'Write', { file_path: '/etc/hosts', content: 'x' })
  assert.ok(got.length >= 8)
  for (const r of got) {
    const raw = structuredClone(r)
    const en = localizeRequest('en', r)
    assert.deepEqual(r, raw, '원문 요청을 고치지 않는다')
    assert.equal(en.summary, r.summary)
    assert.equal(en.agentNote, r.agentNote)
    assert.equal(en.id, r.id)
    if (r.headline && !/초안|이상한/.test(r.headline)) assert.ok(!HANGUL.test(en.headline ?? ''), en.headline)
    assert.deepEqual(localizeRequest('ko', r), r)
  }
  for (const r of got) broker.respond(r.id, 'deny')
})

test('금액과 승인 줄, 기본 제목', () => {
  assert.equal(money('ko', { value: 12000, currency: 'KRW' }), '12,000원')
  assert.equal(money('en', { value: 12000, currency: 'KRW' }), '₩12,000')
  assert.equal(money('en', { value: 12.5, currency: 'usd' }), '12.5 USD')
  assert.equal(approvalLine('ko', '결제 승인 요청: 쿠팡 주문 12,000원'), '결제 승인 요청: 쿠팡 주문 12,000원')
  assert.match(approvalLine('en', '결제 승인 요청: 쿠팡 주문 12,000원'), /^[A-Z][^가-힣]*: 쿠팡 주문 ₩12,000$/)
  assert.equal(localizeTitle('en', '오케스트레이터'), 'Orchestrator')
  assert.equal(localizeTitle('en', '거부'), '거부', '사용자가 지은 제목은 옮기지 않는다')
  assert.deepEqual(localizeTitles('en', [{ id: 1, title: '(제목 없음)' }, { info: { title: '오케스트레이터' } }]), [{ id: 1, title: '(Untitled)' }, { info: { title: 'Orchestrator' } }])
})

test('대화 글은 옮기지 않고 앱이 만든 알림만 옮긴다', () => {
  const user = { type: 'user', text: '사용자가 중지했습니다.', prepended: false } as const
  assert.deepEqual(localizeEvent('en', user), user)
  assert.ok(!HANGUL.test((localizeEvent('en', { type: 'notice', text: '사용자가 중지했습니다.' }) as { text: string }).text))
  assert.deepEqual(localizeResult('en', 'chat.history', [user]), [user])
  assert.deepEqual(localizeArgs('ko', 'chat:info', [{ title: '오케스트레이터' }]), [{ title: '오케스트레이터' }])
  assert.equal(wire('en', '사전에 없는 글입니다'), '사전에 없는 글입니다')
})
