import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadState, saveState } from '../../src/main/state'
import { ClaudeStream, modelTuning } from '../../src/main/voice/conversation/claude-stream'
import { DEFAULT_VOICE_FRONT_MODEL, DEFAULT_VOICE_HOTKEY, voiceSummaryModel } from '../../src/shared/voice'

const HAIKU45 = 'claude-haiku-4-5-20251001'
const write = (settings: unknown) => writeFileSync(join(TMP_HOME, 'state.json'), JSON.stringify({ settings }))

test('음성 기본값: 음성 대화는 꺼진 채로 시작하고, 고른 값은 그대로 두고, 틀린 값만 기본값으로 바꾼다', () => {
  write({})
  const d = loadState().settings
  assert.deepEqual([d.voiceChat, d.voiceProgress, d.voicePhoneBarge, d.voiceFrontModel, d.voiceHotkey], [false, true, true, DEFAULT_VOICE_FRONT_MODEL, DEFAULT_VOICE_HOTKEY])
  const st = loadState()
  Object.assign(st.settings, { voiceChat: true, voiceProgress: false, voiceFrontModel: HAIKU45 })
  saveState(st)
  const s = loadState().settings
  assert.deepEqual([s.voiceChat, s.voiceProgress, s.voiceFrontModel], [true, false, HAIKU45])
  write({ voiceChat: 'yes', voiceProgress: 1, voicePhoneBarge: null, voiceFrontModel: '--model x', voiceHotkey: 'V' })
  const b = loadState().settings
  assert.deepEqual([b.voiceChat, b.voiceProgress, b.voicePhoneBarge, b.voiceFrontModel, b.voiceHotkey], [false, true, true, DEFAULT_VOICE_FRONT_MODEL, DEFAULT_VOICE_HOTKEY])
})

test('음성 기본값: 요약은 Haiku 5.5. 다른 앞단을 고르면 요약도 그 모델', () => {
  assert.equal(voiceSummaryModel(DEFAULT_VOICE_FRONT_MODEL), 'claude-haiku-5-5')
  assert.equal(voiceSummaryModel('claude-sonnet-5-6'), 'claude-sonnet-5-6')
})

/** 가짜 claude: 조정(요청 본문 또는 --effort)이 있으면 reject일 때 API처럼 400으로, 'cli'면 CLI처럼 모르는 옵션으로 거부하고, 답에는 조정이 있었는지 적는다 */
type Reject = boolean | 'cli'
function fakeClaude(reject: Reject): string {
  const bin = join(mkdtempSync(join(tmpdir(), 'voice-tune-')), 'claude')
  writeFileSync(
    bin,
    `#!${process.execPath}
const i = process.argv.indexOf('--effort')
const body = process.env.CLAUDE_CODE_EXTRA_BODY || (i > 0 ? 'effort ' + process.argv[i + 1] : '')
if (i > 0 && ${reject === 'cli'}) {
  process.stderr.write("error: unknown option '--effort'\\n")
  process.exit(1)
}
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
require('node:readline').createInterface({ input: process.stdin }).on('line', () => {
  if (body && ${reject === true}) return out({ type: 'result', is_error: true, result: 'API Error: 400 "thinking.type.disabled" is not supported for this model.' })
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: body || '조정 없음' } } })
  out({ type: 'result', is_error: false, result: 'ok' })
})
`
  )
  chmodSync(bin, 0o755)
  return bin
}
async function ask(model: string, reject: Reject, extraArgs?: string[]): Promise<{ text: string; logs: string[] }> {
  const logs: string[] = []
  const s = new ClaudeStream({ bin: fakeClaude(reject), model, system: 's', env: { PATH: process.env.PATH ?? '' }, extraArgs, log: (m) => logs.push(String(m.t)) })
  try {
    await s.start()
    const t = s.send('안녕')
    await new Promise((r) => t.on('done', r))
    return { text: t.text, logs }
  } finally {
    s.stop()
  }
}

test('앞단 조정: Haiku 5.5만 사고를 끄고 Opus 5.6만 effort low. 도구를 쓰는 세션은 어느 모델이든 effort low만', async () => {
  assert.ok(modelTuning('claude-haiku-5-5')?.env)
  assert.equal(modelTuning('claude-haiku-5-5')?.args, undefined)
  assert.deepEqual(modelTuning('claude-opus-5-6'), { args: ['--effort', 'low'] })
  assert.equal((await ask('claude-opus-5-6', false)).text, 'effort low')
  for (const m of ['claude-opus-5-6', 'claude-sonnet-5-5', 'claude-sonnet-5-6', 'claude-haiku-5-5']) assert.equal((await ask(m, false, ['--tools', ''])).text, 'effort low', m)
  for (const m of [HAIKU45, 'claude-sonnet-5-5', 'claude-sonnet-5-6', 'claude-opus-5-5', 'haiku']) assert.equal(modelTuning(m), null, m)
  assert.deepEqual(JSON.parse((await ask('claude-haiku-5-5', false)).text), { thinking: { type: 'disabled' } })
  assert.equal((await ask('claude-sonnet-5-6', true)).text, '조정 없음')
})

test('앞단 조정: API가 거부하면 조정 없이 다시 띄우고, 그 모델은 다시 시도하지 않는다', async () => {
  const a = await ask('claude-haiku-5-5-test', true)
  assert.equal(a.text, '조정 없음')
  assert.ok(a.logs.includes('llm_untuned'))
  const b = await ask('claude-haiku-5-5-test', true)
  assert.equal(b.text, '조정 없음')
  assert.equal(b.logs.includes('llm_untuned'), false)
})

test('앞단 조정: effort를 API(400)나 CLI(모르는 옵션)가 거부해도 조정 없이 다시 떠서 답한다', async () => {
  for (const [model, reject] of [['claude-opus-5-6-api', true], ['claude-opus-5-6-cli', 'cli']] as const) {
    const a = await ask(model, reject)
    assert.equal(a.text, '조정 없음', model)
    assert.ok(a.logs.includes('llm_untuned'), model)
    assert.equal((await ask(model, reject)).logs.includes('llm_untuned'), false, model)
    // 도구를 쓰는 세션도 같고, 앞단의 거부와 따로 기억한다
    const t = await ask(model, reject, ['--tools', ''])
    assert.equal(t.text, '조정 없음', model)
    assert.ok(t.logs.includes('llm_untuned'), model)
    assert.equal((await ask(model, reject, ['--tools', ''])).logs.includes('llm_untuned'), false, model)
  }
})
