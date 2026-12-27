import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseClaudeRateLimitInfo, parseCodexRateLimits, windowLabel } from '../../src/main/usage/parse'
import { UsageService } from '../../src/main/usage/service'
import { geminiLoginState } from '../../src/main/usage/gemini-login'
import { LockError, LockGate } from '../../src/main/remote/lock'
import { localizeResult } from '../../src/main/remote/phone-lang'
import { peerBlock } from '../../src/main/remote/self-peer'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { accountUsage, agentLevel, formatAge, formatReset, summarize, usageLevel } from '../../src/shared/usage-format'
import type { AgentUsage, UsageSnapshot } from '../../src/shared/types'

// 실제 codex app-server 응답 모양 (계정 식별자는 뺐다)
const CODEX = {
  rateLimits: { limitId: 'codex', primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1797709685 }, secondary: { usedPercent: 55, windowDurationMins: 10080, resetsAt: 1797978924 }, planType: 'team', rateLimitReachedType: null },
  rateLimitsByLimitId: {
    codex: { limitId: 'codex', primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1797709685 }, secondary: { usedPercent: 55, windowDurationMins: 10080, resetsAt: 1797978924 }, planType: 'team', rateLimitReachedType: null }
  }
}

test('windowLabel: 분 → 5시간/주간/일일', () => {
  assert.equal(windowLabel(300), '5시간')
  assert.equal(windowLabel(10080), '주간')
  assert.equal(windowLabel(1440), '일일')
  assert.equal(windowLabel(null), '한도')
})

test('parseCodexRateLimits: 5시간·주간 창과 초기화 시각(ms)', () => {
  const u = parseCodexRateLimits(CODEX, 1000)
  assert.equal(u.state, 'ok')
  assert.equal(u.plan, 'team')
  assert.deepEqual(u.windows.map((w) => [w.label, w.usedPercent]), [['5시간', 0], ['주간', 55]])
  assert.equal(u.windows[0].resetsAt, 1797709685000)
  assert.equal(u.limitReached, false)
})

test('parseCodexRateLimits: 100%나 rateLimitReachedType이면 한도 도달, 추가 버킷은 이름이 붙는다', () => {
  const r = parseCodexRateLimits({ rateLimitsByLimitId: { codex: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 5 } }, codex_x: { limitName: 'Spark', primary: { usedPercent: 10, windowDurationMins: 300 } } } })
  assert.equal(r.limitReached, true)
  assert.deepEqual(r.windows.map((w) => w.label), ['5시간', 'Spark 5시간'])
  const t = parseCodexRateLimits({ rateLimits: { primary: { usedPercent: 3, windowDurationMins: 300 }, rateLimitReachedType: 'rate_limit_reached' } })
  assert.equal(t.limitReached, true)
})

test('parseCodexRateLimits: 이상한 응답은 추정하지 않고 error', () => {
  assert.equal(parseCodexRateLimits(null).state, 'error')
  assert.equal(parseCodexRateLimits({ rateLimits: {} }).state, 'error')
  assert.equal(parseCodexRateLimits({ rateLimits: { primary: { usedPercent: 'x' } } }).windows.length, 0)
})

test('parseClaudeRateLimitInfo: utilization(0~1)을 %로, 창이 없으면 종류만', () => {
  const r = parseClaudeRateLimitInfo({ status: 'allowed', resetsAt: 1798264800, rateLimitType: 'seven_day', unifiedWindows: { seven_day: { utilization: 0.06, resetsAt: 1798264800 }, five_hour: { utilization: 0.42, resetsAt: 1797700000 } } })
  assert.equal(r.status, 'allowed')
  assert.deepEqual(r.windows.map((w) => [w.label, w.usedPercent]), [['주간', 6], ['5시간 세션', 42]])
  assert.equal(r.windows[0].resetsAt, 1798264800000)
  const only = parseClaudeRateLimitInfo({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: 10 })
  assert.deepEqual(only.windows.map((w) => [w.id, w.usedPercent, w.resetsAt]), [['five_hour', null, 10000]])
  assert.deepEqual(parseClaudeRateLimitInfo('x'), { windows: [], status: null })
})

function service(extra: Partial<ConstructorParameters<typeof UsageService>[0]> = {}) {
  let t = 1_000_000
  const emitted: UsageSnapshot[] = []
  const s = new UsageService({
    env: () => ({}),
    claudeProfile: () => 'default',
    geminiState: () => 'ok',
    emit: (x) => emitted.push(x),
    now: () => t,
    ...extra
  })
  return { s, emitted, advance: (ms: number) => (t += ms) }
}

