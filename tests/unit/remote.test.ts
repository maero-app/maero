import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { WebSocket } from 'ws'
import { isAllowedPeer, isPrivateLanIp, isTailscaleIp } from '../../src/main/remote/net'
import { RateLimiter, sessionCookieValue } from '../../src/main/remote/auth'
import { RemoteServer } from '../../src/main/remote/server'
import { forwardArgs, makeCall, sanitizeInfo } from '../../src/main/remote/service'
import type { RemoteBackend } from '../../src/main/remote/service'
import type { ChatInfo } from '../../src/shared/types'
import { freePort, openServer } from './helpers/port'

const TOKEN = 'ab'.repeat(32)

const info: ChatInfo = { id: 'c1', agent: 'claude', profile: 'default', cwd: '/Users/x/secret-dir', title: '메인', role: 'orchestrator', status: 'running', rulesInjected: 'RULES', commandLine: 'claude --foo', sessionId: 'sid' }
const responded: [string, string][] = []
const backend: RemoteBackend = {
  chatList: () => [info],
  chatHistory: () => [{ type: 'user', text: 'hi', prepended: false, attachments: [{ name: 'a', mime: 'x', size: 1, kind: 'file', path: '/tmp/a' }] }],
  chatSend: () => {},
  chatEnqueue: () => {},
  chatStop: () => {},
  chatClose: () => {},
  chatQueue: () => [],
  permPending: () => [],
  permRespond: (id, d) => void responded.push([id, d])
}

async function withServer(fn: (port: number, srv: RemoteServer) => Promise<void>, opts: { peerOk?: boolean } = {}) {
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call: makeCall(backend), listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => opts.peerOk ?? true })
  await openServer(srv)
  try {
    await fn(port, srv)
  } finally {
    await srv.stop()
  }
}

function get(port: number, path: string, headers: Record<string, string> = {}, method = 'GET', body?: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path, method, headers: { ...headers, ...(body ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}) } }, (res) => {
      let b = ''
      res.on('data', (c) => (b += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: b }))
    })
    r.on('error', reject)
    r.end(body)
  })
}
const bearer = { Authorization: `Bearer ${TOKEN}` }

test('주소 판별: Tailscale·사설 LAN만 허용, 공인·루프백은 거부', () => {
  for (const ip of ['100.64.0.2', '100.64.0.1', '100.127.255.254', '192.168.1.2', '10.0.0.2', '172.16.0.1', '172.31.255.254', '::ffff:192.168.1.1']) assert.ok(isAllowedPeer(ip), ip)
  for (const ip of ['8.8.8.8', '100.63.0.1', '100.128.0.1', '172.15.0.1', '172.32.0.1', '127.0.0.1', '0.0.0.0', '169.254.1.1', '::1', '', undefined, '999.1.1.1']) assert.ok(!isAllowedPeer(ip), String(ip))
  assert.ok(isTailscaleIp('100.64.0.2') && !isPrivateLanIp('100.64.0.2'))
})

test('토큰 없이는 401, 틀린 토큰도 401, 맞는 토큰은 200', async () => {
  await withServer(async (port) => {
    assert.equal((await get(port, '/')).status, 401)
    assert.equal((await get(port, '/api/status')).status, 401)
    assert.equal((await get(port, '/api/status', { Authorization: 'Bearer wrong' })).status, 401)
    assert.equal((await get(port, '/', bearer)).status, 200)
    assert.equal((await get(port, '/api/status', bearer)).status, 200)
  })
})

test('쿠키 로그인: /auth 성공 시 HttpOnly 쿠키, 쿠키에 토큰 원문이 없다', async () => {
  await withServer(async (port) => {
    const bad = await get(port, '/auth', { 'Content-Type': 'application/json' }, 'POST', JSON.stringify({ token: 'nope' }))
    assert.equal(bad.status, 401)
    const ok = await get(port, '/auth', { 'Content-Type': 'application/json' }, 'POST', JSON.stringify({ token: TOKEN }))
    assert.equal(ok.status, 200)
    const cookie = String(ok.headers['set-cookie']?.[0])
    assert.match(cookie, /HttpOnly/)
    assert.match(cookie, /SameSite=Strict/)
    assert.ok(!cookie.includes(TOKEN))
    assert.ok(cookie.includes(sessionCookieValue(TOKEN)))
    assert.equal((await get(port, '/api/status', { Cookie: cookie.split(';')[0] })).status, 200)
    // 토큰이 바뀌면(재발급) 같은 쿠키는 무효
    assert.notEqual(sessionCookieValue(TOKEN), sessionCookieValue('cd'.repeat(32)))
  })
})

