import { fakeTts } from './helpers/fake-synth'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildFrontMessage, buildHandsFreeHandoff, buildSessionHandoff, FRONT_SYSTEM, FrontParser, guardRoute, isExplicitAct, isMicCheck, isStopCommand, isWorkTalk, MIC_CHECK_SAY, needsSession, planFor, preRoute, TASK_SAY } from '../../src/main/voice/conversation/route'
import { VoiceHistory } from '../../src/main/voice/conversation/history'
import { ConversationService, type HandsFreePort, type SessionPort } from '../../src/main/voice/conversation/service'
import { pickSession } from '../../src/main/voice/conversation/ide-ports'
import { HANDS_FREE_OFF_SAY, isVoiceModelName, voiceMacOk, DEFAULT_VOICE_EXEC_MODEL, DEFAULT_VOICE_FRONT_MODEL, DEFAULT_VOICE_HOTKEY, hotkeyLabel, isHotkeyAccelerator, matchesHotkey, parseHotkey } from '../../src/shared/voice'
import { GlobalHotkey, type ShortcutRegistry } from '../../src/main/voice/hotkey'
import type { ConvEvent, ConvState } from '../../src/shared/types'
import { endedView } from '../../src/renderer/src/lib/conversation'

// ── 라우팅 ────────────────────────────────────────────

function parse(text: string, chunk = 3) {
  const routes: string[] = []
  let said = ''
  const p = new FrontParser((r) => routes.push(r), (d) => (said += d))
  for (let i = 0; i < text.length; i += chunk) p.push(text.slice(i, i + chunk))
  const route = p.end()
  return { route, routes, said, understood: p.understood }
}

test('앞단 해석: chat/task/act를 나누고 S 줄만 흘린다', () => {
  const a = parse('R: chat\nS: 안녕하세요, 반가워요.\nU: 인사')
  assert.equal(a.route, 'chat')
  assert.equal(a.said, '안녕하세요, 반가워요.')
  assert.equal(a.understood, '인사')
  assert.deepEqual(a.routes, ['chat'])
  const b = parse('R: task\nS: 네, 세션에 물어볼게요.\nU: README 요약 요청', 1)
  assert.equal(b.route, 'task')
  assert.equal(b.said, '네, 세션에 물어볼게요.')
  assert.equal(parse('R: act\nS: 네, 열게요.\nU: 메모 앱 열기').route, 'act')
  // 형식을 어기면 전체를 S로, 길은 chat
  const c = parse('그냥 대답만 했어요.')
  assert.equal(c.route, 'chat')
  assert.equal(c.said, '그냥 대답만 했어요.')
  // 모르는 길은 task(세션에 넘김)로
  assert.equal(parse('R: 모르겠음\nS: 네.\nU: x').route, 'task')
})

test('계획: 대화·세션·조작, 핸즈프리가 꺼져 있으면 조작은 실행하지 않는다', () => {
  assert.deepEqual(planFor('chat', false), { kind: 'speak' })
  assert.deepEqual(planFor('task', true), { kind: 'session' })
  assert.deepEqual(planFor('act', true), { kind: 'hands-free' })
  assert.deepEqual(planFor('act', false), { kind: 'blocked', reason: 'hands-free-off' })
})

test('모델 없이: "멈춰"·마이크 확인·단순 명령. 핸즈프리가 꺼져 있으면 단순 명령도 거부', () => {
  for (const s of ['멈춰', '멈춰.', '그만해', '중지해 줘', '스톱!']) assert.equal(isStopCommand(s), true, s)
  for (const s of ['멈춰 있는 창 닫아줘', '그만 좀 하고 메모 열어줘']) assert.equal(isStopCommand(s), false, s)
  assert.equal(preRoute('멈춰', false)?.plan.kind, 'stop')
  for (const s of ['사파리에서 네이버 열어줘.', '볼륨 30으로 맞춰줘', '다운로드 폴더 열어 줘']) {
    assert.deepEqual(preRoute(s, false), { plan: { kind: 'blocked', reason: 'hands-free-off' }, say: HANDS_FREE_OFF_SAY }, s)
    assert.equal(preRoute(s, true)?.plan.kind, 'simple', s)
  }
  assert.equal(preRoute('사파리에서 네이버 열어줘.', true)?.say, '네, 사파리에서 네이버 열게요.')
  for (const s of ['README 요약해 줘', '다른 목소리로 바꿔 줘']) assert.equal(preRoute(s, true), null, s)
  for (const s of ['들려 들려.', '들려?', '내 말 잘 들려?', '제 말 들리세요?', '여보세요 여보세요', '마이크 테스트', '아 아 마이크 테스트']) {
    assert.equal(isMicCheck(s), true, s)
    for (const on of [false, true]) assert.deepEqual(preRoute(s, on), { plan: { kind: 'speak' }, say: MIC_CHECK_SAY })
  }
  for (const s of ['들려오는 소리 녹음해 줘', '테스트 전부 돌려서 결과 알려줘', '뭐로 바꾸지?']) assert.equal(isMicCheck(s), false, s)
})

