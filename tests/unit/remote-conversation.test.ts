import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { RemoteServer, type RemoteServerOptions } from '../../src/main/remote/server'
import { LockGate, type PhoneLock } from '../../src/main/remote/lock'
import { ConversationHub, MAX_MIC_BYTES, audioMessage, redactVoiceLog, type ConvClient } from '../../src/main/remote/conversation'
import { CONVERSATION_CSS, CONVERSATION_JS, CONVERSATION_WORKLET_JS } from '../../src/main/remote/conversation-client'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { PhoneAudio, readWav } from '../../src/main/voice/conversation/phone-audio'
import { ConversationService } from '../../src/main/voice/conversation/service'
import { pickSession } from '../../src/main/voice/conversation/ide-ports'
import { wavBytes } from '../../src/main/voice/conversation/native'
import { pcmWav } from '../../src/main/voice/conversation/wav'
import { fakeTts } from './helpers/fake-synth'
import type { ConvState } from '../../src/shared/types'
import { freePort, openServer } from './helpers/port'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, ms = 8000): Promise<void> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${cond.toString()}`)
    await wait(10)
  }
}
const mic = (value: number, n = 512) => {
  const b = Buffer.alloc(4 + n * 2)
  b.write('RM', 0, 'ascii')
  for (let i = 0; i < n; i++) b.writeInt16LE(value, 4 + i * 2)
  return b
}

// ── 허브 (가짜 대화 서비스) ──

type Msg = Record<string, unknown>
interface Fake extends ConvClient {
  got: (Buffer | string)[]
  msgs(k?: string): Msg[]
}
function client(): Fake {
  const c: Fake = {
    got: [],
    send: (d) => void c.got.push(d),
    buffered: () => 0,
    msgs: (k) => c.got.filter((x): x is string => typeof x === 'string').map((x) => JSON.parse(x).a[0] as Msg).filter((m) => !k || m.k === k)
  }
  return c
}

function rig(over: { state?: Partial<ConvState>; ready?: boolean; startFails?: string } = {}) {
  let now = 1_000_000
  let st: ConvState = { phase: 'off', handsFree: false, targetChatId: null, running: 0, ...over.state }
  const calls: string[] = []
  const logs: Msg[] = []
  let started: { target: string | null; audio: PhoneAudio; engine: Record<string, unknown> } | null = null
  const push = (p: Partial<ConvState>) => {
    st = { ...st, ...p }
    hub.onEvent({ type: 'state', state: st })
  }
  const service = {
    state: () => st,
    settled: async () => {},
    silence: () => (calls.push('silence'), true),
    setPhoneBarge: (on: boolean) => (calls.push(`barge:${on}`), on),
    setHandsFree: (on: boolean) => (calls.push(`hands-free:${on}`), push({ handsFree: on }), st),
    start: async (o: { target: string | null; audio: unknown; engine: unknown }) => {
      calls.push('start')
      started = o as never
      push({ phase: 'starting' })
      if (over.startFails) {
        push({ phase: 'off', ended: { reason: 'error', at: 0, message: over.startFails, continuing: 0 } })
        return { ok: false as const, message: over.startFails }
      }
      push({ phase: 'listening' })
      return { ok: true as const }
    },
    stop: (reason = 'user', message?: string) => {
      calls.push(`stop:${message ?? ''}`)
      if (st.phase !== 'off') push({ phase: 'off', ended: { reason: reason as 'user', at: 0, continuing: 0 } })
    }
  }
  const hub: ConversationHub = new ConversationHub({ service, ready: () => over.ready ?? true, chat: (id) => (id === 'c1' || id === 'c2' ? { title: `채팅 ${id}` } : null), log: (m) => void logs.push(m), now: () => now, tickMs: 5 })
  return { hub, calls, logs, push, state: () => st, started: () => started!, advance: (ms: number) => (now += ms) }
}

test('폰 대화 시작·끝: 연 채팅으로 넘기고, 말로 끼어들기는 끄고, 끝나면 서비스를 끈다', async () => {
  const r = rig()
  const c = client()
  assert.deepEqual(r.hub.handle(c, 'conv.start', ['c1', false]), { ok: true, title: '채팅 c1' })
  await until(() => r.calls.includes('start'))
  assert.equal(r.started().target, 'c1')
  assert.equal(r.started().engine.bargeIn, false)
  assert.equal(c.msgs('state').at(-1)?.phase, 'listening')
  assert.deepEqual(r.hub.handle(c, 'conv.hush', []), { ok: true })
  r.hub.handle(c, 'conv.stop', ['user'])
  assert.equal(r.state().phase, 'off')
  assert.equal(r.hub.active, false)
  assert.equal(c.msgs('end').length, 1)
  assert.equal(c.msgs('end')[0].reason, 'user')
})

test('말로 끊기: 수화기 전환이 확인된 동안만 켜고, 스피커·전환 실패·바꾸기 시작이면 끈다', async () => {
  const r = rig()
  const c = client()
  r.hub.handle(c, 'conv.start', ['c1', false])
  await until(() => r.calls.includes('start'))
  const barge = () => r.calls.filter((x) => x.startsWith('barge:'))
  r.hub.handle(c, 'conv.out', ['list', { outputs: 2, speaker: 1, receiver: 0, bluetooth: 1, other: 0 }])
  r.hub.handle(c, 'conv.out', ['switch', 'speaker', true, 'ok'])
  assert.deepEqual(barge(), [], '이어폰이 보이는 것만으로는 켜지 않는다')
  r.hub.handle(c, 'conv.out', ['switch', 'receiver', true, 'ok'])
  r.hub.handle(c, 'conv.near', [false])
  r.hub.handle(c, 'conv.out', ['switch', 'speaker', true, 'ok'])
  r.hub.handle(c, 'conv.out', ['switch', 'receiver', true, 'ok'])
  r.hub.handle(c, 'conv.out', ['switch', 'receiver', false, 'gone'])
  assert.deepEqual(barge(), ['barge:true', 'barge:false', 'barge:true', 'barge:false'])
  assert.throws(() => r.hub.handle(c, 'conv.near', [true]), /bad argument/, '켜는 것은 전환 확인으로만')
  r.hub.drop(c)
})

test('없는 채팅·잘못된 인자·너무 잦은 시작은 거부한다', () => {
  const r = rig()
  const c = client()
  for (const bad of [[], ['없음'], [5], ['c1', false, 1]]) assert.throws(() => r.hub.handle(c, 'conv.start', bad), /채팅을 찾을 수 없어요/)
  for (let i = 0; i < 10; i++) r.hub.handle(c, 'conv.start', ['c1', true])
  assert.throws(() => r.hub.handle(c, 'conv.start', ['c1', true]), /너무 자주/)
  assert.throws(() => r.hub.handle(c, 'conv.exec', []), /unknown/)
  r.hub.drop(c)
})

test('한 곳만: 맥에서 대화 중이면 묻고, 넘겨받으면 맥 대화를 끄고 시작한다', async () => {
  const r = rig({ state: { phase: 'listening' } })
  const c = client()
  assert.deepEqual(r.hub.handle(c, 'conv.start', ['c1', false]), { ok: false, code: 'busy', where: 'mac' })
  assert.equal(r.calls.length, 0, '물어보는 동안 맥 대화는 그대로다')
  assert.deepEqual(r.hub.handle(c, 'conv.start', ['c1', true]), { ok: true, title: '채팅 c1' })
  await until(() => r.calls.includes('start'))
  assert.deepEqual(r.calls.slice(0, 2), ['stop:폰에서 넘겨받았어요', 'start'])
  // 다른 폰도 같은 규칙
  const d = client()
  assert.deepEqual(r.hub.handle(d, 'conv.start', ['c2', false]), { ok: false, code: 'busy', where: 'phone' })
  assert.deepEqual(r.hub.handle(d, 'conv.hush', []), { ok: false, code: 'not-active' })
  r.hub.handle(d, 'conv.start', ['c2', true])
  assert.equal(c.msgs('end')[0].reason, 'taken')
  await until(() => r.started().target === 'c2')
  // 맥에서 끄면 폰에 알린다
  r.push({ phase: 'off', ended: { reason: 'user', at: 0, continuing: 0 } })
  assert.equal(d.msgs('end')[0].reason, 'mac')
  assert.equal(r.hub.active, false)
})

test('연결 끊김·응답 없음·마이크 소리 없음·오래 말 없음이면 끝낸다', async () => {
  const r = rig()
  const c = client()
  const begin = async () => {
    const n = r.calls.filter((x) => x === 'start').length
    r.hub.handle(c, 'conv.start', ['c1', false])
    await until(() => r.calls.filter((x) => x === 'start').length > n && r.state().phase === 'listening')
  }
  const last = () => c.msgs('end').at(-1)?.reason
  await begin()
  r.hub.drop(client()) // 다른 연결이 끊긴 것은 상관없다
  assert.equal(r.hub.active, true)
  r.hub.drop(c)
  assert.equal(last(), 'lost')
  assert.equal(r.state().phase, 'off')

  await begin()
  r.advance(11_000)
  await until(() => !r.hub.active)
  assert.equal(last(), 'lost')

  await begin()
  r.hub.audio(c, mic(0))
  r.advance(9_000)
  r.hub.handle(c, 'conv.pong', [0]) // 응답은 오지만 마이크 소리가 끊겼다
  r.advance(2_000)
  await until(() => !r.hub.active)
  assert.match(String(c.msgs('end').at(-1)?.text), /마이크 소리/)

  await begin()
  r.advance(5 * 60_000 + 1000)
  r.hub.audio(c, mic(0))
  await until(() => !r.hub.active)
  assert.equal(last(), 'idle')
})

test('시작 실패는 이유를 폰에 알리고 다시 시작할 수 있다', async () => {
  const r = rig({ startFails: '인식기 없음' })
  const c = client()
  r.hub.handle(c, 'conv.start', ['c1', false])
  await until(() => c.msgs('end').length > 0)
  assert.deepEqual([c.msgs('end')[0].reason, c.msgs('end')[0].text], ['error', '인식기 없음'])
  assert.equal(r.hub.active, false)
})

test('맥에서 음성 대화를 꺼 두면 폰에서도 시작할 수 없고 다른 것은 바뀌지 않는다', async () => {
  const r = rig({ ready: false })
  const c = client()
  assert.deepEqual(r.hub.handle(c, 'conv.info', []), { ready: false })
  assert.deepEqual(r.hub.handle(c, 'conv.start', ['c1', true]), { ok: false, code: 'off' })
  await wait(20)
  assert.deepEqual(r.calls, [])
  assert.equal(r.hub.active, false)
  assert.deepEqual(rig().hub.handle(c, 'conv.info', []), { ready: true })
})

test('핸즈프리: 늘 꺼진 채 시작, 켤 때 확인 필요, 끝나면 꺼지고 맥에서 정한 상태는 지킨다', async () => {
  const r = rig()
  const c = client()
  assert.deepEqual(r.hub.handle(c, 'conv.handsFree', [true, true]), { ok: false, code: 'not-active' }, '대화가 없으면 켤 수 없다')
  r.hub.handle(c, 'conv.start', ['c1', false])
  await until(() => r.calls.includes('start'))
  assert.deepEqual(r.hub.handle(c, 'conv.handsFree', [true]), { ok: false, code: 'confirm' })
  assert.equal(r.state().handsFree, false)
  assert.deepEqual(r.hub.handle(client(), 'conv.handsFree', [true, true]), { ok: false, code: 'not-active' }, '다른 연결은 못 켠다')
  assert.throws(() => r.hub.handle(c, 'conv.handsFree', ['on', true]), /bad argument/)
  assert.deepEqual(r.hub.handle(c, 'conv.handsFree', [true, true]), { ok: true, handsFree: true })
  assert.equal(c.msgs('state').at(-1)?.handsFree, true)
  assert.deepEqual(r.hub.handle(c, 'conv.handsFree', [false]), { ok: true, handsFree: false })
  r.hub.handle(c, 'conv.handsFree', [true, true])
  r.hub.drop(c)
  assert.equal(r.state().handsFree, false, '끊겨도 꺼진다')

  // 말로 켜 달라고 하면 바로 켜지 않고 폰 화면에 확인을 띄운다
  r.hub.handle(c, 'conv.start', ['c1', false])
  await until(() => r.calls.filter((x) => x === 'start').length === 2)
  r.hub.onEvent({ type: 'hands-free-ask' })
  assert.equal(c.msgs('ask-hands-free').length, 1)
  assert.equal(r.state().handsFree, false)
  r.hub.drop(c)

  // 맥에서 켜 둔 상태: 폰 대화는 꺼진 채로 시작하고, 끝나면 맥 상태로 되돌린다
  const m = rig({ state: { handsFree: true } })
  m.hub.handle(c, 'conv.start', ['c1', false])
  assert.equal(m.state().handsFree, false)
  m.hub.handle(c, 'conv.stop', [])
  assert.equal(m.state().handsFree, true)
  // 대화 도중 맥에서 끄면 끝난 뒤에도 꺼진 채다
  m.hub.handle(c, 'conv.start', ['c1', false])
  m.hub.macHandsFree(false)
  m.hub.handle(c, 'conv.stop', [])
  assert.equal(m.state().handsFree, false)
})

test('마이크 조각: 이 대화의 연결만, 큰 조각·넘치는 양은 끝낸다', async () => {
  const r = rig()
  const c = client()
  r.hub.handle(c, 'conv.start', ['c1', false])
  await until(() => r.calls.includes('start'))
  let frames = 0
  r.started().audio.on('frame', () => frames++)
  r.hub.audio(client(), mic(1))
  r.hub.audio(c, Buffer.from('XX00'))
  assert.equal(frames, 0)
  r.hub.audio(c, mic(1))
  assert.equal(frames, 1)
  r.hub.audio(c, mic(1, MAX_MIC_BYTES / 2 + 1))
  assert.equal(c.msgs('end').at(-1)?.reason, 'error')

  r.hub.handle(c, 'conv.start', ['c1', false])
  for (let i = 0; i < 400 && r.hub.active; i++) r.hub.audio(c, mic(1)) // 시간이 흐르지 않는데 12.8초치
  assert.equal(r.hub.active, false)
})

test('구간별 지연 기록: 숫자만 남고 말 내용은 없다', async () => {
  const r = rig()
  const c = client()
  r.hub.handle(c, 'conv.start', ['c1', false])
  await until(() => r.calls.includes('start'))
  r.hub.onTurn({ t: 'turn', id: 3, how: 'done', user: '비밀 이야기', spoken: ['네, 알겠어요.'], times: { speechEnd: 1000, voicedMs: 900, confirmed: 1400, firstSay: 1300, ttsStart: 1900 } })
  const l = r.logs.find((x) => x.t === 'phone_turn')!
  assert.deepEqual([l.asr_done, l.first_reply, l.phone_sound, l.chars, l.saidChars], [400, 400, 900, 6, 8])
  assert.ok(!JSON.stringify(r.logs).includes('비밀'))
  r.hub.drop(c)
})

test('폰 대화 로그 가리기: 말·답·넘긴 글은 글자 수로', () => {
  const out = redactVoiceLog({ t: 'route', id: 1, asr: '통장 번호', plan: 'session', say: '네', nested: { user: '통장' }, spoken: ['통장'], reason: '통장', ms: 5 })
  assert.ok(!JSON.stringify(out).includes('통장'))
  assert.deepEqual([out.t, out.plan, out.asrChars, out.ms], ['route', 'session', 5, 5])
})

// ── PhoneAudio ──

test('폰 소리: 프레임 자르기·시각, 재생 중과 직후 입력은 무음, 순서대로 보내고 멈추면 버린다', async () => {
  const now = 50_000
  const sent: string[] = []
  const evs: string[] = []
  const a = new PhoneAudio({ audio: (id) => sent.push(id), stop: () => sent.push('stop') }, { now: () => now, oneWayMs: () => 20 })
  const got: { v: number; ts: number }[] = []
  a.on('frame', (f: Float32Array, ts: number) => got.push({ v: f[0], ts }))
  for (const e of ['tts_start', 'tts_done', 'tts_stopped']) a.on(e, (m: { id?: string }) => evs.push(`${e}:${m.id ?? ''}`))
  const pcm = (n: number) => mic(16384, n).subarray(4)
  a.push(pcm(300))
  assert.equal(got.length, 0)
  a.push(pcm(724)) // 모두 1024샘플 = 2프레임
  assert.deepEqual(got.map((g) => g.v), [0.5, 0.5])
  assert.equal(got[1].ts - got[0].ts, 32)
  assert.ok(got[1].ts + 32 <= now - 20)

  const wavs = mkdtempSync(join(tmpdir(), 'phone-wav-'))
  const wav = (n: string, len: number) => (writeFileSync(join(wavs, n), pcmWav(new Float32Array(len).fill(0.1), 16000)), join(wavs, n))
  a.play('1-0', wav('a.wav', 160_000))
  a.play('1-1', wav('b.wav', 1600))
  await until(() => sent.length === 2)
  assert.deepEqual(sent, ['1-0', '1-1'])
  a.onStart('1-0', 0)
  got.length = 0
  a.push(pcm(512))
  assert.equal(got[0].v, 0, '재생 중에는 되돌아온 소리로 본다')
  a.onDone('1-0')
  a.push(pcm(512))
  assert.equal(got[1].v, 0, '끝난 직후 꼬리도 무음')
  a.push(pcm(512 * 10))
  assert.equal(got.at(-1)!.v, 0.5, '꼬리가 지나면 다시 듣는다')

  a.onStart('1-1', 0)
  a.stopSpeaking()
  a.onDone('1-1') // 멈춘 조각의 늦은 알림은 무시
  assert.deepEqual(evs, ['tts_start:1-0', 'tts_done:1-0', 'tts_start:1-1', 'tts_stopped:'])
  a.stop()
  a.push(pcm(512))
  assert.notEqual(got.at(-1)!.ts, undefined)
})

test('WAV 읽기와 폰으로 보내는 소리 형식', () => {
  const w = readWav(wavBytes(new Float32Array([0, 0.5, -0.5]), 24000))
  assert.deepEqual([w.rate, w.data.length], [24000, 6])
  assert.throws(() => readWav(Buffer.from('nope')), /WAV/)
  const m = audioMessage('12-3', w)
  assert.deepEqual([m.toString('ascii', 0, 2), m[2], m.readUInt32BE(4), m.toString('ascii', 8, 12), m.length], ['RA', 4, 24000, '12-3', 18])
  assert.equal((audioMessage('1-0', w).length - 6) % 2, 0)
})

test('세션 고르기(폰): 연 채팅 그대로만, 닫혔으면 다른 세션으로 대신하지 않는다', () => {
  const list = [{ id: 'o', title: '오케', role: 'orchestrator' }, { id: 'w', title: '작업자', parentId: 'o' }]
  assert.equal(pickSession(list, 'w', true)?.id, 'w')
  assert.equal(pickSession(list, 'x', true), null)
  assert.equal(pickSession(list, 'x')?.id, 'o')
})

// ── 폰 화면 코드 ──

test('폰 화면: 파일이 서버에 실려 있고 규칙(백틱·인라인 style 없음)을 지키며 문법이 맞다', () => {
  for (const s of [CONVERSATION_JS, CONVERSATION_WORKLET_JS, CONVERSATION_CSS]) assert.ok(!s.includes('`') && !s.includes('${'))
  assert.doesNotThrow(() => new vm.Script(CONVERSATION_JS))
  assert.ok(ASSETS['/conversation.js'] && ASSETS['/conversation-worklet.js'])
  assert.ok(String(ASSETS['/index.html'].body).includes('/conversation.js'))
  assert.ok(String(ASSETS['/index.html'].body).includes('id="i-voice-wave"'))
})

