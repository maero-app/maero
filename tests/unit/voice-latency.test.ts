import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Chunker, openerKey, type FirstChunk } from '../../src/main/voice/conversation/chunker'
import { draftNorm, Engine, type EngineConfig, type ReplyStream } from '../../src/main/voice/conversation/engine'
import { EchoGate } from '../../src/main/voice/conversation/native'
import { isTurnComplete, openerFor, OPENER } from '../../src/main/voice/conversation/route'
import { TtsRouter, type PlayerPort, type SynthPort } from '../../src/main/voice/conversation/supertonic'

const tick = () => new Promise((r) => setImmediate(r))
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(ok: () => boolean, what: string): Promise<void> {
  const t = Date.now()
  while (!ok()) {
    if (Date.now() - t > 5000) throw new Error('시간 초과: ' + what)
    await wait(2)
  }
}
/** 말하는 동안 닫아 두었다가 여는 문 */
function hold(): { gate: Promise<void>; open: () => void } {
  let open = () => {}
  const gate = new Promise<void>((r) => (open = r))
  return { gate, open }
}

function chunks(text: string, mode: FirstChunk = 'normal', step = 1, interjection = true): string[] {
  const out: string[] = []
  const c = new Chunker((t) => out.push(t), mode, interjection)
  for (let i = 0; i < text.length; i += step) c.push(text.slice(i, i + step))
  c.end()
  return out
}

// ── 조각: 여는 말 자르기 ───────────────────────────────

test('조각: "네," 같은 여는 말은 첫 조각으로 따로 (미리 합성한 소리로 바로 읽게)', () => {
  for (const mode of ['normal', 'short'] as const)
    for (const step of [1, 3]) {
      assert.deepEqual(chunks('네, 세션에 물어볼게요.', mode, step), ['네,', '세션에 물어볼게요.'], `${mode}/${step}`)
      assert.deepEqual(chunks('좋아요, 구글 미트로 할게요.', mode, step), ['좋아요,', '구글 미트로 할게요.'], `${mode}/${step}`)
    }
  // 끄면 이전 규칙
  assert.deepEqual(chunks('네, 세션에 물어볼게요.', 'short', 1, false), ['네, 세션에', '물어볼게요.'])
  // 감탄사가 아니거나 쉼표가 없으면 자르지 않는다
  assert.deepEqual(chunks('네 알겠습니다 그러면, 바로 시작할게요.'), ['네 알겠습니다 그러면,', '바로 시작할게요.'])
  assert.deepEqual(chunks('네이버를 열게요.'), ['네이버를 열게요.'])
  // 첫 조각만: 뒤의 "네,"는 그대로 문장 안에
  assert.deepEqual(chunks('안녕하세요. 네, 맞아요.'), ['안녕하세요.', '네, 맞아요.'])
  assert.equal(openerKey('네, '), '네')
  assert.equal(openerKey('네.'), '네')
})

test('조각: short(Supertonic)는 둘째 조각부터도 너무 길게 묶지 않는다 (합성 한 번이 길면 재생과 겹치지 못한다)', () => {
  const s = '서울에서 부산까지 KTX로 가면 보통 두 시간 반 정도 걸리고 주말에는 표가 빨리 매진되니까 미리 예매하시는 게 좋아요.'
  const a = chunks(s, 'short')
  assert.ok(a.length >= 3, JSON.stringify(a))
  for (const c of a.slice(1)) assert.ok(c.length <= 45, `${c.length}: ${c}`)
  assert.equal(a.join(' '), s)
  // normal은 그대로 문장 단위
  assert.equal(chunks(s, 'normal').length, 2)
})

// ── 여는 말 고르기 ─────────────────────────────────────

