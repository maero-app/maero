import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { WebSocket } from 'ws'
import { PermissionBroker } from '../../src/main/permissions'
import { ASSETS, ASSET_VERSION } from '../../src/main/remote/mobile-ui'
import { RemoteServer } from '../../src/main/remote/server'
import { forwardArgs, makeCall } from '../../src/main/remote/service'
import type { RemoteBackend } from '../../src/main/remote/service'
import { freePort, openServer } from './helpers/port'

const TOKEN = 'cd'.repeat(32)
const bearer = { Authorization: `Bearer ${TOKEN}` }
const pay = { summary: '결제', approval: { kind: 'payment' as const, title: '책', items: [] } }

function call(ws: WebSocket, m: string, a: unknown[] = []): Promise<any> {
  const id = Math.floor(Math.random() * 1e9)
  return new Promise((resolve) => {
    const h = (d: any) => {
      const j = JSON.parse(d.toString())
      if (j.id === id) (ws.off('message', h), resolve(j))
    }
    ws.on('message', h)
    ws.send(JSON.stringify({ id, m, a }))
  })
}
const events = (ws: WebSocket) => {
  const got: { e: string; a: any[] }[] = []
  ws.on('message', (d) => {
    const j = JSON.parse(d.toString())
    if (j.e) got.push(j)
  })
  return got
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

function setup() {
  let srv!: RemoteServer
  const broker = new PermissionBroker(
    {
      request: (r) => void srv.broadcast('perm:request', forwardArgs('perm:request', [r])!),
      resolved: (id, result) => void srv.broadcast('perm:resolved', [id, result])
    }
  )
  const backend: RemoteBackend = {
    chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [],
    permPending: () => broker.pendingList(),
    permRespond: (id, d) => broker.respond(id, d, 'phone')
  }
  const port = freePort()
  srv = new RemoteServer({ port, token: () => TOKEN, call: makeCall(backend), listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true })
  return { srv, broker, port }
}
async function open(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: bearer })
  await new Promise((r) => ws.on('open', r))
  return ws
}

test('에이전트가 부른 승인: 이벤트로 오고, 새로 연결해도 목록에 있고, 승인하면 사라진다', async () => {
  const { srv, broker, port } = setup()
  await openServer(srv)
  try {
    const live = await open(port)
    const ev = events(live)
    const p = broker.askUser({ id: 'c1', title: '구매 작업' }, pay, 5000)
    await wait(100)
    assert.equal(ev.filter((x) => x.e === 'perm:request').length, 1)
    // 앱을 나중에 열었을 때(알림을 놓친 경우): 대기 목록에서 복구된다
    const late = await open(port)
    const list = (await call(late, 'perm.pending')).r
    assert.equal(list.length, 1)
    assert.ok(list[0].expiresAt > Date.now() && list[0].approval)
    await call(late, 'perm.respond', [list[0].id, 'once'])
    const r = await p
    assert.deepEqual([r.allow, r.channel], [true, 'phone'])
    await wait(100)
    assert.equal(ev.filter((x) => x.e === 'perm:resolved').length, 1)
    assert.equal((await call(late, 'perm.pending')).r.length, 0)
    live.close(); late.close()
  } finally {
    await srv.stop()
  }
})

test('시간 초과: 거부로 끝나고 폰에는 resolved가 가며 목록에서 사라진다 (서버가 resolved에 result를 실어 이유를 알린다)', async () => {
  const { srv, broker, port } = setup()
  await openServer(srv)
  try {
    const ws = await open(port)
    const ev = events(ws)
    const p = broker.askUser({ id: 'c1', title: '구매 작업' }, pay, 150)
    await wait(60)
    const req = ev.find((x) => x.e === 'perm:request')!.a[0]
    assert.ok(req.expiresAt - Date.now() <= 150)
    const r = await p
    assert.equal(r.allow, false)
    assert.equal(r.timedOut, true)
    await wait(60)
    assert.deepEqual(ev.find((x) => x.e === 'perm:resolved')!.a, [req.id, 'timeout'])
    assert.equal((await call(ws, 'perm.pending')).r.length, 0)
    ws.close()
  } finally {
    await srv.stop()
  }
})

test('폰 화면: 하단 승인 바·30초 새로 읽기·포그라운드 복귀·시간 초과 표시·빌드 확인이 들어 있다', async () => {
  const js = ASSETS['/app.js'].body.toString()
  const html = ASSETS['/index.html'].body.toString()
  assert.match(html, /id="permbar"/)
  assert.match(js, /setInterval\(function \(\) \{ if \(!document\.hidden\) syncPerms\(\) \}, 30000\)/)
  for (const ev of ['visibilitychange', 'pageshow', 'focus', 'online']) assert.ok(js.includes(`'${ev}'`), ev)
  assert.ok(js.includes('시간 초과로 거부됨'))
  assert.ok(!js.includes('__BUILD__') && js.includes(ASSET_VERSION))
  // 서버는 현재 빌드 번호를 알려 옛 화면이 스스로 새로고침한다
  const { srv, port } = setup()
  await openServer(srv)
  try {
    const body: string = await new Promise((resolve) => http.get({ host: '127.0.0.1', port, path: '/api/status', headers: bearer }, (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve(b)) }))
    assert.equal(JSON.parse(body).v, ASSET_VERSION)
  } finally {
    await srv.stop()
  }
})
