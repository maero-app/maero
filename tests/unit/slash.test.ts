// 슬래시 명령과 대화 압축: 목록 거르기, CLI에 가는 글의 모양, 압축의 시작·끝·실패·지금 보내기, /clear 뒤의 이어가기·기록·백필.
// 가짜 claude는 실제 CLI 2.1.354에서 받아 적은 이벤트 모양(2026-12-30)을 그대로 뱉는다.
import { TMP_HOME } from './helpers/tmp-home'
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { applyChatLogEvent, chatLogContext, chatLogEvents, chatTitle, sanitizeChatLog } from '../../src/main/chat-log'
import { ChatLogStore } from '../../src/main/chat-log'
import { skipImport } from '../../src/main/chat-import'
import { PermissionBroker } from '../../src/main/permissions'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { SlashCatalog } from '../../src/main/slash-catalog'
import { transcriptEvents } from '../../src/main/transcript-store'
import { RULE_MARK } from '../../src/shared/identity'
import { loadState, saveState } from '../../src/main/state'
import { allAsks, approvalLine } from '../../src/shared/approval-mode'
import { HIDDEN, isLocalCommand, parseCommands, slashItems, slashName, slashQuery, slashScreen, type SlashList } from '../../src/shared/slash-commands'
import type { ChatEvent, ChatInfo, ChatLogRecord } from '../../src/shared/types'

const CLI_LIST = [
  { name: 'compact', description: 'Free up context', argumentHint: '<optional custom summarization instructions>' }, { name: 'clear', description: 'Start a new session', aliases: ['reset', 'new'] },
  { name: 'context', description: 'c', argumentHint: '' }, { name: 'usage', description: 'u' }, { name: 'commit', description: 'Create a commit' }, { name: 'design:ux-copy', description: 'Write copy' },
  { name: 'recap', description: 'r' }, { name: '__internal', description: 'x' }, { name: 'config', description: 'x' }, { name: 'goal', description: 'x' }, { name: 'bad name', description: 'x' }, { name: 5 }
]
const FAKE = `#!${process.execPath}
const fs = require('node:fs'), { join } = require('node:path')
const log = (o) => fs.appendFileSync(join(__dirname, 'got.jsonl'), JSON.stringify(o) + '\\n')
const out = (o) => console.log(JSON.stringify(o))
const flag = (f) => fs.existsSync(join(__dirname, f))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const argv = process.argv.slice(2)
log({ argv })
let sid = argv.includes('--resume') ? argv[argv.indexOf('--resume') + 1] : 's1', n = 0, busy = false
const q = []
const init = () => out({ type: 'system', subtype: 'init', session_id: sid, claude_code_version: '2.1.354' })
const status = (o) => out({ type: 'system', subtype: 'status', session_id: sid, ...o })
const boundary = (trigger) => out({ type: 'system', subtype: 'compact_boundary', session_id: sid, compact_metadata: { trigger, pre_tokens: 24693, post_tokens: 7518, duration_ms: 5000 } })
async function run() {
  busy = true
  while (q.length) {
    const m = q.shift(), text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    out({ type: 'command_lifecycle', command_uuid: m.uuid, state: 'started' })
    log({ text })
    const done = (o) => out({ type: 'result', session_id: sid, is_error: false, result: '', num_turns: 0, usage: {}, user_message_uuids: [m.uuid], ...o })
    if (text.startsWith('/compact')) {
      status({ status: 'compacting' })
      await sleep(250)
      if (flag('short')) { status({ status: null, compact_result: 'failed', compact_error: 'Not enough messages to compact.' }); init(); done(); continue }
      status({ status: null, compact_result: 'success' }); init(); boundary('manual')
      out({ type: 'user', message: { role: 'user', content: 'This session is being continued' }, session_id: sid })
      done()
    } else if (text.startsWith('/clear')) {
      out({ type: 'conversation_reset', trigger: 'clear', new_conversation_id: 's' + (Number(sid.slice(1)) + 1) })
      sid = 's' + (Number(sid.slice(1)) + 1)
      init(); done()
    } else {
      init()
      if (text.includes('AUTO')) {
        status({ status: 'compacting' }); await sleep(300)
        if (text.includes('FAIL')) for (let i = 0; i < 2; i++) { status({ status: null, compact_result: 'failed', compact_error: 'too_few_groups' }); status({ status: 'compacting' }) }
        status({ status: null, compact_result: text.includes('FAIL') ? 'failed' : 'success', ...(text.includes('FAIL') ? { compact_error: 'too_few_groups' } : {}) })
        if (!text.includes('FAIL')) boundary('auto')
      }
      if (text.includes('SLOW')) await sleep(300)
      out({ type: 'assistant', message: { id: 'a' + ++n + process.pid, content: [{ type: 'text', text: '답 ' + n }] } })
      done({ result: '답', num_turns: 1 })
    }
  }
  busy = false
}
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.request?.subtype === 'initialize') return out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: ${JSON.stringify(CLI_LIST)} } } })
  if (m.request?.subtype === 'interrupt') { log({ interrupt: true }); return out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id } }) }
  if (m.type !== 'user') return
  q.push(m)
  if (!busy) run()
}).on('close', () => process.exit(0))
`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(ok: () => boolean, what = '', ms = 8000) {
  const t = Date.now()
  while (!ok()) {
    if (Date.now() - t > ms) throw new Error('시간 초과 ' + what)
    await sleep(10)
  }
}
const LINE = approvalLine(allAsks())
const real = process.env.MAERO_CLAUDE_BIN
const open: ChatManager[] = []
afterEach(() => {
  for (const m of open.splice(0)) for (const c of m.list()) m.close(c.id)
  if (real === undefined) delete process.env.MAERO_CLAUDE_BIN
  else process.env.MAERO_CLAUDE_BIN = real
})