test('여는 말: 부탁·지시와 마이크 확인에만 "네,", 묻는 말·생각·멈춰에는 없음', () => {
  for (const s of ['메모 앱 열어줘', '스타벅스에서 아이스 아메리카노 톨 사이즈 두 잔 주문해 줘.', '이번 주 금요일까지 PPT 자료를 Slack으로 보내 줄 수 있어?', '창 좀 닫아 줄래?', '들려?', '정리해 주세요'])
    assert.equal(openerFor(s), OPENER, s)
  for (const s of ['아이폰 17 프로 가격이 얼마였지?', '넷플릭스에서 오징어 게임 시즌 3 봤어?', '부산까지 KTX 타면 2시간 40분 정도 걸려.', '회의는 Zoom 말고 Google Meet로 하자.', '멈춰', '그만해', ''])
    assert.equal(openerFor(s), null, s)
})

test('끝맺은 말: 종결 어미면 짧은 꼬리, 연결 어미·조사로 끝나면 긴 꼬리 (bench/voice/tail.ts --asr)', () => {
  for (const s of ['내일 오후 3시 30분에 강남역 2번 출구에서 만나자.', '아이폰 17 프로 가격이 얼마였지?', '메모 앱 열어줘', '부산까지 KTX 타면 2시간 40분 정도 걸려.', '마스크 꼭 챙겨.', '잊지 마라.', '낙서하지 마시오.', '안녕하세요', '그러니까 내 말은, 그냥 좀 쉬고 싶다는 거야.', '뭐더라?'])
    assert.equal(isTurnComplete(s), true, s)
  for (const s of ['재입국 충격은 신혼 단계가 없기 때문에', '문화 충격보다 빠르게 발생하며', '오늘 미세먼지 농도가 높으니까', '제주도 여행은 3박 4일로 갈까, 아니면', '내가 어제 그거 했는데', '서울에서', '음', ''])
    assert.equal(isTurnComplete(s), false, s)
})

// ── 재생 중 말 판정: 에코 기준 ──────────────────────────

test('EchoGate: 사용자 목소리가 에코 기준을 끌어올려 자기 말을 가리지 않는다 (끼어들기가 늦게 잡히던 문제)', () => {
  const g = new EchoGate()
  // 스피커 에코 (VAD가 말이라고 해도 에코 수준이라 거부)
  for (let i = 0; i < 30; i++) assert.equal(g.check(-40, i % 3 === 0), false)
  // 사용자 말: 에코보다 크다 → 1초 내내 계속 말로 인정 (예전 방식은 몇 프레임 뒤 문턱이 따라 올라 끊겼다)
  let voiced = 0
  for (let i = 0; i < 32; i++) if (g.check(-20, true)) voiced++
  assert.equal(voiced, 32)
  // 에코가 커지면 문턱도 따라 오른다
  const h = new EchoGate()
  for (let i = 0; i < 40; i++) h.check(-22, false)
  assert.equal(h.check(-20, true), false)
  assert.equal(h.check(-12, true), true)
})

// ── TtsRouter: 문구 캐시·미리 합성·순서 ─────────────────

class FakeOut implements PlayerPort {
  cmds: string[] = []
  skip(id: string): void {
    this.cmds.push(`skip ${id}`)
  }
  play(id: string, path: string, rm = true): void {
    this.cmds.push(`play ${id} ${path}${rm ? '' : ' keep'}`)
  }
  stopSpeaking(): void {
    this.cmds.push('stop')
  }
}

/** 손으로 끝내는 합성기: 받은 순서대로 쌓아 두고 done(i)로 끝낸다 */
class ManualSynth extends EventEmitter implements SynthPort {
  jobs: { text: string; first: boolean; resolve(r: { path: string; ms: number }): void; reject(e: Error): void }[] = []
  cancels = 0
  warms = 0
  synth(text: string, first = false): Promise<{ path: string; ms: number }> {
    return new Promise((resolve, reject) => this.jobs.push({ text, first, resolve, reject }))
  }
  done(text: string): void {
    const j = this.jobs.find((x) => x.text === text)!
    this.jobs = this.jobs.filter((x) => x !== j)
    j.resolve({ path: `/tmp/${text}.wav`, ms: 300 })
  }
  cancel(): void {
    this.cancels++
    for (const j of this.jobs.splice(0)) j.reject(new Error('취소됨'))
  }
  stop(): void {}
  warm(): void {
    this.warms++
  }
}

