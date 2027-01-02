/** 폰 음성 대화: 답 소리 크기, 스피커/수화기 전환, 덮개, 막힘 안내와 다시 시작 (가짜 화면·가짜 소리 장치, 실제 소리 없음) */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { CONVERSATION_JS } from '../../src/main/remote/conversation-client'
import { ConversationHub, redactVoiceLog, type ConvClient } from '../../src/main/remote/conversation'
import type { ConvState } from '../../src/shared/types'

type Any = any
const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}

interface Opt {
  outputs?: { label: string; deviceId: string }[]
  /** 'ok' 바뀜, 'deny' 거부, 'hang' 답 없음, 'lie' 성공이라지만 sinkId가 그대로 */
  sink?: 'ok' | 'deny' | 'hang' | 'lie' | 'none'
  ctxSink?: boolean
  micAsk?: boolean
  /** 두 번째부터의 마이크 요청 결과: 오류 이름 또는 'hang' */
  again?: string
  store?: Record<string, string>
  reply?: (m: string, a: Any[], n: number) => Any
}

function phone(opt: Opt = {}) {
  let now = 1_000_000
  let seq = 0
  const timers = new Map<number, { at: number; fn: () => void; every?: number }>()
  const el = (tag: string): Any => {
    const e: Any = {
      tag, id: '', className: '', hidden: false, disabled: false, childNodes: [], attrs: {} as Record<string, string>, own: '', on: {} as Record<string, Any[]>,
      appendChild: (c: Any) => (e.childNodes.push(c), c),
      insertBefore: (c: Any) => (e.childNodes.push(c), c),
      removeChild: (c: Any) => e.childNodes.splice(e.childNodes.indexOf(c), 1),
      setAttribute: (k: string, v: string) => (e.attrs[k] = v),
      getAttribute: (k: string) => e.attrs[k] ?? null,
      addEventListener: (k: string, f: Any) => (e.on[k] ??= []).push(f),
      get firstChild() { return e.childNodes[0] },
      get textContent(): string { return e.own + e.childNodes.map((c: Any) => c.textContent).join('') },
      set textContent(v: string) { e.own = v; e.childNodes = [] }
    }
    return e
  }
  const all = (e: Any): Any[] => [e, ...e.childNodes.flatMap(all)]
  const body = el('body')
  const calls: [string, Any[]][] = []
  const toasts: string[] = []
  const asks: Any[] = []
  const store = opt.store ?? {}
  const ctxs: Any[] = []
  const tags: Any[] = []
  const mkTrack = (): Any => { const k: Any = { muted: false, readyState: 'live', stop() { k.stopped = true } }; return k }
  const track = mkTrack()
  const tracks: Any[] = []
  const pend: Any[] = []
  const gum = () => {
    const k = tracks.length ? mkTrack() : track
    tracks.push(k)
    const stream = { getAudioTracks: () => [k], getTracks: () => [k] }
    if (opt.micAsk) return new Promise(() => {})
    if (tracks.length > 1 && opt.again === 'hang') return new Promise((res) => pend.push(() => res(stream)))
    return tracks.length > 1 && opt.again ? Promise.reject(Object.assign(new Error('x'), { name: opt.again })) : Promise.resolve(stream)
  }
  let workletNode: Any
  class Node0 {
    to: Any[] = []
    connect(x: Any) { this.to.push(x) }
    disconnect(x?: Any) { this.to = x ? this.to.filter((y) => y !== x) : [] }
  }
  class AC {
    state = 'running'
    sinkId = ''
    destination = { name: 'direct' }
    onstatechange: Any = null
    gains: Any[] = []
    sources: Any[] = []
    audioWorklet = { addModule: async () => {} }
    constructor() {
      ctxs.push(this)
      if (opt.ctxSink) (this as Any).setSinkId = async (id: string) => void (this.sinkId = id)
    }
    get currentTime() { return now / 1000 }
    resume() {}
    close() {}
    createBuffer(_c: number, n: number, rate: number) { return { duration: n / rate, getChannelData: () => new Float32Array(n) } }
    createBufferSource() { const n: Any = new Node0(); n.start = () => {}; n.stop = () => {}; this.sources.push(n); return n }
    createGain() { const n: Any = new Node0(); n.gain = { value: 1, setTargetAtTime(v: number) { this.value = v } }; this.gains.push(n); return n }
    createMediaStreamSource() { return new Node0() }
    createMediaStreamDestination() { const n: Any = new Node0(); n.stream = { dest: true }; return n }
  }
  class MediaEl {
    sinkId = ''
    playing = false
    srcObject: Any = null
    constructor() { tags.push(this) }
    onpause: Any = null
    deny = false
    get paused() { return !this.playing }
    async play() { if (this.deny) throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); this.playing = true }
    pause() { this.playing = false; this.onpause?.() }
  }
  if (opt.sink !== 'none')
    (MediaEl.prototype as Any).setSinkId = function (this: MediaEl, id: string) {
      if (id === '' || opt.sink === undefined || opt.sink === 'ok') return Promise.resolve().then(() => void (this.sinkId = id))
      if (opt.sink === 'deny') return Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' }))
      return opt.sink === 'hang' ? new Promise(() => {}) : Promise.resolve()
    }
  const mkWs = (): Any => {
    const w: Any = { readyState: 1, bufferedAmount: 0, on: { message: [], close: [] }, sent: 0 }
    w.addEventListener = (k: string, f: Any) => w.on[k].push(f)
    w.removeEventListener = (k: string, f: Any) => (w.on[k] = w.on[k].filter((x: Any) => x !== f))
    w.send = () => w.sent++
    return w
  }
  let ws = mkWs()
  let reconnects = 0
  let outputs = opt.outputs ?? []
  const devOn: Any[] = []
  let nStart = 0
  const win: Any = {
    AudioContext: AC, AudioWorkletNode: class extends Node0 { port: Any = { postMessage() {} }; constructor() { super(); workletNode = this } },
    HTMLMediaElement: MediaEl, Audio: MediaEl, isSecureContext: true, addEventListener() {},
    localStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) },
    navigator: {
      userAgent: 'iPhone', audioSession: { type: 'auto' },
      mediaDevices: {
        getUserMedia: gum,
        enumerateDevices: async () => [{ kind: 'audioinput', label: '비밀 마이크', deviceId: 'm' }, ...outputs.map((x) => ({ kind: 'audiooutput', ...x }))],
        addEventListener: (_k: string, f: Any) => devOn.push(f), removeEventListener() {}
      }
    },
    document: { body, hidden: false, createElement: el, createTextNode: (t: string) => ({ textContent: t, childNodes: [] }), getElementById: () => null, addEventListener() {} },
    Date: class extends Date { static now() { return now } },
    setTimeout: (fn: () => void, ms = 0) => (timers.set(++seq, { at: now + ms, fn }), seq),
    setInterval: (fn: () => void, ms: number) => (timers.set(++seq, { at: now + ms, fn, every: ms }), seq),
    clearTimeout: (i: number) => void timers.delete(i), clearInterval: (i: number) => void timers.delete(i)
  }
  win.window = win
  vm.runInNewContext(CONVERSATION_JS, win)
  const before = el('button')
  before.parentNode = body
  const app: Any = {
    rpc: async (m: string, a: Any[] = []) => {
      calls.push([m, a])
      if (m === 'conv.start') return opt.reply ? opt.reply(m, a, ++nStart) : { ok: true }
      if (m === 'conv.handsFree') return a[0] && a[1] !== true ? { ok: false, code: 'confirm' } : { ok: true, handsFree: a[0] }
      return m === 'conv.info' ? { ready: true } : null
    },
    ws: () => ws, chat: () => ({ id: 'c1', title: '채팅' }), confirm: (c: Any) => void asks.push(c), toast: (t: string) => toasts.push(t),
    ic: () => el('svg'), before,
    reconnect: () => { reconnects++; ws.readyState = 3; ws = mkWs() }
  }
  win.RideConversation.init(app)
  const find = (f: (e: Any) => boolean) => all(body).find(f)!
  const cls = (c: string) => find((e) => String(e.className).split(' ').includes(c))
  const btn = (t: string) => find((e) => e.tag === 'button' && e.textContent === t)
  const deliver = (m: Any) => ws.on.message.slice().forEach((f: Any) => f({ data: typeof m === 'string' || m instanceof ArrayBuffer ? m : JSON.stringify({ e: 'conv', a: [m] }) }))
  let live = true
  /** 시간을 100ms씩 흘린다. 맥 ping과 마이크 조각은 켜 둔 동안 계속 온다 */
  const run = async (ms: number, o: { ping?: boolean; mic?: boolean } = {}) => {
    for (let t = 0; t < ms; t += 100) {
      now += 100
      if (o.ping !== false && live) deliver({ k: 'ping', at: 1 })
      if (o.mic !== false) workletNode?.port.onmessage?.({ data: new ArrayBuffer(1024) })
      for (const [i, x] of [...timers]) {
        if (x.at > now || !timers.has(i)) continue
        if (x.every) x.at = now + x.every
        else timers.delete(i)
        x.fn()
      }
      await flush()
    }
  }
  return {
    calls, toasts, asks, store, ctxs, tags, track, tracks, pend, run,
    halt: (state = 'interrupted') => { ctxs[0].state = state; ctxs[0].onstatechange() },
    mute: (on: boolean) => { track.muted = on; if (on) track.onmute() },
    cuts: () => calls.filter((c) => c[0] === 'conv.out' && String(c[1][0]).startsWith('cut')).map((c) => ({ ...c[1][1] })) as Any[],
    ended: () => calls.filter((c) => c[0] === 'conv.stop').map((c) => c[1][0]), deliver, cls, btn, all,
    get ws() { return ws }, get reconnects() { return reconnects },
    dead: () => (live = false), alive: () => (live = true),
    outs: (l: { label: string; deviceId: string }[]) => { outputs = l; devOn.forEach((f) => f()) },
    begin: async () => { await win.RideConversation.sync(); win.RideConversation.start(); await flush() },
    ready: async () => { await win.RideConversation.sync(); win.RideConversation.start(); await flush(); deliver({ k: 'state', phase: 'listening' }); await run(300) },
    stage: () => cls('cv-stage').textContent as string,
    range: () => find((e) => e.tag === 'input'),
    outRow: () => btn('수화기').hidden || all(body).find((e: Any) => e.childNodes.some((c: Any) => c.className === 'seg'))!.hidden,
    outCalls: () => calls.filter((c) => c[0] === 'conv.out').map((c) => c[1])
  }
}
const sound = () => {
  const b = new ArrayBuffer(10 + 4800)
  const v = new DataView(b)
  v.setUint8(0, 0x52); v.setUint8(1, 0x41); v.setUint8(2, 2); v.setUint32(4, 24000); v.setUint8(8, 49); v.setUint8(9, 50)
  return b
}
const RECV = [{ label: 'iPhone 스피커', deviceId: 's1' }, { label: '수화기', deviceId: 'r1' }]

