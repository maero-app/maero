import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { parseAgyUsage } from '../../src/main/usage/parse'
import { fetchAgyUsage } from '../../src/main/usage/agy'
import { UsageService } from '../../src/main/usage/service'
import { summarize, agentLevel } from '../../src/shared/usage-format'
import type { AgentUsage } from '../../src/shared/types'

// 2026-12-20 실측한 agy usage --json 출력 (설명문은 줄였다)
const JSON_OUT = JSON.stringify({
  conversation_id: '',
  status: 'SUCCESS',
  response: 'Gemini Models\tWeekly Limit Remaining\t98%\t2026-12-27T00:56:41Z\nGemini Models\tFive Hour Limit Remaining\t94%\t2026-12-20T05:56:41Z\nClaude and GPT models\tWeekly Limit Remaining\t100%\t\nClaude and GPT models\tFive Hour Limit Remaining\t100%\t\n',
  duration_seconds: 0,
  num_turns: 0,
  command: {
    name: 'usage',
    data: {
      description: '...',
      groups: [
        {
          name: 'Gemini Models',
          buckets: [
            { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.9783725142478943, reset_time: '2026-12-27T00:56:41Z' },
            { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0.9434901475906372, reset_time: '2026-12-20T05:56:41Z' }
          ]
        },
        {
          name: 'Claude and GPT models',
          buckets: [
            { id: '3p-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 1 },
            { id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 1 }
          ]
        }
      ]
    }
  }
})
const TEXT_OUT = 'Gemini Models\tWeekly Limit Remaining\t98%\t2026-12-27T00:56:41Z\nGemini Models\tFive Hour Limit Remaining\t94%\t2026-12-20T05:56:41Z\nClaude and GPT models\tWeekly Limit Remaining\t100%\t\nClaude and GPT models\tFive Hour Limit Remaining\t100%\t\n'

test('parseAgyUsage: JSON의 groups/buckets: Gemini 5시간·주간이 앞, Claude·GPT는 aside', () => {
  const u = parseAgyUsage(JSON_OUT, 1)
  assert.equal(u.state, 'ok')
  assert.equal(u.agent, 'gemini')
  assert.deepEqual(u.windows.map((w) => w.id), ['agy:gemini:5h', 'agy:gemini:weekly', 'agy:3p:5h', 'agy:3p:weekly'])
  assert.deepEqual(u.windows.map((w) => w.label), ['5시간', '주간', 'Claude·GPT 5시간', 'Claude·GPT 주간'])
  assert.equal(u.windows[0].usedPercent, 5.7)
  assert.equal(u.windows[1].usedPercent, 2.2)
  assert.equal(u.windows[0].resetsAt, Date.parse('2026-12-20T05:56:41Z'))
  assert.equal(u.windows[2].resetsAt, null)
  assert.equal(u.windows[2].aside, true)
  assert.equal(u.windows[0].aside, undefined)
  assert.equal(u.limitReached, false)
  // 요약은 Gemini 창만 본다
  assert.equal(summarize(u), '6%')
})

test('parseAgyUsage: groups가 없으면 response 텍스트, JSON이 아니면 원문 텍스트를 읽는다', () => {
  const j = JSON.parse(JSON_OUT)
  delete j.command
  const a = parseAgyUsage(JSON.stringify(j))
  assert.equal(a.state, 'ok')
  assert.deepEqual(a.windows.map((w) => w.usedPercent), [6, 2, 0, 0])
  const b = parseAgyUsage(TEXT_OUT)
  assert.equal(b.state, 'ok')
  assert.deepEqual(b.windows.map((w) => w.id), ['agy:gemini:5h', 'agy:gemini:weekly', 'agy:3p:5h', 'agy:3p:weekly'])
  assert.equal(b.windows[1].resetsAt, Date.parse('2026-12-27T00:56:41Z'))
})

test('parseAgyUsage: 빈 값·로그인 전·오류·알 수 없는 형식', () => {
  assert.equal(parseAgyUsage('').state, 'error')
  const login = parseAgyUsage('Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.')
  assert.equal(login.state, 'login-required')
  assert.equal(login.note, '로그인 필요')
  assert.equal(parseAgyUsage(JSON.stringify({ status: 'ERROR', error: 'Please sign in' })).state, 'login-required')
  const err = parseAgyUsage(JSON.stringify({ status: 'ERROR', error: 'backend unavailable' }))
  assert.equal(err.state, 'error')
  assert.match(err.note ?? '', /backend unavailable/)
  assert.equal(parseAgyUsage('{"status":"SUCCESS","response":""}').state, 'error')
  assert.equal(parseAgyUsage('garbage').state, 'error')
})

test('parseAgyUsage: Gemini 창이 0% 남으면 한도 도달, Claude·GPT만 0%면 아니다', () => {
  const hit = parseAgyUsage('Gemini Models\tFive Hour Limit Remaining\t0%\t2026-12-20T05:56:41Z\nClaude and GPT models\tWeekly Limit Remaining\t50%\t')
  assert.equal(hit.limitReached, true)
  const aside = parseAgyUsage('Gemini Models\tFive Hour Limit Remaining\t80%\t\nClaude and GPT models\tWeekly Limit Remaining\t0%\t')
  assert.equal(aside.limitReached, false)
  assert.equal(agentLevel(aside), 'ok')
})

test('UsageService: agy 백엔드면 agy 값을 쓰고, Gemini 턴이 끝나면 다시 읽는다', async () => {
  let calls = 0
  const snaps: AgentUsage[] = []
  const s = new UsageService({
    env: () => ({}),
    claudeProfile: () => 'default',
    geminiState: () => 'ok',
    geminiBackend: () => 'agy',
    fetchAgy: async () => (calls++, parseAgyUsage(JSON_OUT, Date.parse('2026-12-20T03:00:00Z'))),
    emit: (x) => snaps.push(x.gemini),
    now: () => Date.parse('2026-12-20T03:00:00Z')
  })
  assert.equal(s.snapshot().gemini.state, 'pending')
  const g = await s.recheckGemini()
  assert.equal(calls, 1)
  assert.equal(g.state, 'ok')
  assert.equal(g.source, 'agy usage --json')
  assert.equal(g.windows.length, 4)
  s.turnEnded('gemini')
  await new Promise((r) => setTimeout(r, 3200))
  s.stop()
  assert.equal(calls, 2)
})

test('UsageService: agy 로그인 전이면 창 없이 login-required', async () => {
  const s = new UsageService({ env: () => ({}), claudeProfile: () => 'default', geminiState: () => 'login-required', geminiBackend: () => 'agy', fetchAgy: async () => parseAgyUsage('Error: Please sign in'), emit: () => {} })
  const g = await s.recheckGemini()
  assert.equal(g.state, 'login-required')
  assert.equal(g.windows.length, 0)
  assert.equal(summarize(g), '로그인 필요')
})

// 로그인된 진짜 agy를 부르므로 기본 실행에서는 건너뛴다. MAERO_TEST_REAL_CLI=1일 때만 돈다 (토큰을 쓰지 않는 명령)
const AGY = process.env.MAERO_AGY_BIN || '/opt/homebrew/bin/agy'
const noReal = process.env.MAERO_TEST_REAL_CLI !== '1' ? 'MAERO_TEST_REAL_CLI=1일 때만 실제 CLI를 부른다' : !existsSync(AGY) && 'agy 없음'
test('fetchAgyUsage: 실제 agy usage --json', { skip: noReal }, async (t) => {
  const u = await fetchAgyUsage(AGY, process.env)
  if (u.state === 'login-required') return t.skip('agy 로그인 전')
  assert.equal(u.state, 'ok', u.note)
  assert.ok(u.windows.some((w) => w.id === 'agy:gemini:5h'))
  assert.ok(u.windows.some((w) => w.id === 'agy:gemini:weekly'))
  t.diagnostic(u.windows.map((w) => `${w.label} ${w.usedPercent == null ? '?' : 100 - w.usedPercent}% 남음 · 리셋 ${w.resetsAt ? new Date(w.resetsAt).toISOString() : '-'}`).join(' | '))
})
