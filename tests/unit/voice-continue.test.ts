// 답이 나오기 전에 이어서 한 말: 앞말을 버리지 않고 합친다 (2026-12-23 02:08 사고 재현), 취소 말·중복 실행 방지
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine, type CutTurn, type EngineConfig, type ReplyStream } from '../../src/main/voice/conversation/engine'
import { canJoin, isCancelSpeech } from '../../src/main/voice/conversation/route'
import { PhoneAudio } from '../../src/main/voice/conversation/phone-audio'
import { redactVoiceLog } from '../../src/main/remote/conversation'
import { ConversationService } from '../../src/main/voice/conversation/service'
import { fakeTts } from './helpers/fake-synth'
import type { ConvEvent } from '../../src/shared/types'

const tick = () => new Promise((r) => setImmediate(r))
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, what: string, ms = 8000): Promise<void> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`)
    await wait(10)
  }
}

const A = '어제 만들던 음성 대화 화면에서 답이 늦게 나오는 문제가 있는데 폰에서만 그런 것 같아.'
const B = '그거 어떻게 하면 좋을까?'

test('취소 말 고르기: 거두거나 고치는 말은 합치지 않고, 이어지는 말은 합친다', () => {
  for (const s of ['그만', '멈춰', '취소', '취소해 줘', '아니', '아니야', '아니, 됐어', '아 아니 그거 말고', '아니 네 시로', '됐어', '그거 하지 마', '방금 거 취소해 줘', '어, 그만해', '그만하고 다른 거 하자', '하지 말고 그냥 둬', '없던 일로 해 줘'])
    assert.equal(isCancelSpeech(s), true, s)
  for (const s of [B, '아니면 내일 할까?', '그리고 테스트도 돌려 줘', '빌드는 하지 마', '이제 다 됐어?', '어떻게 생각해?', '아이폰에서도 그래', '취소 버튼 색을 바꿔 줘', '그만큼 중요해'])
    assert.equal(isCancelSpeech(s), false, s)
  assert.equal(canJoin(A, B), true)
  assert.equal(canJoin(A, '그만'), false)
  assert.equal(canJoin('멈춰', B), false)
  assert.equal(canJoin('멈춰', ''), false)
})

// ── 엔진 (가짜 시계 프레임) ──

class FakeAudio extends EventEmitter {
  spoken: string[] = []
  ids: string[] = []
  stops = 0
  /** false면 소리가 아직 나지 않는다 (합성 중) */
  sound = true
  speak(id: string, text: string): void {
    this.spoken.push(text)
    this.ids.push(id)
    if (this.sound) setImmediate(() => this.emit('tts_start', { id, ts: Date.now(), lat: 0 }))
  }
  stopSpeaking(): void {
    this.stops++
    setImmediate(() => this.emit('tts_stopped', { ts: Date.now() }))
  }
}
type Sent = { user: string; speculative: boolean; correction: boolean; merged: number[]; interrupted: boolean; say(t: string): void; done(kind: string): void }
const frame = (v: number) => new Float32Array(512).fill(v)
const QUIET = frame(0)

/** 프레임 값으로 어느 말인지 구분한다: 값 1.0 = texts[0], 1.1 = texts[1] … */
function rig(texts: string[], cfg: Partial<EngineConfig> = {}, asrGate?: () => Promise<void>) {
  const audio = new FakeAudio()
  const sent: Sent[] = []
  const asr = {
    start: async () => {},
    stop: () => {},
    transcribe: async (pcm: Float32Array) => {
      let last = 0
      for (let i = 0; i < pcm.length; i += 512) if (pcm[i] > 0.5) last = pcm[i]
      await asrGate?.()
      return texts[Math.round((last - 1) * 10)] ?? ''
    }
  }
  const responder = (user: string, o: { correction: boolean; speculative: boolean; merged: number[] }): ReplyStream => {
    const s = Object.assign(new EventEmitter(), { sentAt: Date.now(), interrupt: () => void (rec.interrupted = true) }) as ReplyStream
    const rec: Sent = { user, ...o, interrupted: false, say: (t) => void (s.emit('first', Date.now()), s.emit('say', t)), done: (kind) => void s.emit('done', { kind }) }
    sent.push(rec)
    return s
  }
  const eng = new Engine(audio as never, asr, { feed: (f: Float32Array) => ({ voiced: f[0] > 0.5, db: 0 }) }, responder, { tailMs: 320, longTailMs: 320, specMs: 96, draftMs: 0, prerollMs: 64, opener: false, ...cfg }, audio as never)
  eng.joinable = canJoin
  eng.retakable = (m) => (m as { kind: string }).kind === 'speak'
  const routed: { id: number; user: string; merged: number[]; meta: { kind: string } }[] = []
  const cuts: CutTurn[] = []
  const turns: Record<string, unknown>[] = []
  const users: { id: number; text: string; part: string }[] = []
  const logs: Record<string, unknown>[] = []
  eng.on('routed', (r) => routed.push(r))
  eng.on('cut', (c) => cuts.push(c))
  eng.on('turn', (t) => turns.push(t))
  eng.on('user', (u) => users.push(u))
  eng.on('log', (m) => logs.push(m))
  let ts = 1000
  const feed = async (f: Float32Array, k: number) => {
    for (let i = 0; i < k; i++) {
      audio.emit('frame', f, ts)
      ts += 32
      await tick()
    }
  }
  const say = async (i: number, voiced = 12, silent = 14) => {
    await feed(frame(1 + i / 10), voiced)
    await feed(QUIET, silent)
  }
  return { eng, audio, sent, routed, cuts, turns, users, logs, feed, say }
}

for (const [where, cfg] of [['맥', {}], ['폰', { bargeIn: false, duckMs: 0 }]] as const) {
  test(`사고 재현(${where}): 첫 글자가 오기 전에 이어 말하면 앞말+뒷말이 한 요청으로, 한 번만 나간다`, async () => {
    const t = rig([A, B], cfg)
    await t.say(0, 40)
    assert.deepEqual(t.sent.map((s) => s.user), [A])
    await t.say(1)
    assert.equal(t.turns[0].how, 'carried')
    assert.equal(t.sent[0].interrupted, true)
    const last = t.sent.at(-1)!
    assert.equal(last.user, `${A} ${B}`)
    // 지연: 합친 글로도 말 끝 전에 초안을 보내 그대로 쓴다. 앞 메시지는 [정정]으로 무시시킨다
    assert.equal(last.speculative, true)
    assert.equal(last.correction, true)
    assert.equal(t.sent.length, 2)
    t.sent[0].done('session') // 늦게 끝난 앞 응답은 아무 일도 하지 않는다
    last.say('네, 세션에 물어볼게요.')
    last.done('session')
    assert.deepEqual(t.routed.map((r) => r.user), [`${A} ${B}`])
    assert.deepEqual(t.routed[0].merged, [t.cuts[0].id])
    assert.deepEqual(t.users.map((u) => u.part), [A, B])
    t.eng.enabled = false
  })
}

test('세 번 이어 말해도 모두 합친다', async () => {
  const t = rig(['하나 해 줘', '둘도 해 줘', '셋도 해 줘'])
  await t.say(0)
  await t.say(1)
  await t.say(2)
  t.sent.at(-1)!.done('session')
  assert.deepEqual(t.routed.map((r) => r.user), ['하나 해 줘 둘도 해 줘 셋도 해 줘'])
  assert.equal(t.routed[0].merged.length, 2)
})

test('취소 말: 앞말과 합치지 않고, 앞말은 실행하지 않는다', async () => {
  for (const c of ['그만', '아니', '아니 그거 말고 메모 열어 줘', '됐어']) {
    const t = rig(['다운로드 폴더 정리해 줘', c])
    await t.say(0)
    await t.say(1)
    assert.equal(t.sent.at(-1)!.user, c)
    assert.deepEqual(t.sent.at(-1)!.merged, [])
    t.sent[0].done('session')
    t.sent.at(-1)!.done('speak')
    assert.deepEqual(t.routed.map((r) => r.user), [c])
    assert.equal(t.cuts[0].user, '다운로드 폴더 정리해 줘')
    // 취소한 말은 다음 말에도 붙지 않는다
    t.eng.enabled = false
  }
})

test('중복 실행 방지: 이미 일을 넘긴 턴은 소리가 나기 전이어도 합치지 않는다. 말로만 답한 턴은 합친다', async () => {
  for (const kind of ['session', 'stop']) {
    const t = rig(['테스트 돌려 줘', '그리고 결과도 알려 줘'])
    t.audio.sound = false // 합성 중: 아직 소리가 안 났다
    await t.say(0)
    t.sent[0].say('네, 할게요.')
    t.sent[0].done(kind)
    assert.equal(t.routed.length, 1)
    await t.say(1)
    assert.equal(t.sent.at(-1)!.user, '그리고 결과도 알려 줘', kind)
    t.sent.at(-1)!.done('session')
    assert.deepEqual(t.routed.map((r) => r.user), ['테스트 돌려 줘', '그리고 결과도 알려 줘'], kind)
    assert.ok(t.audio.stops >= 1)
  }
  const t = rig(['내일 뭐 하지?', '날씨 좋으면 산에 갈까?'])
  t.audio.sound = false
  await t.say(0)
  t.sent[0].say('글쎄요.')
  t.sent[0].done('speak')
  await t.say(1)
  assert.equal(t.sent.at(-1)!.user, '내일 뭐 하지? 날씨 좋으면 산에 갈까?')
})

test('답이 나오던 중 끼어들기: 합치지 않고 지금처럼 끊되, 끊긴 앞말을 알린다', async () => {
  const t = rig([A, B])
  await t.say(0)
  t.sent[0].say('네, 폰에서만 늦다면 연결부터 보면 좋겠어요. ')
  await wait(5)
  assert.ok(t.audio.spoken.length >= 1)
  await t.say(1)
  assert.equal(t.turns[0].how, 'barged')
  assert.equal(t.audio.stops, 1)
  assert.equal(t.sent.at(-1)!.user, B)
  assert.equal(t.cuts[0].user, A)
  assert.equal(t.cuts[0].answered, true)
})

test('여는 말 "네,"만 나온 때는 아직 답하기 전으로 보고 합친다', async () => {
  const t = rig(['화면 정리해 줘', '색은 그대로 두고'], { opener: true })
  t.eng.openerFor = () => '네,'
  await t.say(0)
  await wait(5)
  assert.deepEqual(t.audio.spoken, ['네,'])
  await t.say(1, 14)
  assert.equal(t.sent.at(-1)!.user, '화면 정리해 줘 색은 그대로 두고')
})

test('뒤에 온 소리가 말이 아니면(짧은 소음·빈 인식) 앞말을 다시 보낸다', async () => {
  for (const [voiced, texts] of [[3, [A]], [12, [A, '']]] as [number, string[]][]) {
    const t = rig(texts)
    await t.say(0)
    await t.say(1, voiced)
    assert.equal(t.sent.at(-1)!.user, A)
    assert.equal(t.sent.length, 2)
    t.sent.at(-1)!.done('session')
    assert.deepEqual(t.routed.map((r) => r.user), [A])
  }
})

test('앞말의 마지막 인식이 늦어 새 말과 겹쳐도 앞말을 잃지 않는다. "멈춰"는 바로 처리한다', async () => {
  for (const noise of [false, true]) {
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    const t = rig([A, B], { specMs: 0 }, () => gate)
    await t.say(0)
    assert.equal(t.sent.length, 0)
    if (noise) await t.say(1, 3) // 인식이 끝나기 전에 소음이 먼저 끝남
    else await t.feed(frame(1.1), 12)
    open()
    await wait(5)
    await t.feed(QUIET, 14)
    await wait(5)
    assert.equal(t.sent.at(-1)!.user, noise ? A : `${A} ${B}`)
    t.sent.at(-1)!.done('session')
    assert.equal(t.routed.length, 1)
  }
  let open!: () => void
  const gate = new Promise<void>((r) => (open = r))
  const t = rig(['멈춰', B], { specMs: 0 }, () => gate)
  await t.say(0)
  await t.feed(frame(1.1), 12)
  open()
  await wait(5)
  assert.equal(t.sent[0].user, '멈춰')
})

// ── 서비스 전체 (가짜 claude, 소리·네트워크 없음) ──

/** '늦게'가 든 말만이면 1.5초 뒤에, 그 밖은 바로 답한다. '한참'이면 첫 문장만 바로 내고 끝을 늦춘다 */
const FAKE_CLAUDE = `
const args = process.argv.slice(2)
const front = (args[args.indexOf('--system-prompt') + 1] || '').includes('앞단이다')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const text = (t) => out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } })
const end = (t) => out({ type: 'result', result: t, is_error: false })
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type !== 'user') return
  const u = m.message.content.split('[사용자 말]').pop()
  if (!front || u.includes('연결 확인')) { text('네.'); return end('네.') }
  if (u.includes('한참')) { text('R: task\\nS: 네, 지금 바로 세션에 물어볼게요. '); return setTimeout(() => { text('기다려 주세요.\\nU: 요청'); end('') }, 1500) }
  const go = () => { text('R: task\\nS: 네, 세션에 물어볼게요.\\nU: 요청'); end('') }
  if (u.includes('늦게') && !u.includes('어떻게')) setTimeout(go, 1500)
  else go()
})
`
const FAKE_RVAUDIO = `
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let talk = 0
const pcm = (v) => { const b = Buffer.alloc(1024); for (let i = 0; i < 512; i++) b.writeInt16LE(v, i * 2); return b.toString('base64') }
const quiet = pcm(0), loud = pcm(29000)
out({ t: 'ready', voice: 'fake', rate: 16000 })
setInterval(() => out({ t: 'pcm', ts: Date.now(), d: talk > 0 ? (talk--, loud) : quiet }), 32)
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.cmd === 'inject') talk = 15
  if (m.cmd === 'play') { setTimeout(() => out({ t: 'tts_start', id: m.id, ts: Date.now(), lat: 0 }), 5); setTimeout(() => out({ t: 'tts_done', id: m.id, ts: Date.now() }), 1200) }
  if (m.cmd === 'skip') out({ t: 'tts_done', id: m.id, ts: Date.now() })
  if (m.cmd === 'stop') out({ t: 'tts_stopped', ts: Date.now() })
  if (m.cmd === 'quit') process.exit(0)
})
`

async function service(where: 'mac' | 'phone', first: string, second: string, readyForSecond: (s: { audioStarted(): boolean }) => boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'voice-continue-'))
  const bin = (name: string, src: string) => {
    writeFileSync(join(dir, name), `#!${process.execPath}\n${src}`)
    chmodSync(join(dir, name), 0o755)
    return join(dir, name)
  }
  bin('rvaudio', FAKE_RVAUDIO)
  const events: ConvEvent[] = []
  const logs: Record<string, unknown>[] = []
  const sent: string[] = []
  let cur = ''
  const svc = new ConversationService({
    emit: (ev) => events.push(ev),
    paths: { helperDir: dir, vadModel: '' },
    claudeBin: bin('claude', FAKE_CLAUDE),
    claudeEnv: () => ({ PATH: process.env.PATH ?? '' }),
    models: () => ({ front: 'fake-front' }),
    handsFree: null,
    session: { resolve: () => ({ id: 's1', title: '채팅' }), send: (_id, text) => (sent.push(text), () => {}), interrupt: () => {} },
    tts: fakeTts(),
    log: (m) => logs.push(m),
    makeRecognizer: () => ({ start: async () => {}, transcribe: async () => cur, stop: () => {} }),
    makeDetector: () => ({ feed: (f: Float32Array) => ({ voiced: f[0] > 0.5, db: 0 }) })
  })
  let talk = 0
  let timer: ReturnType<typeof setInterval> | undefined
  let phone: PhoneAudio | undefined
  if (where === 'phone') {
    phone = new PhoneAudio({ audio: () => {}, stop: () => {} }, { oneWayMs: () => 10 })
    const buf = (v: number) => {
      const b = Buffer.alloc(1024)
      for (let i = 0; i < 512; i++) b.writeInt16LE(v, i * 2)
      return b
    }
    const loud = buf(29000)
    const quiet = buf(0)
    timer = setInterval(() => phone!.push(talk > 0 ? (talk--, loud) : quiet), 32)
  }
  const say = (text: string) => {
    cur = text
    if (phone) talk = 15
    else svc.inject('x', '/dev/null')
  }
  const users = () => events.filter((e) => e.type === 'user')
  try {
    const r = await svc.start({ mic: false, mute: true, target: 's1', ...(phone ? { audio: phone, source: 'phone' as const } : {}), engine: { tailMs: 200, longTailMs: 200, specMs: 100, draftMs: 0, opener: false, ...(phone ? { bargeIn: false, duckMs: 0 } : {}) } })
    assert.deepEqual(r, { ok: true })
    say(first)
    await until(() => users().length === 1 && readyForSecond({ audioStarted: () => svc.state().phase === 'speaking' }), '첫 말')
    say(second)
    await until(() => sent.length >= 1 && users().length === 2, '세션 넘기기')
    await wait(1700) // 늦게 끝난 앞 응답이 한 번 더 넘기지 않는지
  } finally {
    if (timer) clearInterval(timer)
    svc.stop()
  }
  return { sent, events, logs }
}

