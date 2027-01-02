// 새 대화 기본값 (설정 › 계정·AI): 우선순위, 모델·추론의 짝, 잘못된 값, 이미 있는 대화, 작업자, AI 바꾸기, 폰
import { TMP_HOME } from './helpers/tmp-home'
import { setBin } from './helpers/set-bin'
import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { ChatLogStore } from '../../src/main/chat-log'
import { Orchestrator } from '../../src/main/orchestrator'
import { SessionStore } from '../../src/main/session-store'
import { loadState, saveState } from '../../src/main/state'
import { checkMacRpc } from '../../src/main/remote/mac-scope'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { FREE, FREE_SETTINGS } from '../../src/main/self-guard'
import { agentModels, configureModels, loadModelDefaults, mergeModelDefaults, modelDefaultOf, newChatSpec } from '../../src/shared/models'
import type { ChatInfo, ModelDefaults } from '../../src/shared/types'

process.env.HOME = join(TMP_HOME, 'user')
mkdirSync(process.env.HOME, { recursive: true })
const CLI = join(TMP_HOME, 'cli')
mkdirSync(CLI, { recursive: true })
for (const n of ['claude', 'codex', 'agy', 'gemini'] as const) {
  copyFileSync(join(process.cwd(), 'tests/unit/fixtures/fake-ai.cjs'), join(CLI, n))
  chmodSync(join(CLI, n), 0o755)
  setBin({ [n]: join(CLI, n) })
}

const BUILTIN = agentModels().claude.defaultModel!
const [A, B, C] = agentModels().claude.models.map((m) => m.value).filter((v) => v !== BUILTIN)
const GPT = agentModels().codex.models[1].value
const GEM = agentModels().gemini.models.map((m) => m.value).find((v) => v && v !== agentModels().gemini.defaultModel)!

const live: ChatManager[] = []
const orchs: Orchestrator[] = []
after(() => (live.forEach((c) => c.disposeAll()), orchs.forEach((o) => o.stop())))
beforeEach(() => configureModels('agy'))

type Spec = { model?: string; effort?: string }
function rig(d: ModelDefaults = {}) {
  const cwd = realpathSync(mkdtempSync(join(TMP_HOME, 'proj-')))
  const r = {
    cwd, defaults: d, project: undefined as Spec | undefined, cm: null as unknown as ChatManager,
    make() {
      const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
      live.push(cm)
      cm.chatLog = new ChatLogStore(join(cwd, '.chats'))
      cm.store = new SessionStore(join(cwd, '.sessions'))
      cm.modelDefaults = () => r.defaults
      cm.projectDefaults = () => ({ ...r.project, instructions: '' })
      r.cm = cm
    },
    open: (o: object = {}, parent?: string): ChatInfo => r.cm.open({ agent: 'claude', profile: 'default', cwd, injectRules: false, ...o } as never, parent),
    spec: (o: object = {}) => pick(r.open(o))
  }
  r.make()
  return r
}
const pick = (i: ChatInfo) => [i.model, i.effort]
const until = async (f: () => unknown, ms = 8000) => {
  for (const t = Date.now(); !f(); await new Promise((r) => setTimeout(r, 10))) if (Date.now() - t > ms) throw new Error('시간 초과')
}

test('우선순위: 직접 고른 값 > 프로젝트 > 전체 기본값 > 내장 기본값', () => {
  const r = rig()
  assert.deepEqual(r.spec(), [BUILTIN, undefined], '고르지 않으면 전과 같다')
  assert.deepEqual(r.spec({ agent: 'codex' }), [undefined, undefined], 'GPT는 CLI 기본값 그대로')
  assert.deepEqual(r.spec({ agent: 'gemini' }), [agentModels().gemini.defaultModel, undefined])
  r.defaults = { claude: { model: A, effort: 'low' }, codex: { model: GPT, effort: 'high' }, gemini: { model: GEM } }
  assert.deepEqual(r.spec(), [A, 'low'])
  assert.deepEqual(r.spec({ agent: 'codex' }), [GPT, 'high'])
  assert.deepEqual(r.spec({ agent: 'gemini' }), [GEM, undefined])
  assert.deepEqual(r.spec({ role: 'orchestrator' }), [A, 'low'], '오케스트레이터도 같다')
  r.project = { model: B, effort: 'medium' }
  assert.deepEqual(r.spec(), [B, 'medium'])
  assert.deepEqual(r.spec({ model: C, effort: 'max' }), [C, 'max'])
})

