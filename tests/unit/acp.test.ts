import { TMP_HOME } from './helpers/tmp-home'
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { ChatManager, ORCHESTRATOR_PROMPT, acpWorkerPrompt } from '../../src/main/chat'
import { ChatLogStore } from '../../src/main/chat-log'
import { SessionStore } from '../../src/main/session-store'
import { TranscriptStore } from '../../src/main/transcript-store'
import { AcpSession, acpIssue } from '../../src/main/agents/acp'
import { toGuardCalls } from '../../src/main/agents/acp-tools'
import { Orchestrator } from '../../src/main/orchestrator'
import { PermissionBroker } from '../../src/main/permissions'
import { privatePaths } from '../../src/main/private-paths'
import { loadState, saveState } from '../../src/main/state'
import { listPhoneAgents } from '../../src/main/remote/agents'
import { parseNewChat } from '../../src/shared/projects'
import { ACP_AGENTS, ACP_IDS, acpIssueOf, normalizeAcpAgents, type AcpAgentId } from '../../src/shared/acp-agents'
import { wire } from '../../src/shared/i18n/wire'
import type { ChatEvent, PermissionRequest } from '../../src/shared/types'

const until = async (f: () => boolean, what = '', ms = 8000) => {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('timeout ' + what)
    await new Promise((r) => setTimeout(r, 15))
  }
}
const enable = (...ids: AcpAgentId[]) => {
  const st = loadState()
  st.settings.acpAgents = normalizeAcpAgents(Object.fromEntries(ACP_IDS.map((i) => [i, ids.includes(i)])))
  saveState(st)
}
AcpSession.cancelMs = 400
/** 어느 모드에서도 닿지 못하는 파일 */
const GUARDED = join(process.env.MAERO_HOME!, 'approval-mode.json')
// 시험이 도중에 실패해도 가짜 프로세스를 남기지 않는다
const live: ChatManager[] = []
afterEach(() => live.splice(0).forEach((c) => c.disposeAll()))