test('UsageService: Claude는 대화 중 이벤트로 갱신되고 창별로 합쳐지며, 초기화가 지난 창은 숨긴다', () => {
  const { s, emitted, advance } = service()
  assert.equal(s.snapshot().claude.state, 'pending')
  s.claudeRateLimit({ status: 'allowed', unifiedWindows: { seven_day: { utilization: 0.5, resetsAt: 2_000 } } }, 'default')
  s.claudeRateLimit({ status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.9, resetsAt: 1_600 } } }, 'default')
  let c = s.snapshot().claude
  assert.equal(c.state, 'ok')
  assert.deepEqual(c.windows.map((w) => w.id).sort(), ['five_hour', 'seven_day'])
  assert.equal(emitted.length, 2)
  advance(700_000) // now=1_700_000s... resetsAt은 초 단위라 1_600초=1_600_000ms가 지나감
  c = s.snapshot().claude
  assert.deepEqual(c.windows.map((w) => w.id), ['seven_day'])
  assert.deepEqual(c.expired?.map((w) => w.id), ['five_hour'], '빠진 창을 따로 알린다')
  s.claudeRateLimit({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: 9_999 }, 'default')
  assert.equal(s.snapshot().claude.limitReached, true)
})

test('UsageService: 계정을 바꾸면 그 계정의 값만 보이고, 옛 계정의 늦은 이벤트는 옛 계정에 적힌다', () => {
  let profile = 'default'
  const { s } = service({ claudeProfile: () => profile })
  s.claudeRateLimit({ status: 'allowed', unifiedWindows: { seven_day: { utilization: 0.1, resetsAt: 99_999 } } }, 'default')
  assert.equal(s.snapshot().claude.state, 'ok')
  profile = 'work'
  assert.deepEqual([s.snapshot().claude.state, s.snapshot().claude.account], ['pending', 'work'])
  s.claudeRateLimit({ status: 'rejected', unifiedWindows: { seven_day: { utilization: 1, resetsAt: 99_999 } } }, 'default')
  assert.equal(s.snapshot().claude.state, 'pending')
  s.claudeRateLimit({ status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.2, resetsAt: 99_999 } } }, 'work')
  const c = s.snapshot().claude
  assert.deepEqual([c.windows.map((w) => [w.id, w.usedPercent]), c.limitReached], [[['five_hour', 20]], false], '옛 계정의 창과 거절 상태가 섞이지 않는다')
  profile = 'default'
  assert.equal(s.snapshot().claude.limitReached, true)
})