function rig() {
  const dir = mkdtempSync(join(TMP_HOME, 'slash-'))
  const bin = join(dir, 'claude')
  writeFileSync(bin, FAKE, { mode: 0o755 })
  process.env.MAERO_CLAUDE_BIN = bin
  const events: [string, ChatEvent][] = []
  const infos: ChatInfo[] = []
  const cm = new ChatManager({ event: (id, e) => void events.push([id, structuredClone(e)]), info: (i) => void infos.push(structuredClone(i)), queue: () => {}, activity: () => {} })
  open.push(cm)
  const broker = new PermissionBroker({ request: () => {}, resolved: () => {} } as never)
  cm.permissions = broker
  cm.chatLog = new ChatLogStore(join(dir, 'chats'))
  cm.slashCatalog = new SlashCatalog(join(dir, 'slash.json'))
  const left: string[] = []
  cm.onSessionLeft = (a, s) => void left.push(`${a}:${s}`)
  const got = (): { text?: string; argv?: string[]; interrupt?: boolean }[] => (existsSync(join(dir, 'got.jsonl')) ? readFileSync(join(dir, 'got.jsonl'), 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : [])
  const texts = () => got().flatMap((x) => (x.text === undefined ? [] : [x.text]))
  const chat = (role: 'chat' | 'orchestrator' = 'chat') => cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role }).id
  const idle = (id: string) => until(() => cm.get(id)!.info.status !== 'running', 'idle')
  const say = async (id: string, t: string) => { const n = texts().length; cm.submit(id, t); await until(() => texts().length > n, t); await idle(id) }
  const notices = (id: string) => events.flatMap(([c, e]) => (c === id && e.type === 'notice' ? [e] : []))
  return { dir, cm, events, infos, left, got, texts, chat, idle, say, notices }
}

// ── 목록 ──
const list = (over: Partial<SlashList> = {}): SlashList => ({ cli: true, known: true, commands: parseCommands(CLI_LIST)!, ...over })
const names = (q: string, l = list()) => slashItems(l, q, (k) => (k === 'slashCompact' ? '압축: 요약' : k)).map((c) => c.name)