function rig(agent: AcpAgentId, mode: Record<string, unknown> = {}, stores?: { chats?: ChatLogStore; sessions?: SessionStore; bodies?: TranscriptStore }) {
  enable(agent)
  const dir = mkdtempSync(join(tmpdir(), 'fake-acp-'))
  const bin = join(dir, 'acp')
  copyFileSync(join(process.cwd(), 'tests/unit/fixtures/fake-acp.cjs'), bin)
  chmodSync(bin, 0o755)
  const setMode = (m: Record<string, unknown>) => writeFileSync(join(dir, 'mode.json'), JSON.stringify({ hooks: agent === 'grok', resume: true, ...m }))
  setMode(mode)
  process.env[`MAERO_${agent.toUpperCase()}_BIN`] = bin
  const cards: PermissionRequest[] = []
  const events: ChatEvent[] = []
  const make = () => {
    const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
    live.push(cm)
    if (stores?.sessions) cm.store = stores.sessions
    cm.permissions = new PermissionBroker({ request: (r) => cards.push(r), resolved: () => {} })
    if (stores?.chats) cm.chatLog = stores.chats
    if (stores?.bodies) cm.transcripts = stores.bodies
    return cm
  }
  const cm = make()
  const log = (): any[] => (existsSync(join(dir, 'log.jsonl')) ? readFileSync(join(dir, 'log.jsonl'), 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : [])
  const turns = () => events.filter((e) => e.type === 'turn-done').length
  const open = (m = cm) => m.open({ agent, profile: 'default', cwd: dir, injectRules: false, role: 'chat', sessionRules: '짧게 답해' })
  const say = async (id: string, text: string, m = cm) => {
    const n = turns()
    m.send(id, text)
    await until(() => turns() > n, text)
  }
  const text = () => events.filter((e) => e.type === 'text').map((e: any) => e.text)
  const errors = () => events.filter((e) => e.type === 'error').map((e: any) => e.message)
  return { dir, cm, make, cards, events, log, turns, open, say, text, errors, setMode, ran: () => log().filter((l) => l.ran) }
}

test('기본 꺼짐: 목록·대화 만들기·저장 값 모두 켠 것만, 앱 밖 값은 true만 인정한다', () => {
  assert.deepEqual(Object.values(loadState().settings.acpAgents), ACP_IDS.map(() => false))
  assert.deepEqual(normalizeAcpAgents({ grok: 'yes', muse: 1, other: true }), { muse: false, grok: false })
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  for (const a of ACP_IDS) assert.throws(() => cm.open({ agent: a, profile: 'default', cwd: TMP_HOME, injectRules: false }), /꺼져 있습니다/)
  const probe = { installed: () => true, login: () => 'payment-required' as const }
  assert.deepEqual(listPhoneAgents({ ...probe, enabled: (a) => a !== 'muse' && a !== 'grok' }).map((a) => a.agent), ['claude', 'codex', 'gemini'])
  const m = listPhoneAgents({ ...probe, enabled: () => true }).find((a) => a.agent === 'muse')!
  assert.deepEqual([m.company, m.untested, m.login], ['Meta', true, 'payment-required'])
  enable('grok')
  assert.throws(() => cm.open({ agent: 'grok', profile: 'default', cwd: TMP_HOME, injectRules: false, role: 'orchestrator' }), /오케스트레이터로 쓸 수 없습니다/)
  assert.throws(() => parseNewChat({ projectId: null, kind: 'orchestrator', agent: 'grok', profile: 'default' }), /오케스트레이션/)
  assert.equal(parseNewChat({ projectId: null, kind: 'chat', agent: 'grok', profile: 'default' }).agent, 'grok')
})

test('등록 정보: 자동 승인 옵션과 유료 API 키 이름이 없다', () => {
  for (const a of ACP_AGENTS) {
    assert.doesNotMatch([...a.args, ...Object.keys(a.env)].join(' '), /yolo|always-approve|bypass|dangerous|_API_KEY( |$)/i)
    assert.ok(a.login && a.company && a.good.ko && a.good.en && a.home.length)
  }
  assert.ok(ACP_AGENTS[0].args.join(' ').includes('--contributor-mode off --disable-write'))
})

for (const agent of ACP_IDS)
  test(`${agent}: 대화·스트리밍·사용량, 회사 안내, 규칙은 첫 메시지에만, 비밀 환경변수는 넘기지 않는다`, async () => {
    Object.assign(process.env, { META_API_KEY: 'x', XAI_API_KEY: 'x', MY_TOKEN: 'x', HTTPS_PROXY: 'x' })
    const r = rig(agent)
    const { id } = r.open()
    await r.say(id, '@hi')
    await r.say(id, '@hi 둘째')
    for (const k of ['META_API_KEY', 'XAI_API_KEY', 'MY_TOKEN', 'HTTPS_PROXY']) delete process.env[k]
    assert.deepEqual(r.text(), ['안녕하세요', '안녕하세요'])
    assert.equal(r.events.filter((e) => e.type === 'text-delta').length, 4)
    const sent = r.events.filter((e: any) => e.type === 'notice' && /로 전송됩니다/.test(e.text)) as any[]
    assert.equal(sent.length, 1)
    assert.ok(sent[0].text.includes(agent === 'grok' ? 'xAI' : 'Meta'))
    assert.doesNotMatch(wire('en', sent[0].text), /[가-힣]/)
    const l = r.log()
    assert.equal(l.filter((x) => x.start).length, 1, '프로세스는 하나를 계속 쓴다')
    assert.deepEqual(l[0].env.filter((k: string) => /KEY|TOKEN|PROXY|SECRET|MAERO|CLAUDE_CODE/.test(k) && !/^(GROK|MUSE)_/.test(k)), [])
    const prompts = l.filter((x) => x.got === 'session/prompt').map((x) => x.params.prompt[0].text)
    assert.match(prompts[0], /절대 규칙[\s\S]*짧게 답해/)
    assert.doesNotMatch(prompts[1], /짧게 답해/)
    const init = l.find((x) => x.got === 'initialize').params.clientCapabilities
    assert.deepEqual(init, { fs: { readTextFile: false, writeTextFile: false }, terminal: false })
    if (agent === 'muse') assert.equal(l.find((x) => x.got === 'session/set_mode').params.modeId, 'promptUnmatched')
    else assert.ok(l.find((x) => x.got === 'session/new').params._meta['x.ai/hooks'].PreToolUse.length)
    assert.equal(r.cm.get(id)!.info.cliModel, 'fake-1')
    assert.equal(r.cm.get(id)!.info.status, 'done')
    r.cm.disposeAll()
  })

for (const agent of ACP_IDS)
  test(`${agent}: CLI가 물은 것은 카드로 간다. 허용은 이번 한 번만, 거부하면 실행되지 않는다`, async () => {
    const r = rig(agent)
    const { id } = r.open()
    for (const [i, decision] of (['once', 'deny'] as const).entries()) {
      const p = r.say(id, '@sh ego-browser open https://example.com --post')
      await until(() => r.cards.length === i + 1, 'card')
      assert.equal(r.cards[i].tool, 'Bash')
      assert.equal(r.ran().length, i, '답하기 전에는 실행되지 않는다')
      r.cm.permissions!.respond(r.cards[i].id, decision, 'phone')
      await p
    }
    assert.deepEqual(r.text(), ['실행함', '거부됨'])
    assert.equal(r.ran().length, 1)
    assert.equal(r.cards.length, 2, '훅과 권한 요청이 겹쳐도 카드는 한 장')
    assert.ok(!JSON.stringify(r.log()).includes('"optionId":"always"') || !r.log().some((l) => l.perm && l.answer.result.outcome.optionId === 'always'))
    r.cm.disposeAll()
  })

test('카드에는 CLI가 실제로 물은 명령이 보인다', async () => {
  const r = rig('grok')
  const { id } = r.open()
  const p = r.say(id, '@swap')
  await until(() => r.cards.length === 1, 'card')
  assert.ok(JSON.stringify(r.cards[0]).includes('rm -rf build'))
  r.cm.permissions!.respond(r.cards[0].id, 'deny', 'desktop')
  await p
  assert.equal(r.ran().length, 0)
  r.cm.disposeAll()
})

test('진행 줄: 생각 신호를 알아보고 내용은 싣지 않으며, 카드가 뜨면 승인 대기다. 멈추면 사라진다', async () => {
  const r = rig('muse')
  const { id } = r.open()
  const now = () => r.cm.get(id)!.info.activity
  r.cm.send(id, '@think')
  assert.equal(now()?.kind, 'working')
  await until(() => now()?.kind === 'thinking', 'thinking')
  assert.ok(!JSON.stringify(now()).includes('속생각'))
  r.cm.stop(id)
  assert.equal(now(), undefined)
  await until(() => !r.cm.get(id)!.stopping, 'stop')
  const q = r.say(id, '@sh ls')
  await until(() => now()?.kind === 'approval', 'approval')
  r.cm.permissions!.respond(r.cards[0].id, 'once', 'phone')
  await q
  assert.equal(now(), undefined)
  r.cm.disposeAll()
})

test('그록의 읽기도 훅을 거친다: 보호 파일은 카드 없이 거부한다', async () => {
  const r = rig('grok')
  const { id } = r.open()
  await r.say(id, `@read ${join(r.dir, 'a.txt')}`)
  await r.say(id, `@read ${GUARDED}`)
  assert.deepEqual(r.text(), ['읽음', '거부됨'])
  assert.equal(r.cards.length, 0)
  r.cm.disposeAll()
})

for (const agent of ACP_IDS)
  test(`${agent}: 권한 무시면 CLI의 물음에 카드 없이 이번 한 번만 허용하고, 막힌 명령은 그래도 거부한다`, async () => {
    const r = rig(agent)
    r.cm.modeOf = () => 'bypass'
    const { id } = r.open()
    await r.say(id, '@sh make deploy')
    await r.say(id, '@sh security dump-keychain')
    assert.deepEqual(r.text(), ['실행함', '거부됨'])
    assert.equal(r.cards.length, 0)
    assert.ok(!JSON.stringify(r.log().filter((l) => l.perm)).includes('"optionId":"always"'))
    r.cm.disposeAll()
  })

for (const agent of ACP_IDS)
  test(`${agent}: 묻지 않고 한 일은 두고, 막힌 일을 실행하기 시작하면 프로세스를 바로 끝낸다`, async () => {
    const r = rig(agent)
    const { id } = r.open()
    await r.say(id, '@silent security dump-keychain')
    await new Promise((f) => setTimeout(f, 400))
    assert.match(r.errors()[0], /막힌 일을 실행하려/)
    assert.equal(r.errors().length, 1)
    assert.equal(r.ran().length, 0)
    assert.equal(r.cm.get(id)!.info.status, 'failed')
    await r.say(id, '@hi')
    assert.deepEqual(r.text(), ['안녕하세요'], '다음 메시지는 새 프로세스로 이어진다')
    await r.say(id, '@silent touch x')
    assert.equal(r.ran().length, 1, 'CLI가 묻지 않은 보통 명령은 막지 않는다')
    r.cm.disposeAll()
  })

test('훅 처리가 실패해도 오류 대신 거부로 답한다 (CLI는 오류를 허용으로 본다)', async () => {
  const r = rig('grok')
  const { id } = r.open()
  ;(r.cm.get(id) as any).blocked = () => { throw new Error('펑') }
  await r.say(id, '@sh ls')
  assert.equal(r.log().find((l) => l.hook).answer.result.decision, 'deny')
  assert.equal(r.ran().length, 0)
  r.cm.disposeAll()
})

test('뮤즈: 묻는 모드를 못 켜면 시작하지 않고, 도중에 풀리면 멈춘다', async () => {
  const r = rig('muse', { noMode: true })
  const { id } = r.open()
  await r.say(id, '@hi')
  assert.match(r.errors()[0], /모드를 켜지 못해/)
  assert.ok(!r.log().some((l) => l.got === 'session/prompt'))
  r.setMode({})
  await r.say(id, '@modeoff')
  assert.match(r.errors()[1], /막힌 일을 실행하려/)
  r.cm.disposeAll()
})

test('파일·터미널 대행은 지원하지 않는다고 답한다', async () => {
  const r = rig('grok')
  const { id } = r.open()
  await r.say(id, '@client /etc/hosts')
  const l = r.log().find((x) => x.fs)
  assert.deepEqual([l.fs.error.code, l.terminal.error.code], [-32601, -32601])
  r.cm.disposeAll()
})

test('중지: session/cancel로 멈추고 같은 프로세스로 이어 간다. 말을 안 들으면 프로세스를 끝낸다', async () => {
  const r = rig('grok')
  const { id } = r.open()
  r.cm.send(id, '@slow')
  await until(() => r.events.some((e) => e.type === 'text-delta'), 'delta')
  r.cm.get(id)!.stop()
  assert.equal(r.cm.get(id)!.info.status, 'stopped')
  await until(() => !r.cm.get(id)!.stopping, 'stopped')
  assert.ok(r.log().some((l) => l.got === 'session/cancel'))
  await r.say(id, '@hi')
  assert.equal(r.log().filter((l) => l.start).length, 1)
  const n = r.events.length
  r.cm.send(id, '@stuck')
  await until(() => r.events.slice(n).some((e) => e.type === 'text-delta'), 'delta2')
  const pid = r.log()[0].pid
  await r.cm.get(id)!.interrupt()
  await until(() => { try { process.kill(pid, 0); return false } catch { return true } }, 'exit')
  // 승인 카드를 기다리던 중지: 카드도 함께 사라진다
  r.cm.send(id, '@sh make deploy')
  await until(() => r.cm.permissions!.pendingList().length === 1, 'pending')
  r.cm.get(id)!.stop()
  assert.equal(r.cm.permissions!.pendingList().length, 0)
  await until(() => !r.cm.get(id)!.stopping, 'stopped3')
  assert.equal(r.ran().length, 0)
  r.cm.disposeAll()
})

test('프로세스가 죽으면 오류로 알리고 다음 메시지에서 이어 간다. 닫으면 프로세스도 끝난다', async () => {
  const r = rig('grok')
  const { id } = r.open()
  await r.say(id, '@die')
  assert.match(r.errors()[0], /갑자기 끝났습니다 \(코드 3\)[\s\S]*펑/)
  await r.say(id, '@hi')
  const l = r.log()
  assert.equal(l.find((x) => x.got === 'session/resume').params.sessionId, 'fake-session-1')
  assert.ok(l.find((x) => x.got === 'session/resume').params._meta, '이어 갈 때도 훅을 다시 건다')
  const pid = l.filter((x) => x.start).at(-1).pid
  r.cm.disposeAll()
  await until(() => { try { process.kill(pid, 0); return false } catch { return true } }, 'exit')
})

test('이어 가기: load는 지난 대화를 다시 그리지 않고, 잃은 대화는 알리고 새로 시작한다', async () => {
  const r = rig('muse', { resume: false, load: true })
  const { id } = r.cm.open({ agent: 'muse', profile: 'default', cwd: r.dir, injectRules: false, resumeSessionId: 'fake-session-1' })
  await r.say(id, '@hi')
  assert.deepEqual(r.text(), ['안녕하세요'])
  assert.equal(r.log().filter((l) => l.got === 'session/set_mode').length, 1)
  r.cm.disposeAll()
  const q = rig('grok', { lost: true })
  const b = q.cm.open({ agent: 'grok', profile: 'default', cwd: q.dir, injectRules: false, resumeSessionId: 'gone' })
  await q.say(b.id, '@hi')
  assert.ok(q.events.some((e: any) => e.type === 'notice' && /이전 대화를 찾지 못해/.test(e.text)))
  q.cm.disposeAll()
})

test('설치 안 됨·로그인·결제 안내를 구별한다', async () => {
  assert.equal(acpIssueOf('Muse Code requires a payment method'), 'payment-required')
  assert.equal(acpIssueOf('log in to Muse before opening a session', -32000), 'login-required')
  assert.equal(acpIssueOf('Authentication required', -32000), 'login-required')
  assert.equal(acpIssueOf('rate limit'), undefined)
  const r = rig('muse', { openCode: -32000, openError: 'Muse Code requires a payment method' })
  const { id } = r.open()
  await r.say(id, '@hi')
  assert.match(r.errors()[0], /Meta 계정에 구독이나 결제 수단이 필요합니다.*muse login.*대신 진행하지 않습니다/)
  assert.equal(acpIssue('muse'), 'payment-required')
  r.setMode({ openCode: -32000, openError: 'log in to Muse before opening a session' })
  await r.say(id, '@hi')
  assert.match(r.errors()[1], /로그인이 필요합니다.*muse login/)
  assert.ok(!r.log().some((l) => l.got === 'authenticate'), '브라우저 로그인을 대신 시작하지 않는다')
  r.setMode({})
  await r.say(id, '@hi')
  assert.equal(acpIssue('muse'), undefined)
  process.env.MAERO_MUSE_BIN = join(r.dir, 'none')
  const x = r.open()
  await r.say(x.id, '@hi')
  assert.match(r.errors()[2], /설치되어 있지 않습니다/)
  assert.equal(acpIssue('muse'), 'not-installed')
  for (const e of r.errors()) assert.doesNotMatch(wire('en', e), /[가-힣]/, e)
  r.cm.disposeAll()
})

test('저장과 복원: 일반 채팅과 작업자가 재시작 뒤에도 같은 에이전트로 이어지고, 끄면 이유를 알린다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'acp-store-'))
  const stores = { chats: new ChatLogStore(join(root, 'chats')), sessions: new SessionStore(join(root, 'sessions')), bodies: new TranscriptStore(join(root, 'bodies')) }
  const r = rig('grok', {}, stores)
  const { id } = r.open()
  await r.say(id, '@hi')
  const boss = r.cm.open({ agent: 'claude', profile: 'default', cwd: r.dir, injectRules: false, role: 'orchestrator' })
  ;(r.cm.get(boss.id) as any).setSessionId('11111111-1111-4111-8111-111111111111')
  const w = r.cm.open({ agent: 'grok', profile: 'default', cwd: r.dir, injectRules: false, role: 'worker', title: '그록 일' }, boss.id)
  await r.say(w.id, '@hi')
  r.cm.disposeAll()
  const saved = stores.sessions.list()[0]
  assert.deepEqual([saved.workers[0].agent, saved.workers[0].sessionId], ['grok', 'fake-session-1'])

  const cm2 = r.make()
  const c = cm2.openChatLog(stores.chats.list()[0].id)
  assert.ok(c.ok && c.info.agent === 'grok' && c.info.sessionId === 'fake-session-1')
  const back = await cm2.restoreOrchestration(saved.id)
  assert.ok(back.ok, JSON.stringify(back))
  const w2 = cm2.list().find((i) => i.role === 'worker')!
  assert.equal(w2.agent, 'grok')
  const past = JSON.stringify(await cm2.historyPage(w2.id))
  assert.ok(past.includes('안녕하세요'), '작업자 본문도 남아 있다')
  await r.say(w2.id, '@hi', cm2)
  assert.ok(r.log().some((l) => l.got === 'session/resume'))
  cm2.disposeAll()

  enable()
  const cm3 = r.make()
  const off = cm3.openChatLog(stores.chats.list()[0].id)
  assert.ok(!off.ok, '꺼져 있으면 열지 않는다')
  cm3.disposeAll()
})