test('허용되지 않은 출발지 IP는 토큰이 맞아도 403', async () => {
  await withServer(
    async (port) => {
      assert.equal((await get(port, '/', bearer)).status, 403)
      assert.equal((await get(port, '/app.js')).status, 403)
    },
    { peerOk: false }
  )
})

test('Host가 열어 둔 IP가 아니면 421 (DNS rebinding 방어), Origin이 다르면 /auth 403', async () => {
  await withServer(async (port) => {
    assert.equal((await get(port, '/', { ...bearer, Host: 'evil.example.com' })).status, 421)
    const o = await get(port, '/auth', { 'Content-Type': 'application/json', Origin: 'http://evil.example.com' }, 'POST', JSON.stringify({ token: TOKEN }))
    assert.equal(o.status, 403)
  })
})

test('요청 크기 제한과 보안 헤더', async () => {
  await withServer(async (port) => {
    const big = await get(port, '/auth', { 'Content-Type': 'application/json' }, 'POST', JSON.stringify({ token: 'x'.repeat(10_000) })).catch(() => ({ status: 413 }))
    assert.equal(big.status, 413)
    const r = await get(port, '/', bearer)
    assert.match(String(r.headers['content-security-policy']), /default-src 'none'/)
    assert.equal(r.headers['x-content-type-options'], 'nosniff')
    assert.equal(r.headers['x-frame-options'], 'DENY')
    assert.equal(r.headers['cache-control'], 'no-store')
    assert.ok(!r.body.includes(TOKEN))
  })
})

test('틀린 시도가 반복되면 429로 잠근다 (맞는 토큰도 잠금 중에는 거부)', async () => {
  await withServer(async (port) => {
    for (let i = 0; i < 5; i++) await get(port, '/api/status', { Authorization: 'Bearer wrong' })
    const r = await get(port, '/api/status', bearer)
    assert.equal(r.status, 429)
    assert.ok(r.headers['retry-after'])
  })
  const rl = new RateLimiter(2, 1000, 5000, () => 0)
  rl.fail('a')
  assert.equal(rl.blocked('a'), 0)
  rl.fail('a')
  assert.ok(rl.blocked('a') > 0)
  assert.equal(rl.blocked('b'), 0)
})

function wsCall(ws: WebSocket, m: string, a: unknown[] = []): Promise<any> {
  return new Promise((resolve) => {
    const id = Math.floor(Math.random() * 1e6)
    const h = (d: Buffer) => {
      const j = JSON.parse(d.toString())
      if (j.id === id) (ws.off('message', h), resolve(j))
    }
    ws.on('message', h)
    ws.send(JSON.stringify({ id, m, a }))
  })
}

test('WebSocket: 인증 없이는 거부, 인증되면 허용된 메서드만 동작하고 경로·명령줄은 가려진다', async () => {
  await withServer(async (port, srv) => {
    const noOrigin = new WebSocket(`ws://127.0.0.1:${port}/ws`)
    assert.equal(await new Promise<number>((r) => (noOrigin.on('unexpected-response', (_q, res) => r(res.statusCode ?? 0)), noOrigin.on('error', () => {}))), 403)
    const anon = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: `http://127.0.0.1:${port}` } })
    const code = await new Promise<number>((r) => (anon.on('unexpected-response', (_q, res) => r(res.statusCode ?? 0)), anon.on('error', () => {})))
    assert.equal(code, 401)

    const evil = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { ...bearer, Origin: 'http://evil.example.com' } })
    assert.equal(await new Promise<number>((r) => (evil.on('unexpected-response', (_q, res) => r(res.statusCode ?? 0)), evil.on('error', () => {}))), 403)

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: bearer })
    await new Promise((r) => ws.on('open', r))
    assert.equal(srv.status().devices, 1)
    const list = await wsCall(ws, 'chat.list')
    assert.equal(list.r[0].cwd, '')
    assert.equal(list.r[0].commandLine, '')
    assert.equal(list.r[0].rulesInjected, '')
    assert.ok(!JSON.stringify(list).includes('secret-dir'))
    const hist = await wsCall(ws, 'chat.history', ['c1'])
    // 첨부는 서버 경로 없이 이름·종류·크기·URL만 남는다
    assert.ok(!JSON.stringify(hist.r[0].attachments).includes('/tmp/a'))
    assert.equal(hist.r[0].attachments[0].path, undefined)
    assert.equal((await wsCall(ws, 'chat.close', ['c1'])).r, null)
    assert.match((await wsCall(ws, 'nope')).err, /unknown/)
    assert.match((await wsCall(ws, 'perm.respond', ['p1', 'always'])).err, /not allowed/)
    assert.match((await wsCall(ws, 'perm.respond', ['p1', 'bogus'])).err, /not allowed/)
    await wsCall(ws, 'perm.respond', ['p1', 'once'])
    await wsCall(ws, 'perm.respond', ['p2', 'deny'])
    assert.deepEqual(responded, [['p1', 'once'], ['p2', 'deny']])

    // 이벤트 전달 + 토큰 마스킹
    const got = new Promise<string>((r) => ws.once('message', (d) => r(d.toString())))
    srv.broadcast('chat:info', [{ note: `leak ${TOKEN}` }])
    assert.ok(!(await got).includes(TOKEN))
    ws.close()
  })
})