test('조각기: 48·44.1kHz를 16kHz로 줄인다 (길이·크기 유지, 높은 소리는 걸러진다)', () => {
  const ctx = vm.createContext({ Float32Array, Math })
  vm.runInContext(CONVERSATION_WORKLET_JS, ctx)
  const run = (rate: number, hz: number) => {
    const out: number[] = []
    const rs = (ctx as { makeResampler: (a: number, b: number, e: (v: number) => void) => (f: Float32Array) => void }).makeResampler(rate, 16000, (v) => out.push(v))
    for (let i = 0; i < rate; i += 128) rs(Float32Array.from({ length: 128 }, (_, k) => Math.sin((2 * Math.PI * hz * (i + k)) / rate)))
    return { n: out.length, rms: Math.sqrt(out.slice(200, -200).reduce((a, v) => a + v * v, 0) / (out.length - 400)) }
  }
  for (const rate of [48000, 44100, 16000]) {
    const a = run(rate, 440)
    assert.ok(Math.abs(a.n - 16000) < 60, `${rate}: ${a.n}`)
    assert.ok(Math.abs(a.rms - 0.707) < 0.02, `${rate}: ${a.rms}`)
  }
  assert.ok(run(48000, 12000).rms < 0.02, '8kHz 위는 접혀 들어오지 않는다')
})