test('대화 모드 전역 단축키: accelerator 검사·표시·등록 실패·해제', () => {
  assert.equal(DEFAULT_VOICE_HOTKEY, 'Alt+Space')
  assert.deepEqual(parseHotkey('Alt+Space'), { cmd: false, alt: true, shift: false, ctrl: false, code: 'Space' })
  assert.equal(hotkeyLabel('Alt+Space'), 'Option+Space')
  assert.equal(hotkeyLabel('Command+Alt+Shift+/'), 'Option+Shift+Cmd+/')
  for (const v of ['Alt+Space', 'CommandOrControl+Shift+K', 'Ctrl+Alt+F5', 'Option+Space']) assert.equal(isHotkeyAccelerator(v), true, v)
  for (const v of ['Space', 'Shift+A', 'Alt+Alt+Space', 'Alt+', 'Alt+Foo', '', 42, null, 'Alt+Space; rm -rf /']) assert.equal(isHotkeyAccelerator(v), false, String(v))
  // 한글 입력 상태에서도 물리 키(code)로 맞춘다: e.key가 'ㅁ'·NBSP여도 code는 Space
  const h = parseHotkey('Alt+Space')!
  assert.equal(matchesHotkey(h, { metaKey: false, altKey: true, shiftKey: false, ctrlKey: false, code: 'Space' }), true)
  assert.equal(matchesHotkey(h, { metaKey: true, altKey: true, shiftKey: false, ctrlKey: false, code: 'Space' }), false)
  // 등록·실패·해제
  const reg = new Map<string, () => void>()
  let taken = false
  const gs: ShortcutRegistry = {
    register: (a, cb) => (taken ? false : (reg.set(a, cb), true)),
    unregister: (a) => void reg.delete(a)
  }
  let pressed = 0
  const statuses: boolean[] = []
  const hk = new GlobalHotkey(gs, () => pressed++, (st) => statuses.push(st.registered))
  assert.equal(hk.apply('Alt+Space').registered, true)
  reg.get('Alt+Space')!()
  assert.equal(pressed, 1)
  assert.equal(hk.apply('Alt+Space').registered, true) // 같은 키면 다시 걸지 않는다
  assert.equal(hk.apply('Ctrl+Alt+K').registered, true)
  assert.equal(reg.has('Alt+Space'), false) // 키를 바꾸면 예전 키는 푼다
  taken = true
  const fail = hk.apply('Alt+Space')
  assert.equal(fail.registered, false)
  assert.ok(fail.message)
  assert.equal(hk.apply('Shift+A').registered, false) // 모르는 모양은 등록하지 않는다
  taken = false
  hk.apply('Alt+Space')
  hk.dispose()
  assert.equal(reg.size, 0)
  assert.deepEqual(statuses, [true, true, false, false, true])
})

// ── 원문 전달 ─────────────────────────────────────────

test('넘기는 글: ASR 원문을 그대로 기준으로 넣고 앞단 해석은 참고로만', () => {
  const asr = '리드미 파일에서 설치 방법 좀 정리해 줘 음 짧게'
  const h = buildSessionHandoff({ asr, understood: 'README 설치 방법 요약', said: '네, 세션에 물어볼게요.', history: ['[10:00:00] 사용자: "안녕" → chat'] })
  assert.ok(h.includes(`사용자 원문(음성 인식 결과 그대로, 이 요청의 기준): "${asr}"`))
  assert.ok(h.includes('앞단 해석(참고만): README 설치 방법 요약'))
  assert.ok(h.includes('원문과 앞단 해석이 다르면 원문을 따른다'))
  assert.ok(h.includes('- [10:00:00] 사용자: "안녕" → chat'))
  const act = buildHandsFreeHandoff({ asr: '메모 열어서 장보기 적어줘', understood: '메모 작성', said: '네', history: [] })
  assert.ok(act.includes('사용자 원문(음성 인식 결과 그대로): "메모 열어서 장보기 적어줘"'))
  assert.equal(buildFrontMessage('안녕', [], true), '[사용자 말] [정정] 안녕')
})

