// "AI 바꾸기"를 실제 Claude·GPT(Codex)·Gemini(agy) CLI와 이 맥의 로그인으로 확인한다. 사용량이 들므로 보통 때는 건너뛴다.
// 실행: node scripts/live-switch.mjs 1,2,3   (번호는 아래 시험. 따로 띄운 Electron에서 앱과 같은 샌드박스로 돈다)
//       MAERO_LIVE_SWITCH=1 node scripts/run-tests.mjs live-switch   (node에서. 에이전트 셸 안이면 바깥 샌드박스는 걸리지 않는다)
// - 데이터·작업 폴더는 임시 폴더다. 로그인은 CLI가 자기 위치에서 스스로 쓰고, 이 시험은 인증 파일을 읽지 않는다.
// - 가장 싼 모델만 쓰고 MAERO_LIVE_MAX(기본 40)번을 넘게 부르지 않는다. MAERO_LIVE_LOG 폴더를 주면 CLI가 낸 줄을 그대로 남긴다.
import { TMP_HOME } from './helpers/tmp-home'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import cp from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { basename, join } from 'node:path'
import { buildBridge } from './helpers/bridge'
import { ChatManager } from '../../src/main/chat'
import { ChatLogStore } from '../../src/main/chat-log'
import { SessionStore } from '../../src/main/session-store'
import { TranscriptStore } from '../../src/main/transcript-store'
import { Orchestrator } from '../../src/main/orchestrator'
import { PermissionBroker } from '../../src/main/permissions'
import { UserApprovals } from '../../src/main/user-approval'
import { baseEnv, dropApiKeys } from '../../src/main/env'
import { parseAgyStatus, parseClaudeAuth, run } from '../../src/main/account-names'
import { readCodexAccount } from '../../src/main/usage/codex'
import { BIN } from '../../src/main/paths'
import { loadState, saveState } from '../../src/main/state'
import { agentModels } from '../../src/shared/models'
import type { Provider } from '../../src/shared/provider-switch'
import type { ChatEvent, ChatInfo, PermissionRequest } from '../../src/shared/types'

const WANT = (process.env.MAERO_LIVE_SWITCH ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const MAX = Number(process.env.MAERO_LIVE_MAX) || 40
const LOG = process.env.MAERO_LIVE_LOG
const CHEAP: Record<Provider, string> = { claude: 'claude-haiku-5-5', codex: 'gpt-6-luna', gemini: 'gemini-4-hydrogen-low' }
const NAME: Record<Provider, string> = { claude: 'Claude', codex: 'GPT', gemini: 'Gemini' }

// ── 호출 세기와 기록 ──
const calls: string[] = []
if (WANT.length) {
  const real = cp.spawn
  const note = (who: string) => {
    calls.push(who)
    if (calls.length > MAX) throw new Error(`실제 호출이 ${MAX}번을 넘어 멈춥니다`)
  }
  ;(cp as any).spawn = (bin: string, args: string[], opts: object) => {
    const all = [bin, ...(Array.isArray(args) ? args : [])]
    const who = all.map((a) => basename(String(a))).find((a) => ['claude', 'codex', 'agy'].includes(a))
    const own = all.slice(all.findIndex((a) => basename(String(a)) === who) + 1) // 바깥 샌드박스로 감쌌으면 앞쪽은 그 명령의 인자다
    if (who === 'codex' && own.includes('exec')) note(who)
    if (who === 'agy' && own.includes('-p')) note(who)
    const p = real(bin, args, opts)
    if (!who) return p
    const save = (dir: string, d: unknown) => LOG && appendFileSync(join(LOG, `${who}-${p.pid}.log`), `${dir} ${String(d)}${String(d).endsWith('\n') ? '' : '\n'}`)
    save('#', all.slice(1).filter((a) => a.length < 200).join(' '))
    p.stdout?.on('data', (d) => save('<', d))
    p.stderr?.on('data', (d) => save('!', d))
    if (p.stdin) {
      const write = p.stdin.write.bind(p.stdin)
      ;(p.stdin as any).write = (d: unknown, ...rest: any[]) => {
        save('>', d)
        if ((who === 'claude' && /"type":"user"/.test(String(d))) || (who === 'agy' && /"session\/prompt"/.test(String(d)))) note(who)
        return (write as any)(d, ...rest)
      }
    }
    return p
  }
  syncBuiltinESMExports()
  if (LOG) mkdirSync(LOG, { recursive: true })
  // 끝난 작업자의 보고로 지휘자를 저절로 깨우지 않는다 (호출을 아낀다. 보고는 다음 말에 붙는다)
  const st = loadState()
  st.settings.workerDone = { ...st.settings.workerDone, autoWake: false }
  saveState(st)
  for (const p of ['claude', 'codex', 'gemini'] as const) agentModels()[p].defaultModel = CHEAP[p]
}

const until = async (f: () => unknown, what = '', ms = 180_000) => {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과 ' + what)
    await new Promise((r) => setTimeout(r, 50))
  }
}
const live: ChatManager[] = []
const orchs: Orchestrator[] = []
after(() => {
  live.forEach((c) => c.disposeAll())
  orchs.forEach((o) => o.stop())
  if (WANT.length) console.log(`실제 호출 ${calls.length}번:`, JSON.stringify(Object.fromEntries(['claude', 'codex', 'agy'].map((w) => [w, calls.filter((c) => c === w).length]))))
  if (process.versions.electron) setTimeout(() => process.exit(passed === picked ? 0 : 1), 3000) // Electron은 스스로 끝나지 않는다
})