// ── 서버: 인증과 실제 대화 엔진 전체 경로 ──

const TOKEN = 'cd'.repeat(32)
function serve(conv: RemoteServer['o']['conv'], extra: Partial<RemoteServerOptions> = {}) {
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call: async () => { throw new Error('unknown method') }, conv, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true, ...extra })
  return { srv, port }
}
const connect = (port: number, headers: Record<string, string>) =>
  new Promise<WebSocket | number>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers })
    ws.on('open', () => resolve(ws))
    ws.on('unexpected-response', (_q, res) => (resolve(res.statusCode ?? 0), ws.terminate()))
    ws.on('error', () => {})
  })

test('서버: 토큰 없음·틀린 토큰·다른 출처는 붙지 못하고, 기능이 없으면 conv.*를 받지 않는다', async () => {
  const seen: string[] = []
  const a = serve({ handle: (_c, m) => (seen.push(m), null), audio: () => void seen.push('audio'), drop: () => {} })
  await openServer(a.srv)
  try {
    assert.equal(await connect(a.port, {}), 403)
    assert.equal(await connect(a.port, { Authorization: 'Bearer nope' }), 401)
    assert.equal(await connect(a.port, { Authorization: `Bearer ${TOKEN}`, Origin: 'https://evil.example' }), 403)
    assert.equal(seen.length, 0)
  } finally {
    await a.srv.stop()
  }
  const b = serve(undefined)
  await openServer(b.srv)
  try {
    const ws = (await connect(b.port, { Authorization: `Bearer ${TOKEN}` })) as WebSocket
    const reply = new Promise<string>((r) => ws.once('message', (d) => r(d.toString())))
    ws.send(mic(1)) // 바이너리는 조용히 버린다
    ws.send(JSON.stringify({ id: 1, m: 'conv.start', a: ['c1'] }))
    assert.match(await reply, /unknown method/)
    ws.close()
  } finally {
    await b.srv.stop()
  }
})