test('폰으로 보내는 이벤트는 허용된 채널만, 정보에서 로컬 경로를 뺀다', () => {
  assert.equal(forwardArgs('voice:event', []), null)
  assert.equal(forwardArgs('browser:agent', [{}]), null)
  assert.equal((forwardArgs('chat:info', [info]) as ChatInfo[])[0].cwd, '')
  assert.equal(sanitizeInfo(info).sessionId, undefined)
})

test('MagicDNS Host는 허용하고 https Origin·Secure 쿠키·HSTS를 쓴다, 임의 Host는 계속 421', async () => {
  const name = 'mac.tail1234.ts.net'
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call: makeCall(backend), listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], listNames: () => [name], isPeerAllowed: () => true })
  await openServer(srv)
  try {
    const h = { Host: name, 'Tailscale-User-Login': 'someone@example.com' }
    // 프록시 헤더는 인증으로 인정하지 않는다
    assert.equal((await get(port, '/api/status', h)).status, 401)
    const ok = await get(port, '/api/status', { ...h, ...bearer })
    assert.equal(ok.status, 200)
    assert.match(String(ok.headers['strict-transport-security']), /max-age/)
    assert.match(String(ok.headers['content-security-policy']), new RegExp(`wss://${name}`))
    const body = JSON.stringify({ token: TOKEN })
    assert.equal((await get(port, '/auth', { ...h, Origin: `http://${name}` }, 'POST', body)).status, 403)
    const a = await get(port, '/auth', { ...h, Origin: `https://${name}` }, 'POST', body)
    assert.equal(a.status, 200)
    assert.match(String(a.headers['set-cookie']), /; Secure/)
    for (const bad of ['evil.example.com', `evil.${name}`, `${name}.evil.com`]) assert.equal((await get(port, '/', { ...bearer, Host: bad })).status, 421, bad)
    assert.ok(srv.status().addresses.some((x) => x.url === `https://${name}`))
  } finally {
    await srv.stop()
  }
})

test('루프백 리스너(Serve 백엔드): MagicDNS Host만 받고 토큰은 여전히 필수, 다른 Host는 421', async () => {
  const name = 'mac.tail1234.ts.net'
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call: makeCall(backend), listAddrs: () => [], listNames: () => [name] })
  await openServer(srv)
  try {
    const h = { Host: name, 'Tailscale-User-Login': 'someone@example.com' }
    assert.equal((await get(port, '/api/status', h)).status, 401)
    assert.equal((await get(port, '/', h)).status, 401)
    assert.equal((await get(port, '/api/status', { ...h, ...bearer })).status, 200)
    for (const bad of ['127.0.0.1', `127.0.0.1:${port}`, 'localhost', 'evil.example.com']) assert.equal((await get(port, '/api/status', { ...bearer, Host: bad })).status, 421, bad)
  } finally {
    await srv.stop()
  }
  // 이름이 없으면 루프백 리스너를 열지 않는다
  const s2 = new RemoteServer({ port, token: () => TOKEN, call: makeCall(backend), listAddrs: () => [], listNames: () => [] })
  await openServer(s2)
  try {
    await assert.rejects(get(port, '/api/status', { ...bearer, Host: name }))
  } finally {
    await s2.stop()
  }
})