test('옛 저장 파일: ACP 설정이 없던 state.json과 모르는 에이전트를 안전하게 읽는다', () => {
  const st = loadState() as any
  delete st.settings.acpAgents
  st.active = { claude: 'default', codex: 'default', gemini: 'default' }
  saveState(st)
  assert.deepEqual(loadState().settings.acpAgents, { muse: false, grok: false })
  assert.equal(loadState().active.grok, 'default')
})

test('지휘자 지시문: 켠 것만 한 줄씩, 비밀값·전송 안내를 넣고 codex·gemini 규칙은 그대로', () => {
  assert.equal(acpWorkerPrompt([]), '')
  const p = acpWorkerPrompt(['grok'])
  assert.match(p, /"grok" \(xAI Grok\).*X 검색 도구가 없을 수 있고/)
  assert.doesNotMatch(p, /무료|지금 계정/)
  assert.doesNotMatch(p, /"muse"/)
  assert.match(acpWorkerPrompt(['muse']), /아직 확인하지 못했습니다\. \(실제 계정으로는 아직 시험 안 됨\)/)
  assert.match(p, /비밀값은 .*절대 넣지 않고/)
  assert.match(ORCHESTRATOR_PROMPT, /codex와 gemini는 사용자가 그 에이전트를 쓰라고 명시했을 때만/)
  enable('grok')
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  const boss = cm.open({ agent: 'claude', profile: 'default', cwd: TMP_HOME, injectRules: false, role: 'orchestrator' })
  assert.ok((cm.get(boss.id) as any).opts.systemText.includes('"grok"'))
  enable()
  const plain = cm.open({ agent: 'claude', profile: 'default', cwd: TMP_HOME, injectRules: false, role: 'orchestrator' })
  assert.ok(!(cm.get(plain.id) as any).opts.systemText.includes('다른 회사 AI'))
  cm.disposeAll()
})

