// 폰 경로의 시간 (시험에만 있는 시간 기록): 실제 RemoteServer·WebSocket·폰 시트(PIN_JS)를 내장 엔진의 숫자판에 잇고,
// 사이에 느린 회선을 흉내 내는 TCP 중계를 둔다. 폰 화면은 이 맥의 Chromium 창이라 아이폰의 풀기·그리기 시간과는 다르다.
//   PIN_SPEED=1 node scripts/browser-e2e.mjs builtin 18
import { BrowserWindow, session } from 'electron'
import { connect, createServer, type Socket } from 'node:net'
import type { TabProvider } from '../../src/main/agent-tab'
import { PinHub } from '../../src/main/pin-input'
import { lightFrame } from '../../src/main/pin-image'
import { sessionCookieValue } from '../../src/main/remote/auth'
import { PIN_CSS, PIN_JS } from '../../src/main/remote/pin-client'
import { RemoteServer } from '../../src/main/remote/server'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import type { PinFrame, PinInfo } from '../../src/shared/types'
import { freePort, openServer } from '../unit/helpers/port'
import { BASE, kit, ok, sleep, test } from './browser-kit'
import { find } from './pin-scenario'

const q = (l: number[], p: number) => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * p))] ?? 0
const line = (name: string, l: number[], unit = 'ms') => `     ${name}: 중간 ${Math.round(q(l, 0.5))}${unit}, p90 ${Math.round(q(l, 0.9))}${unit} (${l.length}번)`

/** 한쪽 방향: ms만큼 늦게, 초당 bps비트로 차례대로 보낸다 */
function slowly(from: Socket, to: Socket, ms: number, bps: number): void {
  let free = 0
  from.on('data', (d) => {
    // 큰 덩어리도 마지막 바이트가 닿는 때에 맞춘다
    free = Math.max(free, Date.now()) + (bps ? (d.length * 8000) / bps : 0)
    setTimeout(() => to.writable && to.write(d), free + ms - Date.now())
  })
  from.on('close', () => setTimeout(() => to.destroy(), ms + 50))
  from.on('error', () => to.destroy())
}