test('핸즈프리 스위치: 꺼진 채 보이고, 켤 때 확인을 받고, 말로 켜 달라고 해도 같은 확인을 띄운다', async () => {
  const p = phone()
  await p.ready()
  const sw = () => p.cls('cv-hf').getAttribute('aria-checked')
  const sent = () => p.calls.filter((c) => c[0] === 'conv.handsFree').map((c) => [...c[1]])
  assert.equal(sw(), 'false')
  p.cls('cv-hf').onclick()
  assert.equal(p.asks.length, 1)
  assert.deepEqual(sent(), [], '확인 전에는 보내지 않는다')
  p.asks[0].onOk()
  await flush()
  assert.deepEqual(sent(), [[true, true]])
  assert.equal(sw(), 'true')
  p.deliver({ k: 'ask-hands-free' })
  assert.equal(p.asks.length, 1, '이미 켜져 있으면 묻지 않는다')
  p.cls('cv-hf').onclick()
  await flush()
  assert.deepEqual(sent().at(-1), [false, false], '끌 때는 묻지 않는다')
  assert.equal(sw(), 'false')
  p.deliver({ k: 'ask-hands-free' })
  assert.equal(p.asks.length, 2)
  // 맥이 알린 상태를 따른다
  p.deliver({ k: 'state', phase: 'listening', handsFree: true })
  assert.equal(sw(), 'true')
})