test('서버: 이 맥에서 연 화면과 잠긴 폰은 음성 대화를 시작하거나 소리를 보낼 수 없다', async () => {
  const closed = { enabled: () => true, blocked: () => true, leave: () => {}, use: () => {}, state: () => ({}) } as unknown as PhoneLock
  const cases: [string, Partial<RemoteServerOptions>, RegExp][] = [
    ['same-mac', { selfPeer: async () => 'self' }, /same-mac/],
    ['locked', { lock: { store: closed, gate: new LockGate({ chatList: () => [] }) } }, /locked/]
  ]
  for (const [name, extra, want] of cases) {
    const seen: string[] = []
    const { srv, port } = serve({ handle: (_c, m) => (seen.push(m), null), audio: () => void seen.push('audio'), drop: () => {} }, extra)
    await openServer(srv)
    try {
      const ws = (await connect(port, { Authorization: `Bearer ${TOKEN}` })) as WebSocket
      const reply = new Promise<string>((r) => ws.on('message', (d) => JSON.parse(d.toString()).id === 1 && r(d.toString())))
      if (name === 'locked') ws.send(mic(1))
      ws.send(JSON.stringify({ id: 1, m: 'conv.start', a: ['c1', true] }))
      assert.match(await reply, want, name)
      assert.deepEqual(seen, [], name)
      ws.close()
    } finally {
      await srv.stop()
    }
  }
})