test('모델과 추론은 짝이다: 위에서 모델을 정하면 아래의 추론을 섞지 않는다', () => {
  const r = rig({ claude: { model: A, effort: 'low' } })
  assert.deepEqual(r.spec({ model: C }), [C, undefined])
  r.project = { model: B }
  assert.deepEqual(r.spec(), [B, undefined])
  assert.deepEqual(r.spec({ effort: 'high' }), [B, 'high'], '추론만 고르면 모델은 다음 단계에서 온다')
  r.project = { effort: 'medium' }
  assert.deepEqual(r.spec(), [A, 'medium'], '프로젝트에서 추론만 정했으면 모델은 전체 기본값')
  assert.deepEqual(r.spec({ model: C }), [C, undefined])
  r.defaults = { claude: { effort: 'high' } }
  r.project = undefined
  assert.deepEqual(r.spec(), [BUILTIN, 'high'], '전체 기본값에서 추론만 정했으면 모델은 내장 기본값')
  r.project = { model: B }
  assert.deepEqual(r.spec(), [B, undefined])
  // 전체 기본값이 없을 때는 프로젝트 규칙이 전과 같다
  r.defaults = {}
  r.project = { effort: 'medium' }
  assert.deepEqual(r.spec(), [BUILTIN, 'medium'])
  assert.deepEqual(r.spec({ model: C }), [C, undefined])
})

test('목록에서 사라진 모델이나 받지 않는 추론이 저장돼 있으면 내장 기본값으로 연다', () => {
  for (const bad of [{ model: 'claude-gone-1', effort: 'low' }, { model: A, effort: 'ultra' }, { model: GPT }]) assert.deepEqual(rig({ claude: bad }).spec(), [BUILTIN, undefined], JSON.stringify(bad))
  assert.deepEqual(rig({ gemini: { model: GEM, effort: 'high' } }).spec({ agent: 'gemini' }), [agentModels().gemini.defaultModel, undefined])
  const r = rig({ gemini: { model: GEM } })
  configureModels('gemini')
  assert.deepEqual(r.spec({ agent: 'gemini' }), [undefined, undefined], '백엔드가 바뀌어 없는 모델')
  configureModels('agy')
  assert.deepEqual(r.spec({ agent: 'gemini' }), [GEM, undefined], '돌아오면 고른 것을 다시 쓴다')
  assert.deepEqual(newChatSpec('claude', {}, undefined, undefined), { model: BUILTIN })
})

test('저장과 입력: 모양이 틀린 것은 버리고, 바꾼 AI만 얹고, 목록 밖 값은 거부한다', () => {
  for (const v of [null, 3, 'x', [], { claude: null }, { claude: 'x' }, { claude: { model: 3 } }, { shell: { model: A } }, { claude: { model: 'a'.repeat(101) } }]) assert.deepEqual(loadModelDefaults(v), {}, JSON.stringify(v))
  assert.deepEqual(loadModelDefaults({ claude: { model: 'not-yet-listed', x: 1 } }), { claude: { model: 'not-yet-listed' } }, '목록이 늦게 와도 지우지 않는다')
  const now: ModelDefaults = { claude: { model: A }, gemini: { model: 'gone' } }
  assert.deepEqual(mergeModelDefaults(now, { codex: { model: GPT, effort: 'high' } }), { ...now, codex: { model: GPT, effort: 'high' } })
  assert.deepEqual(mergeModelDefaults(now, { claude: {} }), { gemini: { model: 'gone' } })
  assert.deepEqual(mergeModelDefaults(now, { gemini: { model: '', effort: '' } }), { claude: { model: A } })
  for (const v of [null, [], 'x', { shell: {} }, { claude: null }, { claude: { model: 'nope' } }, { claude: { effort: 'ultra' } }, { claude: { model: 1 } }, { gemini: { effort: 'high' } }]) assert.equal(mergeModelDefaults(now, v), null, JSON.stringify(v))
  assert.deepEqual(now, { claude: { model: A }, gemini: { model: 'gone' } }, '넘긴 값은 고치지 않는다')
  assert.deepEqual(modelDefaultOf('grok' as never, now), {})
  // 저장했다 읽는다. 대화는 바꿔 끼우지 않아도 이 값을 쓴다
  assert.deepEqual(loadState().settings.modelDefaults, {})
  const st = loadState()
  st.settings.modelDefaults = { claude: { model: A, effort: 'low' } }
  saveState(st)
  assert.deepEqual(loadState().settings.modelDefaults, { claude: { model: A, effort: 'low' } })
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  live.push(cm)
  assert.deepEqual(pick(cm.open({ agent: 'claude', profile: 'default', cwd: TMP_HOME, injectRules: false })), [A, 'low'])
  saveState({ ...st, settings: { ...st.settings, modelDefaults: {} } })
})

