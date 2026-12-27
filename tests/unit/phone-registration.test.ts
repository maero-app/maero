import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { sealInit } from '../../src/main/sealed'
import { DeviceStore } from '../../src/main/remote/devices'
import { RemoteServer } from '../../src/main/remote/server'
import type { Peer } from '../../src/main/remote/self-peer'
import { freePort, openServer } from './helpers/port'

/** 폰 등록 기록. 마지막 폰을 해지했을 때 알림 구독을 끊을지 정하는 데 쓴다 (승인할 수 있는지와는 상관없다) */
const box = { available: () => true, encrypt: (t: string) => Buffer.from('enc:' + t), decrypt: (b: Buffer) => String(b).slice(4) }
const setup = () => {
  const dir = mkdtempSync(join(TMP_HOME, 'p-'))
  const file = join(dir, 'remote-devices.json')
  return { dir, file, boot: () => sealInit({ dir, files: [file], box }) }
}
const seen = (s: DeviceStore) => s.registration()

test('등록 기록: 파일이 없으면 폰 없음, 짝 맺으면 등록됨, 해지하면 다시 없음', () => {
  const s = setup()
  s.boot()
  const d = new DeviceStore(s.file)
  assert.equal(seen(d), 'none')
  const { device } = d.add('폰', '192.168.1.2')
  assert.equal(seen(d), 'registered')
  s.boot()
  assert.equal(seen(new DeviceStore(s.file)), 'registered')
  d.revoke(device.id)
  assert.equal(seen(d), 'none')
})

test('등록 파일을 켜져 있는 동안 지우거나 비워도 폰 없음이 되지 않는다', () => {
  const s = setup()
  s.boot()
  const d = new DeviceStore(s.file)
  d.add('폰', '192.168.1.2')
  rmSync(s.file)
  assert.equal(seen(d), 'registered')
  assert.equal(seen(new DeviceStore(s.file)), 'registered', '되돌린 디스크 내용을 본다')
  writeFileSync(s.file, JSON.stringify({ devices: [] }))
  assert.equal(seen(new DeviceStore(s.file)), 'registered')
})

test('공용 토큰으로 접속한 폰은 연결이 끊겨도 등록된 폰이다. 이 맥에서 연 화면은 폰이 아니다', async () => {
  const s = setup()
  s.boot()
  const devices = new DeviceStore(s.file)
  const TOKEN = 'ab'.repeat(32)
  const port = freePort()
  let peer: Peer = 'self'
  const srv = new RemoteServer({ port, token: () => TOKEN, call: async () => null, devices, selfPeer: async () => peer, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], listNames: () => [], isPeerAllowed: () => true })
  await openServer(srv)
  const visit = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Authorization: `Bearer ${TOKEN}` } })
    await new Promise((ok, no) => ws.once('open', ok).once('error', no))
    await new Promise((r) => setTimeout(r, 50))
    ws.terminate()
  }
  try {
    await visit()
    assert.equal(seen(devices), 'none')
    peer = 'other'
    await visit()
    assert.equal(seen(devices), 'registered')
    s.boot()
    assert.equal(seen(new DeviceStore(s.file)), 'registered', '다시 켜도 기억한다')
  } finally {
    await srv.stop()
  }
})

test('바뀌었거나 읽을 수 없는 기록은 폰 없음이 아니라 알 수 없음', () => {
  for (const harm of ['{"devices":[]}', '{깨짐']) {
    const s = setup()
    s.boot()
    new DeviceStore(s.file).add('폰', '192.168.1.2')
    writeFileSync(s.file, harm)
    s.boot()
    assert.equal(seen(new DeviceStore(s.file)), 'unknown')
  }
  const s = setup()
  for (const v of ['', '[]', '{}', '{"devices":[{"id":"x"}]}', '{"devices":[],"shared":"no"}']) {
    writeFileSync(s.file, v)
    assert.equal(seen(new DeviceStore(s.file)), 'unknown', v)
  }
})
