import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isGeminiAuthError, parseGeminiEvent, parseGeminiQuotaError } from '../../src/main/agents/gemini-events'
import { geminiApprovalMode } from '../../src/main/agents/gemini'
import { ChatManager } from '../../src/main/chat'
import { stripApprovalLine } from '../../src/shared/approval-mode'
import { BIN } from '../../src/main/paths'
import type { UsageSink } from '../../src/main/agents/base'
import type { ChatEvent, ChatInfo } from '../../src/shared/types'

// 이 파일은 기존 gemini CLI 경로를 검증한다 (agy 설치 여부와 무관하게)
process.env.MAERO_GEMINI_BACKEND = 'gemini'

test('parseGeminiEvent: init·message·tool·result를 동작으로', () => {
  assert.deepEqual(parseGeminiEvent({ type: 'init', session_id: 's1', model: 'm' }), [{ k: 'session', id: 's1', model: 'm' }])
  assert.deepEqual(parseGeminiEvent({ type: 'message', role: 'user', content: 'hi' }), [])
  assert.deepEqual(parseGeminiEvent({ type: 'message', role: 'assistant', content: '안녕', delta: true }), [{ k: 'text', text: '안녕' }])
  assert.deepEqual(parseGeminiEvent({ type: 'tool_use', tool_name: 'read_file', tool_id: 't1', parameters: { path: 'a' } }), [{ k: 'tool', toolId: 't1', name: 'read_file', input: JSON.stringify({ path: 'a' }, null, 2) }])
  assert.deepEqual(parseGeminiEvent({ type: 'tool_result', tool_id: 't1', status: 'success', output: 'ok' }), [{ k: 'tool-result', toolId: 't1', status: 'done', output: 'ok' }])
  assert.deepEqual(parseGeminiEvent({ type: 'tool_result', tool_id: 't2', status: 'error', error: { type: 'X', message: '실패' } }), [{ k: 'tool-result', toolId: 't2', status: 'failed', output: '실패' }])
  assert.deepEqual(parseGeminiEvent({ type: 'error', severity: 'warning', message: 'w' }), [{ k: 'error', message: 'w', fatal: false }])
  assert.deepEqual(parseGeminiEvent({ type: 'result', status: 'success', stats: { total_tokens: 9, input_tokens: 5, output_tokens: 4, cached: 2 } }), [{ k: 'result', ok: true, inputTokens: 5, outputTokens: 4, cachedTokens: 2, totalTokens: 9 }])
  assert.deepEqual(parseGeminiEvent({ type: 'unknown' }), [])
  assert.deepEqual(parseGeminiEvent(null), [])
})

test('Gemini 오류 분류: 로그인 전 안내, 쿼터 소진과 초기화 시간', () => {
  assert.equal(isGeminiAuthError('Please set an Auth method in your settings.json or specify one of the following environment variables before running: GEMINI_API_KEY'), true)
  assert.equal(isGeminiAuthError('boom'), false)
  assert.deepEqual(parseGeminiQuotaError('You have exhausted your capacity on this model. Your quota will reset after 12h3m5s.'), { exhausted: true, resetInMs: (12 * 3600 + 3 * 60 + 5) * 1000 })
  assert.deepEqual(parseGeminiQuotaError('[429] RESOURCE_EXHAUSTED'), { exhausted: true, resetInMs: null })
  assert.deepEqual(parseGeminiQuotaError('network error'), { exhausted: false, resetInMs: null })
})

test('geminiApprovalMode: sandbox 값을 승인 모드로', () => {
  assert.equal(geminiApprovalMode('read-only'), 'plan')
  assert.equal(geminiApprovalMode('workspace-write'), 'auto_edit')
  assert.equal(geminiApprovalMode('danger-full-access'), 'yolo')
})

// 가짜 gemini: 받은 인자를 로그 파일에 남기고 프롬프트에 따라 stream-json을 낸다
const FAKE = `#!/usr/bin/env node
const fs = require('node:fs')
const a = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: a, home: process.env.GEMINI_CLI_HOME || null }) + '\\n')
const p = a[a.indexOf('-p') + 1]
const out = (o) => console.log(JSON.stringify(o))
if (p.includes('QUOTA')) {
  process.stderr.write('You have exhausted your capacity. Your quota will reset after 1h.')
  process.exit(1)
}
out({ type: 'init', session_id: 'sess-1', model: 'gemini-x' })
out({ type: 'message', role: 'user', content: p })
out({ type: 'message', role: 'assistant', content: '읽는 ', delta: true })
out({ type: 'message', role: 'assistant', content: '중', delta: true })
out({ type: 'tool_use', tool_name: 'read_file', tool_id: 'a1', parameters: { path: 'x' } })
out({ type: 'tool_result', tool_id: 'a1', status: 'success', output: 'ok' })
out({ type: 'message', role: 'assistant', content: '끝', delta: true })
out({ type: 'result', status: 'success', stats: { total_tokens: 10, input_tokens: 6, output_tokens: 4, cached: 1 } })
`

