import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { TtsRouter, type PlayerPort, type RouterOptions, type SynthPort } from '../../src/main/voice/conversation/supertonic'
import { wait } from './helpers/wait'

class FakeSynth extends EventEmitter implements SynthPort {
  pending: { text: string; resolve(r: { path: string; ms: number }): void; reject(e: Error): void }[] = []
  cancelled = 0
  stopped = 0
  warmed = 0
  constructor(readonly tag = 'A') {
    super()
  }
  synth(text: string) {
    return new Promise<{ path: string; ms: number }>((resolve, reject) => this.pending.push({ text, resolve, reject }))
  }
  async finish(err?: string) {
    const p = this.pending.shift()!
    if (err) p.reject(new Error(err))
    else p.resolve({ path: `${this.tag}/${p.text}.wav`, ms: 1 })
    await wait(0)
  }
  cancel() {
    this.cancelled++
    this.failAll('취소됨')
  }
  stop() {
    this.stopped++
    this.failAll('멈춤')
  }
  warm() {
    this.warmed++
  }
  failAll(why: string) {
    for (const p of this.pending.splice(0)) p.reject(new Error(why))
  }
}

function setup(o: Partial<RouterOptions> = {}, st: FakeSynth | null = new FakeSynth()) {
  const cmds: string[] = []
  const removed: string[] = []
  const silent: string[] = []
  const out: PlayerPort = { play: (id, path, rm) => cmds.push(`play ${id} ${path}${rm ? '' : ' keep'}`), skip: (id) => cmds.push(`skip ${id}`), stopSpeaking: () => cmds.push('stop') }
  const r = new TtsRouter(out, st, { onSilent: (w) => silent.push(w), unlink: (p) => removed.push(p), ...o })
  return { r, st: st!, cmds, removed, silent }
}

test('순서: 미리 만든 소리가 먼저 준비돼도 말한 순서대로 재생한다', async () => {
  const { r, st, cmds } = setup()
  void r.preload(['네,'])
  await st.finish()
  r.speak('1-0', '가')
  r.speak('1-1', '네,')
  r.speak('1-2', '나')
  assert.deepEqual(cmds, [])
  await st.finish()
  assert.deepEqual(cmds, ['play 1-0 A/가.wav', 'play 1-1 A/네,.wav keep'])
  await st.finish()
  assert.equal(cmds[2], 'play 1-2 A/나.wav')
  r.dispose()
})

test('미리 합성한 조각은 다시 합성하지 않고 쓴다. 넘치면 오래된 것부터 지운다', async () => {
  const { r, st, cmds, removed } = setup()
  for (const t of ['가', '나', '다', '라']) r.prefetch(t)
  for (let i = 0; i < 4; i++) await st.finish()
  assert.deepEqual(removed, ['A/가.wav'])
  assert.equal(r.ready('라'), true)
  assert.equal(r.ready('가'), false)
  r.speak('1-0', '라')
  await wait(0)
  assert.deepEqual(cmds, ['play 1-0 A/라.wav'])
  assert.equal(st.pending.length, 0)
  r.dispose()
})

test('취소: 기다리던 조각을 버리고, 시간 초과도 풀리고, 늦게 온 소리는 재생하지 않는다', async () => {
  const { r, st, cmds, silent } = setup({ synthTimeoutMs: 50 })
  r.speak('1-0', '가')
  r.speak('1-1', '나')
  r.stopSpeaking()
  assert.equal(st.cancelled, 1)
  await wait(90)
  r.speak('2-0', '다')
  await st.finish()
  assert.deepEqual(cmds, ['stop', 'play 2-0 A/다.wav'])
  assert.deepEqual(silent, [])
  r.dispose()
})

test('조각 하나의 오류: 그 조각만 소리 없이 넘기고 다음 조각은 읽는다', async () => {
  const { r, st, cmds, silent } = setup()
  r.speak('1-0', '가')
  r.speak('1-1', '나')
  await st.finish('이상한 글')
  await st.finish()
  assert.deepEqual(cmds, ['skip 1-0', 'play 1-1 A/나.wav'])
  assert.deepEqual(silent, [])
  assert.equal(st.stopped, 0)
  r.dispose()
})

