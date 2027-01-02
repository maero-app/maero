// 음성 대화의 넘길 세션: 꺼져 있을 때 따라가기, 켜져 있을 때 묻기, 고정, 화면 표시와 실제로 가는 곳이 같은지
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConversationService, type SessionPort } from '../../src/main/voice/conversation/service'
import { pickSession } from '../../src/main/voice/conversation/ide-ports'
import type { AudioPort } from '../../src/main/voice/conversation/native'
import { loadState, parseVoicePin, saveState } from '../../src/main/state'
import { currentPane, paneFocusProps, touchPane } from '../../src/renderer/src/lib/paneFocus'
import { fakeTts } from './helpers/fake-synth'
import type { ConvEvent, ConvChat } from '../../src/shared/types'

const FAKE_CLAUDE = `
const rl = require('node:readline').createInterface({ input: process.stdin })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
rl.on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type !== 'user') return
  const reply = m.message.content.includes('연결 확인') ? '네' : 'R: task\\nS: 네, 세션에 물어볼게요.\\nU: 정리'
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: reply } } })
  out({ type: 'result', result: reply, is_error: false })
})
`

class FakeAudio extends EventEmitter {
  talk = 0
  timer: ReturnType<typeof setInterval> | undefined
  async start() {
    this.timer = setInterval(() => this.emit('frame', new Float32Array(512).fill(this.talk-- > 0 ? 0.9 : 0), Date.now()), 32)
  }
  stop() {
    clearInterval(this.timer)
  }
  skip(id: string) {
    setTimeout(() => this.emit('tts_done', { id, ts: Date.now() }), 1)
  }
  play(id: string) {
    setTimeout(() => this.emit('tts_start', { id, ts: Date.now(), lat: 0 }), 2)
    setTimeout(() => this.emit('tts_done', { id, ts: Date.now() }), 10)
  }
  stopSpeaking() {
    setImmediate(() => this.emit('tts_stopped', { ts: Date.now() }))
  }
  setVolume() {}
}

type Chat = { id: string; title: string; parentId?: string; role: string }

function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'voice-target-'))
  const claude = join(dir, 'claude')
  writeFileSync(claude, `#!${process.execPath}\n${FAKE_CLAUDE}`)
  chmodSync(claude, 0o755)
  const chats: Chat[] = [
    { id: 'main', title: '메인', role: 'orchestrator' },
    { id: 'w', title: '작업자', parentId: 'main', role: 'worker' },
    { id: 'chat', title: '채팅', role: 'chat' },
    { id: 'maero', title: '마에로 프로젝트', role: 'orchestrator' }
  ]
  const events: ConvEvent[] = []
  const sent: { id: string; cb: Parameters<SessionPort['send']>[2] }[] = []
  const saved: (string | null)[] = []
  let audio = new FakeAudio()
  let asr = ''
  const svc = new ConversationService({
    emit: (ev) => events.push(ev),
    paths: { helperDir: dir, vadModel: '' },
    claudeBin: claude,
    claudeEnv: () => ({ PATH: process.env.PATH ?? '' }),
    models: () => ({ front: 'f' }),
    handsFree: null,
    session: { resolve: (t, exact) => pickSession(chats, t, exact), send: (id, _text, cb) => (sent.push({ id, cb }), () => {}), interrupt: () => {} },
    tts: fakeTts({ text: true }),
    savePin: (p: ConvChat | null) => saved.push(p?.id ?? null),
    log: () => {},
    makeRecognizer: () => ({ start: async () => {}, transcribe: async () => asr, stop: () => {} }),
    makeDetector: () => ({ feed: (f: Float32Array) => ({ voiced: f[0] > 0.5, db: 0 }) })
  })
  const start = async (target: string | null, source: 'mac' | 'phone' = 'mac') => {
    audio = new FakeAudio()
    assert.deepEqual(await svc.start({ mic: false, target, source, audio: audio as unknown as AudioPort, engine: { tailMs: 200, specMs: 100, draftMs: 0, opener: false } }), { ok: true })
  }
  const say = (text: string) => {
    asr = text
    audio.talk = 15
  }
  const close = (id: string) => {
    chats.splice(chats.findIndex((c) => c.id === id), 1)
    svc.sessionsChanged()
  }
  const states = () => events.filter((e): e is Extract<ConvEvent, { type: 'state' }> => e.type === 'state')
  const results = () => events.filter((e): e is Extract<ConvEvent, { type: 'result' }> => e.type === 'result')
  return { svc, chats, events, sent, saved, start, say, close, states, results, shown: () => states().at(-1)?.state.targetChatId, ask: () => states().at(-1)?.state.switchAsk }
}