test('답 소리 크기: 말하는 중에도 바로 바뀌고 폰에 남으며, 가장 작아도 소리가 사라지지 않는다', async () => {
  const p = phone()
  await p.ready()
  const vol = p.ctxs[0].gains[0]
  assert.ok(vol.gain.value < 0.5, '처음 값은 예전(1.0)보다 작다')
  p.deliver(sound())
  assert.deepEqual(p.ctxs[0].sources.at(-1).to, [vol], '답 소리는 크기 조절을 거친다')
  assert.deepEqual(vol.to, [p.ctxs[0].destination])
  p.range().value = '0'
  p.range().oninput()
  assert.ok(vol.gain.value > 0.05 && vol.gain.value < 0.08, String(vol.gain.value))
  assert.equal(p.store['maero-conv-vol-speaker'], '0')
  p.range().value = '100'
  p.range().oninput()
  assert.equal(vol.gain.value, 1)
  const q = phone({ store: { 'maero-conv-vol-speaker': '20' } })
  await q.ready()
  assert.equal(q.range().value, '20')
  assert.ok(Math.abs(q.ctxs[0].gains[0].gain.value - 10 ** (-19.2 / 20)) < 1e-9)
  const bad = phone({ store: { 'maero-conv-vol-speaker': '9999' } })
  await bad.ready()
  assert.equal(bad.range().value, '60')
})

