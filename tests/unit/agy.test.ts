import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgyEventParser, isAgyAuthError, isAgyEligibilityError } from '../../src/main/agents/agy-events'
import { agyArgs, agyPermissionArgs, geminiBackend } from '../../src/main/agents/gemini'
import { ChatManager } from '../../src/main/chat'
import { BIN } from '../../src/main/paths'
import type { ChatEvent } from '../../src/shared/types'

test('AgyEventParser: init·텍스트 델타·도구·결과를 동작으로 바꾼다', () => {
  const p = new AgyEventParser()
  assert.deepEqual(p.parse({ event: 'init', conversation_id: 'c-1', init: { model: 'm' } }), [{ k: 'session', id: 'c-1', model: 'm' }])
  assert.deepEqual(p.parse({ event: 'step_update', step_update: { step_type: 'agent_response', state: 'ACTIVE', text_delta: '안녕' } }), [{ k: 'text', text: '안녕' }])
  const t1 = p.parse({ event: 'step_update', step_update: { step_type: 'tool', state: 'ACTIVE', step_index: 3, tool_info: { name: 'read_file', parameters: { path: 'x' } } } })
  assert.equal(t1.length, 1)
  assert.equal(t1[0].k, 'tool')
  // 같은 단계가 다시 ACTIVE로 오면 시작을 또 알리지 않고, DONE이면 결과만 낸다
  assert.deepEqual(p.parse({ event: 'step_update', step_update: { step_type: 'tool', state: 'ACTIVE', step_index: 3 } }), [])
  assert.deepEqual(p.parse({ event: 'step_update', step_update: { step_type: 'tool', state: 'DONE', step_index: 3, tool_info: { output: 'ok' } } }), [{ k: 'tool-result', toolId: '3', status: 'done', output: 'ok' }])
  const bad = p.parse({ event: 'step_update', step_update: { step_type: 'tool', state: 'DONE', step_index: 4, tool_info: { name: 'run', error: { type: 'x', message: '거부됨' } } } })
  assert.deepEqual(bad[1], { k: 'tool-result', toolId: '4', status: 'failed', output: '거부됨' })
  const r = p.parse({ event: 'result', result: { status: 'SUCCESS', response: '안녕', usage: { input_tokens: 5, output_tokens: 2, cache_read_tokens: 1, total_tokens: 7 } } })
  assert.deepEqual(r, [{ k: 'result', ok: true, inputTokens: 5, outputTokens: 2, cachedTokens: 1, totalTokens: 7 }])
  assert.deepEqual(p.parse({ event: 'step_update', step_update: { step_type: 'checkpoint' } }), [])
})

test('AgyEventParser: 델타가 없으면 최종 응답으로 대신하고, 오류 결과는 fatal', () => {
  const p = new AgyEventParser()
  const ok = p.parse({ event: 'result', result: { status: 'SUCCESS', response: '본문' } })
  assert.deepEqual(ok[0], { k: 'text', text: '본문' })
  const err = new AgyEventParser().parse({ event: 'result', result: { status: 'ERROR', error: 'boom' } })
  assert.deepEqual(err[0], { k: 'error', message: 'boom', fatal: true })
  assert.equal((err[1] as { ok: boolean }).ok, false)
})

test('agy 오류 문구 판별', () => {
  assert.equal(isAgyAuthError('Authentication required. Please visit the URL to log in'), true)
  assert.equal(isAgyAuthError('boom'), false)
  assert.equal(isAgyEligibilityError('Eligibility check failed: Your current account is not eligible for Antigravity'), true)
})

test('agyArgs·agyPermissionArgs: 모드, 이어가기, 모델 필터, 첨부 폴더', () => {
  assert.deepEqual(agyPermissionArgs('read-only'), ['--mode', 'plan'])
  assert.deepEqual(agyPermissionArgs('workspace-write'), ['--mode', 'auto'])
  assert.deepEqual(agyPermissionArgs('danger-full-access'), ['--dangerously-skip-permissions'])
  const a = agyArgs('q', { sandbox: 'workspace-write', sessionId: 's1', model: 'gemini-4-carbon-high', dirs: ['/d'] })
  assert.deepEqual(a, ['-p', 'q', '--output-format', 'stream-json', '--mode', 'auto', '--conversation', 's1', '--model', 'gemini-4-carbon-high', '--add-dir', '/d'])
  // 옛 Gemini CLI 모델 id는 agy에 넘기지 않는다
  assert.ok(!agyArgs('q', { sandbox: 'workspace-write', model: 'gemini-2.5-pro', dirs: [] }).includes('--model'))
  // 문서 예시였지만 실제로 없는 슬러그도 넘기지 않는다
  assert.ok(!agyArgs('q', { sandbox: 'workspace-write', model: 'gemini-3.1-pro-high', dirs: [] }).includes('--model'))
})