test('TtsRouter: 문구 캐시는 합성 없이 바로(지우지 않음), 미리 합성은 같은 글이면 그 파일, 재생은 늘 대기열 순서', async () => {
  const out = new FakeOut()
  const st = new ManualSynth()
  const unlinked: string[] = []
  const r = new TtsRouter(out, st, { onSilent: () => assert.fail('소리를 포기하면 안 됨'), unlink: (p) => unlinked.push(p) })
  const pre = r.preload(['네,'])
  st.done('네,')
  await pre
  assert.equal(r.ready('네,'), true)
  assert.equal(r.ready('세션에 물어볼게요.'), false)
  // 추측 대답의 첫 조각을 미리 합성
  r.prefetch('세션에 물어볼게요.', true)
  assert.equal(st.jobs[0].first, true)
  st.done('세션에 물어볼게요.')
  await tick()
  assert.equal(r.ready('세션에 물어볼게요.'), true)
  // 확정: "네,"(캐시) → 미리 합성한 조각 → 새 조각
  r.speak('1-0', '네,')
  r.speak('1-1', '세션에 물어볼게요.')
  r.speak('1-2', '잠시만요.')
  await tick()
  assert.deepEqual(out.cmds, ['play 1-0 /tmp/네,.wav keep', 'play 1-1 /tmp/세션에 물어볼게요..wav'])
  st.done('잠시만요.')
  await tick()
  assert.equal(out.cmds.at(-1), 'play 1-2 /tmp/잠시만요..wav')
  // 앞 조각이 합성 중이면 뒤 조각(미리 합성됨)은 기다린다
  r.prefetch('나', false)
  st.done('나')
  await tick()
  r.speak('2-0', '가')
  r.speak('2-1', '나')
  await tick()
  assert.ok(!out.cmds.some((c) => c.startsWith('play 2-1')), '순서가 바뀌면 안 됨')
  st.done('가')
  await tick()
  assert.deepEqual(out.cmds.slice(-2), ['play 2-0 /tmp/가.wav', 'play 2-1 /tmp/나.wav'])
  // 쓰지 않은 미리 합성은 오래된 것부터 버리고(파일 삭제), 말 끊기면 모두 버린다
  for (const t of ['하나', '둘', '셋', '넷']) r.prefetch(t)
  st.done('하나')
  await tick()
  assert.ok(unlinked.includes('/tmp/하나.wav'), JSON.stringify(unlinked))
  r.stopSpeaking()
  assert.equal(st.cancels, 1)
  assert.equal(r.ready('넷'), false)
  // 예열: 최근 합성이 있으면 하지 않는다
  r.warm()
  assert.equal(st.warms, 0)
  r.dispose()
})

// ── 엔진: 말하는 도중 초안·재사용·취소·상한·여는 말·끼어들기 ──

class FakeAudio extends EventEmitter {
  spoken: string[] = []
  stops = 0
  ducks: boolean[] = []
  speak(id: string, text: string): void {
    this.spoken.push(text)
    setImmediate(() => this.emit('tts_start', { id, ts: Date.now(), lat: 0 }))
  }
  stopSpeaking(): void {
    this.stops++
    setImmediate(() => this.emit('tts_stopped', { ts: Date.now() }))
  }
  duck(on: boolean): void {
    this.ducks.push(on)
  }
  finish(id: string): void {
    this.emit('tts_done', { id, ts: Date.now() })
  }
}

const LOUD = new Float32Array(512).fill(0.9)
const QUIET = new Float32Array(512)
const WORDS = ['오늘', '날씨', '어때', '알려', '줘']

/** 큰 프레임 5개마다 한 낱말 (부분 인식 흉내) */
function fakeAsr(words = WORDS) {
  const calls: number[] = []
  return {
    calls,
    asr: {
      start: async () => {},
      stop: () => {},
      transcribe: async (pcm: Float32Array) => {
        let loud = 0
        for (let i = 0; i < pcm.length; i += 512) if (pcm[i] > 0.5) loud++
        calls.push(loud)
        return words.slice(0, Math.floor(loud / 5)).join(' ')
      }
    }
  }
}

