import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_DEFAULT_PROMPT, DEFAULT_PROMPT_MAX, loadDefaultPrompt, parseDefaultPrompt, resolveDefaultPrompt } from '../../src/shared/default-prompt'
import type { DefaultPromptSettings } from '../../src/shared/default-prompt'
import { ChatManager } from '../../src/main/chat'
import { Orchestrator } from '../../src/main/orchestrator'
import { makeCall } from '../../src/main/remote/service'
import type { RemoteBackend } from '../../src/main/remote/service'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import type { ChatInfo } from '../../src/shared/types'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, ms = 6000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과')
    await wait(20)
  }
}

const dp = (o: Partial<DefaultPromptSettings> = {}): DefaultPromptSettings => ({ ...structuredClone(DEFAULT_DEFAULT_PROMPT), ...o })

test('parseDefaultPrompt: 알려진 필드만, 8000자 상한, 부분 갱신은 이전 값을 유지', () => {
  const r = parseDefaultPrompt({ text: '  공통\r\n규칙\u0007 ', agents: { codex: '코덱스 전용', gemini: '   ' }, applyToOrchestrator: true })
  assert.ok(r.ok)
  assert.deepEqual(r.value, { text: '공통\n규칙', agents: { codex: '코덱스 전용' }, applyToOrchestrator: true }, '제어 문자 제거·줄바꿈 통일·빈 덮어쓰기는 지운다')

  // 빠진 필드는 이전 값 그대로
  const p = parseDefaultPrompt({ text: '새 공통' }, r.value)
  assert.ok(p.ok)
  assert.deepEqual(p.value, { text: '새 공통', agents: { codex: '코덱스 전용' }, applyToOrchestrator: true })

  // 정확히 상한은 통과, 넘으면 거부
  assert.ok(parseDefaultPrompt({ text: 'a'.repeat(DEFAULT_PROMPT_MAX) }).ok)
  const over = parseDefaultPrompt({ text: 'a'.repeat(DEFAULT_PROMPT_MAX + 1) })
  assert.ok(!over.ok && /8000자/.test(over.reason))
  const overAgent = parseDefaultPrompt({ agents: { claude: 'b'.repeat(DEFAULT_PROMPT_MAX + 1) } })
  assert.ok(!overAgent.ok && /Claude/.test(overAgent.reason))

  // 형식이 틀린 입력은 모두 거부
  for (const bad of [null, 'text', [], 3, { evil: 1 }, { text: 3 }, { agents: [] }, { agents: { shell: 'x' } }, { agents: { claude: 1 } }, { applyToOrchestrator: 'yes' }]) {
    assert.equal(parseDefaultPrompt(bad).ok, false, JSON.stringify(bad))
  }
})

test('loadDefaultPrompt: 깨진 값은 기본값, 긴 글은 상한까지 자른다', () => {
  assert.deepEqual(loadDefaultPrompt(undefined), DEFAULT_DEFAULT_PROMPT)
  assert.deepEqual(loadDefaultPrompt('x'), DEFAULT_DEFAULT_PROMPT)
  const l = loadDefaultPrompt({ text: 'a'.repeat(DEFAULT_PROMPT_MAX + 50), agents: { claude: '클', shell: '쉘', codex: 5 }, applyToOrchestrator: 'true' })
  assert.equal(l.text.length, DEFAULT_PROMPT_MAX)
  assert.deepEqual(l.agents, { claude: '클' })
  assert.equal(l.applyToOrchestrator, false, '참/거짓이 아니면 기본(꺼짐)')
})

test('resolveDefaultPrompt: 에이전트별 글이 공통보다 우선, 지휘자는 체크했을 때만', () => {
  const s = dp({ text: '공통', agents: { codex: '코덱스' } })
  assert.equal(resolveDefaultPrompt(s, 'claude', 'chat'), '공통')
  assert.equal(resolveDefaultPrompt(s, 'codex', 'worker'), '코덱스')
  assert.equal(resolveDefaultPrompt(s, 'claude', 'orchestrator'), '', '기본은 지휘자 제외')
  assert.equal(resolveDefaultPrompt({ ...s, applyToOrchestrator: true }, 'claude', 'orchestrator'), '공통')
  assert.equal(resolveDefaultPrompt(undefined, 'claude', 'chat'), '')
})

