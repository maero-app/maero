import './helpers/tmp-home'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { BrowserAgent } from '../../src/main/browser-agent'
import { ComputerAgent } from '../../src/main/computer-agent'
import { RemoteServer } from '../../src/main/remote/server'
import { detectAddresses } from '../../src/main/remote/net'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'
import { freePort, openServer } from './helpers/port'

// 도구는 버튼 글자나 앱 이름을 보고 묻거나 막지 않는다 (사용자 결정, 2026-12-24). 원격 접속의 보호는 그대로다.

const actor = { id: 'bypass', title: '작업자' }
const all = (r: any) => (r.content ?? []).map((c: any) => c.text ?? '').join('\n')
const bin = chromeBin()
const skip = !bin ? 'Chrome 없음' : false
let chrome: Chrome
let srv: http.Server
let base = ''

const PAGES: Record<string, string> = {
  '/pay': `<form onsubmit="document.title='SENT';return false"><input id="memo" aria-label="메모"><button id="go">결제하기</button></form>`,
  '/js': `<div><input id="memo" aria-label="받는 사람" onkeydown="if(event.key==='Enter')document.title='SENT'"><button id="go" type="button" onclick="document.title='SENT'">송금</button></div>`,
  '/login': `<form onsubmit="document.title='SENT';return false"><input id="memo" aria-label="아이디"><input type="password" id="pw" aria-label="비밀번호"><button id="go">로그인</button></form><button>주문 내역 삭제</button>`
}

before(async () => {
  if (!bin) return
  srv = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><title>READY</title><body>${PAGES[req.url ?? ''] ?? ''}`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
  chrome = await launchChrome(bin)
})
after(async () => {
  await chrome?.close()
  srv?.close()
})

// ── 1. 브라우저 버튼·Enter·submit ──

const sent = async () => (await chrome.tab.title()) === 'SENT'
for (const path of Object.keys(PAGES))
  test(`버튼·Enter·submit은 글자와 상관없이 그대로 눌린다 (${path})`, { skip }, async () => {
    const ag = new BrowserAgent(() => ({ name: 'builtin', tab: async () => chrome.tab }), () => {}, { allowed: () => false, read: async () => '' })
    for (const [m, p] of [
      ['browser_click', { selector: '#go' }],
      ['browser_type', { selector: '#memo', text: 'a', submit: true }],
      ['browser_batch', { actions: [{ action: 'type', selector: '#memo', text: 'a' }, { action: 'press_key', key: 'Enter' }] }]
    ] as const) {
      await ag.run(actor, 'browser_navigate', { url: base + path })
      assert.equal(await sent(), false)
      const r = await ag.run(actor, m, p)
      assert.ok(!r.isError, all(r))
      assert.equal(await sent(), true, m)
    }
  })

// ── 2. Mac 앱 제어 ──

test('터미널·스크립트 편집기도 그대로 되고, 암호 앱과 마에로는 다른 이름으로 불러도 조용히 거부된다', async () => {
  const run = async (app: string, bundle: string) => {
    const agent: any = new ComputerAgent()
    agent.resolveApp = async () => [bundle]
    const engine: string[] = []
    agent.callEngine = async (t: string) => (engine.push(t), { content: [{ type: 'text', text: 'ok' }] })
    const r = await agent.call(actor, 'computer_type_text', { app, text: 'x' })
    agent.dispose()
    return { ok: !r.isError, typed: engine.includes('type_text') }
  }
  for (const [app, bundle] of [['Terminal', 'com.apple.Terminal'], ['내 도구', 'com.googlecode.iterm2'], ['Script Editor', 'com.apple.ScriptEditor2']]) assert.deepEqual(await run(app, bundle), { ok: true, typed: true }, app)
  for (const [app, bundle] of [['내 도구', 'com.apple.keychainaccess'], ['/tmp/link.app', 'com.apple.Passwords']]) assert.deepEqual(await run(app, bundle), { ok: false, typed: false }, bundle)
})

// ── 3. 원격 접속 ──

const TS = { address: '100.64.0.1', kind: 'tailscale' as const, iface: 'utun5' }
const reach = (port: number, host: string) =>
  new Promise<number>((res) => http.get({ host: '127.0.0.1', port, path: '/api/status', headers: { Host: host } }, (r) => (r.resume(), res(r.statusCode ?? 0))).on('error', () => res(0)))

test('tailscale 모드: 와이파이(LAN) 주소에는 열지 않고, Tailscale 주소는 연다', async () => {
  for (const [kind, open] of [['lan', false], ['tailscale', true]] as const) {
    const port = freePort()
    const s = new RemoteServer({ port, token: () => 'a'.repeat(64), call: async () => null, listAddrs: () => [{ address: '127.0.0.1', kind, iface: 'x' }], listNames: () => [], isPeerAllowed: () => true })
    await openServer(s)
    try {
      assert.equal((await reach(port, `127.0.0.1:${port}`)) !== 0, open, kind)
      assert.equal(s.status().addresses.length, open ? 1 : 0)
    } finally {
      await s.stop()
    }
  }
})

test('주소 찾기: Tailscale IPv6가 붙은 인터페이스가 있으면 다른 VPN의 100.x 주소는 Tailscale로 보지 않는다', () => {
  const v4 = (address: string) => ({ address, family: 'IPv4', internal: false })
  const ifs: any = { utun5: [v4(TS.address), { address: 'fd7a:115c:a1e0::1', family: 'IPv6', internal: false }], utun8: [v4('100.127.255.254')], en0: [v4('192.168.1.2')] }
  assert.deepEqual((detectAddresses as any)(ifs), [TS, { address: '192.168.1.2', kind: 'lan', iface: 'en0' }])
  // 표시가 없으면(IPv6를 끈 Tailscale) 예전처럼 대역으로 본다: 폰 접속이 끊기지 않게
  assert.deepEqual((detectAddresses as any)({ utun5: [v4(TS.address)] }), [TS])
})