async function until(f: () => boolean, ms = 5000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 20))
  }
}

test('GeminiSession: 가짜 gemini로 이벤트·세션 id·규칙 주입·--resume·사용량 확인', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-gemini-'))
  const bin = join(dir, 'gemini')
  const log = join(dir, 'log.jsonl')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  process.env.MAERO_GEMINI_BIN = bin
  process.env.FAKE_LOG = log
  const events: ChatEvent[] = []
  const infos: ChatInfo[] = []
  const quotas: { message: string; resetInMs: number | null }[] = []
  const sink: UsageSink = { claudeRateLimit: () => {}, geminiQuota: (message, resetInMs) => quotas.push({ message, resetInMs }) }
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: (i) => infos.push(i), queue: () => {} })
  cm.usageSink = sink
  const ended: string[] = []
  cm.onTurnEnd = (a) => ended.push(a)
  const info = cm.open({ agent: 'gemini', profile: 'default', cwd: dir, injectRules: false, role: 'worker', title: 'G' }, 'parent-x')
  assert.equal(info.agent, 'gemini')
  assert.match(info.commandLine, /gemini -p .* --output-format stream-json --approval-mode auto_edit/)

  cm.send(info.id, '첫 질문')
  await until(() => events.some((e) => e.type === 'turn-done'))
  const sess = cm.get(info.id)!
  assert.equal(sess.info.sessionId, 'sess-1')
  assert.equal(sess.info.status, 'done')
  assert.equal(sess.info.usage?.inputTokens, 6)
  assert.equal(sess.info.usage?.cacheReadTokens, 1)
  const tr = cm.history(info.id)
  assert.deepEqual(tr.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text), ['읽는 중', '끝'])
  const tool = tr.find((e) => e.type === 'tool') as Extract<ChatEvent, { type: 'tool' }>
  assert.equal(tool.name, 'read_file')
  assert.equal(tool.status, 'done')
  assert.deepEqual(ended, ['gemini'])

  cm.send(info.id, '둘째')
  await until(() => events.filter((e) => e.type === 'turn-done').length === 2)
  const calls = readFileSync(log, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l))
  assert.ok(calls[0].args.includes('--output-format') && calls[0].args.includes('stream-json'))
  assert.ok(!calls[0].args.includes('--resume'))
  const i = calls[1].args.indexOf('--resume')
  assert.equal(calls[1].args[i + 1], 'sess-1')
  assert.equal(sess.lastText(), '끝')

  // 쿼터 소진은 오류로 보이고 한도 서비스로 전달된다
  cm.send(info.id, 'QUOTA 테스트')
  await until(() => events.filter((e) => e.type === 'turn-done').length === 3)
  assert.equal(sess.info.status, 'failed')
  assert.equal(quotas.length, 1)
  assert.equal(quotas[0].resetInMs, 3_600_000)
  cm.disposeAll()
})

test('Gemini: 규칙은 첫 메시지 앞에만 붙고, 오케스트레이터는 거부한다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-gemini-'))
  const bin = join(dir, 'gemini')
  const log = join(dir, 'log.jsonl')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  process.env.MAERO_GEMINI_BIN = bin
  process.env.FAKE_LOG = log
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  assert.throws(() => cm.open({ agent: 'gemini', profile: 'default', cwd: dir, injectRules: false, role: 'orchestrator' }), /오케스트레이터/)
  const info = cm.open({ agent: 'gemini', profile: 'default', cwd: dir, injectRules: false, role: 'worker' }, 'p')
  cm.send(info.id, '작업')
  await until(() => events.some((e) => e.type === 'turn-done'))
  const first = JSON.parse(readFileSync(log, 'utf8').trim().split('\n')[0])
  const prompt: string = stripApprovalLine(first.args[first.args.indexOf('-p') + 1])
  assert.match(prompt, /^\[절대 규칙 — 반드시 지킬 것\]\n# 역할: 작업자/)
  assert.equal(prompt.split('[절대 규칙').length, 2)
  assert.ok(prompt.endsWith('작업'))
  cm.disposeAll()
})