test('ChatManager.open: 새 세션에만 복사하고, 나중에 바꿔도 기존 세션은 그대로', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dp-'))
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  let cur = dp({ text: '기본 규칙', agents: { codex: '코덱스 기본' } })
  cm.defaultPrompt = () => cur
  const req = { profile: 'default', cwd: dir, injectRules: false }

  const a = cm.open({ ...req, agent: 'claude', useDefaultPrompt: true })
  assert.equal(a.sessionRules, '기본 규칙')
  assert.equal(cm.open({ ...req, agent: 'codex', useDefaultPrompt: true }).sessionRules, '코덱스 기본', '에이전트별 덮어쓰기')
  assert.equal(cm.open({ ...req, agent: 'claude' }).sessionRules, undefined, '플래그가 없으면(복원·가져오기 경로) 넣지 않는다')
  assert.equal(cm.open({ ...req, agent: 'claude', useDefaultPrompt: false }).sessionRules, undefined, '이번만 빼기')
  assert.equal(cm.open({ ...req, agent: 'claude', useDefaultPrompt: true, resumeSessionId: 's-1' }).sessionRules, undefined, '이어가는 세션에는 넣지 않는다')
  assert.equal(cm.open({ ...req, agent: 'claude', useDefaultPrompt: true, sessionRules: '직접 준 규칙' }).sessionRules, '직접 준 규칙')
  assert.equal(cm.open({ ...req, agent: 'claude', role: 'orchestrator', useDefaultPrompt: true }).sessionRules, undefined, '지휘자는 기본 제외')
  cur = { ...cur, applyToOrchestrator: true }
  assert.equal(cm.open({ ...req, agent: 'claude', role: 'orchestrator', useDefaultPrompt: true }).sessionRules, '기본 규칙')

  // 기본 프롬프트를 바꿔도 이미 만든 세션은 그대로, 새 세션부터 적용
  cur = dp({ text: '바뀐 규칙' })
  assert.equal(cm.get(a.id)!.info.sessionRules, '기본 규칙')
  assert.equal(cm.open({ ...req, agent: 'claude', useDefaultPrompt: true }).sessionRules, '바뀐 규칙')
  // 세션에서 고친 내용은 그 세션에만
  assert.ok(cm.setSessionRules(a.id, '이 세션만').ok)
  assert.equal(cm.get(a.id)!.info.sessionRules, '이 세션만')
  assert.equal(cur.text, '바뀐 규칙')
  // 비어 있으면 세션 규칙 없음
  cur = dp()
  assert.equal(cm.open({ ...req, agent: 'claude', useDefaultPrompt: true }).sessionRules, undefined)
  cm.disposeAll()
})

