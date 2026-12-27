// 음성 대화·받아쓰기의 글을 영어 화면에서 보는 경우: 앱이 정한 말과 실패 이유는 영어로, 사용자와 AI의 말은 그대로
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { wire, wireKnows } from '../../src/shared/i18n/wire'
import { uiEn } from '../../src/shared/i18n/ui.en'
import { ARRIVED_SAY, EMPTY_REPLY, EMPTY_SAY, MERGED_SAY, MIC_CHECK_SAY, PASS_SAY, RETRY_SAY, STOP_SAY, TASK_SAY, isOwnSay } from '../../src/shared/voice'
import { localizeArgs } from '../../src/main/remote/phone-lang'

const HANGUL = /[가-힣]/
const own = [ARRIVED_SAY, EMPTY_REPLY, EMPTY_SAY, MERGED_SAY, MIC_CHECK_SAY, PASS_SAY, RETRY_SAY, STOP_SAY, TASK_SAY]
const phone = (m: Record<string, unknown>) => (localizeArgs('en', 'conv', [m])[0] as { text: string }).text

test('앱이 정한 말은 모두 영어로 옮겨진다', () => {
  for (const t of own) {
    assert.ok(isOwnSay(t))
    assert.doesNotMatch(wire('en', t), HANGUL, t)
  }
})

test('폰: 앱이 정한 답과 결과는 옮기고 AI의 답과 사용자의 말은 그대로다', () => {
  assert.equal(phone({ k: 'reply', text: TASK_SAY }), "OK, I'll ask the session.")
  assert.equal(phone({ k: 'result', ok: true, text: EMPTY_SAY }), 'The session finished without a written reply. Check the screen.')
  assert.equal(phone({ k: 'result', ok: false, text: '세션 상태: error' }), 'Session status: error')
  for (const m of [{ k: 'reply', text: '네, 빌드가 끝났어요.' }, { k: 'result', ok: true, text: '세션 상태: error' }, { k: 'user', text: STOP_SAY }]) assert.equal(phone(m), m.text)
})

test('받아쓰기 준비가 실패한 이유는 안쪽 이유까지 영어다', () => {
  for (const why of ['모델을 받지 못했습니다 (HTTP 503)', '내려받은 모델의 SHA-256이 정해 둔 값과 다릅니다', 'whisper-server가 120초 안에 준비되지 않았습니다']) assert.doesNotMatch(wire('en', `Whisper를 준비하지 못했습니다: ${why}`), HANGUL, why)
})

test('음성 모델 내려받기가 실패한 이유는 화면 사전에 있다', () => {
  for (const k of ['voiceModelDisk', 'voiceModelBroken', 'voiceModelNetwork'] as const) assert.doesNotMatch(uiEn[k], HANGUL)
})

test('Swift 도우미가 화면으로 보내는 글을 사전이 안다', () => {
  const texts = ['native/dictation/main.swift', 'native/voice/appleasr.swift', 'native/voice/rvaudio.swift'].flatMap((f) =>
    readFileSync(f, 'utf8')
      .split('\n')
      .filter((l) => /\bfail\(|"(type|t)": "(error|status)"/.test(l) && HANGUL.test(l.split('//')[0]))
      .flatMap((l) => [...l.matchAll(/"((?:[^"\\]|\\\((?:[^()]|\([^()]*\))*\)|\\.)*)"/g)].map((m) => m[1]).filter((t) => HANGUL.test(t)))
      .map((t) => t.replace(/\\\((?:[^()]|\([^()]*\))*\)/g, 'x'))
  )
  assert.ok(texts.length > 20, String(texts.length))
  assert.deepEqual(texts.filter((t) => !wireKnows(t) && t !== 'inject 실패'), []) // inject는 시험에서만 쓰는 명령
})