test('목록: 자주 쓰는 것이 앞에, 그다음 CLI가 준 것. 내부용·터미널용·승인 규칙을 인자로 읽는 것은 없다', () => {
  assert.deepEqual(names(''), ['compact', 'clear', 'usage', 'status', 'context', 'model', 'commit', 'design:ux-copy', 'recap'])
  for (const n of Object.keys(HIDDEN)) assert.equal(parseCommands([{ name: n, description: '' }])!.length, 0, n)
  assert.equal(parseCommands('x'), null)
})

test('목록: 글자로 거른다 (이름 앞부분이 먼저, 콜론 뒤와 별칭과 한국어 설명도 찾는다)', () => {
  assert.deepEqual(names('co'), ['compact', 'context', 'commit', 'usage', 'design:ux-copy']) // usage는 별칭 cost, ux-copy는 가운데 글자
  assert.deepEqual(names('ux'), ['design:ux-copy'])
  assert.deepEqual(names('new'), ['clear'])
  assert.deepEqual(names('압축'), ['compact'])
  assert.deepEqual(names('COMMIT'), ['commit'])
  assert.deepEqual(names('zzz'), [])
})

test('목록: 다른 AI에는 마에로 화면을 여는 명령만 보인다', () => {
  assert.deepEqual(names('', { cli: false, known: false, commands: [] }), ['usage', 'status', 'model'])
})

test('목록을 띄울 글: 맨 앞의 "/"뿐. 파일 경로·여러 줄·띄어쓰기 뒤는 보통 글이다', () => {
  assert.deepEqual(['/', '/co', '/압'].map(slashQuery), ['', 'co', '압'])
  for (const t of ['', 'a/', ' /co', '/Users/me', '/compact 표만', '/co\n둘째 줄', '//']) assert.equal(slashQuery(t), null, t)
  for (const t of ['/Users/me/a.txt 봐 줘', '/tmp/x', '//주석', '/']) assert.equal(slashName(t), null, t)
  assert.equal(slashName('/reset'), 'clear')
  assert.deepEqual(['/model', '/model opus', '/usage', '/cost', '/status ', '/usage 왜 이래', '/model\n둘째 줄', '/compact'].map(slashScreen), ['model', 'model', 'usage', 'usage', 'status', null, null, null])
  assert.ok(isLocalCommand('/compact 표는 남겨') && !isLocalCommand('/commit'))
})

test('목록 저장: 계정과 폴더마다 두고, 다시 켜도 남고, 깨진 파일은 버린다', () => {
  const f = join(mkdtempSync(join(TMP_HOME, 'cat-')), 's.json')
  const c = new SlashCatalog(f)
  c.learn('default', '/a', CLI_LIST)
  c.learn('default', '/a', 'garbage')
  assert.equal(new SlashCatalog(f).get('default', '/a')!.length, 7)
  assert.equal(new SlashCatalog(f).get('work', '/a'), undefined)
  writeFileSync(f, '{')
  assert.equal(new SlashCatalog(f).get('default', '/a'), undefined)
})

// ── CLI에 가는 글 ──
test('보내는 글: 명령이 맨 앞에 오고 승인 규칙은 뒤에 한 번 붙는다 (메시지마다 규칙을 켜도)', async () => {
  const g = rig()
  const id = g.chat()
  assert.deepEqual([g.cm.slashList(id).cli, g.cm.slashList(id).known], [true, false])
  await g.say(id, '안녕')
  await until(() => g.cm.slashList(id).known, '목록')
  await g.say(id, '/compact 표는 남겨 줘')
  assert.equal(g.texts().at(-1)!.startsWith(`/compact 표는 남겨 줘\n\n[${RULE_MARK}] `), true)
  const before = loadState()
  saveState({ ...before, settings: { ...before.settings, prependRules: true } })
  try {
    for (const t of ['/compact', '/commit 지금', '/design:ux-copy']) {
      await g.say(id, t)
      const x = g.texts().at(-1)!
      assert.ok(x.startsWith(t + '\n\n'), x)
      assert.equal(x.split(LINE).length - 1, 1, t)
    }
  } finally {
    saveState(before)
  }
  // 모르는 이름과 파일 경로는 보통 글이다: 규칙이 앞에 붙는 길을 그대로 탄다
  await g.say(id, '/Users/me/a.txt 읽어 줘')
  assert.ok(g.texts().at(-1)!.includes('/Users/me/a.txt 읽어 줘') && g.texts().at(-1)!.includes(LINE))
})