function rig() {
  const cwd = realpathSync(mkdtempSync(join(TMP_HOME, 'live-')))
  const events: { id: string; ev: ChatEvent }[] = []
  const cards: PermissionRequest[] = []
  const stores = { chats: new ChatLogStore(join(cwd, '.chats')), sessions: new SessionStore(join(cwd, '.sessions')), bodies: new TranscriptStore(join(cwd, '.bodies')) }
  const make = () => {
    const cm = new ChatManager({
      event: (id, ev) => {
        events.push({ id, ev })
        if (ev.type !== 'text-delta') console.log(`  [${cm.get(id)?.info.role}/${cm.get(id)?.info.agent}]`, JSON.stringify(ev).slice(0, 700))
      },
      info: () => {}, queue: () => {}
    })
    live.push(cm)
    cm.chatLog = stores.chats
    cm.store = stores.sessions
    cm.transcripts = stores.bodies
    cm.permissions = new PermissionBroker({ request: (r) => cards.push(r), resolved: () => {} })
    return cm
  }
  const r = {
    cwd, events, cards, stores, cm: make(), approvals: [] as string[], orch: null as Orchestrator | null,
    restart: () => { r.cm.flushAll(); r.cm.disposeAll(); r.cm = make() },
    open: (extra: object = {}) => r.cm.open({ agent: 'claude', profile: 'default', cwd, injectRules: false, model: CHEAP.claude, ...extra } as any).id,
    info: (id: string): ChatInfo => r.cm.get(id)!.info,
    of: (id: string) => events.filter((e) => e.id === id).map((e) => e.ev),
    texts: (id: string) => r.of(id).flatMap((e) => (e.type === 'text' ? [e.text] : [])),
    tools: (id: string) => r.of(id).flatMap((e) => (e.type === 'tool' ? [e] : [])),
    errors: (id: string) => r.of(id).flatMap((e) => (e.type === 'error' ? [e.message] : [])),
    /** 보내고 답을 받는다. 그 턴의 글을 돌려준다 */
    async say(id: string, text: string): Promise<string> {
      const n = r.of(id).length
      const turns = () => r.of(id).slice(n).filter((e) => e.type === 'turn-done').length
      r.cm.submit(id, text)
      await until(() => (turns() || r.info(id).status === 'failed') && r.info(id).status !== 'running' && !r.cm.switchingAccount(id), text)
      assert.deepEqual([r.info(id).status, r.errors(id)], ['done', []])
      return r.of(id).slice(n).flatMap((e) => (e.type === 'text' ? [e.text] : [])).join('\n')
    },
    async pick(id: string, to: Provider) {
      const from = r.info(id).agent as Provider
      assert.equal(r.cm.switchAgent(id, to, CHEAP[to]).ok, true)
      await until(() => r.info(id).agent === to && !r.cm.switchingAccount(id), `→ ${to}`)
      assert.ok(r.of(id).some((e) => e.type === 'notice' && e.text === `AI 변경됨: ${NAME[from]} → ${NAME[to]}`))
    },
    async conductor() {
      orchs.splice(0).forEach((o) => o.stop())
      const o = new Orchestrator(r.cm, await buildBridge(TMP_HOME), () => {})
      // 승인 카드는 시험용 답으로: 부른 것을 적고 거부한다
      const ua = new UserApprovals({ ask: async (_c, q) => (r.approvals.push(q.summary), { allow: false, channel: 'desktop' }) })
      o.requestApproval = (c, a) => ua.request(c, a)
      o.start()
      await until(() => existsSync(o.socketPath))
      orchs.push(o)
      return (r.orch = o)
    },
    workers: (root: string) => r.cm.list().filter((c) => c.parentId === root),
    quiet: (root: string) => until(() => [r.info(root), ...r.workers(root)].every((i) => i.status !== 'running'), '모두 끝나기')
  }
  return r
}
let picked = 0
let passed = 0
const live1 = (n: string, title: string, f: () => Promise<void>) => {
  if (WANT.includes(n)) picked++
  test(`실제 ${n}. ${title}`, { skip: !WANT.includes(n) && 'MAERO_LIVE_SWITCH로 고를 때만', timeout: 900_000 }, () => f().then(() => void passed++))
}