type Sent = { user: string; speculative: boolean; correction: boolean; interrupted: boolean; stream: ReplyStream }
/** gate를 주면 그것이 열릴 때까지 대답이 끝나지 않는다: 느린 기계에서 초안이 끊기기 전에 저절로 끝나 버리지 않게 */
function fakeResponder(reply: (u: string) => string, delayMs = 5, gate?: Promise<void>) {
  const sent: Sent[] = []
  const responder = (user: string, o: { correction: boolean; speculative: boolean }): ReplyStream => {
    const s = Object.assign(new EventEmitter(), { sentAt: Date.now(), interrupt: () => (rec.interrupted = true) }) as ReplyStream
    const rec: Sent = { user, ...o, interrupted: false, stream: s }
    sent.push(rec)
    const finish = () => {
      if (rec.interrupted) return s.emit('done', { interrupted: true })
      s.emit('first', Date.now())
      s.emit('say', reply(user))
      s.emit('done', { plan: 'speak' })
    }
    if (gate) void gate.then(finish)
    else setTimeout(finish, delayMs)
    return s
  }
  return { sent, responder }
}

async function feed(audio: FakeAudio, frames: Float32Array[], t0: { ts: number }): Promise<void> {
  for (const f of frames) {
    audio.emit('frame', f, t0.ts)
    t0.ts += 32
    await tick()
  }
}
const n = (f: Float32Array, k: number) => Array.from({ length: k }, () => f)

function makeEngine(cfg: Partial<EngineConfig>, reply: (u: string) => string = () => '네, 알려 드릴게요.', words = WORDS, gate?: Promise<void>) {
  const audio = new FakeAudio()
  const { asr, calls } = fakeAsr(words)
  const { sent, responder } = fakeResponder(reply, 5, gate)
  const vad = { feed: (f: Float32Array) => ({ voiced: f[0] > 0.5, db: 0 }) }
  const eng = new Engine(audio as never, asr, vad, responder, { tailMs: 320, specMs: 96, draftMs: 320, draftGapMs: 0, draftPerMin: 100, prerollMs: 400, opener: false, ...cfg }, audio as never)
  const turns: any[] = []
  const logs: any[] = []
  eng.on('turn', (t) => turns.push(t))
  eng.on('log', (m) => logs.push(m))
  return { eng, audio, sent, calls, turns, logs }
}

test('엔진: 말하는 도중 부분 인식으로 초안을 갱신하고, 글이 바뀌면 이전 초안을 끊는다. 최종이 같으면 초안을 그대로 쓴다', async () => {
  const { gate, open } = hold()
  const { eng, audio, sent, turns, logs } = makeEngine({}, undefined, undefined, gate)
  const t = { ts: 1000 }
  await feed(audio, n(LOUD, 25), t) // 말하는 중 draftMs마다 부분 인식
  await feed(audio, n(QUIET, 14), t) // 쉼 → 마지막 인식(모든 말소리) → 말 끝
  open()
  await until(() => audio.spoken.length > 0, '확정 뒤 읽기')
  const spec = sent.filter((s) => s.speculative)
  assert.ok(spec.length >= 2, `초안 여러 번: ${JSON.stringify(sent.map((s) => s.user))}`)
  // 이전 초안은 끊겼다
  for (const s of spec.slice(0, -1)) assert.equal(s.interrupted, true, s.user)
  // 최종 글(5낱말)과 같은 초안을 그대로 확정: 새 호출 없음
  assert.equal(sent.at(-1)!.user, '오늘 날씨 어때 알려 줘')
  assert.equal(sent.at(-1)!.speculative, true)
  assert.ok(audio.spoken.length >= 1, '확정 뒤 읽기')
  assert.ok(logs.some((m) => m.t === 'draft_cancel' && m.why === 'changed'))
  // 끊긴 초안이 있었으니 다음 메시지는 [정정]
  eng.enabled = false
})

