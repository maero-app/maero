import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { BrowserAgent } from '../../src/main/browser-agent'
import { SecretUses } from '../../src/main/secret-use'
import { PinHub, PinStop, PIN_TTL_MS, cleanPurpose, pinResultText, type PinPage } from '../../src/main/pin-input'
import { reshuffled, type Pixels } from '../../src/main/browser-pin'
import { PIN_JS } from '../../src/main/remote/pin-client'
import { forwardArgs, makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { RemoteServer } from '../../src/main/remote/server'
import { selfPeer } from '../../src/main/remote/self-peer'
import { WidgetTokenStore } from '../../src/main/remote/widget'
import type { BrowserAction, PinInfo } from '../../src/shared/types'
import { freePort, openServer } from './helpers/port'
import { fakePad, where, type Pad } from './helpers/pin-pad'

const gone = (e: any) => e.code === 'gone'
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

function rig(pads: Record<string, Pad>) {
  const events: unknown[][] = []
  const actions: BrowserAction[] = []
  let ask: ((i: PinInfo) => void) | null = null
  const hub = new PinHub({ pollMs: 20, emit: (ch, a) => (events.push([ch, ...a]), ch === 'pin:request' && ask?.(a[0] as PinInfo)) })
  const ag = new BrowserAgent(() => ({ name: 'builtin', tab: async (a) => pads[a.id].tab }), (a) => actions.push(a), { allowed: () => false, read: async () => '' }, new SecretUses(join(mkdtempSync(join(TMP_HOME, 'u-')), 'u.jsonl')))
  ag.pin = hub
  const run = async (id: string, tool: string, p: Record<string, unknown> = {}) => {
    const r = await ag.run({ id, title: id }, 'browser_' + tool, p)
    return { text: r.content.map((c) => (c.type === 'text' ? c.text : '[그림]')).join('\n'), err: !!r.isError }
  }
  const begin = async (id: string, p: Record<string, unknown> = {}) => {
    const info = new Promise<PinInfo>((r) => (ask = r))
    const end = run(id, 'request_pin', { selector: '#pad', purpose: '간편결제 비밀번호', ...p })
    const i = await Promise.race([info, end.then((r) => assert.fail('카드가 뜨지 않음: ' + r.text))])
    return { info: i as PinInfo, end }
  }
  return { hub, events, actions, run, begin }
}

test('섞이는 숫자판: 누를 때마다 다시 찍고, 본 자리의 글쇠가 눌리며, 결과·이벤트·기록에 숫자와 좌표가 없다', async () => {
  const pad = fakePad()
  const r = rig({ a: pad })
  const { info, end } = await r.begin('a', { digits: 6 })
  assert.equal(info.origin, 'https://pay.example.com')
  const o = r.hub.open('mac', info.id)
  const code = ['8', '3', 'del', '1', '9', '7', '2', '4']
  let f = o.frame!
  const pics = new Set([f.image])
  const xy: string[] = []
  for (const k of code) {
    const before = pad.shots
    const [x, y] = where(pad, k)
    xy.push(String(x), String(y))
    const a = await r.hub.press('mac', info.id, o.token, f.seq, x, y)
    assert.equal(a.state, 'pressed')
    assert.ok(pad.shots > before + 1, '누르기 전과 뒤에 다시 찍는다')
    assert.equal(a.frame!.seq, f.seq + 1)
    f = a.frame!
    pics.add(f.image)
  }
  assert.deepEqual(pad.got, code)
  assert.equal(pics.size, code.length + 1)
  await r.hub.done('mac', info.id, o.token)
  const out = await end
  assert.equal(out.text, pinResultText('done'))
  // 도구 결과, 화면 이벤트, 동작 기록, 디스크에 남은 모든 파일
  const files: string[] = []
  const walk = (d: string) => readdirSync(d).forEach((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : files.push(readFileSync(join(d, n), 'utf8'))))
  if (existsSync(TMP_HOME)) walk(TMP_HOME)
  const trail = JSON.stringify([out, r.events, r.actions]) + files.join('\n')
  assert.ok(files.some((t) => t.includes('request_pin')), '브라우저 기록을 실제로 읽었는지')
  assert.ok(!trail.includes(o.token) && !trail.includes('data:image') && !trail.includes('"x":') && !trail.includes('8319724') && !trail.includes('319724'))
  for (const n of xy.filter((v) => v.length > 5)) assert.ok(!trail.includes(n), '좌표가 남음')
  for (const e of r.events) assert.ok(e[0] === 'pin:request' ? !('token' in (e[1] as object)) && !('frame' in (e[1] as object)) : e.slice(1).every((v) => typeof v === 'string'))
})

test('새 그림이 오기 전의 누름과 옛 그림의 누름은 받지 않는다', async () => {
  const pad = fakePad()
  const r = rig({ a: pad })
  const { info, end } = await r.begin('a')
  const o = r.hub.open('mac', info.id)
  const [x, y] = where(pad, '5')
  const [a, b] = await Promise.all([r.hub.press('mac', info.id, o.token, 1, x, y), r.hub.press('mac', info.id, o.token, 1, x, y)])
  assert.deepEqual([a.state, b.state, b.frame], ['pressed', 'stale', null])
  const old = await r.hub.press('mac', info.id, o.token, 1, x, y)
  assert.equal(old.state, 'stale')
  assert.equal(old.frame!.seq, 2)
  assert.deepEqual(pad.got, ['5'])
  // 본 뒤에 저절로 섞였으면 누르지 않고 새 그림을 준다
  pad.shuffle()
  const c = await r.hub.press('mac', info.id, o.token, 2, x, y)
  assert.equal(c.state, 'changed')
  assert.equal(c.frame!.seq, 3)
  assert.deepEqual(pad.got, ['5'])
  for (const bad of [[-0.1, 0.5], [0.5, 1.1], [NaN, 0], ['0.5', 0.5]]) await assert.rejects(r.hub.press('mac', info.id, o.token, 3, bad[0], bad[1]), /bad argument/)
  r.hub.cancel('mac', info.id, o.token)
  await end
})

test('계속 저절로 섞이면 한 번도 누르지 않고 실패한다', async () => {
  const pad = fakePad()
  const r = rig({ a: pad })
  const { info, end } = await r.begin('a')
  const o = r.hub.open('mac', info.id)
  pad.spin = true
  let seq = 1
  for (let i = 0; i < 4; i++) {
    const a = await r.hub.press('mac', info.id, o.token, seq, 0.5, 0.5)
    if (a.frame) seq = a.frame.seq
    assert.equal(a.state, i < 3 ? 'changed' : 'ended')
  }
  assert.equal((await end).text, pinResultText('unsteady'))
  assert.deepEqual(pad.got, [])
})

test('누르는 동안 AI의 호출이 막힌다: 같은 대화는 바로, 같은 탭을 여는 다른 대화도', async () => {
  const pad = fakePad({ key: 'tab1' })
  const other = fakePad({ key: 'tab2' })
  const r = rig({ a: pad, b: pad, c: other })
  const { info, end } = await r.begin('a')
  const shots = pad.shots
  for (const t of ['snapshot', 'screenshot', 'find', 'click', 'type', 'press_key', 'scroll', 'wait', 'batch', 'tabs', 'request_pin', 'navigate']) {
    const a = await r.run('a', t, { selector: '#pad', text: 'x', url: 'https://x.example', steps: [] })
    assert.ok(a.err && /직접 누르는 중/.test(a.text), t)
  }
  const b = await r.run('b', 'snapshot')
  assert.ok(b.err && /직접 누르는 중/.test(b.text))
  assert.ok(!(await r.run('c', 'snapshot')).err, '다른 탭은 그대로 쓴다')
  assert.equal(pad.shots, shots)
  assert.match((await r.run('c', 'request_pin', { selector: '#pad', purpose: 'x' })).text, /다른 숫자 입력 요청/)
  const o = r.hub.open('mac', info.id)
  r.hub.cancel('mac', info.id, o.token)
  assert.equal((await end).text, pinResultText('cancelled'))
  assert.ok(!(await r.run('a', 'snapshot')).err, '끝나면 다시 쓴다')
})

test('출처가 바뀌면 바로 멈추고, 이동은 누른 뒤 같은 사이트일 때만 끝으로 본다', async () => {
  const go = async (o: { press: boolean; url: string }) => {
    const pad = fakePad()
    const r = rig({ a: pad })
    const { info, end } = await r.begin('a')
    const c = r.hub.open('mac', info.id)
    const move = () => ((pad.url = o.url), (pad.loader = 'l2'))
    if (o.press) {
      pad.after = move
      const a = await r.hub.press('mac', info.id, c.token, 1, ...where(pad, '1'))
      assert.deepEqual(a, { state: 'ended', frame: null })
    } else move()
    const out = (await end).text
    await assert.rejects(r.hub.press('mac', info.id, c.token, 2, 0.5, 0.5), gone)
    assert.deepEqual(r.events.at(-1)![0], 'pin:resolved')
    return out
  }
  assert.equal(await go({ press: false, url: 'https://evil.example/pin' }), pinResultText('origin'))
  assert.equal(await go({ press: true, url: 'https://evil.example/pin' }), pinResultText('origin'))
  assert.equal(await go({ press: false, url: 'https://pay.example.com/next' }), pinResultText('moved'))
  assert.equal(await go({ press: true, url: 'https://pay.example.com/next' }), pinResultText('done-moved'))
})

test('암호화되지 않은 사이트와 용도 없는 요청은 카드를 띄우지 않는다', async () => {
  const pad = fakePad()
  const r = rig({ a: pad })
  assert.match((await r.run('a', 'request_pin', { selector: '#pad' })).text, /purpose/)
  for (const digits of [0, 13, 4.5, 'x']) assert.match((await r.run('a', 'request_pin', { selector: '#pad', purpose: 'x', digits })).text, /digits/)
  pad.url = 'http://pay.example.com/pin'
  assert.match((await r.run('a', 'request_pin', { selector: '#pad', purpose: 'x' })).text, /https/)
  assert.deepEqual(r.events, [])
  assert.equal(cleanPurpose(' a\u202e\n b\u0000 '), 'a b')
  assert.equal(cleanPurpose('가'.repeat(500)).length, 120)
})

test('일반 칸: 숫자를 한 글자씩 넣고 어디에도 남기지 않는다. 자릿수가 다르면 받지 않는다', async () => {
  const pad = fakePad({ mode: 'input' })
  const r = rig({ a: pad })
  const { info, end } = await r.begin('a', { digits: 6 })
  const o = r.hub.open('phone', info.id)
  assert.equal(o.frame, null)
  for (const bad of ['12345', '1234567', '12345a', 123456]) await assert.rejects(r.hub.digits('phone', info.id, o.token, bad), /bad argument/)
  assert.deepEqual(await r.hub.digits('phone', info.id, o.token, '730518'), { ok: true })
  assert.equal(pad.typed, '730518')
  const out = await end
  assert.equal(out.text, pinResultText('done'))
  assert.ok(!JSON.stringify([out, r.events, r.actions]).includes('730518'))
  assert.ok(!JSON.stringify(r.hub).includes('730518'))
})

// ── 허브만 ──

const page = (o: Partial<PinPage> = {}): PinPage => ({ mode: 'pad', origin: 'https://a.example', shot: async () => ({ image: 'data:,', w: 1, h: 1 }), press: async () => 'pressed', type: async () => {}, check: async () => {}, end: async () => {}, ...o })
async function hubWith(p: PinPage, now?: () => number) {
  const events: unknown[][] = []
  const hub = new PinHub({ pollMs: 10, now, emit: (ch, a) => events.push([ch, ...a]) })
  const end = hub.request('c1', { purpose: 'x' }, p)
  await tick()
  return { hub, events, end, id: hub.pending()[0]?.id }
}

test('배열이 통째로 바뀐 것만 새 배열로 본다: 점·누름 효과·크기 바뀜은 아니다', () => {
  const pic = (at: (c: number, r: number) => number, w = 90): Pixels => {
    const data = new Uint8Array(w * 120 * 3)
    for (let y = 0; y < 120; y++) for (let x = 0; x < w; x++) data.fill(at(Math.floor((x * 3) / w), Math.floor(y / 30)), (y * w + x) * 3, (y * w + x) * 3 + 3)
    return { w, h: 120, n: 3, data }
  }
  const a = pic((c, r) => (r * 3 + c) * 20)
  assert.equal(reshuffled(a, a), false)
  assert.equal(reshuffled(a, pic((c, r) => ((r * 3 + c + 1) % 12) * 20)), true)
  assert.equal(reshuffled(a, pic((c, r) => (r ? (r * 3 + c) * 20 : 250))), false, '윗줄만')
  assert.equal(reshuffled(a, pic((c, r) => ((r * 3 + c + 1) % 12) * 20, 96)), false, '크기')
})

test('맥과 폰: 먼저 누른 쪽만 남고, 다른 쪽의 토큰과 바꿔 쓴 토큰은 거절한다', async () => {
  const h = await hubWith(page())
  const mac = h.hub.open('mac', h.id)
  const ph = h.hub.open('phone', h.id)
  const ph2 = h.hub.open('phone', h.id)
  assert.equal(new Set([mac.token, ph.token, ph2.token, h.id]).size, 4)
  await assert.rejects(h.hub.press('phone', h.id, mac.token, 1, 0, 0), gone, '맥 토큰을 폰 길로')
  await assert.rejects(h.hub.press('phone', h.id, 'x', 1, 0, 0), gone)
  await assert.rejects(h.hub.press('phone', 'pin_x', ph.token, 1, 0, 0), gone)
  await assert.rejects(h.hub.done('phone', h.id, ph.token), /bad argument/, '아직 누르지 않았다')
  const [a, b] = await Promise.allSettled([h.hub.press('phone', h.id, ph.token, 1, 0, 0), h.hub.press('mac', h.id, mac.token, 1, 0, 0)])
  assert.equal(a.status === 'fulfilled' && a.value.state, 'pressed')
  assert.ok(b.status === 'rejected' ? gone(b.reason) : b.value.state === 'stale')
  assert.deepEqual(h.events.filter((e) => e[0] === 'pin:claimed'), [['pin:claimed', h.id, ph.view]])
  for (const f of [() => h.hub.press('mac', h.id, mac.token, 2, 0, 0), () => h.hub.press('phone', h.id, ph2.token, 2, 0, 0), async () => h.hub.open('mac', h.id), async () => h.hub.cancel('mac', h.id, mac.token)]) await assert.rejects(f, gone)
  assert.deepEqual(h.hub.pending(), [])
  await h.hub.done('phone', h.id, ph.token)
  assert.equal(await h.end, 'done')
  await assert.rejects(h.hub.press('phone', h.id, ph.token, 2, 0, 0), gone, '끝난 요청')
  assert.equal(h.hub.active, false)
})

test('취소·시간 초과·대화 닫기·오류: 정해진 코드로만 끝나고 페이지를 정리한다', async (t) => {
  let cleaned = 0
  const p = () => page({ end: async () => void cleaned++ })
  const a = await hubWith(p())
  a.hub.cancel('mac', a.id, a.hub.open('mac', a.id).token)
  assert.equal(await a.end, 'cancelled')
  const b = await hubWith(p())
  b.hub.drop('다른 대화')
  assert.ok(b.hub.active)
  b.hub.drop('c1')
  assert.equal(await b.end, 'closed')
  // 맡은 폰이 끊겨 조용하면 끝낸다
  let now = 0
  const c = await hubWith(p(), () => now)
  await c.hub.press('phone', c.id, c.hub.open('phone', c.id).token, 1, 0, 0)
  now = 91_000
  assert.equal(await c.end, 'timeout')
  const d = await hubWith(page({ press: async () => Promise.reject(new Error('Input.dispatchMouseEvent x=123 y=456')), end: async () => void cleaned++ }))
  assert.equal((await d.hub.press('mac', d.id, d.hub.open('mac', d.id).token, 1, 0, 0)).state, 'ended')
  assert.equal(await d.end, 'error')
  assert.ok(!JSON.stringify(d.events).includes('123'))
  const e = await hubWith(page({ mode: 'input', type: async () => Promise.reject(new PinStop('rejected')), end: async () => void cleaned++ }))
  assert.deepEqual(await e.hub.digits('mac', e.id, e.hub.open('mac', e.id).token, '12'), { ok: false })
  assert.equal(await e.end, 'rejected')
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const hub = new PinHub({ emit: () => {} })
  const end = hub.request('c1', { purpose: 'x' }, p())
  for (let i = 0; i < 20; i++) await Promise.resolve()
  const id = hub.pending()[0].id
  const { token } = hub.open('mac', id)
  t.mock.timers.tick(PIN_TTL_MS)
  assert.equal(await end, 'timeout')
  await assert.rejects(hub.press('mac', id, token, 1, 0, 0), gone)
  assert.equal(cleaned, 6)
})

test('끝난 뒤에 끝나는 누름: 사용자가 멈췄으면 페이지에 누르지 않는다', async () => {
  let alive: (() => boolean) | null = null
  let go!: () => void
  const h = await hubWith(page({ press: async (_x, _y, a) => ((alive = a), await new Promise<void>((r) => (go = r)), 'pressed') }))
  const { token } = h.hub.open('mac', h.id)
  const p = h.hub.press('mac', h.id, token, 1, 0, 0)
  await tick()
  assert.equal(alive!(), true)
  h.hub.cancel('mac', h.id, token)
  assert.equal(alive!(), false)
  let over = false
  void h.end.then(() => (over = true))
  await tick(20)
  assert.equal(over, false, '하던 누름이 끝난 뒤에 돌려준다')
  go()
  assert.equal((await p).state, 'ended')
  assert.equal(await h.end, 'cancelled')
})

// ── 폰 ──

function ask(ws: WebSocket, m: string, a: unknown[] = []): Promise<any> {
  const id = Math.floor(Math.random() * 1e9)
  return new Promise((res) => {
    const f = (d: any) => {
      const j = JSON.parse(d.toString())
      if (j.id === id) (ws.off('message', f), res(j))
    }
    ws.on('message', f)
    ws.send(JSON.stringify({ id, m, a }))
  })
}

test('폰: 인증된 연결만. 토큰 없음·위젯 토큰·이 맥에서 연 연결·출처 불명은 누를 수 없다', async () => {
  const TOKEN = 'ab'.repeat(32)
  const widgets = new WidgetTokenStore(join(mkdtempSync(join(TMP_HOME, 'w-')), 'w.json'))
  const widget = widgets.add('시험').token
  const h = await hubWith(page())
  const pin: RemoteBackend['pin'] = {
    pending: () => h.hub.pending(), open: (i) => h.hub.open('phone', i), press: (i, t, s, x, y) => h.hub.press('phone', i, t, s, x, y),
    digits: (i, t, v) => h.hub.digits('phone', i, t, v), done: (i, t) => h.hub.done('phone', i, t), cancel: (i, t) => h.hub.cancel('phone', i, t)
  }
  const serve = async (peer: any, run: (port: number) => Promise<void>) => {
    const port = freePort()
    const s = new RemoteServer({ port, token: () => TOKEN, call: makeCall({ pin } as unknown as RemoteBackend), selfPeer: peer, widget: { tokens: widgets }, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], listNames: () => [], isPeerAllowed: () => true } as never)
    await openServer(s)
    try {
      await run(port)
    } finally {
      await s.stop()
    }
  }
  const dial = (port: number, headers: Record<string, string>) =>
    new Promise<WebSocket | number>((res) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers })
      ws.on('open', () => res(ws))
      ws.on('unexpected-response', (_q, r) => res(r.statusCode ?? 0))
      ws.on('error', () => {})
    })
  const good = { Authorization: `Bearer ${TOKEN}` }
  await serve(async () => 'other', async (port) => {
    assert.ok(((await dial(port, {})) as number) >= 401)
    assert.equal(await dial(port, { Authorization: `Bearer ${widget}` }), 403)
  })
  for (const peer of [selfPeer, async () => 'unknown'])
    await serve(peer, async (port) => {
      const ws = (await dial(port, good)) as WebSocket
      for (const [m, a] of [['pin.open', [h.id]], ['pin.press', [h.id, 't', 1, 0, 0]], ['pin.digits', [h.id, 't', '1']], ['pin.done', [h.id, 't']]] as [string, unknown[]][]) assert.ok((await ask(ws, m, a)).err, m)
      ws.close()
    })
  assert.equal(h.events.length, 1)
  await serve(async () => 'other', async (port) => {
    const ws = (await dial(port, good)) as WebSocket
    assert.equal((await ask(ws, 'pin.pending')).r[0].id, h.id)
    const o = (await ask(ws, 'pin.open', [h.id])).r
    assert.equal((await ask(ws, 'pin.press', [h.id, o.token, 1, 0.5, 0.5])).r.state, 'pressed')
    assert.ok((await ask(ws, 'pin.press', [h.id, o.token, 1])).err, '인자 수')
    assert.equal((await ask(ws, 'pin.done', [h.id, o.token])).r.ok, true)
    const late = await ask(ws, 'pin.press', [h.id, o.token, 2, 0.5, 0.5])
    assert.equal(late.code, 'gone')
    ws.close()
  })
  assert.equal(await h.end, 'done')
  assert.deepEqual(forwardArgs('pin:resolved', ['i', 'done']), ['i', 'done'])
  await assert.rejects(async () => makeCall({} as RemoteBackend)('pin.open', ['x']), /not allowed/)
})

test('AI가 쓰는 도구 목록에는 요청만 있고 누르는 도구가 없다', () => {
  const src = readFileSync(join(process.cwd(), 'src/mcp/bridge-server.ts'), 'utf8')
  assert.deepEqual([...src.matchAll(/name: '(\w*pin\w*)'/g)].map((m) => m[1]).filter((n) => /pin/.test(n) && !/spin|ping/.test(n)), ['browser_request_pin'])
  assert.ok(!/pinHub|\.pin\.(open|press|digits|done)/.test(readFileSync(join(process.cwd(), 'src/main/orchestrator.ts'), 'utf8')))
  for (const w of ['localStorage', 'sessionStorage', 'console.', 'fetch(']) assert.ok(!PIN_JS.includes(w), w)
})