test('이미 있는 대화와 다시 여는 대화는 바뀌지 않는다', async () => {
  const r = rig()
  const open = r.open({ role: 'chat' })
  r.cm.submit(open.id, '안녕')
  await until(() => r.cm.get(open.id)!.info.status === 'done')
  const orch = r.open({ role: 'orchestrator' })
  r.cm.submit(orch.id, '안녕')
  await until(() => r.cm.get(orch.id)!.info.status === 'done')
  const rid = r.cm.recordIdOf(orch.id)!
  const log = r.cm.chatLogList()[0].id
  r.defaults = { claude: { model: A, effort: 'low' } }
  assert.deepEqual(pick(r.cm.get(open.id)!.info), [BUILTIN, undefined])
  r.cm.disposeAll()
  r.make()
  const again = r.cm.openChatLog(log) as { chat?: ChatInfo; id?: string }
  const id = again.chat?.id ?? again.id ?? r.cm.list()[0].id
  assert.deepEqual(pick(r.cm.get(id)!.info), [BUILTIN, undefined])
  const back = r.cm.restoreOrchestration(rid)
  assert.ok(back.ok)
  assert.deepEqual(pick(back.main), [BUILTIN, undefined])
  // 기록에 모델이 없거나(CLI 기본) 이어 갈 세션이 없어도 전체 기본값은 끼어들지 않는다
  assert.deepEqual(r.spec({ resumeSessionId: 's-1' }), [undefined, undefined])
  assert.deepEqual(pick(r.cm.open({ agent: 'claude', profile: 'default', cwd: r.cwd, injectRules: false }, undefined, { priorIds: ['x'] })), [BUILTIN, undefined])
})

test('작업자: 지휘자의 모델을 물려받지 않고 새 대화와 같은 순서로 정한다', async () => {
  const r = rig({ claude: { model: A, effort: 'low' }, codex: { model: GPT } })
  const orch = new Orchestrator(r.cm, 'x.js', () => {})
  orchs.push(orch)
  const main = r.open({ role: 'orchestrator', model: C, effort: 'max' })
  const spawn = async (agent?: string) => {
    const w = await (orch as never as { handle(m: string, p: object): Promise<{ worker_id: string }> }).handle('spawn_worker', { parent: main.id, agent, title: 'w', task: '일' })
    return pick(r.cm.get(w.worker_id)!.info)
  }
  assert.deepEqual(await spawn(), [A, 'low'])
  assert.deepEqual(await spawn('codex'), [GPT, undefined])
  r.project = { model: B }
  assert.deepEqual(await spawn(), [B, undefined])
  r.project = undefined
  r.defaults = {}
  assert.deepEqual(await spawn(), [BUILTIN, undefined], '고르지 않으면 전과 같다')
})