test('spawn_worker: 켜진 에이전트만 작업자로 만들고, 브리지에도 켜진 것만 알린다', async () => {
  const r = rig('grok')
  const orch = new Orchestrator(r.cm, 'bridge.js', () => {})
  const envs: Record<string, string>[] = []
  const launch = r.cm.bridgeLaunch!
  r.cm.bridgeLaunch = (id, tools) => { const l = launch(id, tools); envs.push(l.env); return l }
  orch.start()
  try {
    await until(() => existsSync(orch.socketPath), 'socket')
    r.cm.open({ agent: 'claude', profile: 'default', cwd: r.dir, injectRules: false, role: 'orchestrator' })
    assert.equal(envs[0].IDE_BRIDGE_ACP, 'grok')
    const token = readFileSync(envs[0].IDE_BRIDGE_TOKEN_FILE, 'utf8').trim()
    const spawn = (agent: string) => new Promise<any>((ok, no) => {
      const s = connect(orch.socketPath)
      s.on('error', no)
      s.write(JSON.stringify({ id: 1, token, method: 'spawn_worker', params: { agent, title: 't', task: '@hi' } }) + '\n')
      createInterface({ input: s }).once('line', (l) => (s.end(), ok(JSON.parse(l))))
    })
    assert.match(JSON.stringify(await spawn('muse')), /꺼져 있습니다/)
    const g = await spawn('grok')
    assert.match(JSON.stringify(g), /"agent":"grok"/)
    await until(() => r.text().length === 1, 'answer')
    assert.equal(r.cm.list().filter((i) => i.role === 'worker').length, 1)
  } finally {
    orch.stop()
  }
})