test('geminiBackend: 환경변수로 고정, 아니면 agy 바이너리 유무', () => {
  assert.equal(geminiBackend({ MAERO_GEMINI_BACKEND: 'gemini' }), 'gemini')
  assert.equal(geminiBackend({ MAERO_GEMINI_BACKEND: 'agy' }), 'agy')
  const saved = BIN.agy
  process.env.MAERO_AGY_BIN = '/nonexistent/agy'
  assert.equal(geminiBackend({}), 'gemini')
  process.env.MAERO_AGY_BIN = process.execPath
  assert.equal(geminiBackend({}), 'agy')
  process.env.MAERO_AGY_BIN = saved
})

const FAKE_AGY = `#!/usr/bin/env node
const fs = require('node:fs')
const a = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: a }) + '\\n')
const p = a[a.indexOf('-p') + 1]
const out = (o) => console.log(JSON.stringify(o))
if (p.includes('AUTH')) {
  console.log('Authentication required. Please visit the URL to log in:')
  setTimeout(() => {}, 30000)
} else {
  out({ event: 'init', conversation_id: 'conv-1', init: { cwd: '.', tools: [], permission_mode: 'request-review' } })
  out({ event: 'step_update', step_update: { step_type: 'agent_response', state: 'ACTIVE', text_delta: '안녕' } })
  out({ event: 'step_update', step_update: { step_type: 'tool', state: 'ACTIVE', step_index: 1, tool_info: { name: 'read_file', parameters: { path: 'x' } } } })
  out({ event: 'step_update', step_update: { step_type: 'tool', state: 'DONE', step_index: 1, tool_info: { output: 'ok' } } })
  out({ event: 'step_update', step_update: { step_type: 'agent_response', state: 'ACTIVE', text_delta: '끝' } })
  out({ event: 'result', result: { conversation_id: 'conv-1', status: 'SUCCESS', response: '안녕끝', usage: { input_tokens: 6, output_tokens: 4, cache_read_tokens: 1, total_tokens: 10 } } })
}
`

async function until(f: () => boolean, ms = 8000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 20))
  }
}

test('GeminiSession(agy 백엔드): 가짜 agy로 이벤트·--conversation 이어가기·규칙 주입·로그인 오류 확인', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-agy-'))
  const bin = join(dir, 'agy')
  const log = join(dir, 'log.jsonl')
  writeFileSync(bin, FAKE_AGY)
  chmodSync(bin, 0o755)
  const saved = { agy: BIN.agy, be: process.env.MAERO_GEMINI_BACKEND }
  process.env.MAERO_AGY_BIN = bin
  process.env.MAERO_GEMINI_BACKEND = 'agy'
  process.env.FAKE_LOG = log
  try {
    const events: ChatEvent[] = []
    const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
    const info = cm.open({ agent: 'gemini', profile: 'default', cwd: dir, injectRules: false, role: 'worker', sessionRules: '젬 규칙' }, 'p')
    assert.match(info.commandLine, /agy -p .* --output-format stream-json --mode auto/)
    cm.send(info.id, '첫 질문')
    await until(() => events.some((e) => e.type === 'turn-done'))
    const sess = cm.get(info.id)!
    assert.equal(sess.info.sessionId, 'conv-1')
    assert.equal(sess.info.status, 'done')
    assert.equal(sess.info.usage?.inputTokens, 6)
    const tr = cm.history(info.id)
    assert.deepEqual(tr.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text), ['안녕', '끝'])
    const tool = tr.find((e) => e.type === 'tool') as Extract<ChatEvent, { type: 'tool' }>
    assert.equal(tool.name, 'read_file')
    assert.equal(tool.status, 'done')

    cm.send(info.id, '둘째')
    await until(() => events.filter((e) => e.type === 'turn-done').length === 2)
    const calls = readFileSync(log, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l))
    assert.ok(calls[0].args.includes('젬 규칙') === false && calls[0].args[1].includes('젬 규칙'))
    assert.ok(!calls[0].args.includes('--conversation'))
    assert.equal(calls[1].args[calls[1].args.indexOf('--conversation') + 1], 'conv-1')

    // 로그인 전: 안내가 보이면 바로 끝내고 로그인 오류로 보인다 (60초 기다리지 않는다)
    const t0 = Date.now()
    cm.send(info.id, 'AUTH 테스트')
    await until(() => events.filter((e) => e.type === 'turn-done').length === 3)
    assert.ok(Date.now() - t0 < 6000)
    assert.equal(sess.info.status, 'failed')
    assert.ok(events.some((e) => e.type === 'error' && /Gemini 로그인이 필요/.test(e.message)))
    cm.disposeAll()
  } finally {
    process.env.MAERO_AGY_BIN = saved.agy
    if (saved.be === undefined) delete process.env.MAERO_GEMINI_BACKEND
    else process.env.MAERO_GEMINI_BACKEND = saved.be
  }
})