test('시간 초과: 한 번 다시 띄워 남은 조각부터 읽는다. 알리지 않는다', async () => {
  const next = new FakeSynth('B')
  let starts = 0
  const { r, st, cmds, silent } = setup({ synthTimeoutMs: 40, restart: async () => (starts++, next) })
  void r.preload(['네,'])
  await st.finish()
  r.speak('1-0', '가')
  await st.finish()
  r.speak('1-1', '나')
  await wait(80)
  assert.equal(st.stopped, 1)
  assert.equal(starts, 1)
  assert.equal(r.engine, 'supertonic')
  assert.deepEqual(next.pending.map((p) => p.text), ['나', '네,'], '남은 조각을 먼저, 고정 문구는 다시 만든다')
  await next.finish()
  await next.finish()
  r.speak('1-2', '네,')
  assert.deepEqual(cmds, ['play 1-0 A/가.wav', 'play 1-1 B/나.wav', 'play 1-2 B/네,.wav keep'])
  assert.deepEqual(silent, [])
  r.dispose()
})

test('프로세스 종료 두 번: 다시 띄운 것도 끝나면 소리 없이 이어 가고 한 번만 알린다', async () => {
  const next = new FakeSynth('B')
  let go!: (s: SynthPort) => void
  const { r, st, cmds, silent } = setup({ restart: () => new Promise((res) => (go = res)) })
  r.speak('1-0', '가')
  st.failAll('끝남')
  st.emit('exit', '프로세스 끝남 1')
  r.speak('1-1', '나') // 다시 띄우는 중에 온 말도 기다린다
  await wait(0)
  assert.deepEqual(cmds, [])
  go(next)
  await wait(0)
  assert.deepEqual(next.pending.map((p) => p.text), ['가', '나'])
  await next.finish()
  next.emit('exit', '프로세스 끝남 2')
  await wait(0)
  assert.equal(r.engine, null)
  r.speak('2-0', '다')
  next.emit('exit', '또')
  st.emit('exit', '늦은 알림')
  assert.deepEqual(cmds, ['play 1-0 B/가.wav', 'skip 1-1', 'skip 2-0'])
  assert.deepEqual(silent, ['프로세스 끝남 2'])
  assert.equal(r.ready('무엇이든'), true)
  r.dispose()
})

test('다시 띄우기 실패: 기다리던 조각을 모두 넘기고 이유를 알린다', async () => {
  const { r, st, cmds, silent } = setup({ restart: () => Promise.reject(new Error('모델 없음')) })
  r.speak('1-0', '가')
  r.speak('1-1', '나')
  st.emit('exit', '끝남')
  await wait(0)
  assert.deepEqual(cmds, ['skip 1-0', 'skip 1-1'])
  assert.equal(silent.length, 1)
  assert.match(silent[0], /끝남.*모델 없음/)
  r.dispose()
})

test('다시 띄우는 중에 말을 끊거나 대화를 끄면 늦게 뜬 합성기로 읽지 않는다', async () => {
  const next = new FakeSynth('B')
  let go!: (s: SynthPort) => void
  const a = setup({ restart: () => new Promise((res) => (go = res)) })
  a.r.speak('1-0', '가')
  a.st.emit('exit', '끝남')
  a.r.stopSpeaking()
  go(next)
  await wait(0)
  assert.equal(next.pending.length, 0)
  assert.deepEqual(a.cmds, ['stop'])
  a.r.dispose()

  const late = new FakeSynth('C')
  const b = setup({ restart: () => new Promise((res) => (go = res)) })
  b.r.speak('1-0', '가')
  b.st.emit('exit', '끝남')
  b.r.dispose()
  go(late)
  await wait(0)
  assert.equal(late.stopped, 1, '늦게 뜬 합성기를 끈다')
  assert.deepEqual(b.silent, [])
})

test('처음부터 합성기가 없으면 모두 소리 없이 넘긴다', () => {
  const { r, cmds } = setup({}, null)
  r.speak('1-0', '가')
  assert.deepEqual(cmds, ['skip 1-0'])
  assert.equal(r.engine, null)
})

test('읽을 글자가 없는 조각은 합성기에 보내지 않고 순서대로 넘긴다', async () => {
  const { r, st, cmds } = setup()
  r.speak('1-0', '가')
  r.speak('1-1', '…')
  assert.equal(st.pending.length, 1)
  assert.deepEqual(cmds, [])
  await st.finish()
  assert.deepEqual(cmds, ['play 1-0 A/가.wav', 'skip 1-1'])
  r.dispose()
})