test('수화기가 목록에 없으면 버튼을 숨기고 안내한다. 이름과 id는 보내지 않는다', async () => {
  const p = phone({ outputs: [{ label: '누군가의 AirPods Pro', deviceId: 'secret-id' }, { label: 'Denon AV Receiver', deviceId: 'x' }, { label: '스피커', deviceId: 's' }] })
  await p.ready()
  assert.equal(p.outRow(), true)
  assert.match(p.cls('cv-tip').textContent, /이 아이폰의 웹앱에서는 수화기를 고를 수 없어요\. 이어폰을 쓰거나 소리를 줄여 주세요/)
  assert.equal(JSON.stringify(p.outCalls()), JSON.stringify([['list', { outputs: 3, speaker: 1, receiver: 0, bluetooth: 1, other: 1, mediaSink: true, ctxSink: false }]]))
  assert.ok(!/누군가|AirPods|secret|Denon|비밀/.test(JSON.stringify(p.calls)))
  const none = phone({ outputs: RECV, sink: 'none' })
  await none.ready()
  assert.equal(none.outRow(), true, 'setSinkId가 없으면 수화기가 있어도 보이지 않는다')
})

test('수화기 전환: 새 길이 준비된 뒤 옮기고, 덮개는 두 번 눌러야 열리며, 되돌리면 원래 길로 온다', async () => {
  const p = phone({ outputs: RECV })
  await p.ready()
  assert.equal(p.outRow(), false)
  const vol = p.ctxs[0].gains[0]
  p.btn('수화기').onclick()
  assert.deepEqual(vol.to, [p.ctxs[0].destination], '준비되는 동안 스피커로 계속 난다')
  await p.run(100)
  assert.equal(p.tags[0].sinkId, 'r1')
  assert.ok(p.tags[0].playing)
  assert.equal(vol.to.length, 1)
  assert.equal(vol.to[0].stream.dest, true)
  assert.equal(vol.gain.value, 1, '수화기 크기는 따로 기억한다')
  const cover = p.cls('cv-cover')
  assert.equal(cover.hidden, false)
  cover.onclick({ clientX: 100, clientY: 300 })
  await p.run(600)
  cover.onclick({ clientX: 100, clientY: 300 })
  assert.equal(cover.hidden, false, '느린 두 번은 열지 않는다')
  await p.run(100)
  cover.onclick({ clientX: 300, clientY: 300 })
  assert.equal(cover.hidden, false, '먼 자리는 열지 않는다')
  await p.run(100)
  cover.onclick({ clientX: 302, clientY: 305 })
  assert.equal(cover.hidden, true)
  await p.run(8100)
  assert.equal(cover.hidden, false, '손대지 않으면 다시 덮는다')
  assert.equal(JSON.stringify(p.outCalls().at(-1)), JSON.stringify(['switch', 'receiver', true, 'ok']))
  p.btn('스피커').onclick()
  assert.equal(p.calls.at(-1)![0], 'conv.near', '소리가 스피커로 옮겨 가기 전에 말로 끊기를 끈다')
  await p.run(100)
  assert.deepEqual(vol.to, [p.ctxs[0].destination])
  assert.equal(cover.hidden, true)
  assert.equal(p.tags[0].playing, false)
  assert.equal(p.track.stopped, undefined, '마이크는 그대로다')
})

test('AudioContext가 출력 고르기를 지원하면 <audio> 없이 바꾼다', async () => {
  const p = phone({ outputs: RECV, ctxSink: true })
  await p.ready()
  p.btn('수화기').onclick()
  await p.run(100)
  assert.equal(p.ctxs[0].sinkId, 'r1')
  assert.equal(p.tags.length, 0)
  p.btn('스피커').onclick()
  await p.run(100)
  assert.equal(p.ctxs[0].sinkId, '')
})