test('기록: 최근 턴 요약을 짧은 줄로, 처리 중인 턴은 뺀다', () => {
  const h = new VoiceHistory(3)
  for (let i = 1; i <= 4; i++) h.add({ id: i, at: 0, asr: `말 ${i}`, route: 'chat', said: `답 ${i}` })
  h.setResult(4, '결과 넷')
  const lines = h.lines(3, 4)
  assert.equal(lines.length, 2) // 최대 3개 보관(2,3,4) 중 4 제외
  assert.match(lines[0], /사용자: "말 2" → chat, 앞단 답: "답 2"/)
  assert.match(h.lines(1)[0], /결과: 결과 넷/)
})

test('세션 고르기와 모델 설정 값 검사', () => {
  const list = [
    { id: 'a', title: '채팅', role: 'chat' },
    { id: 'o', title: '오케', role: 'orchestrator' },
    { id: 'w', title: '작업자', parentId: 'o', role: 'worker' }
  ]
  assert.deepEqual(pickSession(list, null), { id: 'o', title: '오케' })
  assert.deepEqual(pickSession(list, 'a'), { id: 'a', title: '채팅' })
  assert.deepEqual(pickSession(list, 'w'), { id: 'o', title: '오케' }) // 작업자는 넘길 대상이 아니다
  assert.equal(pickSession([], null), null)
  assert.equal(isVoiceModelName(DEFAULT_VOICE_FRONT_MODEL), true)
  assert.equal(isVoiceModelName(DEFAULT_VOICE_EXEC_MODEL), true)
  assert.equal(isVoiceModelName('claude-haiku-4-5-20251001 --tools x'), false)
  assert.equal(isVoiceModelName('--model'), false)
  assert.equal(DEFAULT_VOICE_FRONT_MODEL, 'claude-opus-5-6')
  for (const v of ['26.0', '26.1', '27.2.0']) assert.equal(voiceMacOk(v), true, v)
  for (const v of ['15.5', '14.7.1', '']) assert.equal(voiceMacOk(v), false, v)
})

// ── 서비스 전체 경로 (무음: 가짜 오디오 헬퍼·가짜 claude, 소리·네트워크 없음) ──

test('라우팅 회귀: 묻는 말·확인 말·잇는 말은 조작이 아니고, 분명히 시킨 말만 조작이다', () => {
  for (const s of ['뭐로 바꾸지?', '뭐로 바꾸지', '그럼 어떻게 해?', '옵션 스페이스 어때?', '설정 바꿔야 하나?', '열어 볼까?', '응 좋아', '단축키를 좀 바꿨으면 하는데.', '지금 재시작했으니까 확인해봐.', '그거 어떻게 됐어?', '아까 그거 다시 확인해 줘', '대화 모드 단축키 바꿔 줘', '작업자 하나 더 띄워 줘', '세션 확인해 줘', '핸즈프리로 통화하는 법 알려 줘'])
    assert.equal(guardRoute('act', s), 'task', s)
  for (const s of ['메모 앱에 장보기 목록 적어줘', '시스템 설정에서 키보드 단축키 바꿔 줘', '지금 화면에 뭐가 있는지 봐 줘', '다크 모드로 바꿔 줘', '이 버튼 눌러', '크롬 열어 줄래?', '사파리에서 방금 연 탭 닫아 줘'])
    assert.equal(guardRoute('act', s), 'act', s)
  assert.equal(isExplicitAct('볼륨 좀 올려 줄 수 있어?'), true)
  assert.equal(needsSession('메모 앱 열어줘'), false)
  // 세션이 일하는 중이면 맥 앱·화면을 가리킬 때만 조작이다
  assert.equal(guardRoute('act', '저장해 줘', { running: true }), 'task')
  assert.equal(guardRoute('act', '메모 앱 열어서 적어 줘', { running: true }), 'act')
})

