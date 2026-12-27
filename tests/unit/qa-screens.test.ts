import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { inLang } from '../../src/main/remote/phone-i18n'
import { PUSH_JS } from '../../src/main/remote/push-client'
import { TOOLGROUP_JS } from '../../src/main/remote/toolgroup-client'
import { phoneKo } from '../../src/shared/i18n/phone.ko'
import { uiEn } from '../../src/shared/i18n/ui.en'
import { uiKo } from '../../src/shared/i18n/ui.ko'
import { wire } from '../../src/shared/i18n/wire'
import { wireEn } from '../../src/shared/i18n/wire.en'
import { wireKo } from '../../src/shared/i18n/wire.ko'

// 2026-12-28 화면 전수 점검에서 고친 것이 되돌아가지 않게 지킨다

const css = readFileSync(join(process.cwd(), 'src/renderer/src/styles.css'), 'utf8')
const token = (name: string) => {
  const m = new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(css)
  assert.ok(m, `토큰 --color-${name}`)
  return m[1]
}
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

test('맥 글자색은 흐린 것까지 모든 바탕에서 4.5:1 이상이다', () => {
  for (const fg of ['fg', 'fg-muted', 'fg-faint'])
    for (const bg of ['panel', 'elevated', 'overlay']) {
      const r = contrast(token(fg), token(bg))
      assert.ok(r >= 4.5, `${fg} / ${bg} = ${r.toFixed(2)}`)
    }
})

const DICTS = { ui: uiKo, phone: phoneKo, wire: wireKo } as Record<string, Record<string, string>>
const words = (only = Object.keys(DICTS)) => only.flatMap((d) => Object.entries(DICTS[d]).map(([k, v]) => [`${d}.${k}`, v] as const))

test('화면 문구: 맥·폰·메인 모두 오케스트레이터와 마에로로 부른다', () => {
  for (const [k, v] of words()) {
    assert.ok(!v.includes('지휘자'), k)
    // {GUIDE} 같은 자리표시자는 글이 아니다
    assert.ok(!/(?<![A-Z])IDE(?![A-Z])/.test(v.replace(/\{\w+\}/g, '')), `${k}: ${v}`)
  }
  assert.ok(phoneKo.theMacAppQuitNormally.includes('맥의 마에로'))
})

test('화면 문구: 조사를 괄호로 쓰지 않고, 받침을 알 수 없는 이름 바로 뒤에 조사를 붙이지 않는다', () => {
  for (const [k, v] of words()) {
    assert.ok(!/[은을이과](?:\((?:는|를|가|와)\))|\(으\)로/.test(v), `${k}: ${v}`)
    assert.ok(!/\{(?:title|label|what|value|hotkeyLabel)\}"?(?:은|는|이|가|을|를|과|와|으?로)(?=\s)/.test(v), `${k}: ${v}`)
  }
})

test('설정·한도 문구에 내부 이름과 파일 경로를 보이지 않는다', () => {
  const inner = /rate_limit_event|app-server|posix_spawn|헬퍼|usage\.csv|gen\.mjs|docs\/|send_to_worker|npm run|HTTP 429|헤드리스|JWT|0\.0\.0\.0/
  for (const d of [uiKo, uiEn, wireKo, wireEn] as Record<string, string>[]) for (const [k, v] of Object.entries(d)) assert.ok(!inner.test(v), `${k}: ${v}`)
})

test('음성 대화 안내는 영어 화면에서 영어로 나온다', () => {
  const lines = [
    '소리 도우미가 끝났습니다 (코드 1). 음성 대화를 껐습니다',
    '마이크·오디오 연결이 끊겼어요 (코드 1)',
    '음성 대화는 macOS에서만 됩니다',
    '시작 중에 꺼졌습니다',
    '읽던 소리가 되울린 것 같아 방금 들린 말은 넘기지 않았어요. 하신 말이면 다시 말해 주세요.',
    '읽는 소리에 자꾸 끊겨서 이번 대화에서는 말로 끊기를 껐어요. 화면을 눌러 멈춰 주세요.'
  ]
  const src = ['engine', 'native', 'supertonic', 'index'].map((f) => { try { return readFileSync(join(process.cwd(), `src/main/voice/conversation/${f}.ts`), 'utf8') } catch { return '' } }).join('\n')
  assert.ok(src.includes('소리 도우미가 끝났습니다 (코드 ${code})'), '원문이 바뀌면 번역도 함께 바꾼다')
  for (const l of lines) {
    assert.ok(!/[가-힣]/.test(wire('en', l)), `${l} → ${wire('en', l)}`)
    assert.equal(wire('ko', l), l)
  }
})

test('폰: 날짜와 금액은 화면 언어를 따르고, 도구 줄은 문장 가운데에 맞는 말을 쓴다', () => {
  assert.ok(!PUSH_JS.includes("toLocaleString('__LOCALE__'"), '__LOCALE__은 채워져 나간다')
  assert.ok(!inLang(PUSH_JS, 'en').includes("toLocaleString('ko-KR'"))
  assert.ok(inLang(PUSH_JS, 'en').includes("toLocaleString('en-US'"))
  assert.ok(!/['"]Running['"]/.test(inLang(TOOLGROUP_JS, 'en')))
})

test('폰: 90% 넘게 쓴 AI가 있으면 모두 여유가 있다고 하지 않고, 새로 만들기 단추는 44px이다', () => {
  const all = Object.values(ASSETS).map((a) => (typeof a === 'string' ? a : String((a as { body?: unknown }).body ?? ''))).join('\n')
  assert.ok(all.includes('한도가 얼마 남지 않았어요'))
  assert.match(all, /\.dpseg button\{min-height:var\(--tap\)/)
})