async function until(cond: () => boolean, ms = 8000) {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${cond}`)
    await new Promise((r) => setTimeout(r, 15))
  }
}

test('꺼져 있을 때: 보고 있는 대화를 바로 따라간다', () => {
  const t = rig()
  t.svc.setView('main')
  assert.equal(t.svc.state().targetChatId, 'main')
  t.svc.setView('chat')
  assert.equal(t.svc.state().targetChatId, 'chat')
  assert.equal(t.svc.state().switchAsk, undefined)
})

test('켜져 있을 때 다른 대화를 보면 묻기만 하고, 답하지 않으면 말은 원래 대화로 간다. 넘기면 새 일부터 바뀐다', async () => {
  const t = rig()
  try {
    t.svc.setView('maero')
    await t.start('maero')
    assert.equal(t.ask(), undefined)
    const n = t.states().length
    t.svc.setView('main')
    assert.equal(t.states().length, n + 1)
    assert.equal(t.shown(), 'maero')
    assert.deepEqual(t.ask(), { id: 'main', title: '메인' })
    t.svc.setView('main') // 같은 값이면 다시 알리지 않는다
    assert.equal(t.states().length, n + 1)
    t.say('문서 정리해 줘')
    await until(() => t.sent.length === 1)
    assert.equal(t.sent[0].id, 'maero')

    t.svc.answerSwitch('main', true)
    assert.equal(t.shown(), 'main')
    assert.equal(t.ask(), undefined)
    await until(() => t.svc.state().phase === 'running')
    t.say('테스트도 정리해 줘')
    await until(() => t.sent.length === 2)
    assert.equal(t.sent[1].id, 'main')
    // 앞서 넘긴 일은 원래 세션에서 받는다
    t.sent[0].cb.done('문서를 정리했어요.')
    await until(() => t.results().length === 1)
    assert.equal(t.results()[0].full, '문서를 정리했어요.')
  } finally {
    t.svc.stop()
  }
})

test('묻는 대화는 하나: 돌아오면 사라지고, 또 옮기면 바뀌고, 터미널·작업자는 묻지 않는다', async () => {
  const t = rig()
  try {
    await t.start('maero')
    t.svc.setView('main')
    t.svc.setView('chat')
    assert.equal(t.ask()?.id, 'chat')
    t.svc.setView('maero')
    assert.equal(t.ask(), undefined)
    t.svc.setView('main')
    t.svc.setView(null)
    assert.equal(t.ask(), undefined)
    t.svc.setView('w')
    assert.equal(t.ask(), undefined)
    t.svc.setView('main')
    t.close('main') // 묻던 대화가 닫히면 안내도 사라진다
    assert.equal(t.ask(), undefined)
    assert.equal(t.shown(), 'maero')
  } finally {
    t.svc.stop()
  }
})

test('그대로 두기: 이번 대화 동안 그 대화만 다시 묻지 않고, 다시 켜면 묻는다', async () => {
  const t = rig()
  try {
    await t.start('maero')
    t.svc.setView('main')
    t.svc.answerSwitch('main', false)
    assert.equal(t.ask(), undefined)
    assert.equal(t.shown(), 'maero')
    t.svc.setView('chat')
    assert.equal(t.ask()?.id, 'chat')
    t.svc.setView('main')
    assert.equal(t.ask(), undefined)
    t.svc.stop()
    await t.start('maero')
    t.svc.setView('main')
    assert.equal(t.ask()?.id, 'main')
  } finally {
    t.svc.stop()
  }
})

test('잘못된 답·늦은 답은 넘기지 않는다', async () => {
  const t = rig()
  try {
    await t.start('maero')
    t.svc.setView('main')
    t.svc.setView('chat')
    for (const [id, move] of [['main', true], ['w', true], [null, true], [undefined, true], [{}, true], ['chat', 'yes'], ['chat', 1], ['chat', undefined]]) t.svc.answerSwitch(id, move)
    assert.equal(t.svc.state().targetChatId, 'maero')
    assert.equal(t.svc.state().switchAsk?.id, 'chat')
  } finally {
    t.svc.stop()
  }
})

test('대화 중에 새 오케스트레이터가 열려도 옮겨 가지 않고, 넘길 세션이 닫히면 보고 있는 대화로 간다', async () => {
  const t = rig()
  try {
    await t.start(null) // 터미널을 보고 켰다: 가장 최근 오케스트레이터
    assert.equal(t.shown(), 'maero')
    t.chats.push({ id: 'new', title: '새 것', role: 'orchestrator' })
    t.svc.sessionsChanged()
    assert.equal(t.svc.state().targetChatId, 'maero')
    t.svc.setView('chat')
    t.close('maero')
    assert.equal(t.shown(), 'chat')
    assert.equal(t.ask(), undefined)
    const n = t.states().length
    t.svc.sessionsChanged()
    assert.equal(t.states().length, n)
  } finally {
    t.svc.stop()
  }
})

test('고정: 다른 대화를 봐도 묻지 않고 그대로, 껐다 켜도 그대로, 풀면 보고 있는 대화로', async () => {
  const t = rig()
  try {
    await t.start('main')
    t.svc.setPin('main')
    assert.deepEqual(t.states().at(-1)!.state.pin, { id: 'main', title: '메인' })
    const n = t.states().length
    t.svc.setView('maero')
    assert.equal(t.states().length, n)
    assert.equal(t.svc.state().targetChatId, 'main')
    assert.equal(t.svc.state().switchAsk, undefined)

    t.svc.stop()
    await t.start('maero')
    assert.equal(t.svc.state().pin?.id, 'main')
    assert.equal(t.shown(), 'main')
    t.say('문서 정리해 줘')
    await until(() => t.sent.length === 1)
    assert.equal(t.sent[0].id, 'main')

    t.svc.setView('chat')
    t.svc.setPin(null)
    assert.equal(t.shown(), 'chat')
    assert.equal(t.ask(), undefined)
    assert.equal(t.svc.state().pin, undefined)
    assert.deepEqual(t.saved, ['main', null])
  } finally {
    t.svc.stop()
  }
})

test('고정한 대화가 닫히면 고정을 풀고 알린 뒤 보고 있는 창을 따라간다', async () => {
  const t = rig()
  try {
    await t.start('main')
    t.svc.setPin('main')
    t.svc.setView('chat')
    t.close('main')
    const st = t.states().at(-1)!.state
    assert.equal(st.pin, undefined)
    assert.equal(st.pinLost?.title, '메인')
    assert.equal(st.targetChatId, 'chat')
    assert.deepEqual(t.saved, ['main', null])
    // 꺼져 있을 때 닫혀도 같다
    t.svc.setPin('chat')
    assert.equal(t.svc.state().pinLost, undefined)
    t.svc.stop()
    t.close('chat')
    assert.equal(t.states().at(-1)!.state.pinLost?.title, '채팅')
  } finally {
    t.svc.stop()
  }
})

test('맡기는 순간 고정한 대화가 없으면 보내지 않고 알린다', async () => {
  const t = rig()
  try {
    await t.start('maero')
    t.svc.setPin('main')
    t.chats.splice(0, 1) // 닫힘 알림이 아직 오지 않은 틈
    t.say('문서 정리해 줘')
    await until(() => t.results().length === 1)
    assert.equal(t.sent.length, 0)
    assert.equal(t.results()[0].ok, false)
    assert.match(t.results()[0].full, /고정한 대화가 닫혀/)
    assert.equal(t.svc.state().pin, undefined)
    assert.equal(t.shown(), 'maero')
  } finally {
    t.svc.stop()
  }
})

test('폰 대화: 맥의 고정·창 클릭이 넘길 곳을 바꾸지 않고, 끝난 뒤 맥의 고정은 그대로다', async () => {
  const t = rig()
  try {
    t.svc.setPin('main')
    await t.start('chat', 'phone')
    assert.equal(t.shown(), 'chat')
    t.svc.setView('maero')
    assert.equal(t.svc.state().switchAsk, undefined)
    t.svc.answerSwitch('maero', true)
    t.svc.setPin('maero')
    t.svc.setPin(null)
    assert.equal(t.svc.state().targetChatId, 'chat')
    t.say('문서 정리해 줘')
    await until(() => t.sent.length === 1)
    assert.equal(t.sent[0].id, 'chat')
    t.svc.stop()
    await t.start('maero')
    assert.equal(t.shown(), 'main')
  } finally {
    t.svc.stop()
  }
})

test('잘못된 고정 값은 아무것도 바꾸지 않는다 (작업자·없는 대화·다른 형식)', () => {
  const t = rig()
  t.svc.setPin('chat')
  for (const bad of [undefined, 0, 1, true, '', {}, ['main'], { id: 'main' }, 'w', 'nope', 'x'.repeat(10_000)]) assert.equal(t.svc.setPin(bad).pin?.id, 'chat')
  assert.deepEqual(t.saved, ['chat'])
})

test('재시작 복원: 다시 열린 대화의 새 id로 고정하고, 열리지 않았으면 풀고 알린다', () => {
  const a = rig()
  a.svc.restorePin('main', '옛 이름')
  assert.deepEqual(a.svc.state().pin, { id: 'main', title: '메인' })
  const b = rig()
  b.svc.restorePin(null, '일반 채팅')
  assert.equal(b.svc.state().pin, undefined)
  assert.equal(b.svc.state().pinLost?.title, '일반 채팅')
  assert.deepEqual(b.saved, [null])
})

test('고정 저장: 설정 파일을 거쳐도 남고, 모양이 틀리면 버린다', () => {
  const st = loadState()
  st.voicePin = { record: 'r1', title: '메인' }
  saveState(st)
  assert.deepEqual(loadState().voicePin, { record: 'r1', title: '메인' })
  st.voicePin = undefined
  saveState(st)
  assert.equal(loadState().voicePin, undefined)
  assert.deepEqual(parseVoicePin({ record: null, title: 'a', more: 1 }), { record: null, title: 'a' })
  for (const bad of [null, 'r1', 3, {}, { record: 'r1' }, { record: '', title: 'a' }, { record: 3, title: 'a' }, { title: 'a' }]) assert.equal(parseVoicePin(bad), undefined)
})

test('보고 있는 창: 마지막에 고른 창, 닫히면 그 전에 보던 창. 되돌아온 포커스가 아니라 누르기·키·Tab만 친다', () => {
  let log: string[] = []
  for (const k of ['a', 'b', 'a', 'c']) log = touchPane(log, k)
  assert.deepEqual(log, ['b', 'a', 'c'])
  assert.equal(touchPane(log, 'c'), log) // 같은 창이면 다시 그리지 않는다
  assert.equal(currentPane(log, ['a', 'b', 'c']), 'c')
  assert.equal(currentPane(log, ['a', 'b']), 'a')
  assert.equal(currentPane(log, ['z']), null)
  let n = 0
  const p = paneFocusProps(() => n++)
  assert.deepEqual(Object.keys(p), ['onPointerDownCapture', 'onKeyDownCapture', 'onKeyUpCapture'])
  p.onPointerDownCapture()
  p.onKeyDownCapture()
  p.onKeyUpCapture({ key: 'Tab' })
  p.onKeyUpCapture({ key: 'Enter' })
  assert.equal(n, 3)
})