test('다른 AI로 막 바꿔 아직 앞 대화를 넘기지 않았으면 명령을 보내지 않고 알린다', async () => {
  const g = rig()
  const id = g.chat()
  await g.say(id, '안녕')
  ;(g.cm as unknown as { ai: Map<string, object> }).ai.set(id, { handoff: { from: 'codex' } })
  g.cm.submit(id, '/clear')
  await sleep(100)
  assert.equal(g.texts().length, 1)
  assert.match(g.notices(id).at(-1)!.text, /첫 메시지를 보낸 뒤/)
})

// ── 압축 ──
test('직접 압축: 도는 동안 진행 상태가 압축 중이고, 끝나면 전후 크기와 함께 자리를 표시한다. 세션은 그대로다', async () => {
  const g = rig()
  const id = g.chat()
  await g.say(id, '안녕')
  g.cm.submit(id, '/compact')
  await until(() => g.cm.get(id)!.info.activity?.kind === 'compacting', '압축 중')
  await g.idle(id)
  assert.equal(g.cm.get(id)!.info.activity, undefined)
  const n = g.notices(id)
  assert.deepEqual([n.length, n[0].mark, n[0].text], [1, 'compact', '앞 내용을 요약했습니다 · 24,693 → 7,518 토큰'])
  assert.equal(g.cm.get(id)!.info.sessionId, 's1')
  assert.equal(g.cm.isQuiet(id), true)
  assert.equal(g.cm.get(id)!.lastText(), '답 1') // 마지막 답은 압축 전의 답이다
  assert.ok(!g.events.some(([, e]) => e.type === 'text' && e.text.includes('being continued')))
})

test('자동 압축: 도는 턴 안에서 표시되고 턴은 이어진다', async () => {
  const g = rig()
  const id = g.chat()
  g.cm.submit(id, 'AUTO')
  await until(() => g.cm.get(id)!.info.activity?.kind === 'compacting', '압축 중')
  await until(() => g.notices(id).length === 1, '끝')
  await g.idle(id)
  assert.equal(g.notices(id)[0].mark, 'compact')
  assert.equal(g.cm.isQuiet(id), false)
  assert.equal(g.cm.get(id)!.lastText(), '답 1')
})

test('압축 실패: 짧은 대화면 그 까닭을, 자동 압축의 거듭된 실패는 한 번만 알린다', async () => {
  const g = rig()
  const id = g.chat()
  await g.say(id, 'AUTO FAIL')
  assert.deepEqual(g.notices(id).map((n) => [n.mark, n.text]), [[undefined, '앞 내용을 요약하지 못했습니다. 대화는 그대로 이어집니다.']])
  assert.equal(g.cm.get(id)!.lastText(), '답 1')
  writeFileSync(join(g.dir, 'short'), '')
  await g.say(id, '/compact')
  assert.equal(g.notices(id).at(-1)!.text, '아직 대화가 짧아 요약할 것이 없습니다.')
  assert.notEqual(g.cm.get(id)!.info.status, 'failed')
})

test('압축 중 지금 보내기: 압축을 끊지 않고 끝난 뒤에 보낸다', async () => {
  const g = rig()
  const id = g.chat()
  await g.say(id, '안녕')
  g.cm.submit(id, '/compact')
  await until(() => g.cm.get(id)!.info.activity?.kind === 'compacting', '압축 중')
  g.cm.enqueue(id, '급한 말')
  void g.cm.queueSendNow(id, g.cm.queueOf(id)[0].id)
  await until(() => g.texts().some((t) => t.includes('급한 말')), '급한 말')
  await g.idle(id)
  assert.equal(g.notices(id).filter((n) => n.mark === 'compact').length, 1)
  assert.equal(g.got().filter((x) => x.interrupt).length, 0)
  assert.equal(g.got().filter((x) => x.argv).length, 1, '프로세스를 다시 띄우지 않는다')
})