test('엔진: 최종 인식이 초안과 다르면 초안을 버리고 새로 부른다 ([정정] 표시)', async () => {
  // 쉼 뒤에 말이 조금 더 이어진다: 쉼 초안("오늘 날씨")과 최종("오늘 날씨 어때")이 다르다
  const { audio, sent, logs } = makeEngine({ draftMs: 0, specMs: 96, tailMs: 320 })
  const t = { ts: 1000 }
  await feed(audio, n(LOUD, 10), t)
  await feed(audio, n(QUIET, 5), t) // 160ms 쉼 → 초안
  await wait(20)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].speculative, true)
  await feed(audio, n(LOUD, 5), t)
  await feed(audio, n(QUIET, 12), t)
  await wait(30)
  const last = sent.at(-1)!
  assert.equal(last.user, '오늘 날씨 어때')
  // 이미 끝난 초안은 끊을 것이 없고, 버리기만 한다
  assert.ok(logs.some((m) => m.t === 'draft_cancel' && m.text === '오늘 날씨'), JSON.stringify(logs.filter((m) => /draft/.test(m.t))))
  assert.equal(last.correction, true)
})

test('엔진: 비용 상한 — 분당 초안 수를 넘으면 더 부르지 않고(살아 있는 초안 없음) 말 끝에서 한 번만', async () => {
  // 대답은 말이 끝날 때까지 끝나지 않는다: 살아 있는 초안은 엔진이 끊어야만 사라진다
  const { gate, open } = hold()
  const { audio, sent, logs } = makeEngine({ draftPerMin: 1 }, undefined, undefined, gate)
  const t = { ts: 1000 }
  await feed(audio, n(LOUD, 25), t)
  await feed(audio, n(QUIET, 14), t)
  await until(() => sent.some((s) => !s.speculative), '말 끝의 호출')
  const spec = sent.filter((s) => s.speculative)
  assert.equal(spec.length, 1)
  assert.ok(logs.some((m) => m.t === 'draft_limited'))
  // 동시에 살아 있는 초안은 늘 1개 이하
  assert.equal(sent.filter((s) => !s.interrupted).length, 1)
  assert.equal(sent.at(-1)!.speculative, false)
  open()
  await until(() => audio.spoken.length > 0, '대답 읽기')
  assert.equal(sent.length, 2, '초안 하나와 말 끝의 호출 하나뿐이다')
})

test('엔진: 여는 말 — 부탁이면 확정 순간 "네,"를 먼저 읽고, 대답 첫 조각 "네,"는 빼고 읽는다', async () => {
  const { eng, audio, turns } = makeEngine({ opener: true, draftMs: 0, specMs: 0 }, () => '네, 알려 드릴게요.')
  eng.openerFor = openerFor
  const t = { ts: 1000 }
  await feed(audio, n(LOUD, 25), t)
  await feed(audio, n(QUIET, 11), t)
  await wait(30)
  assert.deepEqual(audio.spoken, ['네,', '알려 드릴게요.'])
  // 묻는 말이면 여는 말 없음
  const b = makeEngine({ opener: true, draftMs: 0, specMs: 0 }, () => '네, 맑아요.', ['오늘', '날씨', '어때'])
  b.eng.openerFor = openerFor
  await feed(b.audio, n(LOUD, 15), t)
  await feed(b.audio, n(QUIET, 11), t)
  await wait(30)
  assert.deepEqual(b.audio.spoken, ['네,', '맑아요.'])
  assert.equal(turns.length, 0) // tts_done을 안 보냈으니 아직 끝나지 않음
})

test('엔진: 끼어들기 — 말이 잡히면 바로 소리를 줄이고, bargeInMs가 차면 멈춘다. 짧은 틈은 반만 깎는다', async () => {
  const { eng, audio, logs } = makeEngine({ opener: false, draftMs: 0, bargeInMs: 160, duckMs: 64 }, () => '오늘은 맑고 따뜻해요. 외출하기 좋아요.')
  const t = { ts: 1000 }
  await feed(audio, n(LOUD, 25), t)
  await feed(audio, n(QUIET, 14), t)
  await wait(30)
  assert.ok(audio.spoken.length >= 1)
  // 재생 중: 말, 틈, 말… (예전 방식은 틈마다 0으로 돌아가 잡지 못했다)
  await feed(audio, [LOUD, LOUD], t)
  assert.deepEqual(audio.ducks, [true], '2프레임(64ms)에 소리 줄임')
  assert.equal(audio.stops, 0)
  await feed(audio, [QUIET, LOUD, LOUD, QUIET, LOUD, LOUD], t)
  assert.equal(audio.stops, 1, JSON.stringify(logs.filter((m) => /barge|duck/.test(m.t))))
  await wait(10)
  assert.deepEqual(audio.ducks, [true, false], '멈춘 뒤 볼륨 되돌림')
  eng.enabled = false
})