test('하던 대화가 다른 AI로 처음 갈 때도 쓴다. 돌아올 때와 직접 고른 모델은 그대로다', async () => {
  const r = rig({ codex: { model: GPT, effort: 'high' }, claude: { model: A } })
  const id = r.open({ model: C, effort: 'low' }).id
  const go = async (to: string, model?: string) => {
    assert.ok(r.cm.switchAgent(id, to, model).ok)
    await until(() => r.cm.get(id)!.info.agent === to && !r.cm.switchingAccount(id))
    return pick(r.cm.get(id)!.info)
  }
  const say = async () => {
    r.cm.submit(id, '안녕')
    await until(() => r.cm.get(id)!.info.status === 'done' && !r.cm.switchingAccount(id))
  }
  await say()
  assert.deepEqual(await go('codex'), [GPT, 'high'])
  await say()
  assert.deepEqual(await go('claude'), [C, 'low'], '쓰던 AI로 돌아오면 쓰던 모델')
  assert.deepEqual(await go('gemini', GEM), [GEM, undefined])
  // 고르지 않은 AI는 프로젝트에 모델이 있어도 전처럼 내장 기본값, 고른 AI는 프로젝트가 먼저다
  for (const [d, want] of [[{}, BUILTIN], [{ claude: { model: A } }, B]] as const) {
    const x = rig(d)
    x.project = { model: B }
    const c = x.open({ agent: 'codex', model: GPT }).id
    assert.ok(x.cm.switchAgent(c, 'claude').ok)
    assert.equal(x.cm.get(c)!.info.model, want)
  }
})

test('폰: 새 대화에 적용되고, 기본값을 읽고 바꾼다. 다른 맥은 바꾸지 못한다', async () => {
  const r = rig()
  const call = makeCall({
    chatList: () => [],
    chatCreate: (agent: never) => r.open({ agent }),
    chatNew: (q: { agent: string; kind: string }) => r.open({ agent: q.agent, role: q.kind }),
    projects: { list: () => ({ projects: [], last: null }) },
    profiles: () => ({ claude: { active: 'default', items: [{ id: 'default' }] } }),
    modelDefaults: () => r.defaults,
    setModelDefault: (p: unknown) => {
      const n = mergeModelDefaults(r.defaults, p)
      if (n) r.defaults = n
      return n
    }
  } as unknown as RemoteBackend)
  const ask = async (m: string, a: unknown[]) => call(m, a)
  assert.deepEqual(await ask('ui.modelDefaults', []), {})
  assert.deepEqual(await ask('ui.setModelDefault', ['claude', A, 'low']), { claude: { model: A, effort: 'low' } })
  for (const bad of [[], ['claude'], ['claude', A], ['claude', 'nope', ''], ['shell', '', ''], ['claude', A, 1], ['claude', A, '', 1]]) await assert.rejects(ask('ui.setModelDefault', bad), JSON.stringify(bad))
  assert.deepEqual(pick((await ask('chat.create', ['claude'])) as ChatInfo), [A, 'low'])
  for (const kind of ['chat', 'orchestrator']) assert.deepEqual(pick((await ask('chat.new', [{ agent: 'claude', kind, projectId: null, profile: 'default', useDefaultPrompt: true }])) as ChatInfo), [A, 'low'], kind)
  assert.deepEqual(await ask('ui.setModelDefault', ['claude', '', '']), {})
  const none = makeCall({} as RemoteBackend)
  for (const [m, a] of [['ui.modelDefaults', []], ['ui.setModelDefault', ['claude', A, '']]] as const) {
    await assert.rejects(async () => none(m, [...a]), /not allowed/)
    assert.throws(() => checkMacRpc(m, [...a], () => true), /다른 맥/)
  }
})

test('AI가 마에로를 조작하는 동안에는 바꾸지 못하고, 맥 창에서 온 것만 받는다', () => {
  assert.ok(!(FREE_SETTINGS as readonly string[]).includes('modelDefaults'))
  const rule = FREE['settings:set']
  assert.equal(typeof rule === 'function' && rule([{ modelDefaults: {} }]), false)
  const idx = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  const at = idx.indexOf('patch.modelDefaults !== undefined')
  assert.ok(at > idx.indexOf('if (fromMain(e)) {', idx.indexOf("ipcMain.handle('settings:set'")))
  assert.ok(at < idx.indexOf('// 다른 회사 AI 켜기도 데스크톱에서만', at))
  // 에이전트 도구에는 이 설정으로 가는 길이 없다
  assert.doesNotMatch(readFileSync(join(process.cwd(), 'src/main/orchestrator.ts'), 'utf8'), /modelDefault/i)
})