test('전환 실패(거부·답 없음·거짓 성공·마이크 끊김·장치 사라짐)는 스피커로 돌아가고 대화는 이어진다', async () => {
  for (const [sink, code, ms] of [['deny', 'denied', 200], ['hang', 'timeout', 4200], ['lie', 'sink', 200]] as const) {
    const p = phone({ outputs: RECV, sink })
    await p.ready()
    p.btn('수화기').onclick()
    await p.run(ms)
    assert.deepEqual(p.ctxs[0].gains[0].to, [p.ctxs[0].destination], sink)
    assert.equal(JSON.stringify(p.outCalls().at(-1)), JSON.stringify(['switch', 'receiver', false, code]))
    assert.equal(p.cls('cv-cover').hidden, true)
    assert.equal(p.btn('수화기').disabled, false)
    assert.match(p.cls('cv-tip').textContent, /스피커로 들려드려요/)
    assert.match(p.stage(), /듣는 중/)
  }
  const m = phone({ outputs: RECV })
  await m.ready()
  m.btn('수화기').onclick()
  await m.run(1800, { mic: false })
  assert.deepEqual(m.ctxs[0].gains[0].to, [m.ctxs[0].destination])
  assert.equal(JSON.stringify(m.outCalls().at(-1)), JSON.stringify(['switch', 'receiver', false, 'mic']))
  const g = phone({ outputs: RECV })
  await g.ready()
  g.btn('수화기').onclick()
  await g.run(2000)
  g.outs([RECV[0]])
  await g.run(100)
  assert.deepEqual(g.ctxs[0].gains[0].to, [g.ctxs[0].destination])
  assert.equal(g.cls('cv-cover').hidden, true)
})

test('출력을 바꾸는 동안 잠깐 멈춘 소리 장치는 기다리고, 전화로 계속 뺏기면 8초에 끝낸다', async () => {
  const p = phone({ outputs: RECV })
  await p.ready()
  p.btn('수화기').onclick()
  const c = p.ctxs[0]
  c.state = 'interrupted'
  c.onstatechange()
  c.state = 'running'
  await p.run(3000)
  assert.match(p.stage(), /듣는 중/)
  c.state = 'interrupted'
  c.onstatechange()
  assert.doesNotMatch(p.stage(), /듣는 중/, '바로 듣는 중 표시를 거둔다')
  await p.run(7500, { mic: false })
  assert.deepEqual(p.ended(), [])
  await p.run(700, { mic: false })
  assert.deepEqual(p.ended(), ['interrupted'])
  assert.match(p.stage(), /대화가 끝났어요/)
  assert.equal(p.track.stopped, true)
  assert.equal(p.cls('cv-cover').hidden, true, '끝난 이유가 덮개에 가리지 않는다')
})

test('시작했는데 맥의 답이 없으면 4초대에 이유와 다시 시작을 보이고, 새 연결로 다시 붙는다', async () => {
  let n = 0
  const p = phone({ reply: () => (++n === 1 ? new Promise(() => {}) : n === 2 ? { ok: false, code: 'busy', where: 'phone' } : { ok: true }) })
  p.dead()
  await p.begin()
  const old = p.ws
  await p.run(5000)
  assert.match(p.stage(), /맥의 답이 늦어요.*Wi-Fi/)
  p.btn('다시 시작').onclick()
  p.alive()
  await p.run(600)
  assert.equal(p.reconnects, 1)
  assert.notEqual(p.ws, old)
  assert.equal(old.on.message.length, 0)
  const starts = p.calls.filter((c) => c[0] === 'conv.start').map((c) => c[1][1])
  assert.deepEqual(starts, [false, false, true], '버린 연결의 대화는 묻지 않고 이어받는다')
  p.deliver({ k: 'state', phase: 'listening' })
  await p.run(300)
  assert.match(p.stage(), /듣는 중/)
})

test('막힘이 풀리면 안내가 사라지고, 10초 넘게 막히면 끝낸 뒤 다시 시작을 남긴다', async () => {
  const p = phone()
  await p.ready()
  await p.run(5000, { ping: false })
  assert.match(p.stage(), /맥의 답이 늦어요/)
  await p.run(600)
  assert.match(p.stage(), /듣는 중/)
  assert.equal(p.btn('다시 시작'), undefined)
  await p.run(11000, { ping: false })
  assert.match(p.stage(), /대화가 끝났어요.*Wi-Fi/)
  assert.ok(p.btn('다시 시작'))
})

test('권한 창이나 소리 장치에서 멈추면 이유를 보이고, 같은 연결에서 다시 시작해도 앞 대화의 끝 알림에 꺼지지 않는다', async () => {
  const a = phone({ micAsk: true })
  await a.begin()
  await a.run(6000)
  assert.match(a.stage(), /마이크 권한 창이 떠 있으면/)
  a.btn('다시 시작').onclick()
  a.deliver({ k: 'end', reason: 'error', text: '앞 대화' })
  await flush()
  assert.equal(a.reconnects, 0)
  assert.doesNotMatch(a.stage(), /끝났어요/)
  const b = phone()
  await b.begin()
  b.deliver({ k: 'state', phase: 'listening' })
  await b.run(6000, { mic: false })
  assert.match(b.stage(), /마이크 소리가 안 들어와요/)
})