export function pinPhone(provider: () => TabProvider, done: (id: string) => void): void {
  if (!process.env.PIN_SPEED) return
  const light = process.env.PIN_BASE ? <T extends PinFrame | null>(f: T): T => f : lightFrame
  const { ag, call } = kit(provider)
  let asked: ((i: PinInfo) => void) | null = null
  const hub = new PinHub({ emit: (ch, a) => ch === 'pin:request' && asked?.(a[0] as PinInfo) })
  ag.pin = hub

  for (const [name, url, ms, bps, n] of [
    ['빠른 회선, 단색 판', '/pin', 0, 0, 20],
    ['왕복 80ms·5Mbps, 단색 판', '/pin', 40, 5e6, 20],
    ['빠른 회선, 무늬 판', '/pin?look=1', 0, 0, 12],
    ['왕복 80ms·5Mbps, 무늬 판', '/pin?look=1', 40, 5e6, 12]
  ] as const)
    test(`18 폰 속도: ${name}`, async () => {
      let raw: PinFrame | null = null
      const mac: number[] = []
      const pin = {
        pending: () => hub.pending(),
        open: (i: unknown) => ((o) => ((raw = o.frame), { ...o, frame: light(o.frame) }))(hub.open('phone', i)),
        press: async (i: unknown, t: unknown, s: unknown, x: unknown, y: unknown) => {
          const at = performance.now()
          const r = await hub.press('phone', i, t, s, x, y)
          if (r.frame) raw = r.frame
          const out = { ...r, frame: light(r.frame) }
          mac.push(performance.now() - at)
          return out
        },
        done: (i: unknown, t: unknown) => hub.done('phone', i, t),
        cancel: (i: unknown, t: unknown) => hub.cancel('phone', i, t),
        digits: async () => ({ ok: false })
      } as unknown as RemoteBackend['pin']
      const token = 'ab'.repeat(32)
      const port = freePort()
      const srv = new RemoteServer({ port, token: () => token, call: makeCall({ pin } as RemoteBackend), selfPeer: async () => 'other', listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], listNames: () => [], isPeerAllowed: () => true } as never)
      await openServer(srv)
      const relay = createServer((c) => {
        const s = connect(port, '127.0.0.1')
        c.setNoDelay(true)
        s.setNoDelay(true)
        slowly(c, s, ms, bps)
        slowly(s, c, ms, bps)
      })
      const way = await new Promise<number>((r) => relay.listen(0, '127.0.0.1', () => r((relay.address() as { port: number }).port)))
      const ses = session.fromPartition('pin-phone-' + way)
      const w = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { session: ses, contextIsolation: true, sandbox: true, backgroundThrottling: false } })
      try {
        const site = `http://127.0.0.1:${way}`
        await ses.cookies.set({ url: site, name: 'ride_remote', value: sessionCookieValue(token) })
        await w.loadURL(site + '/pin.js')
        await w.webContents.insertCSS(':root{--acc:#5e6ad2;--acc-soft:#ebedfa;--line:#ccc}' + PIN_CSS)
        await w.webContents.executeJavaScript(PIN_JS + ';0')
        await w.webContents.executeJavaScript(`new Promise((ok, no) => {
          const ws = new WebSocket('ws://' + location.host + '/ws'), pend = {}
          let id = 0
          window.__s = {}
          ws.onmessage = (m) => { const at = performance.now(), d = JSON.parse(m.data), p = pend[d.id]; if (!p) return; __s.recv = at; __s.bytes = m.data.length; d.err ? p[1](new Error(d.err)) : p[0](d.r) }
          RidePin.init({ rpc: (m, a) => new Promise((r, j) => { pend[++id] = [r, j]; __s.sent = performance.now(); ws.send(JSON.stringify({ id, m, a })) }) })
          // 한 번 누르고, 표시가 그려진 때와 새 그림이 그려진 때를 잰다
          window.__tap = async (x, y) => {
            const img = document.querySelector('.pin-pad img'), b = img.getBoundingClientRect(), was = img.src
            const frame = () => new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => r(performance.now()); c.port2.postMessage(0) }))
            const t = performance.now(), o = { clientX: b.left + b.width * x, clientY: b.top + b.height * y, bubbles: true }
            const fresh = new Promise((r) => new MutationObserver((l, me) => { if (img.src !== was) { me.disconnect(); r() } }).observe(img, { attributes: true }))
            img.dispatchEvent(new PointerEvent('pointerdown', o)); img.dispatchEvent(new PointerEvent('click', o))
            const shown = document.querySelector('.pin-tap') ? (await frame()) - t : null
            const lost = await Promise.race([fresh.then(() => false), new Promise((r) => setTimeout(() => r(true), 4000))])
            if (lost) return null
            const d0 = performance.now(); await img.decode(); const d1 = performance.now()
            const end = await frame()
            return { shown, all: end - t, net: __s.recv - __s.sent, bytes: __s.bytes, decode: d1 - d0, draw: end - __s.recv }
          }
          ws.onopen = () => ok(0); ws.onerror = () => no(new Error('ws'))
        })`)
        await call('ph', 'navigate', { url: BASE + url })
        const got = new Promise<PinInfo>((r) => (asked = r))
        const end = call('ph', 'request_pin', { purpose: '시험', selector: '#pad' }, 38000)
        const info = await got
        await w.webContents.executeJavaScript(`RidePin.event('pin:request', [${JSON.stringify(info)}])`)
        await sleep(900)
        const all: Record<string, number[]> = { shown: [], all: [], net: [], bytes: [], decode: [], draw: [] }
        const trip: number[] = []
        for (let i = 0; i < n; i++) {
          const at = find(raw!, String(i % 10))
          const r = await w.webContents.executeJavaScript(`__tap(${at.x}, ${at.y})`)
          ok(r, '새 그림이 오지 않음')
          for (const k of Object.keys(all)) if (r[k] !== null) all[k].push(r[k])
          trip.push(r.net - mac[mac.length - 1])
          await sleep(230) // 새 그림 직후의 누름은 받지 않는다
        }
        hub.cancel('phone', info.id, await tokenOf(hub))
        await end
        console.log([all.shown.length ? line('누름 표시가 그려질 때까지', all.shown) : '     누름 표시: 없음', line('전체(누름→새 그림이 그려짐)', all.all), line('맥 처리', mac), line('전송(왕복)', trip), line('받은 크기', all.bytes.map((v) => v / 1024), 'KB'), line('폰에서 받은 뒤 풀고 그리기', all.draw), line('  그중 풀기', all.decode)].join('\n'))
      } finally {
        w.destroy()
        relay.close()
        await srv.stop()
        done('ph')
      }
    })
}

/** 시험을 끝내려고 지금 맡은 화면의 토큰을 꺼낸다 */
const tokenOf = async (h: PinHub): Promise<string> => (h as unknown as { cur: { owner: string } }).cur.owner