test('라우팅 회귀: 앱·작업·앞 대화 이야기는 잡담이 아니라 세션', () => {
  for (const s of ['내가 지금 이 대화 모드 썼는데 써봤는데 지금 요게 뭐로 지금 바뀐 거지 유나에서.', '지금 대화 모드로 하고 있다니까?', '작업자 모드에서 쓰고 싶은데 작업자 모드에서도 쓸 수 있나?', '로컬 이미지 생성 진행 어떻게 됐어?', '단축키 뭐로 돼 있어?'])
    assert.equal(guardRoute('chat', s), 'task', s)
  // 잡담·인사·맞장구·기록 질문은 chat 그대로
  for (const s of ['안녕', '고마워', '응 좋아', '들려 들려.', '방금 뭐라고 했지?', '오늘 날씨 좋다'])
    assert.equal(guardRoute('chat', s), 'chat', s)
  assert.equal(guardRoute('task', '뭐로 바꾸지?'), 'task')
  assert.equal(isWorkTalk('안녕'), false)
  // 앞단 프롬프트: 앱 이야기는 task, 맥 조작은 분명한 지시만 act, chat에서 되묻지 않는다
  assert.match(FRONT_SYSTEM, /이 앱 자체/)
  assert.match(FRONT_SYSTEM, /- act: .*분명히 시킨 요청만/)
  assert.match(FRONT_SYSTEM, /되묻지 않는다/)
  assert.match(FRONT_SYSTEM, /되풀이하지 않는다/)
})

/** 가짜 rvaudio: 32ms마다 프레임, inject면 0.6초 동안 '말' 프레임(값 0.9) */
const FAKE_AUDIO = `
const rl = require('node:readline').createInterface({ input: process.stdin })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let talk = 0
const silent = Buffer.alloc(1024).toString('base64')
const loud = (() => { const b = Buffer.alloc(1024); for (let i = 0; i < 512; i++) b.writeInt16LE(29000, i * 2); return b.toString('base64') })()
out({ t: 'ready', voice: 'fake', rate: 16000 })
setInterval(() => {
  const ts = Date.now()
  if (talk > 0) { talk--; out({ t: 'pcm', ts, d: loud }); if (talk === 0) out({ t: 'speech_end', ts: ts + 32 }) }
  else out({ t: 'pcm', ts, d: silent })
}, 32)
rl.on('line', (l) => {
  const m = JSON.parse(l)
  if (m.cmd === 'inject') talk = 19
  if (m.cmd === 'play') { out({ t: 'tts_start', id: m.id, ts: Date.now(), lat: 0 }); setTimeout(() => out({ t: 'tts_done', id: m.id, ts: Date.now() }), 10) }
  if (m.cmd === 'skip') out({ t: 'tts_done', id: m.id, ts: Date.now() })
  if (m.cmd === 'stop') out({ t: 'tts_stopped', ts: Date.now() })
  if (m.cmd === 'quit') process.exit(0)
})
`

/** 가짜 claude: 시스템 프롬프트로 앞단/요약을 구분하고, 사용자 말의 낱말로 길을 정한다 */
const FAKE_CLAUDE = `
const args = process.argv.slice(2)
const sys = args[args.indexOf('--system-prompt') + 1] || ''
const front = sys.includes('앞단')
const rl = require('node:readline').createInterface({ input: process.stdin })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
rl.on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type !== 'user') return
  const text = m.message.content.split('[사용자 말]').pop()
  let reply = '네'
  if (!text.includes('연결 확인')) {
    if (!front) reply = '세션이 설치 방법을 세 단계로 정리했어요.'
    else if (text.includes('안녕')) reply = 'R: chat\\nS: 안녕하세요, 무엇을 도와드릴까요?\\nU: 인사'
    else if (text.includes('메모')) reply = 'R: act\\nS: 네, 메모를 열게요.\\nU: 메모 앱 조작'
    else if (text.includes('바꾸지')) reply = 'R: act\\nS: 네, 바꿀게요.\\nU: 단축키 바꾸기'
    else if (text.includes('대화 모드')) reply = 'R: chat\\nS: 어떤 모드를 쓰고 계신지 말씀해 주시면 더 잘 도와드릴 수 있어요.\\nU: 모드가 바뀐 것 같음'
    else reply = 'R: task\\nS: 네, 세션에 물어볼게요.\\nU: 설치 방법 정리 요청'
  }
  for (const ch of reply.match(/[\\s\\S]{1,4}/g)) out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: ch } } })
  out({ type: 'result', result: reply, is_error: false })
})
`