// ── 끊긴 소리 되살리기 ──

const onReceiver = async (opt: Opt = {}) => {
  const p = phone({ outputs: RECV, ...opt })
  await p.ready()
  p.btn('수화기').onclick()
  await p.run(3000)
  return p
}
const starts = (p: Any) => p.calls.filter((c: Any) => c[0] === 'conv.start').length

test('짧은 소리 장치 중단: 대화와 마이크 허용을 유지한 채 이어지고, 그동안은 보내지도 듣는 중이라 하지도 않는다', async () => {
  const p = await onReceiver()
  const c = p.ctxs[0]
  let woke = 0
  c.resume = () => void woke++
  p.halt()
  assert.match(p.stage(), /끊긴 소리를 다시 잇는 중/)
  assert.match(p.cls('cv-cover').textContent, /다시 잇는 중/, '덮개에도 보인다')
  const sent = p.ws.sent
  await p.run(300)
  assert.equal(p.ws.sent, sent)
  assert.ok(woke > 0, '소리 장치를 깨워 본다')
  p.halt('running')
  await p.run(1200)
  assert.match(p.stage(), /듣는 중/)
  assert.match(p.cls('cv-cover').textContent, /수화기로 듣는 중/)
  assert.ok(p.ws.sent > sent)
  assert.deepEqual([starts(p), p.tracks.length, p.ended()], [1, 1, []])
  assert.equal(p.btn('수화기').attrs['aria-pressed'], 'true', '수화기를 유지한다')
  const [a, b] = p.cuts()
  assert.deepEqual([a.kind, a.to, a.playing, a.switching], ['ctx', 'receiver', false, false])
  assert.ok(a.sinceSwitch >= 2000 && a.sinceSwitch <= 3100, String(a.sinceSwitch))
  assert.ok(b.ms > 0 && b.ms < 1500)
  assert.deepEqual({ ...b, ms: 0 }, { how: 'back', ms: 0, to: 'receiver', ctx: true, mute: false, ended: false, audio: false, asked: false })
})

test('짧은 마이크 음소거: 풀리면 이어지고 마이크를 다시 묻지 않는다', async () => {
  const p = phone()
  await p.ready()
  p.mute(true)
  assert.doesNotMatch(p.stage(), /듣는 중/)
  await p.run(1500)
  assert.deepEqual(p.ended(), [], '음소거된 트랙의 무음 조각은 되살아난 것이 아니다')
  assert.equal(p.cuts().length, 1)
  p.mute(false)
  await p.run(300)
  assert.match(p.stage(), /듣는 중/)
  assert.deepEqual([p.tracks.length, p.cuts()[1].how, p.cuts()[1].mute], [1, 'back', true])
})

test('마이크 종료: 소리 장치가 돌아온 뒤 한 번만 마이크를 다시 켜고, 거부·실패면 끝낸다', async () => {
  const p = phone()
  await p.ready()
  p.halt()
  p.track.readyState = 'ended'
  p.track.onended()
  await p.run(1000, { mic: false })
  assert.equal(p.tracks.length, 1, '통화 중일 수 있을 때는 묻지 않는다')
  p.halt('running')
  await p.run(600)
  assert.deepEqual([p.tracks.length, p.track.stopped, starts(p)], [2, true, 1])
  assert.match(p.stage(), /듣는 중/)
  assert.deepEqual([p.cuts().length, p.cuts()[1].asked, p.cuts()[1].ended], [2, true, true])
  for (const [again, reason, text] of [['NotAllowedError', 'error', /권한이 거부됐어요/], ['NotReadableError', 'interrupted', /돌아오지 않아/]] as const) {
    const q = phone({ again })
    await q.ready()
    q.track.onended()
    await q.run(300, { mic: false })
    assert.deepEqual([q.tracks.length, q.ended()], [2, [reason]])
    assert.match(q.stage(), text)
  }
})

