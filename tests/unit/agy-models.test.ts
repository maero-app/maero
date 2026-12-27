import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGY_DEFAULT_MODEL, AGY_STATIC_MODELS, GEMINI_CLI_MODELS, agentModels, buildAgentModels, configureModels, isAgyModel, parseAgyModels, parseModelSpec, specLabel } from '../../src/shared/models'
import { loadAgentModels, readAgyCache, writeAgyCache } from '../../src/main/agy-models'
import { agyArgs } from '../../src/main/agents/gemini'

const OUT = 'gemini-4-neon-high\tGemini Neon (High)\ngemini-4-carbon-high\tGemini Carbon (High)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n'

test('parseAgyModels: id<TAB>이름, 안내 줄·빈 줄·이상한 줄·중복은 버린다', () => {
  assert.deepEqual(parseAgyModels('Fetching available models...\n' + OUT + '\n\nbad id\tX\ngemini-4-neon-high\tdup\nsolo-id\n'), [
    { value: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
    { value: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
    { value: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
    { value: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
    { value: 'solo-id', label: 'solo-id' }
  ])
  assert.deepEqual(parseAgyModels(''), [])
  // 정적 기본값은 2026-12-20 실제 출력 23개
  assert.equal(AGY_STATIC_MODELS.length, 23)
  assert.equal(AGY_STATIC_MODELS.find((o) => o.value === 'gemini-4-neon-xhigh')?.label, 'Gemini Neon (XHigh)')
})

test('buildAgentModels: agy면 agy 목록만(기본 Neon High), 옛 CLI면 옛 목록만', () => {
  const agy = buildAgentModels('agy').gemini
  assert.equal(agy.models[0].value, '')
  assert.deepEqual(agy.models.slice(1), AGY_STATIC_MODELS)
  assert.equal(agy.defaultModel, AGY_DEFAULT_MODEL)
  assert.ok(!agy.models.some((o) => o.value === 'gemini-2.5-pro' || o.value === 'auto'))
  const old = buildAgentModels('gemini').gemini
  assert.deepEqual(old.models, GEMINI_CLI_MODELS)
  assert.equal(old.defaultModel, undefined)
  assert.ok(!old.models.some((o) => o.value.startsWith('gemini-4-')))
  // 목록에 Neon High가 없으면 첫 항목, 빈 목록이면 정적 기본값
  assert.equal(buildAgentModels('agy', [{ value: 'x-1', label: 'X' }]).gemini.defaultModel, 'x-1')
  assert.deepEqual(buildAgentModels('agy', []).gemini.models.slice(1), AGY_STATIC_MODELS)
})

test('옛 id: 백엔드 밖 id는 목록 밖이라 거부되고(세션은 기본값), --model로 넘어가지 않는다', () => {
  try {
    configureModels('agy', parseAgyModels(OUT))
    assert.deepEqual(parseModelSpec('gemini', 'gemini-4-carbon-high', ''), { model: 'gemini-4-carbon-high' })
    assert.equal(parseModelSpec('gemini', 'gemini-2.5-pro', ''), null)
    assert.equal(parseModelSpec('gemini', 'gemini-3.1-pro-high', ''), null)
    assert.equal(specLabel('gemini', { model: 'gemini-4-carbon-high' }), 'Gemini Carbon (High)')
    assert.equal(specLabel('gemini', { model: 'gemini-2.5-pro' }), 'gemini-2.5-pro') // 모르는 값은 그대로 표시
    assert.equal(isAgyModel('gemini-pro-orchestrator'), true)
    assert.ok(!isAgyModel('gemini-4-neon-xhigh')) // 동적 목록 기준
    assert.deepEqual(agyArgs('q', { sandbox: 'read-only', model: 'gemini-pro-orchestrator', dirs: [] }).slice(-2), ['--model', 'gemini-pro-orchestrator'])
    configureModels('gemini')
    assert.deepEqual(parseModelSpec('gemini', 'gemini-2.5-pro', ''), { model: 'gemini-2.5-pro' })
    assert.equal(parseModelSpec('gemini', 'gemini-4-neon-high', ''), null)
  } finally {
    configureModels('agy')
  }
})

test('캐시: 하루 유효, 형식이 틀리면 무시', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-models-'))
  const f = join(dir, 'models', 'agy.json')
  assert.equal(readAgyCache(f), null)
  writeAgyCache(parseAgyModels(OUT), f, 1000)
  assert.equal(readAgyCache(f, 1000 + 60_000)?.stale, false)
  assert.equal(readAgyCache(f, 1000 + 25 * 3600_000)?.stale, true)
  assert.equal(readAgyCache(f, 2000)?.models.length, 4)
  writeFileSync(f, '{"fetchedAt":1,"models":[{"value":"--x","label":"bad"}]}')
  assert.equal(readAgyCache(f), null)
})

test('loadAgentModels: 캐시가 없으면 agy models를 읽어 캐시하고 알린다, 실패하면 정적 기본값', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-models-'))
  const bin = join(dir, 'agy')
  writeFileSync(bin, `#!/bin/sh\necho "Fetching available models..." >&2\nprintf '${OUT.replace(/\t/g, '\\t').replace(/\n/g, '\\n')}'\n`)
  chmodSync(bin, 0o755)
  const f = join(dir, 'cache.json')
  try {
    let changed = 0
    await loadAgentModels('agy', bin, () => changed++, f)
    assert.equal(changed, 1)
    assert.deepEqual(agentModels().gemini.models.map((o) => o.value), ['', 'gemini-4-neon-high', 'gemini-4-carbon-high', 'gemini-pro-orchestrator', 'claude-opus-5-5-high'])
    assert.equal(JSON.parse(readFileSync(f, 'utf8')).models.length, 4)
    // 신선한 캐시가 있으면 다시 실행하지 않는다
    await loadAgentModels('agy', join(dir, 'missing'), () => changed++, f)
    assert.equal(changed, 1)
    // 실행 실패·캐시 없음 → 정적 기본값
    await loadAgentModels('agy', join(dir, 'missing'), () => changed++, join(dir, 'none.json'))
    assert.deepEqual(agentModels().gemini.models.slice(1), AGY_STATIC_MODELS)
    // 옛 CLI 백엔드는 agy를 실행하지 않는다
    await loadAgentModels('gemini', bin, () => changed++, join(dir, 'none2.json'))
    assert.equal(changed, 1)
    assert.deepEqual(agentModels().gemini.models, GEMINI_CLI_MODELS)
  } finally {
    configureModels('agy')
  }
})