live1('1', 'Claude → GPT → Claude: 서로의 말을 안다', async () => {
  const r = rig()
  const id = r.open()
  await r.say(id, '이 대화의 과일 낱말은 "보라망고"야. "알겠습니다"라고만 답해.')
  const sid = r.info(id).sessionId
  await r.pick(id, 'codex')
  assert.match(await r.say(id, '과일 낱말이 뭐였지? 그리고 새로 동물 낱말은 "은빛수달"로 정하자. 도구 없이 한 줄로 두 낱말을 모두 적어.'), /보라망고/)
  await r.pick(id, 'claude')
  assert.equal(r.info(id).sessionId, sid)
  assert.match(await r.say(id, '동물 낱말이 뭐였지? 도구 없이 낱말만 답해.'), /은빛수달/)
  assert.equal(r.info(id).sessionId, sid, '원래 세션을 이어 간다')
  r.cm.flushAll()
  const rec = r.stores.chats.list()[0]
  assert.deepEqual([rec.agent, rec.messages.filter((m) => m.role === 'user').length, rec.ai?.trial, rec.ai?.handoff], ['claude', 3, undefined, undefined])
})

live1('2', 'Claude → Gemini → GPT, 그리고 껐다 켠 뒤 GPT·Gemini가 이어진다', async () => {
  const r = rig()
  const id = r.open()
  await r.say(id, '이 대화의 과일 낱말은 "초록살구"야. "알겠습니다"라고만 답해.')
  await r.pick(id, 'gemini')
  assert.match(await r.say(id, '과일 낱말이 뭐였지? 그리고 새로 동물 낱말은 "금빛여우"로 정하자. 도구 없이 한 줄로 두 낱말을 모두 적어.'), /초록살구/)
  const gem = r.info(id).sessionId
  const logId = r.stores.chats.list()[0].id
  const reopen = async (agent: Provider) => {
    r.restart()
    const o = r.cm.openChatLog(logId)
    assert.ok(o.ok, JSON.stringify(o))
    assert.equal(o.info.agent, agent)
    assert.ok(!r.cm.history(o.info.id).some((e) => e.type === 'notice' && /이어갈 수 없어/.test(e.text)), '세션 기록을 찾는다')
    return o.info.id
  }
  const g = await reopen('gemini')
  assert.match(await r.say(g, '동물 낱말만 답해. 도구는 쓰지 마.'), /금빛여우/)
  assert.equal(r.info(g).sessionId, gem, 'Gemini 세션을 이어 간다')
  await r.pick(g, 'codex')
  const both = await r.say(g, '과일 낱말과 동물 낱말을 한 줄로 답해. 도구는 쓰지 마.')
  assert.match(both, /초록살구/)
  assert.match(both, /금빛여우/)
  const cod = r.info(g).sessionId
  const c = await reopen('codex')
  assert.match(await r.say(c, '과일 낱말만 다시 답해. 도구는 쓰지 마.'), /초록살구/)
  assert.equal(r.info(c).sessionId, cod, 'GPT 세션을 이어 간다')
})