test('압축 중에 멈추면 실패 알림 없이 멈춘다', async () => {
  const g = rig()
  const id = g.chat()
  await g.say(id, '안녕')
  g.cm.submit(id, '/compact')
  await until(() => g.cm.get(id)!.info.activity?.kind === 'compacting', '압축 중')
  g.cm.stop(id)
  await until(() => g.cm.get(id)!.info.status === 'stopped', '멈춤')
  await sleep(300)
  assert.equal(g.notices(id).filter((n) => n.text.includes('못했')).length, 0)
  assert.equal(g.cm.get(id)!.info.activity, undefined)
})

// ── /clear ──
test('/clear: 새 세션으로 이어지고, 지난 글과 구분선이 남고, 옛 세션은 백필하지 않는다', async () => {
  const g = rig()
  const id = g.chat()
  await g.say(id, '옛 비밀 이야기')
  await g.say(id, '/clear')
  assert.equal(g.cm.get(id)!.info.sessionId, 's2')
  assert.deepEqual(g.left, ['claude:s1'])
  assert.equal(g.notices(id).at(-1)!.mark, 'clear')
  const past = g.cm.history(id)
  assert.ok(past.some((e) => e.type === 'user' && e.text.includes('옛 비밀')) && past.some((e) => e.type === 'notice' && e.mark === 'clear'))
  await g.say(id, '새 이야기')
  // 저장된 기록: 새 세션 id, 구분선의 자리, 제목
  await until(() => { const r = g.cm.chatLog!.list()[0]; return !!r && r.sessionId === 's2' && r.messages.some((m) => m.text === '새 이야기') }, '기록')
  const rec = g.cm.chatLog!.list()[0]
  const order = chatLogEvents(rec).map((e) => (e.type === 'notice' ? 'mark:' + e.mark : e.type === 'user' ? e.text : e.type))
  assert.ok(order.indexOf('옛 비밀 이야기') < order.indexOf('mark:clear') && order.indexOf('mark:clear') < order.indexOf('새 이야기'), order.join(' | '))
  // 다른 AI로 넘길 글에도 새로 시작한 뒤만 간다
  assert.ok(!chatLogContext(rec).includes('옛 비밀') && chatLogContext(rec).includes('새 이야기'))
  // 재시작 뒤 이어 띄우면 새 세션을 잇는다
  const again = g.cm.open({ agent: 'claude', profile: 'default', cwd: g.dir, injectRules: false, role: 'chat', resumeSessionId: rec.sessionId }).id
  await g.say(again, '이어서')
  const argv = g.got().filter((x) => x.argv).at(-1)!.argv!
  assert.equal(argv[argv.indexOf('--resume') + 1], 's2')
})

test('/clear: 도는 중에 보내면 끼워 넣지 않고 턴이 끝난 뒤 순서대로 한다', async () => {
  const g = rig()
  const id = g.chat()
  await g.say(id, '안녕')
  g.cm.submit(id, 'SLOW 일')
  await until(() => g.texts().length === 2, 'SLOW')
  g.cm.enqueue(id, '/clear')
  g.cm.enqueue(id, '그다음 말')
  await sleep(100)
  assert.equal(g.texts().length, 2)
  assert.equal(g.notices(id).length, 0)
  await until(() => g.texts().length === 4, '차례')
  await g.idle(id)
  assert.ok(g.texts()[2].startsWith('/clear') && g.texts()[3].includes('그다음 말') && !g.texts()[2].includes('그다음 말'))
  assert.equal(g.cm.get(id)!.info.sessionId, 's2')
})