test('수화기에서 3초 안에 안 되면 스피커로 돌아가 이어 간다', async () => {
  const p = await onReceiver()
  p.halt()
  await p.run(2700, { mic: false })
  assert.equal(p.btn('수화기').attrs['aria-pressed'], 'true')
  await p.run(600, { mic: false })
  assert.equal(p.btn('스피커').attrs['aria-pressed'], 'true')
  assert.deepEqual(p.ctxs[0].gains[0].to, [p.ctxs[0].destination])
  assert.match(p.cls('cv-tip').textContent, /수화기 소리가 끊겨 스피커로/)
  const near = p.calls.findIndex((c) => c[0] === 'conv.near')
  assert.ok(near >= 0 && near < p.calls.findIndex((c) => c[0] === 'conv.out' && c[1][3] === 'cut'), '말로 끊기를 먼저 끈다')
  p.halt('running')
  await p.run(300)
  assert.match(p.stage(), /듣는 중/)
  assert.deepEqual([p.cuts()[1].how, p.cuts()[1].to, p.ended()], ['speaker', 'speaker', []])
})

test('수화기용 <audio>가 멈추면 다시 틀고, 누르지 않고는 못 튼다고 하면 바로 스피커로 간다', async () => {
  const p = await onReceiver()
  p.tags[0].pause()
  await p.run(300)
  assert.deepEqual([p.tags[0].playing, p.cuts()[0].kind, p.cuts()[1].how], [true, 'audio', 'back'])
  const q = await onReceiver()
  q.tags[0].deny = true
  q.tags[0].pause()
  await q.run(300)
  assert.deepEqual([q.cuts()[1].how, q.btn('스피커').attrs['aria-pressed'], q.ended()], ['speaker', 'true', []])
})

test('되살기 실패: 맥의 10초보다 먼저 8초에 끝내고, 원인을 단정하지 않는다', async () => {
  const p = await onReceiver()
  p.halt()
  await p.run(8200, { mic: false })
  assert.deepEqual([p.ended(), p.cuts()[1].how, p.track.stopped], [['interrupted'], 'fail', true])
  assert.match(p.stage(), /끊긴 뒤 돌아오지 않아.*마이크는 꺼졌어요/)
  assert.doesNotMatch(p.stage(), /가져가/)
  const n = p.calls.length
  p.ctxs[0].state = 'running'
  await p.run(1000)
  assert.equal(p.calls.length, n, '끝난 뒤에는 되살아나지 않는다')
})

test('되살리는 중 사용자가 끝내면 바로 끝나고, 늦게 온 마이크는 끈다', async () => {
  const p = phone({ again: 'hang' })
  await p.ready()
  p.track.onended()
  await p.run(500, { mic: false })
  assert.equal(p.pend.length, 1)
  p.btn('대화 끝내기').onclick()
  assert.deepEqual([p.ended(), p.cuts()[1].how], [['user'], 'user'])
  p.pend[0]()
  await p.run(9000, { mic: false })
  assert.equal(p.tracks[1].stopped, true)
  assert.deepEqual(p.ended(), ['user'])
})

test('두 끊김이 겹치면 한 번으로 묶고, 둘 다 풀려야 이어지며, 시간은 늘어나지 않는다', async () => {
  const p = phone()
  await p.ready()
  p.halt()
  await p.run(1000, { mic: false })
  p.mute(true)
  p.halt('running')
  await p.run(500)
  assert.doesNotMatch(p.stage(), /듣는 중/, '마이크가 아직 음소거다')
  p.mute(false)
  await p.run(200)
  assert.match(p.stage(), /듣는 중/)
  assert.deepEqual([p.cuts().length, p.cuts()[1].ctx, p.cuts()[1].mute], [2, true, true])
  const q = phone()
  await q.ready()
  q.halt()
  await q.run(5000, { mic: false })
  q.mute(true)
  await q.run(3200, { mic: false })
  assert.deepEqual(q.ended(), ['interrupted'])
})

test('답을 읽던 중 끊김: 시작 알림은 소리가 다시 난 뒤에 보내고, 오래 밀린 소리는 버리고 끝났다고 알린다', async () => {
  const plays = (p: Any) => p.calls.filter((c: Any) => c[0] === 'conv.play').map((c: Any) => c[1][0])
  const p = phone()
  await p.ready()
  p.deliver(sound())
  p.halt()
  await p.run(1000, { mic: false })
  assert.equal(p.cuts()[0].playing, true)
  assert.deepEqual(plays(p), [])
  p.halt('running')
  await p.run(200)
  assert.deepEqual(plays(p), ['start'])
  p.halt()
  await p.run(3500, { mic: false })
  p.halt('running')
  await p.run(200)
  assert.deepEqual(plays(p), ['start', 'done'])
  assert.match(p.stage(), /듣는 중/)
})