for (const [n, to] of [['3', 'codex'], ['4', 'gemini']] as const)
  live1(n, `지휘자를 ${NAME[to]}로 바꾸면 마에로 도구를 쓰고 작업자도 따라온다. 껐다 켜도 이어진다`, async () => {
    const r = rig()
    r.cm.projectDefaults = (_cwd, a) => ({ model: CHEAP[a as Provider], instructions: '' })
    await r.conductor()
    const root = r.open({ role: 'orchestrator' })
    await r.say(root, 'spawn_worker로 작업자를 하나만 만들어. title은 "낱말", task는 "낱말 노란자두를 기억하고, 도구 없이 알겠습니다 라고만 답해." 만들었으면 기다리지 말고 "만들었습니다"라고만 답해.')
    await r.quiet(root)
    const [w] = r.workers(root)
    assert.equal(w.agent, 'claude')
    await r.pick(root, to)
    await r.say(root, `send_to_worker로 작업자 "낱말"에게 "기억한 낱말을 도구 없이 한 줄로 답해"라고 보내고, wait_worker로 결과를 받아 그 낱말을 답해.`)
    assert.deepEqual([r.info(w.id).agent, r.info(w.id).status], [to, 'done'])
    assert.match(r.texts(w.id).at(-1)!, /노란자두/)
    assert.match(r.texts(root).join('\n'), /노란자두/)
    await r.quiet(root)
    await r.say(root, 'spawn_worker로 새 작업자를 하나 만들어. agent는 적지 말고 title은 "둘째", task는 "도구 없이 하이 라고만 답해." 그다음 request_user_approval을 kind "other", title "시험 승인"으로 한 번 불러서 결과가 승인인지 거부인지 답해.')
    await r.quiet(root)
    assert.equal(r.workers(root).find((x) => x.title === '둘째')!.agent, to)
    assert.deepEqual(r.approvals, ['승인 요청: 시험 승인'])
    assert.deepEqual(r.cards, [], '마에로 도구는 묻지 않는다')
    const notes = r.of(root).flatMap((e) => (e.type === 'notice' ? [e.text] : []))
    assert.ok(!notes.some((t) => /쓸 수 없어/.test(t)), '고른 모델로 돈다')
    if (process.versions.electron) assert.ok(!notes.some((t) => /샌드박스를 걸지 못해/.test(t)), '바깥 샌드박스가 걸린다')
    // 껐다 켠 것
    const rid = r.cm.recordIdOf(root)!
    const sid = r.info(root).sessionId
    r.restart()
    await r.conductor()
    const back = r.cm.restoreOrchestration(rid)
    assert.ok(back.ok, JSON.stringify(back))
    assert.deepEqual([back.main.agent, back.warnings], [to, []])
    assert.match(await r.say(back.main.id, '작업자 "낱말"이 답한 낱말이 뭐였지? 도구 없이 낱말만 답해.'), /노란자두/)
    assert.equal(r.info(back.main.id).sessionId, sid)
  })

live1('5', '계정 이름과 남은 한도를 각 CLI에서 읽는다 (모델을 부르지 않는다)', async () => {
  const env = dropApiKeys(baseEnv()) as Record<string, string>
  const claude = parseClaudeAuth((await run(BIN.claude, ['auth', 'status', '--json'], env)).out)
  const codex = await readCodexAccount(env)
  const st = await run(BIN.agy, ['login', '--status'], env)
  const gemini = parseAgyStatus(st.code, st.out)
  // 메일 주소는 적지 않는다: 읽었는지만 본다
  for (const [n, w] of Object.entries({ claude, codex: codex.who, gemini })) assert.deepEqual([n, w.state, 'login' in w && !!w.login], [n, 'ok', true])
  assert.equal(codex.usage.state, 'ok')
})