test('/clear: 지휘자 대화에서도 작업자 연결이 남고, 작업자가 스스로 압축한 것은 완료로 전하지 않는다', async () => {
  const g = rig()
  const boss = g.chat('orchestrator')
  await g.say(boss, '안녕')
  const w = g.cm.open({ agent: 'claude', profile: 'default', cwd: g.dir, injectRules: false, role: 'worker' }, boss).id
  await g.say(boss, '/clear')
  assert.equal(g.cm.get(w)!.info.parentId, boss)
  g.cm.submit(w, '/compact')
  await until(() => g.notices(w).some((n) => n.mark === 'compact'), '작업자 압축')
  await g.idle(w)
  await sleep(300)
  assert.ok(!g.texts().some((t) => t.includes('[작업자 완료]')))
  g.cm.send(w, '작업 지시')
  await until(() => g.texts().some((t) => t.includes('[작업자 완료]')), '완료 전달')
  // 지휘자가 시킨 압축은 기다리고 있으므로 알린다
  await g.idle(boss)
  const n = g.texts().filter((t) => t.includes('[작업자 완료]')).length
  g.cm.send(w, '/compact')
  await until(() => g.texts().filter((t) => t.includes('[작업자 완료]')).length > n, '압축 완료 전달')
})

// ── 저장·복원 ──
test('기록: 구분선은 저장·복원되고 모르는 값은 버린다. 명령만 있는 대화는 제목이 되지 않는다', () => {
  const r = { id: 'x', messages: [], updatedAt: 0 } as unknown as ChatLogRecord
  const k = { v: '' }
  applyChatLogEvent(r, { type: 'user', text: '/compact', prepended: false, at: 10 }, k)
  applyChatLogEvent(r, { type: 'notice', text: '앞 내용을 요약했습니다', mark: 'compact', at: 11 }, k)
  applyChatLogEvent(r, { type: 'user', text: '표를 고쳐 줘', prepended: false, at: 12 }, k)
  assert.deepEqual(chatLogEvents(r).map((e) => e.type), ['user', 'notice', 'user'])
  assert.equal(chatTitle(r.messages), '표를 고쳐 줘')
  const saved = sanitizeChatLog({ ...r, id: 'a'.repeat(8) + '-0000-4000-8000-' + '0'.repeat(12), agent: 'claude', cwd: '/tmp', marks: [...r.marks!, { kind: 'evil', text: 'x', at: 11 }, { kind: 'clear', text: '', at: 11 }] })
  if (saved) assert.equal(saved.marks?.length, 1)
  const ev = transcriptEvents([{ t: 'u', at: 1, text: 'a' }, { t: 'end', at: 2 }, { t: 'mark', at: 3, kind: 'clear', text: '새로' }] as never, 100)
  assert.deepEqual(ev.at(-1), { type: 'notice', text: '새로', mark: 'clear', at: 3 })
})

test('백필: 떠난 세션은 가져온 것으로 적는다', () => {
  const f = join(mkdtempSync(join(TMP_HOME, 'imp-')), 'import.json')
  skipImport(f, 'claude', 's1')
  skipImport(f, 'claude', 's1')
  assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')).imported, ['claude:s1'])
})

// ── 폰 RPC ──
test('폰 chat.slash: 대화 id 하나만 받고, 거른 목록만 준다', async () => {
  const call = makeCall({ chatSlash: (id: string) => ({ ...list(), known: id === 'c1' }), chatList: () => [], viewPrefs: () => ({}) } as unknown as RemoteBackend)
  const r = (await call('chat.slash', ['c1'], undefined as never)) as { cli: boolean; known: boolean; items: { name: string; text?: string; now: boolean }[] }
  assert.deepEqual([r.cli, r.known, r.items.length], [true, true, 9])
  assert.deepEqual(r.items.filter((x) => x.now).map((x) => x.name), ['compact', 'clear', 'usage', 'status', 'context', 'model', 'recap'])
  for (const bad of [[], ['c1', 1], [5]]) await assert.rejects(async () => call('chat.slash', bad, undefined as never))
})
