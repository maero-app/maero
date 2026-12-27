import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { WebSocket } from 'ws'
import { loopbackPeer, selfPeer } from '../../src/main/remote/self-peer'
import type { Peer } from '../../src/main/remote/self-peer'
import { RemoteServer } from '../../src/main/remote/server'
import { freePort, openServer } from './helpers/port'

const TOKEN = 'ef'.repeat(32)
const auth = { Authorization: `Bearer ${TOKEN}` }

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
async function rig(selfPeerFn: ((r: any) => Promise<Peer>) | undefined, run: (ws: WebSocket, calls: string[], port: number) => Promise<void>, approvalBlock?: () => string | null) {
  const port = freePort()
  const calls: string[] = []
  const s = new RemoteServer({
    port, token: () => TOKEN, call: async (m, a) => (calls.push(`${m} ${a[1] ?? ''}`.trim()), 'ok'), selfPeer: selfPeerFn, approvalBlock,
    listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], listNames: () => [], isPeerAllowed: () => true
  })
  await openServer(s)
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: auth })
  try {
    await new Promise((r, j) => (ws.on('open', r), ws.on('error', j)))
    await run(ws, calls, port)
  } finally {
    ws.close()
    await s.stop()
  }
}

test('셸이 원격 토큰으로 붙어도 승인·전송은 안 되고 보기와 거부만 된다 (실제 lsof)', async () => {
  // 검사가 없던 때: 같은 연결로 승인이 됐다
  await rig(undefined, async (ws, calls) => {
    assert.equal((await call(ws, 'perm.respond', ['r1', 'once'])).r, 'ok')
    assert.deepEqual(calls, ['perm.respond once'])
  })
  await rig(selfPeer, async (ws, calls, port) => {
    for (const [m, a] of [['perm.respond', ['r1', 'once']], ['perm.respond', ['r1', 'session']], ['secret.submit', ['a', 'b', 'c']], ['chat.send', ['c', 'hi']], ['chat.create', ['claude']], ['conv.start', []], ['new.rpc', []]] as [string, unknown[]][])
      assert.match((await call(ws, m, a)).err ?? '', /이 맥에서 연 폰 화면/, m)
    assert.deepEqual(calls, [])
    for (const [m, a] of [['perm.pending', []], ['chat.list', []], ['perm.respond', ['r1', 'deny']]] as [string, unknown[]][]) assert.equal((await call(ws, m, a)).r, 'ok', m)
    const post = await fetch(`http://127.0.0.1:${port}/api/push/subscribe`, { method: 'POST', headers: auth, body: '{}' })
    assert.equal(post.status, 403)
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/status`, { headers: auth })).status, 200)
  })
})

test('폰 연결은 그대로 승인되고, 출발지를 모르면 승인만 거부한다', async () => {
  await rig(async () => 'other', async (ws, calls) => {
    assert.equal((await call(ws, 'perm.respond', ['r1', 'once'])).r, 'ok')
    assert.equal((await call(ws, 'chat.send', ['c', 'hi'])).r, 'ok')
    assert.equal(calls.length, 2)
  })
  await rig(async () => 'unknown', async (ws) => {
    assert.match((await call(ws, 'perm.respond', ['r1', 'once'])).err, /확인하지 못해/)
    assert.equal((await call(ws, 'chat.send', ['c', 'hi'])).r, 'ok')
  })
})

test('폰 등록 파일이 바뀌었으면 접속은 되고 승인만 멈춘다', async () => {
  await rig(async () => 'other', async (ws) => {
    assert.equal((await call(ws, 'perm.respond', ['r1', 'once'])).err, '멈춤')
    assert.equal((await call(ws, 'secret.submit', ['a', 'b', 'c'])).err, '멈춤')
    assert.equal((await call(ws, 'chat.list')).r, 'ok')
    assert.equal((await call(ws, 'perm.respond', ['r1', 'deny'])).r, 'ok')
  }, () => '멈춤')
})

test('127.0.0.1 연결의 주인 가리기: root의 Tailscale은 폰, 끊고 사라진 연결은 모름', async () => {
  const s = { localPort: 4777, remotePort: 50001 }
  const mine = (st: string) => `p${process.pid}\nf20\nn127.0.0.1:4777->127.0.0.1:50001\nTST=${st}\n`
  const theirs = 'p999\nf5\nn127.0.0.1:50001->127.0.0.1:4777\nTST=ESTABLISHED\n'
  const via = (lsof: string, signed = 1) => loopbackPeer(s, async (cmd) => (cmd.endsWith('lsof') ? { code: 0, out: lsof } : { code: signed, out: '' }))
  assert.equal(await via(mine('ESTABLISHED')), 'other')
  assert.equal(await via(mine('ESTABLISHED') + theirs), 'self')
  assert.equal(await via(mine('ESTABLISHED') + theirs, 0), 'other', 'Tailscale이 서명한 프로그램')
  assert.equal(await via(mine('CLOSE_WAIT')), 'unknown')
  assert.equal(await via(''), 'unknown')
  // 실제 소켓: 자기 자신과의 연결
  const srv = net.createServer().listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const got = new Promise<net.Socket>((r) => srv.once('connection', r))
  const c = net.connect((srv.address() as net.AddressInfo).port, '127.0.0.1')
  assert.equal(await loopbackPeer(await got), 'self')
  c.destroy()
  srv.close()
})