test('spawn_worker: 작업자도 기본 프롬프트를 세션 규칙으로 받는다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dp-orch-'))
  const bin = join(dir, 'claude')
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGTERM', () => process.exit(0))
rl.on('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-' + process.pid }))
  setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, usage: {} })), 50)
})
`
  )
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  cm.defaultPrompt = () => dp({ text: '작업자 기본' })
  const orch = new Orchestrator(cm, 'x.js', () => {})
  const main = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'orchestrator', useDefaultPrompt: true })
  assert.equal(main.sessionRules, undefined, '지휘자는 기본 제외')
  const r = await (orch as any).handle('spawn_worker', { parent: main.id, agent: 'claude', title: 'w', task: '일', cwd: dir })
  assert.equal(cm.get(r.worker_id)!.info.sessionRules, '작업자 기본')
  await until(() => cm.get(r.worker_id)!.info.status !== 'running')
  cm.disposeAll()
})

function phone() {
  const opened: { agent: string; useDefault: boolean }[] = []
  let saved = dp()
  const backend: RemoteBackend = {
    chatList: () => [],
    chatHistory: () => [],
    chatSend: () => {},
    chatEnqueue: () => {},
    chatStop: () => {},
    chatClose: () => {},
    chatQueue: () => [],
    permPending: () => [],
    permRespond: () => {},
    chatCreate: (agent, useDefault) => {
      opened.push({ agent, useDefault })
      return { id: 'c' + opened.length, agent, profile: 'default', cwd: '/x', title: 't', role: 'chat', status: 'idle', rulesInjected: '', commandLine: '' } as ChatInfo
    },
    defaultPrompt: () => saved,
    setDefaultPrompt: (input) => {
      const r = parseDefaultPrompt(input, saved)
      if (r.ok) saved = r.value
      return r
    }
  }
  return { call: makeCall(backend), opened, backend, get saved() { return saved } }
}

test('폰 chat.create: 두 번째 인자는 참/거짓만 (없으면 기본 프롬프트 적용)', async () => {
  const h = phone()
  await h.call('chat.create', ['claude'])
  await h.call('chat.create', ['codex', false])
  await h.call('chat.create', ['gemini', true])
  assert.deepEqual(h.opened, [{ agent: 'claude', useDefault: true }, { agent: 'codex', useDefault: false }, { agent: 'gemini', useDefault: true }])
  for (const bad of [['claude', 'false'], ['claude', 0], ['claude', { useDefaultPrompt: false }], ['claude', true, true]]) {
    await assert.rejects(() => Promise.resolve(h.call('chat.create', bad as unknown[])), /bad agent/, JSON.stringify(bad))
  }
  assert.equal(h.opened.length, 3)
})

test('폰 ui.defaultPrompt / ui.setDefaultPrompt: 읽기·저장·비우기와 입력 검사', async () => {
  const h = phone()
  const g = (await h.call('ui.defaultPrompt', [])) as DefaultPromptSettings & { max: number }
  assert.equal(g.max, DEFAULT_PROMPT_MAX)
  assert.equal(g.text, '')
  const s = (await h.call('ui.setDefaultPrompt', [{ text: '폰 기본', agents: { gemini: '젬' }, applyToOrchestrator: true }])) as DefaultPromptSettings
  assert.equal(s.text, '폰 기본')
  assert.deepEqual(h.saved.agents, { gemini: '젬' })
  await h.call('ui.setDefaultPrompt', [{ text: '', agents: {} }])
  assert.deepEqual(h.saved, { text: '', agents: {}, applyToOrchestrator: true }, '비우기')
  await assert.rejects(() => Promise.resolve(h.call('ui.setDefaultPrompt', [{ text: 'a'.repeat(DEFAULT_PROMPT_MAX + 1) }])), /8000자/)
  await assert.rejects(() => Promise.resolve(h.call('ui.setDefaultPrompt', [{ text: 'x', defaultCwd: '/' }])), /모르는 항목/)
  await assert.rejects(() => Promise.resolve(h.call('ui.setDefaultPrompt', [])), /bad argument/)
  // 백엔드가 지원하지 않으면 막힌다
  const none = makeCall({ ...h.backend, defaultPrompt: undefined, setDefaultPrompt: undefined })
  await assert.rejects(() => Promise.resolve(none('ui.defaultPrompt', [])), /not allowed/)
  await assert.rejects(() => Promise.resolve(none('ui.setDefaultPrompt', [{ text: 'x' }])), /not allowed/)
})

test('폰 화면: 새 대화 "이번만 빼기"가 있고 스크립트가 문법 오류 없이 읽힌다', () => {
  const js = String(ASSETS['/app.js'].body)
  assert.doesNotThrow(() => new Function(js))
  assert.match(js, /ui\.defaultPrompt/)
  // 고치는 곳은 설정 › 규칙 하나다 (맥과 같은 화면, phone-rules-ui.test.ts)
  assert.match(String(ASSETS['/rules.js'].body), /ui\.setDefaultPrompt/)
  assert.doesNotMatch(js, /ui\.setDefaultPrompt/)
  assert.match(js, /chat\.new', \[\{[^}]*useDefaultPrompt: !st\.dpSkip \}\]/)
  assert.match(js, /이번만 기본 프롬프트 빼기/)
})

test('데스크톱 settings:set: 기본 프롬프트는 같은 검사(parseDefaultPrompt)를 거쳐 저장한다', () => {
  const idx = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  assert.match(idx, /patch\.defaultPrompt !== undefined[\s\S]{0,200}parseDefaultPrompt\(patch\.defaultPrompt/)
  assert.match(idx, /chatCreate: \(agent, useDefaultPrompt\)/)
})