test('맥 기록: 소리 끊김은 정해진 값과 숫자만 남는다', () => {
  const st: ConvState = { phase: 'off', handsFree: false, targetChatId: null, running: 0 }
  const logs: Record<string, unknown>[] = []
  const hub = new ConversationHub({
    service: { state: () => st, settled: () => new Promise(() => {}), silence: () => true, setPhoneBarge: (on: boolean) => on, setHandsFree: () => st, start: async () => ({ ok: true }), stop: () => {} },
    ready: () => true, chat: () => ({ title: 't' }), log: (r) => void logs.push(r)
  })
  const c: ConvClient = { send: () => {}, buffered: () => 0 }
  hub.handle(c, 'conv.start', ['c1', false])
  const a = { kind: 'ctx', to: 'receiver', switching: false, sinceSwitch: 1200, playing: true }
  const b = { how: 'speaker', ms: 3300, to: 'speaker', ctx: true, mute: false, ended: false, audio: false, asked: false }
  hub.handle(c, 'conv.out', ['cut', { ...a, label: '누군가의 AirPods' }])
  hub.handle(c, 'conv.out', ['cut-end', { ...b, text: '비밀' }])
  assert.deepEqual(logs, [{ t: 'phone_cut', ...a }, { t: 'phone_cut_end', ...b }])
  assert.deepEqual(logs.map((x) => redactVoiceLog(x)), logs, '로그 가리기를 거쳐도 읽을 수 있다')
  for (const bad of [['cut'], ['cut', { ...a, kind: '누군가' }], ['cut', { ...a, to: 'AirPods' }], ['cut', { ...a, sinceSwitch: -1 }], ['cut', { ...a, playing: '비밀' }], ['cut-end', { ...b, how: '비밀' }], ['cut-end', { ...b, ms: 1.5 }], ['cut-end', { ...b, ctx: 1 }]]) assert.throws(() => hub.handle(c, 'conv.out', bad), /bad argument/)
  for (let i = 0; i < 60; i++) hub.handle(c, 'conv.out', ['cut', a])
  assert.equal(logs.length, 40)
  hub.handle(c, 'conv.stop', ['user'])
})

test('맥 기록: 개수·지원 여부·전환 결과만 남고 이름·id·모르는 값은 남지 않는다', () => {
  const st: ConvState = { phase: 'off', handsFree: false, targetChatId: null, running: 0 }
  const logs: Record<string, unknown>[] = []
  let now = 1000
  const hub = new ConversationHub({
    service: { state: () => st, settled: () => new Promise(() => {}), silence: () => true, setPhoneBarge: (on: boolean) => on, setHandsFree: () => st, start: async () => ({ ok: true }), stop: () => {} },
    ready: () => true, chat: () => ({ title: 't' }), log: (r) => void logs.push(r), now: () => now
  })
  const c: ConvClient = { send: () => {}, buffered: () => 0 }
  const n = { outputs: 2, speaker: 1, receiver: 1, bluetooth: 0, other: 0, mediaSink: true, ctxSink: 'x', label: '누군가의 AirPods', deviceId: 'abc' }
  assert.deepEqual(hub.handle(c, 'conv.out', ['list', n]), { ok: false, code: 'not-active' })
  hub.handle(c, 'conv.start', ['c1', false])
  hub.handle(c, 'conv.out', ['list', n])
  hub.handle(c, 'conv.out', ['switch', 'receiver', false, 'timeout'])
  assert.deepEqual(logs, [
    { t: 'phone_output', outputs: 2, speaker: 1, receiver: 1, bluetooth: 0, other: 0, mediaSink: true, ctxSink: false },
    { t: 'phone_output_switch', to: 'receiver', ok: false, why: 'timeout' }
  ])
  for (const bad of [[], ['list'], ['list', { ...n, speaker: '누군가' }], ['switch', '누군가', true, 'ok'], ['switch', 'receiver', true, '누군가']]) assert.throws(() => hub.handle(c, 'conv.out', bad), /bad argument/)
  for (let i = 0; i < 50; i++) hub.handle(c, 'conv.out', ['switch', 'speaker', true, 'ok'])
  assert.equal(logs.length, 20)
  now += 3000
  hub.handle(c, 'conv.stop', ['lost'])
  assert.deepEqual([logs.at(-1)!.reason, logs.at(-1)!.silentMs], ['lost', 0], '폰이 끊김으로 끝내면 사용자가 끈 것으로 적지 않는다')
})