const SLOW = '폰에서 답이 늦게 나오는 문제가 있는 것 같아.'

for (const where of ['mac', 'phone'] as const) {
  test(`서비스(${where}): 이어 말한 두 말이 세션에 한 번, 합쳐진 원문으로 간다. 로그에 원문 없음(폰)`, async () => {
    const { sent, events, logs } = await service(where, SLOW, B, () => true)
    assert.equal(sent.length, 1)
    assert.ok(sent[0].includes(`이 요청의 기준): "${SLOW} ${B}"`), sent[0])
    assert.ok(!sent[0].includes('최근 음성 대화'), '합친 앞말이 기록에 또 나오지 않는다')
    assert.deepEqual(events.filter((e) => e.type === 'user').map((e) => (e as { text: string }).text), [SLOW, B])
    assert.ok(logs.some((m) => m.t === 'carry'))
    const red = JSON.stringify(logs.map(redactVoiceLog))
    assert.ok(!red.includes('어떻게') && !red.includes('늦게'))
  })
}

test('서비스: 고쳐 말하면 앞말은 넘기지 않고 최근 음성 대화에만 남긴다', async () => {
  const { sent } = await service('mac', SLOW, '아니 근데 그거 어떻게 하면 좋을까?', () => true)
  assert.equal(sent.length, 1)
  assert.ok(sent[0].includes('기준): "아니 근데 그거 어떻게 하면 좋을까?"'))
  assert.match(sent[0], /최근 음성 대화:\n- .*폰에서 답이 늦게 나오는 문제.*답하기 전에 끊김\(실행 안 함\)/)
})

test('서비스: 답하던 중 끼어들면 합치지 않고, 끊긴 앞말이 최근 음성 대화에 남는다', async () => {
  const long = '한참 걸리는 폰 연결 문제가 있어.'
  const { sent } = await service('mac', long, B, (s) => s.audioStarted())
  assert.equal(sent.length, 1)
  assert.ok(sent[0].includes(`기준): "${B}"`), sent[0])
  assert.match(sent[0], /최근 음성 대화:\n- .*한참 걸리는 폰 연결 문제가 있어\..*답하던 중 끊김\(실행 안 함\)/)
})