function fakeBins() {
  const dir = mkdtempSync(join(tmpdir(), 'voice-fake-'))
  const audio = join(dir, 'rvaudio')
  const claude = join(dir, 'claude')
  writeFileSync(audio, `#!${process.execPath}\n${FAKE_AUDIO}`)
  writeFileSync(claude, `#!${process.execPath}\n${FAKE_CLAUDE}`)
  chmodSync(audio, 0o755)
  chmodSync(claude, 0o755)
  return { dir, claude }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
let debugEvents: unknown[] = []
async function until(cond: () => boolean, ms = 8000) {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${cond.toString()}\n${JSON.stringify(debugEvents.slice(-8))}`)
    await wait(20)
  }
}

test('서비스: 대화·세션 넘기기(원문 그대로)·요약 읽기·핸즈프리 꺼짐 거부·켜짐 실행·멈춰', async () => {
  const { dir, claude } = fakeBins()
  const asrQueue: string[] = []
  const events: ConvEvent[] = []
  debugEvents = events
  const sent: { id: string; text: string }[] = []
  const interrupted: string[] = []
  const acts: string[] = []
  let holdAct = false
  let actStopped = 0
  let sessionDone: ((full: string) => void) | null = null
  const cbs: Parameters<SessionPort['send']>[2][] = []
  const session: SessionPort = {
    resolve: () => ({ id: 'orch-1', title: '오케스트레이터' }),
    send(id, text, cb) {
      sent.push({ id, text })
      cbs.push(cb)
      sessionDone = cb.done
      return () => {}
    },
    interrupt: (id) => interrupted.push(id)
  }
  const handsFree: HandsFreePort = {
    run(handoff, cb) {
      acts.push(handoff)
      if (!holdAct) setTimeout(() => cb.done('메모 앱을 열었어요.', true), 20)
      return { interrupt: () => void actStopped++ }
    }
  }
  const svc = new ConversationService({
    emit: (ev) => events.push(ev),
    paths: { helperDir: dir, vadModel: '' },
    claudeBin: claude,
    claudeEnv: () => ({ PATH: process.env.PATH ?? '' }),
    models: () => ({ front: 'fake-front' }),
    session,
    handsFree,
    simpleDryRun: true,
    log: () => {},
    tts: fakeTts(),
    makeRecognizer: () => ({ start: async () => {}, transcribe: async () => asrQueue.shift() ?? '', stop: () => {} }),
    makeDetector: () => ({ feed: (f: Float32Array) => ({ voiced: f[0] > 0.5, db: 0 }) })
  })
  const spoken = () => events.filter((e): e is Extract<ConvEvent, { type: 'reply' }> => e.type === 'reply')
  const results = () => events.filter((e): e is Extract<ConvEvent, { type: 'result' }> => e.type === 'result')
  const r = await svc.start({ mic: false, mute: true, engine: { tailMs: 200, specMs: 100, draftMs: 0, opener: false } })
  assert.deepEqual(r, { ok: true })
  try {
    // 1) 대화: 앞단 S로 끝
    asrQueue.push('안녕')
    svc.inject('u1', '/dev/null')
    await until(() => spoken().length >= 1)
    assert.equal(spoken()[0].route, 'chat')
    assert.equal(spoken()[0].text, '안녕하세요, 무엇을 도와드릴까요?')
    assert.equal(sent.length, 0)

    // 2) 큰일: 세션에 ASR 원문 그대로 넘기고, 답이 오면 요약해 읽는다(화면에는 원문 전체)
    const asr = '리드미에서 설치 방법 좀 정리해 줘 음 짧게'
    asrQueue.push(asr)
    svc.inject('u2', '/dev/null')
    await until(() => sent.length === 1)
    assert.equal(sent[0].id, 'orch-1')
    assert.ok(sent[0].text.includes(`"${asr}"`), '원문이 그대로 들어 있어야 한다')
    assert.ok(sent[0].text.includes('앞단 해석(참고만): 설치 방법 정리 요청'))
    assert.equal(svc.state().running, 1)
    const full = '설치 방법\n1. npm install\n2. npm run build\n3. npm start'
    sessionDone!(full)
    await until(() => results().length >= 1)
    assert.equal(results()[0].source, 'session')
    assert.equal(results()[0].full, full)
    assert.equal(results()[0].summary, '세션이 설치 방법을 세 단계로 정리했어요.')
    assert.equal(svc.state().running, 0)

    // 3) 핸즈프리 꺼짐: 조작 요청도 단순 명령도 켜는 방법만 말하고 실행하지 않는다
    assert.equal(svc.state().handsFree, false, '늘 꺼진 채 시작한다')
    asrQueue.push('메모 앱에 장보기 목록 적어줘')
    svc.inject('u3', '/dev/null')
    await until(() => spoken().length >= 3)
    asrQueue.push('계산기 열어줘')
    svc.inject('u4', '/dev/null')
    await until(() => spoken().length >= 4)
    for (const i of [2, 3]) {
      assert.equal(spoken()[i].route, 'blocked')
      assert.equal(spoken()[i].text, HANDS_FREE_OFF_SAY)
    }
    await wait(100)
    assert.equal(acts.length, 0)
    assert.equal(results().length, 1)

    // 3-1) 앞단이 묻는 말을 act로 골라도 꺼짐 안내로 막지 않고 세션에 넘긴다
    asrQueue.push('뭐로 바꾸지?')
    svc.inject('u4b', '/dev/null')
    await until(() => sent.length === 2)
    assert.equal(spoken()[4].text, TASK_SAY)
    sessionDone!('단축키 후보를 정리했어요.')
    await until(() => results().length >= 2)
    // 마이크 확인: 모델 없이 "잘 들려요"
    asrQueue.push('들려 들려.')
    svc.inject('u4c', '/dev/null')
    await until(() => spoken().length >= 6)
    assert.equal(spoken()[5].text, MIC_CHECK_SAY)

    // 4) 말로 켜면 단순 명령은 바로(dry-run), 그 밖은 실행 담당에 원문 그대로
    asrQueue.push('핸즈프리 켜 줘')
    svc.inject('m1', '/dev/null')
    await until(() => svc.state().handsFree)
    assert.match(spoken().at(-1)!.text, /핸즈프리를 켰어요/)
    const simple: { res: { ok: boolean; argv: string[][] } }[] = []
    svc.on('simple-done', (x) => simple.push(x))
    asrQueue.push('계산기 열어줘')
    svc.inject('u5', '/dev/null')
    await until(() => simple.length === 1)
    assert.deepEqual(simple[0].res.argv, [['open', '-a', 'Calculator']])
    assert.equal(spoken().at(-1)!.text, '네, 계산기 열게요.')
    asrQueue.push('메모 앱에 장보기 목록 적어줘')
    svc.inject('u6', '/dev/null')
    await until(() => results().length >= 3)
    assert.equal(acts.length, 1)
    assert.ok(acts[0].includes('"메모 앱에 장보기 목록 적어줘"'))
    assert.equal(results()[2].source, 'hands-free')
    assert.equal(results()[2].full, '메모 앱을 열었어요.')
    // 삭제 요청도 코드가 판단해 막지 않는다. 승인 규칙은 실행 담당에게 가는 글이 정한다
    asrQueue.push('메모 앱에서 어제 메모 삭제해줘')
    svc.inject('u7', '/dev/null')
    await until(() => results().length >= 4)
    assert.equal(acts.length, 2)

    // 5) "멈춰"는 조작 중인 일을 끊고, 끄면 남은 조작도 멈춘다
    holdAct = true
    asrQueue.push('메모 앱에 우유 적어줘')
    svc.inject('h1', '/dev/null')
    await until(() => acts.length === 3 && svc.state().running === 1)
    asrQueue.push('멈춰')
    svc.inject('h2', '/dev/null')
    await until(() => actStopped === 1)
    assert.equal(svc.state().running, 0)
    asrQueue.push('메모 앱에 두부 적어줘')
    svc.inject('h3', '/dev/null')
    await until(() => acts.length === 4 && svc.state().running === 1)
    asrQueue.push('핸즈프리 꺼 줘')
    svc.inject('m2', '/dev/null')
    await until(() => !svc.state().handsFree)
    assert.equal(actStopped, 2)
    assert.equal(svc.state().running, 0)
    assert.equal(sent.length, 2, '켜고 끄는 말은 세션에 가지 않는다')

    // 6) 멈춰: 진행 중인 세션 일을 중단한다
    asrQueue.push('테스트 전부 돌려서 결과 알려줘')
    svc.inject('u8', '/dev/null')
    await until(() => sent.length === 3)
    asrQueue.push('멈춰')
    svc.inject('u9', '/dev/null')
    await until(() => interrupted.length === 1)
    assert.equal(interrupted[0], 'orch-1')
    assert.equal(svc.state().running, 0)
    assert.equal(spoken().at(-1)?.route, 'stop')

    // 7) 한 턴에 합쳐진 두 요청: 앞 요청은 실패 없이 끝나고 요약은 마지막 요청에서 한 번만 한다
    const base = results().length
    asrQueue.push('설치 문서 정리해 줘')
    svc.inject('u10', '/dev/null')
    await until(() => sent.length === 4)
    asrQueue.push('빌드 문서도 정리해 줘')
    svc.inject('u11', '/dev/null')
    await until(() => sent.length === 5)
    assert.equal(svc.state().running, 2)
    cbs[3].merged!()
    cbs[4].done('둘 다 정리했습니다')
    await until(() => results().length === base + 2)
    assert.deepEqual(results().slice(base).map((x) => x.ok), [true, true])
    assert.equal(results()[base].summary, '', '앞 요청은 읽지 않는다')
    assert.equal(results()[base + 1].full, '둘 다 정리했습니다')
    assert.equal(svc.state().running, 0)

    // 8) 턴이 중지된 요청은 "답을 받지 못했어요"로 읽지 않는다
    asrQueue.push('배포 문서 정리해 줘')
    svc.inject('u12', '/dev/null')
    await until(() => sent.length === 6)
    cbs[5].stopped!()
    assert.equal(results().at(-1)?.full, '세션 작업을 중지했어요.')
    assert.equal(svc.state().running, 0)
  } finally {
    svc.stop()
  }
  assert.equal(svc.state().phase, 'off')
})

test('대화 모드 끄기: 세션 작업은 끊지 않고 계속, 답은 기록에 남긴다(읽지 않음)', async () => {
  const { dir, claude } = fakeBins()
  const asrQueue: string[] = []
  const events: ConvEvent[] = []
  debugEvents = events
  const sent: string[] = []
  const interrupted: string[] = []
  let actStopped = 0
  let sessionDone: ((full: string) => void) | null = null
  const session: SessionPort = {
    resolve: () => ({ id: 'orch-1', title: '오케스트레이터' }),
    send(_id, text, cb) {
      sent.push(text)
      sessionDone = cb.done
      return () => {}
    },
    interrupt: (id) => interrupted.push(id)
  }
  const handsFree: HandsFreePort = { run: () => ({ interrupt: () => void actStopped++ }) }
  const mk = () =>
    new ConversationService({
      emit: (ev) => events.push(ev),
      paths: { helperDir: dir, vadModel: '' },
      claudeBin: claude,
      claudeEnv: () => ({ PATH: process.env.PATH ?? '' }),
      models: () => ({ front: 'fake-front' }),
      session,
      handsFree,
      simpleDryRun: true,
      log: () => {},
      tts: fakeTts(),
      makeRecognizer: () => ({ start: async () => {}, transcribe: async () => asrQueue.shift() ?? '', stop: () => {} }),
      makeDetector: () => ({ feed: (f: Float32Array) => ({ voiced: f[0] > 0.5, db: 0 }) })
    })
  const svc = mk()
  const results = () => events.filter((e): e is Extract<ConvEvent, { type: 'result' }> => e.type === 'result')
  const lastState = () => events.filter((e): e is Extract<ConvEvent, { type: 'state' }> => e.type === 'state').at(-1)!.state
  try {
    await svc.start({ mic: false, mute: true, engine: { tailMs: 200, specMs: 100, draftMs: 0, opener: false } })
    svc.setHandsFree(true)
    asrQueue.push('리드미 설치 방법 정리해 줘')
    svc.inject('a1', '/dev/null')
    await until(() => sent.length === 1)
    asrQueue.push('메모 앱에 장보기 목록 적어줘')
    svc.inject('a2', '/dev/null')
    await until(() => svc.state().running === 2)

    // 사용자가 끈다: 세션 턴은 interrupt하지 않고, 맥 조작은 멈춘다
    svc.stop()
    assert.deepEqual(interrupted, [])
    assert.equal(actStopped, 1)
    const st = svc.state()
    assert.equal(st.phase, 'off')
    assert.equal(st.running, 1)
    assert.equal(st.ended?.reason, 'user')
    assert.equal(st.ended?.continuing, 1)
    assert.equal(lastState().phase, 'off')

    // 꺼진 뒤 세션 답이 오면: 원문은 기록(result)에 남고 요약해 읽지 않는다. 남은 작업 수가 0으로 알려진다
    sessionDone!('설치 방법\n1. npm install')
    await until(() => results().length === 1)
    assert.equal(results()[0].source, 'session')
    assert.equal(results()[0].full, '설치 방법\n1. npm install')
    assert.equal(results()[0].summary, '')
    assert.equal(lastState().running, 0)
    assert.equal(lastState().ended?.reason, 'user')

    // 다시 켜면 종료 표시는 지워진다
    await svc.start({ mic: false, mute: true, engine: { tailMs: 200, specMs: 100, draftMs: 0, opener: false } })
    assert.equal(svc.state().ended, undefined)
    assert.notEqual(svc.state().phase, 'off')
  } finally {
    svc.stop()
  }
})

test('종료 표시: 사용자가 끔은 중립·시각, 오류·마이크 끊김·시간 초과는 이유와 다시 켜기, 남은 세션 작업 안내', () => {
  const base: ConvState = { phase: 'off', handsFree: false, targetChatId: null, running: 0 }
  const at = new Date(2026, 11, 20, 19, 47).getTime()
  assert.equal(endedView(base), null) // 앱을 켠 직후(꺼진 기록 없음)는 띠를 보이지 않는다
  assert.equal(endedView({ ...base, phase: 'listening', ended: { reason: 'user', at, continuing: 0 } }), null)
  const user = endedView({ ...base, ended: { reason: 'user', at, continuing: 0 } })!
  assert.deepEqual(user, { tone: 'neutral', title: '음성 대화 종료 · 19:47', detail: undefined, continuing: 0, canRestart: false, autoHideMs: 6000 })
  assert.doesNotMatch(user.title, /중지/)
  const busy = endedView({ ...base, running: 1, ended: { reason: 'user', at, continuing: 1 } })!
  assert.equal(busy.continuing, 1)
  assert.equal(busy.autoHideMs, undefined) // 세션 작업이 남아 있으면 저절로 닫지 않는다
  const mic = endedView({ ...base, ended: { reason: 'audio', at, message: '마이크·오디오 연결이 끊겼어요 (code 1)', continuing: 0 } })!
  assert.equal(mic.tone, 'danger')
  assert.equal(mic.title, '음성 대화 꺼짐: 마이크 연결 끊김 · 19:47')
  assert.equal(mic.detail, '마이크·오디오 연결이 끊겼어요 (code 1)')
  assert.equal(mic.canRestart, true)
  assert.equal(endedView({ ...base, ended: { reason: 'timeout', at, continuing: 0 } })!.title, '음성 대화 꺼짐: 준비 시간 초과 · 19:47')
  assert.equal(endedView({ ...base, ended: { reason: 'error', at, continuing: 0 } })!.canRestart, true)
})

test('서비스 안전망: 앞단이 앱 이야기를 chat으로 골라도 세션에 넘기고, 음성 모델이 없으면 글로 답하며 이유를 한 번 알린다', async () => {
  const { dir, claude } = fakeBins()
  const asrQueue: string[] = []
  const events: ConvEvent[] = []
  debugEvents = events
  const sent: string[] = []
  const svc = new ConversationService({
    emit: (ev) => events.push(ev),
    paths: { helperDir: dir, vadModel: '' },
    claudeBin: claude,
    claudeEnv: () => ({ PATH: process.env.PATH ?? '' }),
    models: () => ({ front: 'fake-front' }),
    session: {
      resolve: () => ({ id: 'orch-1', title: '오케스트레이터' }),
      send(_id, text, cb) {
        sent.push(text)
        setTimeout(() => cb.done('음성 대화가 정상이에요.'), 10)
        return () => {}
      },
      interrupt: () => {}
    },
    handsFree: null,
    log: () => {},
    tts: () => ({ supertonic: null, missing: '음성 모델을 아직 내려받지 않았습니다' }),
    makeRecognizer: () => ({ start: async () => {}, transcribe: async () => asrQueue.shift() ?? '', stop: () => {} }),
    makeDetector: () => ({ feed: (f: Float32Array) => ({ voiced: f[0] > 0.5, db: 0 }) })
  })
  const spoken = () => events.filter((e): e is Extract<ConvEvent, { type: 'reply' }> => e.type === 'reply')
  const notices = () => events.filter((e): e is Extract<ConvEvent, { type: 'notice' }> => e.type === 'notice')
  assert.deepEqual(await svc.start({ mic: false, mute: true, engine: { tailMs: 200, specMs: 100, draftMs: 0, opener: false } }), { ok: true })
  try {
    // 가짜 앞단이 chat(되묻는 답) → 되묻는 말을 내지 않고 세션에
    asrQueue.push('내가 지금 이 대화 모드 써봤는데 요게 뭐로 바뀐 거지?')
    svc.inject('a1', '/dev/null')
    await until(() => sent.length === 1 && spoken().length === 1)
    assert.equal(spoken()[0].route, 'task')
    assert.equal(spoken()[0].text, TASK_SAY)
    // 소리가 안 나도 대화는 이어지고 답은 글로 온다
    await until(() => svc.state().running === 0)
    asrQueue.push('안녕')
    svc.inject('a2', '/dev/null')
    await until(() => spoken().length === 2)
    assert.equal(spoken()[1].text, '안녕하세요, 무엇을 도와드릴까요?')
    assert.equal(svc.ttsEngine, null)
    assert.deepEqual(notices().map((n) => n.message), ['소리로 읽을 수 없어 답을 글로만 보여 드려요. 이유: 음성 모델을 아직 내려받지 않았습니다'])
  } finally {
    svc.stop()
  }
})