/** 가짜 claude: 앞단은 늘 짧은 대화로 답한다 */
const FAKE_CLAUDE = `
const rl = require('node:readline').createInterface({ input: process.stdin })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
rl.on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type !== 'user') return
  const reply = m.message.content.includes('연결 확인') ? '네' : m.message.content.includes('정리') ? 'R: task\\nS: 네, 세션에 물어볼게요.\\nU: 정리' : 'R: chat\\nS: 반가워요, 잘 들려요.\\nU: 인사'
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: reply } } })
  out({ type: 'result', result: reply, is_error: false })
})
`

test('전체 경로: 폰 조각 → 말 끝 → 답 소리가 폰으로만 오고, 누르면 멈추되 넘긴 일은 가고, 끊기면 꺼진다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'phone-conv-'))
  const claude = join(dir, 'claude')
  writeFileSync(claude, `#!${process.execPath}\n${FAKE_CLAUDE}`)
  chmodSync(claude, 0o755)
  const logs: Msg[] = []
  const asr: string[] = []
  const sent: { id: string }[] = []
  let hub: ConversationHub
  const svc = new ConversationService({
    emit: (ev) => hub.onEvent(ev),
    paths: { helperDir: dir, vadModel: '' }, // rvaudio가 없는 폴더: 맥 소리 헬퍼를 띄우면 시작부터 실패한다
    claudeBin: claude,
    claudeEnv: () => ({ PATH: process.env.PATH ?? '' }),
    models: () => ({ front: 'f' }),
    handsFree: null,
    session: { resolve: (t) => ({ id: String(t), title: '' }), send: (id) => (sent.push({ id }), () => {}), interrupt: () => {} },
    tts: fakeTts(),
    log: (m) => logs.push(m),
    makeRecognizer: () => ({ start: async () => {}, transcribe: async () => asr[0] ?? '', stop: () => {} }),
    makeDetector: () => ({ feed: (f: Float32Array) => ({ voiced: f[0] > 0.5, db: 0 }) })
  })
  hub = new ConversationHub({ service: svc, ready: () => true, chat: (id) => (id === 'c1' ? { title: '채팅' } : null), log: (m) => logs.push(m) })
  svc.on('turn', (r) => hub.onTurn(r))
  assert.ok(!existsSync(join(dir, 'rvaudio')))
  const { srv, port } = serve(hub)
  await openServer(srv)
  let t: ReturnType<typeof setInterval> | undefined
  let ws: WebSocket | undefined
  try {
    const sock = (ws = (await connect(port, { Authorization: `Bearer ${TOKEN}` })) as WebSocket)
    const msgs: Msg[] = []
    const audio: string[] = []
    let id = 0
    let auto = true
    const rpc = (m: string, a: unknown[]) => sock.send(JSON.stringify({ id: ++id, m, a }))
    sock.on('message', (d: Buffer, bin: boolean) => {
      if (bin) {
        const aid = d.toString('ascii', 8, 8 + d[2])
        audio.push(aid)
        rpc('conv.play', ['start', aid, 0])
        if (auto) setTimeout(() => rpc('conv.play', ['done', aid]), 20)
        return
      }
      const j = JSON.parse(d.toString())
      if (j.e === 'conv') msgs.push(j.a[0])
    })
    let loud = 0
    t = setInterval(() => sock.readyState === 1 && sock.send(mic(loud-- > 0 ? 30000 : 0)), 32)
    const phase = () => msgs.filter((m) => m.k === 'state').at(-1)?.phase
    rpc('conv.start', ['c1', false])
    await until(() => phase() === 'listening')
    assert.equal(svc.state().source, 'phone')

    asr[0] = '안녕'
    loud = 15
    await until(() => logs.some((l) => l.t === 'phone_turn'))
    assert.ok(audio.length > 0)
    assert.equal(msgs.find((m) => m.k === 'user')?.text, '안녕')
    assert.ok(Number(logs.find((l) => l.t === 'phone_turn')!.phone_sound) > 0)
    await until(() => phase() === 'listening')

    // 말하는 중 누르기: 소리는 멈추고 세션 넘기기는 진행된다
    auto = false
    await new Promise((r) => setTimeout(r, 600)) // 재생 직후 300ms 입력은 무음으로 본다
    asr[0] = '이거 정리해 줘'
    loud = 15
    await until(() => phase() === 'speaking')
    rpc('conv.hush', [])
    await until(() => msgs.some((m) => m.k === 'stop') && sent.length === 1)
    assert.equal(sent[0].id, 'c1')

    sock.terminate()
    await until(() => svc.state().phase === 'off')
    assert.equal(logs.filter((l) => l.t === 'phone_end').at(-1)?.reason, 'lost')
  } finally {
    clearInterval(t)
    ws?.terminate()
    svc.stop()
    await srv.stop()
  }
})