// 가짜 claude: 확인용 짧은 호출에 계정별 값을 돌려준다. 값이 fail이면 아무것도 내지 않고 끝난다
function probeRig(values: Record<string, number | 'fail'>, delay = 120) {
  const dir = mkdtempSync(join(tmpdir(), 'probe-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, `#!${process.execPath}
const v = JSON.parse(process.env.VALUES)[process.env.WHO]
setTimeout(() => {
  if (v !== 'fail') console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: v, resetsAt: 99999 } } } }))
}, ${delay})
`)
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const at = { profile: 'default' }
  const cacheFile = join(dir, 'usage-cache.json')
  const deps = { env: () => ({ HOME: dir, WHO: at.profile, VALUES: JSON.stringify(values) }), claudeProfile: () => at.profile, claudeProfiles: () => Object.keys(values), cacheFile }
  return { ...service(deps), at, cacheFile, deps }
}

test('UsageService: 계정을 바꾸면 바로 확인하고, 확인 중에는 옛 값을 보이지 않으며, 도중에 또 바꿔도 시작한 계정에 적는다', async () => {
  const { s, at, emitted, cacheFile, deps } = probeRig({ default: 0.1, work: 0.5, team: 0.9 })
  s.claudeRateLimit({ status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.1, resetsAt: 99_999 } } }, 'default')
  at.profile = 'work'
  const a = s.accountChanged()
  const now = emitted.at(-1)!.claude
  assert.deepEqual([now.account, now.state, now.checking, now.windows, now.others?.map((o) => o.account)], ['work', 'pending', true, [], ['default']])
  at.profile = 'team' // 확인하는 중에 또 바꾼다
  const b = s.accountChanged()
  await Promise.all([a, b])
  const c = s.snapshot().claude
  assert.deepEqual([c.account, c.windows[0].usedPercent, c.checking], ['team', 90, undefined])
  assert.deepEqual(c.others!.map((o) => [o.account, o.windows[0].usedPercent]), [['default', 10], ['work', 50]])
  // 저장했다가 다시 읽는다. 파일에는 숫자와 이름뿐이다
  const again = service(deps).s.snapshot().claude
  assert.deepEqual([again.windows[0].usedPercent, again.others!.length], [90, 2])
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(cacheFile, 'utf8'))), ['accounts', 'codex'])
})

test('UsageService: 확인하지 못하면 이유를 보이고, 다시 고르면 다시 확인한다', async () => {
  const { s, at } = probeRig({ default: 0.1, work: 'fail' }, 10)
  at.profile = 'work'
  await s.accountChanged()
  const c = s.snapshot().claude
  assert.deepEqual([c.state, c.windows], ['error', []])
  assert.match(c.note!, /한도 정보를 보내지 않았습니다/)
  void s.accountChanged()
  assert.equal(s.snapshot().claude.state, 'pending')
  await s.accountChanged()
})

test('UsageService: 다시 확인은 연달아 불러도 계정마다 한 번만 돌고, 정기 조회 중이어도 버려지지 않는다', async () => {
  const { s, emitted } = probeRig({ default: 0.1 })
  process.env.MAERO_CODEX_BIN = '/usr/bin/false'
  s.claudeRateLimit({ status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.7, resetsAt: 99_999 } } }, 'default')
  let probes = 0
  const real = (s as any).probing
  const set = real.set.bind(real)
  real.set = (k: string, v: unknown) => (probes++, set(k, v))
  const poll = s.refresh(false) // 값이 새것이라 Claude는 확인하지 않는다
  assert.equal(probes, 0)
  const all = [s.refresh(true), s.refresh(true), s.accountChanged(), s.refresh(true)]
  assert.equal(probes, 1)
  assert.equal(emitted.at(-1)!.claude.checking, true, '확인하는 중임이 바로 보인다')
  await Promise.all([poll, ...all])
  const c = s.snapshot().claude
  assert.deepEqual([probes, c.windows[0].usedPercent, c.checking], [1, 10, undefined])
  await s.refresh(true)
  assert.equal(probes, 2, '끝난 뒤에는 다시 확인한다')
})

test('usage.refresh: 맥이 다시 확인하고, 인자·자기 맥·잠긴 폰은 거부한다', async () => {
  const { s } = probeRig({ default: 0.4 }, 10)
  process.env.MAERO_CODEX_BIN = '/usr/bin/false'
  const call = makeCall({ usageRefresh: () => s.refresh(true).then(() => s.snapshot()) } as unknown as RemoteBackend)
  assert.equal(((await call('usage.refresh', [])) as UsageSnapshot).claude.windows[0].usedPercent, 40)
  await assert.rejects(async () => call('usage.refresh', ['work']), /bad argument/)
  await assert.rejects(async () => makeCall({} as RemoteBackend)('usage.refresh', []), /not allowed/)
  assert.ok(await peerBlock(Promise.resolve('self'), 'usage.refresh', []))
  assert.throws(() => new LockGate({ chatList: () => [], permPending: () => [] }).check('usage.refresh'), LockError)
  assert.equal((localizeResult('en', 'usage.refresh', { claude: { windows: [], note: '조회 중' } }) as any).claude.note, 'Checking')
})

test('accountUsage: 있는 값에서 5시간·주간만 고르고, 없으면 비운다', () => {
  const w = (id: string, usedPercent: number | null) => ({ id, label: id, usedPercent, resetsAt: null })
  const u = { agent: 'claude', state: 'ok', source: '', account: 'work', windows: [w('five_hour', 30), w('seven_day_opus', 5), w('seven_day', null)], fetchedAt: 9, note: 'n', others: [{ account: 'team', windows: [w('seven_day', 100)], limitReached: true, fetchedAt: 5 }] } as AgentUsage
  const ids = (x: ReturnType<typeof accountUsage>) => [x.windows.map((v) => v.id), x.limitReached, x.fetchedAt, x.checking, x.note]
  assert.deepEqual(ids(accountUsage(u, 'work', 'work')), [['five_hour'], false, 9, false, 'n'])
  assert.deepEqual(ids(accountUsage(u, 'team', 'work')), [['seven_day'], true, 5, false, undefined])
  assert.deepEqual(ids(accountUsage(u, 'default', 'work')), [[], false, null, false, undefined])
  // 막 바꿔 아직 옛 계정의 스냅샷일 때: 옛 계정의 값을 새 계정의 것으로 보이지 않는다
  assert.equal(accountUsage(u, 'team', 'team').fetchedAt, 5)
  assert.equal(accountUsage(u, 'default', 'default').fetchedAt, null)
  assert.deepEqual(ids(accountUsage({ ...u, account: undefined, checking: true }, 'default', 'default')), [['five_hour'], false, 9, true, undefined])
  assert.deepEqual(ids(accountUsage(undefined, 'default', 'default')), [[], false, null, false, undefined])
})

test('초기화된 창: 계정 줄에 까닭이 남고, 막았던 창이 초기화됐으면 한도 도달이 아니다', () => {
  let active = 'default'
  const { s, advance } = service({ claudeProfile: () => active, claudeProfiles: () => ['default', 'work'], profile: () => 'team', profiles: () => ['default', 'team'] })
  const see = (status: string, five: number, week: number, weekReset: number) => s.claudeRateLimit({ status, unifiedWindows: { five_hour: { utilization: five, resetsAt: 1_600 }, seven_day: { utilization: week, resetsAt: weekReset } } }, 'work')
  const row = (agent: 'claude' | 'codex', name: string, on: string) => { const x = accountUsage(s.snapshot()[agent], name, on); return [x.windows.map((w) => w.id), x.expired.map((w) => w.id), x.limitReached, x.note] }
  see('rejected', 1, 0.4, 9_999)
  s.codexSeen('default', parseCodexRateLimits({ rateLimitsByLimitId: { codex: { primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: 1_600 } }, spark: { primary: { usedPercent: 5, resetsAt: 9_999 } } } }, 1_000_000))
  assert.deepEqual(row('claude', 'work', 'default'), [['five_hour', 'seven_day'], [], true, undefined])
  advance(700_000)
  assert.deepEqual(row('claude', 'work', 'default'), [['seven_day'], ['five_hour'], false, undefined])
  assert.deepEqual(row('codex', 'default', 'team'), [[], ['codex:primary'], false, undefined], '기본 창이 초기화돼도 모델별 창으로 대신하지 않는다')
  see('rejected', 0.2, 1, 9_999)
  assert.deepEqual(row('claude', 'work', 'default'), [['seven_day'], ['five_hour'], true, undefined], '남은 창이 다 찼으면 그대로 한도 도달')
  see('allowed', 0.2, 0.4, 1_600)
  assert.deepEqual(row('claude', 'work', 'default'), [[], ['five_hour', 'seven_day'], false, undefined])
  active = 'work'
  assert.deepEqual(row('claude', 'work', 'work'), [[], ['five_hour', 'seven_day'], false, undefined], '쓰는 계정이면 "창이 없습니다"를 덧붙이지 않는다')
  assert.deepEqual((localizeResult('en', 'usage.get', s.snapshot()) as UsageSnapshot).claude.expired?.map((w) => w.label), ['5-hour session', 'Weekly'])
})

test('UsageService: 옛 캐시 형식(계정 하나)도 읽고, 계정이 하나면 이름을 보내지 않는다', () => {
  const cacheFile = join(mkdtempSync(join(tmpdir(), 'uc-')), 'usage-cache.json')
  writeFileSync(cacheFile, JSON.stringify({ profile: 'work', fetchedAt: 5, status: 'allowed', windows: [{ id: 'five_hour', label: '5시간 세션', usedPercent: 30, resetsAt: null }] }))
  const w = service({ cacheFile, claudeProfile: () => 'work', claudeProfiles: () => ['default', 'work'] }).s.snapshot().claude
  assert.deepEqual([w.account, w.windows[0].usedPercent, w.fetchedAt], ['work', 30, 5])
  const d = service({ cacheFile, claudeProfiles: () => ['default', 'work'] }).s.snapshot().claude
  assert.deepEqual([d.state, d.others!.map((o) => o.account)], ['pending', ['work']])
  assert.equal(service({ cacheFile, claudeProfiles: () => ['default'] }).s.snapshot().claude.account, undefined)
  writeFileSync(cacheFile, '{"accounts":{"work":{"windows":"x"},"b":null}}')
  assert.equal(service({ cacheFile }).s.snapshot().claude.state, 'pending')
})

test('UsageService: Gemini는 쿼터를 알 수 없다고 정직하게 말하고, 소진 오류만 사실로 표시한다', () => {
  const { s, advance } = service()
  let g = s.snapshot().gemini
  assert.equal(g.state, 'unavailable')
  assert.equal(g.windows.length, 0)
  s.geminiQuota('429 RESOURCE_EXHAUSTED', 3_600_000, 'default')
  g = s.snapshot().gemini
  assert.equal(g.limitReached, true)
  assert.equal(g.windows[0].usedPercent, 100)
  advance(3_600_001)
  assert.equal(s.snapshot().gemini.limitReached, undefined)
  assert.equal(service({ geminiState: () => 'login-required' }).s.snapshot().gemini.state, 'login-required')
  assert.equal(service({ geminiState: () => 'not-installed' }).s.snapshot().gemini.state, 'unavailable')
})

test('UsageService: GPT 한도는 계정마다 따로 두고, 고른 계정의 값만 앞에 보이며, 다시 켜도 섞이지 않는다', () => {
  const cacheFile = join(mkdtempSync(join(tmpdir(), 'us-')), 'c.json')
  let active = 'default'
  const o = { cacheFile, profile: () => active, profiles: () => ['default', 'team', 'new'] }
  const { s } = service(o)
  const seen = (used: number) => parseCodexRateLimits({ rateLimits: { primary: { usedPercent: used, windowDurationMins: 300, resetsAt: 9_999_999 } } }, 1_000_000)
  assert.equal(seen(1).state, 'ok')
  s.codexSeen('default', seen(20))
  s.codexSeen('team', seen(70))
  s.codexSeen('team', { ...seen(1), state: 'error' }) // 읽지 못한 것으로 지우지 않는다
  const view = (x: UsageService) => { const c = x.snapshot().codex; return [c.account, c.windows[0]?.usedPercent, (c.others ?? []).map((v) => [v.account, v.windows[0].usedPercent])] }
  assert.deepEqual(view(s), ['default', 20, [['team', 70]]])
  active = 'team'
  assert.deepEqual(view(s), ['team', 70, [['default', 20]]])
  assert.deepEqual(view(service(o).s), ['team', 70, [['default', 20]]])
  active = 'new'
  assert.equal(s.snapshot().codex.state, 'pending', '확인하지 않은 계정에 다른 계정의 값을 보이지 않는다')
  assert.doesNotMatch(readFileSync(cacheFile, 'utf8'), /@/)
})

test('UsageService: Gemini 소진 표시도 계정마다 따로다', () => {
  let active = 'default'
  const { s } = service({ profile: () => active, profiles: () => ['default', 'team'] })
  s.geminiQuota('429', 3_600_000, 'default')
  assert.equal(s.snapshot().gemini.limitReached, true)
  active = 'team'
  assert.equal(s.snapshot().gemini.limitReached, undefined)
})

test('geminiLoginState: 파일·환경변수의 존재만 본다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gl-'))
  assert.equal(geminiLoginState(join(dir, 'nope'), dir, {}), 'not-installed')
  assert.equal(geminiLoginState(process.execPath, dir, {}), 'login-required')
  assert.equal(geminiLoginState(process.execPath, dir, { GEMINI_API_KEY: 'x' }), 'ok')
})

test('usage-format: 단계·요약·시간 표기', () => {
  assert.equal(usageLevel(null), 'unknown')
  assert.equal(usageLevel(70), 'warn')
  assert.equal(usageLevel(95), 'danger')
  const u = parseCodexRateLimits(CODEX, 0)
  assert.equal(summarize(u), '55%')
  assert.equal(agentLevel(u), 'ok')
  assert.equal(summarize({ ...u, limitReached: true }), '한도 도달')
  assert.equal(summarize({ agent: 'gemini', state: 'unavailable', windows: [], fetchedAt: null, source: '' }), '확인 불가')
  assert.equal(formatReset(null), '초기화 시각 모름')
  assert.equal(formatReset(1000 + 2 * 3600_000 + 5 * 60_000, 1000), '2시간 5분 후 초기화')
  assert.equal(formatReset(1000 + 3 * 86_400_000 + 4 * 3600_000, 1000), '3일 4시간 후 초기화')
  assert.equal(formatAge(0 + 5 * 60_000, 10 * 60_000), '5분 전')
})