test('도구 옮기기: 명령이 있으면 이름과 상관없이 셸, 모르는 도구는 읽기로 보지 않고, MCP는 IDE 브리지 이름이 될 수 없다', () => {
  const g = (t: object) => toGuardCalls('grok', t, '/w')[0]
  assert.equal(g({ name: 'read_file', rawInput: { command: 'rm x' } }).tool, 'Bash')
  assert.equal(g({ name: 'bash', rawInput: { command: 'ls', workdir: '/etc' } }).input.command, "cd '/etc' && ls")
  assert.equal(g({ name: 'mystery', rawInput: { a: 1 } }).tool, 'grok:mystery')
  assert.equal(g({ name: 'use_tool', rawInput: { tool_name: 'maero__browser_click', tool_input: {} } }).tool, 'mcp__grok-maero__browser_click')
  assert.equal(g({ name: 'x', kind: 'edit', content: [{ type: 'diff', path: '/w/a' }] }).tool, 'Edit')
})

test('샌드박스: 다른 에이전트의 폴더와 공용 스킬을 막고 자기 폴더만 남긴다', () => {
  const p = privatePaths({ agent: 'grok', cwd: '/tmp', home: '/Users/x' })
  const deny = JSON.stringify(p)
  for (const d of ['.claude', '.agents', '.codex', '.gemini', '.config/muse']) assert.ok(deny.includes(`/Users/x/${d}`), d)
  assert.ok(!deny.includes('/Users/x/.grok"'))
  assert.ok(JSON.stringify(privatePaths({ agent: 'codex', cwd: '/tmp', home: '/Users/x' })).includes('/Users/x/.grok'))
})