test('엔진: 재생 중 잠깐 잡힌 소리면 줄인 소리를 되돌린다 (멈추지 않음)', async () => {
  const { audio } = makeEngine({ opener: false, draftMs: 0 }, () => '오늘은 맑고 따뜻해요.')
  const t = { ts: 1000 }
  await feed(audio, n(LOUD, 25), t)
  await feed(audio, n(QUIET, 14), t)
  await wait(30)
  await feed(audio, [LOUD, LOUD], t)
  await feed(audio, n(QUIET, 15), t)
  assert.equal(audio.stops, 0)
  assert.deepEqual(audio.ducks, [true, false])
})

test('엔진: 적응형 꼬리 — 끝맺지 않은 말은 긴 꼬리까지 기다리고, 끝맺은 말은 짧은 꼬리에서 끝낸다', async () => {
  // "오늘 날씨 어때 알려" (끝맺음 아님) → 짧은 꼬리(320)로는 끝나지 않는다
  const a = makeEngine({ draftMs: 0, specMs: 96, tailMs: 320, longTailMs: 640 }, () => '네.', ['오늘', '날씨', '어때', '알려는데'])
  a.eng.turnComplete = isTurnComplete
  const t = { ts: 1000 }
  await feed(a.audio, n(LOUD, 20), t)
  await feed(a.audio, n(QUIET, 14), t) // 448ms 침묵
  await wait(20)
  assert.equal(a.audio.spoken.length, 0, '아직 말 끝이 아니다')
  await feed(a.audio, n(QUIET, 8), t) // 704ms
  await wait(30)
  assert.ok(a.audio.spoken.length >= 1, '긴 꼬리에서 끝')
  // 끝맺은 말("…알려 줘") → 짧은 꼬리
  const b = makeEngine({ draftMs: 0, specMs: 96, tailMs: 320, longTailMs: 640 }, () => '네.')
  b.eng.turnComplete = isTurnComplete
  await feed(b.audio, n(LOUD, 25), t)
  await feed(b.audio, n(QUIET, 12), t) // 384ms
  await wait(30)
  assert.ok(b.audio.spoken.length >= 1, '짧은 꼬리에서 끝')
})

test('엔진: 말하는 중 초안은 끝맺은 말로 보일 때만 모델을 부른다 (비용)', async () => {
  const { eng, audio, sent } = makeEngine({ draftMs: 160 }, () => '네.', ['오늘', '날씨는', '어떤데', '알려', '줘'])
  eng.turnComplete = isTurnComplete
  const t = { ts: 1000 }
  await feed(audio, n(LOUD, 25), t)
  await feed(audio, n(QUIET, 14), t)
  await wait(30)
  // "오늘", "오늘 날씨는", "… 어떤데"(끝맺음 아님) 같은 말하는 중 글로는 부르지 않는다
  for (const s of sent.filter((x) => x.speculative)) assert.ok(isTurnComplete(s.user) || s.user === '오늘 날씨는 어떤데 알려 줘', s.user)
  assert.ok(sent.length <= 2, JSON.stringify(sent.map((s) => s.user)))
  assert.equal(sent.at(-1)!.user, '오늘 날씨는 어떤데 알려 줘')
})

test('초안 비교: 공백·문장부호·대소문자는 무시하고 낱말이 다르면 다르다', () => {
  assert.equal(draftNorm('오늘 날씨 어때?'), draftNorm('오늘 날씨, 어때'))
  assert.equal(draftNorm('Zoom 말고'), draftNorm('zoom말고.'))
  assert.notEqual(draftNorm('불 켜 줘'), draftNorm('불 꺼 줘'))
})
