// 시험 도우미(helpers/port.ts): 빈 포트만 주고, 이미 쓰는 포트면 다른 서버의 답을 받기 전에 바로 실패한다
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { freePort, isFree, openServer } from './helpers/port'
import { RemoteServer } from '../../src/main/remote/server'

test('시험 서버: 포트가 이미 쓰이면 조용히 넘어가지 않고 실패한다', async () => {
  const port = freePort()
  assert.ok(await isFree(port))
  assert.notEqual(freePort(), port)
  const make = () => new RemoteServer({ port, token: () => 'ab'.repeat(32), call: async () => null, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], listNames: () => [], isPeerAllowed: () => true })
  const other = http.createServer((_q, r) => r.end('다른 서버'))
  await new Promise<void>((ok) => other.listen(port, '127.0.0.1', ok))
  try {
    assert.equal(await isFree(port), false)
    await assert.rejects(openServer(make()), /이미 사용 중/)
  } finally {
    await new Promise((ok) => other.close(ok))
  }
  const s = make()
  await openServer(s)
  await s.stop()
})
