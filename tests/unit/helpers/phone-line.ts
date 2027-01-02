// 시험용: 폰 웹앱을 진짜 크롬에 띄우고, 가짜 맥과의 사이에 느리고 잘 끊기는 회선을 둔다.
// 가짜 맥은 /app.js가 부르는 것 가운데 대화 목록·내용·보내기만 흉내 낸다. 포트는 빈 것을 쓴다.
import http from 'node:http'
import { connect, createServer, type Socket } from 'node:net'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import { SendOnce } from '../../../src/main/remote/send-once'
import { chromeBin, launchChrome } from './cdp-chrome'

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
export type Assets = Record<string, { body: string | Buffer; type: string }>
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const id = (n: number): string => `${String(n).repeat(8)}-1111-4111-8111-111111111111`
export const CHAT = id(1)
export const OTHER = id(2)

export interface Line {
  /** 한 방향 지연 */
  delay: number
  /** 덩어리마다 이만큼 더 늦을 확률과 그 시간 (손실 뒤 재전송, LTE의 순간 지연) */
  stall: number
  stallMs: number
}

export async function openPhone(assets: Assets, line: Line = { delay: 20, stall: 0, stallMs: 0 }, extra?: (m: string, a: Any[]) => unknown) {
  const sent: string[] = []
  const items: Any[] = [{ type: 'user', text: '안녕' }, ...Array.from({ length: 30 }, (_, i) => ({ type: 'text', key: 'k' + i, msgId: 'm' + i, text: `본문입니다 ${i}` }))]
  const calls: [string, Any[]][] = []
  const links: Any[] = []
  let statusMs = 0
  let dropReply = false
  let wsStuck = false
  const once = new SendOnce(() => Date.now() + 3600_000)
  const chats = [1, 2].map((n) => ({ id: id(n), thread: id(n + 4), title: n === 1 ? '대화 하나' : '대화 둘', role: 'orchestrator', agent: 'claude', profile: 'default', status: 'done', cwd: '/x', favorite: false }))
  const reply = (m: string, a: Any[]): unknown => {
    calls.push([m, a])
    const x = extra?.(m, a)
    if (x !== undefined) return x
    if (m === 'chat.list') return chats
    if (m === 'chat.page') return { events: a[0] === CHAT ? items : [{ type: 'text', key: 'o', msgId: 'o', text: '둘째 본문' }], cursor: null }
    if (m === 'chat.send' || m === 'chat.enqueue') return once.run(a[4], a[5], () => { sent.push(a[1]); items.push({ type: 'user', text: a[1] }); return null })
    if (m === 'projects.list') return { projects: [], last: null }
    if (m === 'ui.link') { links.push(...a[0]); return null }
    if (m.startsWith('lock.')) return { on: false, open: false, gap: 300000, can: true }
    return /^(chats\.list|chat\.queue|history\.list|perm\.pending|secret\.pending|session\.unread|snippets\.list|agents\.list)$/.test(m) ? [] : null
  }
  const mac = http.createServer(async (q, r) => {
    const p = (q.url ?? '/').split('?')[0]
    if (p.startsWith('/api/')) {
      if (p === '/api/status') await sleep(statusMs)
      return void r.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    }
    if (p === '/') wsStuck = false // WebKit 308073: 새로고침하면 풀린다
    const a = assets[p === '/' ? '/index.html' : p]
    if (!a) return void r.writeHead(404).end()
    r.writeHead(200, { 'content-type': a.type, 'cache-control': 'no-store' }).end(a.body)
  })
  const wss = new WebSocketServer({ server: mac })
  wss.on('connection', (w: WebSocket) => w.on('message', async (d) => {
    const { id: n, m, a } = JSON.parse(String(d))
    let out: object
    try { const r = reply(m, a); out = { id: n, r: r instanceof Promise ? await r : r } } catch (e) { out = { id: n, err: (e as Error).message, code: (e as Any).code } }
    if (!(dropReply && m === 'chat.send')) w.send(JSON.stringify(out))
  }))
  await new Promise<void>((r) => mac.listen(0, '127.0.0.1', r))

  /** dead: 이미 붙어 있던 연결은 아무것도 지나가지 않는다. wsStuck: 새 WebSocket만 멈추고 HTTP는 지나간다 */
  const pipes = new Set<{ dead: boolean; a: Socket; b: Socket }>()
  const way = (from: Socket, to: Socket, p: { dead: boolean }, up: boolean): void => {
    let free = 0
    from.on('data', (d) => {
      if (up && wsStuck && d.includes('GET /ws')) p.dead = true
      // 한 줄 회선: 앞 덩어리가 늦으면 뒤도 늦다
      const at = Math.max(Date.now() + line.delay + (Math.random() < line.stall ? line.stallMs : 0), free)
      free = at
      setTimeout(() => { if (!p.dead && to.writable) to.write(d) }, at - Date.now())
    })
    from.on('close', () => { if (!p.dead) setTimeout(() => to.destroy(), line.delay) })
    from.on('error', () => {})
  }
  const proxy = createServer((a) => {
    const b = connect((mac.address() as AddressInfo).port, '127.0.0.1')
    const p = { dead: false, a, b }
    pipes.add(p)
    a.on('close', () => pipes.delete(p))
    way(a, b, p, true)
    way(b, a, p, false)
  })
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r))

  const c = await launchChrome(chromeBin()!)
  const js = async (e: string): Promise<Any> => {
    const r: Any = await c.tab.cdp('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true, userGesture: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (e: string, ms = 20_000): Promise<number> => {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      // 화면이 바뀌는 순간에 물으면 크롬이 답을 주지 않을 때가 있다: 그 물음만 버리고 다시 묻는다
      if (await Promise.race([js(e).catch(() => false), sleep(3000)])) return Date.now() - t0
      await sleep(25)
    }
    throw new Error('시간 안에 되지 않음: ' + e)
  }
  await c.tab.cdp('Page.enable')
  await c.tab.cdp('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 1, mobile: true })
  await c.tab.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.__h=false;Object.defineProperty(document,'hidden',{get:()=>window.__h});window.__socks=0;{const W=WebSocket;window.WebSocket=class extends W{constructor(...a){super(...a);window.__socks++}}}try{sessionStorage.__loads=+(sessionStorage.__loads||0)+1}catch(e){}` })
  await c.tab.cdp('Page.navigate', { url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}/` })
  const has = (t: string): string => `document.body && document.body.innerText.includes(${JSON.stringify(t)})`
  await until(has('대화 하나'))
  await js(`document.dispatchEvent(new CustomEvent('maero:open-chat',{detail:'${CHAT}'}))`)
  await until(has('본문입니다 29'))
  await sleep(600)
  const fire = (hidden: boolean): string => `__h=${hidden};document.dispatchEvent(new Event('visibilitychange'))`
  return {
    cdp: c.tab.cdp, js, until, has, sent, items, calls, links, line, wss,
    set: (o: { statusMs?: number; dropReply?: boolean; wsStuck?: boolean }) => {
      statusMs = o.statusMs ?? statusMs
      dropReply = o.dropReply ?? dropReply
      wsStuck = o.wsStuck ?? wsStuck
    },
    emit: (e: string, ...a: unknown[]) => { for (const w of wss.clients) w.send(JSON.stringify({ e, a })) },
    /** 붙어 있던 연결을 죽인다. tell: 폰이 끊긴 것을 통보받는다 */
    kill: (tell: boolean) => { for (const p of pipes) { p.dead = true; p.b.destroy(); if (tell) p.a.destroy() } },
    leave: async () => { await js(fire(true)); await sleep(300) },
    /** 앱으로 돌아온다. 지켜보는 동안 대화가 비거나 "불러오지 못했어요"가 보인 순간을 센다 */
    back: () => js(`(()=>{window.__bad=[];window.__socks=0;const t0=performance.now();window.__iv=setInterval(()=>{const m=document.querySelector('#msgs').innerText;const b=!m.includes('본문')?'빔':/불러오지 못했/.test(document.body.innerText)?'실패 글':'';if(b&&!__bad.includes(b))__bad.push(b)},10);${fire(false)};window.dispatchEvent(new Event('pageshow'))})()`),
    close: async () => { await c.close(); for (const p of pipes) { p.a.destroy(); p.b.destroy() } wss.close(); proxy.close(); mac.closeAllConnections(); mac.close() }
  }
}
export type Phone = Awaited<ReturnType<typeof openPhone>>
