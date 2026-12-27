import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { LinkLog, parseLinkReports } from '../../src/main/remote/link-log'
import { SENT_KEEP_MS, SendOnce, SendUnsure } from '../../src/main/remote/send-once'
import { RemoteServer } from '../../src/main/remote/server'
import { freePort, openServer } from './helpers/port'

const KEY = 'k'.repeat(32)

test('보낸 글: 같은 열쇠는 한 번만 받고 그때의 결과를 돌려준다. 거절된 것은 다시 받는다', async () => {
  let t = 1_000_000, n = 0
  const o = new SendOnce(() => t)
  t += 60_000
  assert.equal(o.run(KEY, 0, () => ++n), 1)
  assert.equal(o.run(KEY, 5000, () => ++n), 1)
  assert.equal(n, 1)
  assert.equal(o.run(undefined, undefined, () => ++n), 2, '열쇠 없는 예전 화면')
  const bad = 'b'.repeat(32)
  await assert.rejects(o.run(bad, 0, () => Promise.reject(new Error('거절'))))
  assert.equal(o.run(bad, 10, () => 'ok'), 'ok')
  assert.throws(() => o.run('x', 0, () => 1), /bad argument/)
})

test('보낸 글: 받았는지 알 수 없으면(그 뒤 맥이 켜짐, 너무 오래됨) 보내지 않고 돌려준다', () => {
  let t = 1_000_000
  const o = new SendOnce(() => t)
  t += 1000
  assert.throws(() => o.run(KEY, 5000, () => 1), SendUnsure)
  t += SENT_KEEP_MS * 3
  assert.throws(() => o.run(KEY, SENT_KEEP_MS + 1, () => 1), SendUnsure)
  assert.equal(o.run(KEY, 5000, () => 1), 1, '맥이 켜져 있는 동안 처음 온 것이면 보낸다')
})

test('연결 기록: 아는 칸의 숫자와 정해 둔 낱말만 남기고 크기를 넘기지 않는다', () => {
  const r = parseLinkReports([{ why: 'closed', code: 1006, visible: true, back: false, ms: 412.6, tries: 1, ago: 5, host: 'secret-host', text: '대화' }, { why: '대화 내용' }, null])
  assert.deepEqual(r, [{ why: 'closed', code: 1006, visible: true, back: false, ms: 413, tries: 1, ago: 5 }])
  assert.throws(() => parseLinkReports('x'))
  let t = 0
  const file = join(mkdtempSync(join(tmpdir(), 'maero-link-')), 'logs', 'l.jsonl')
  const log = new LinkLog(file, () => t)
  for (let i = 0; i < 200; i++) log.write({ ev: 'open', c: i, open: 1 })
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 120)
  for (let k = 0; k < 60; k++) { t += 11 * 60_000; for (let i = 0; i < 120; i++) log.write({ ev: 'open', c: i, open: 1 }) }
  assert.ok(existsSync(file + '.1'))
  assert.ok(statSync(file).size < 260 * 1024 && statSync(file + '.1').size < 260 * 1024)
})

async function serve(fn: (open: (pong: boolean) => Promise<WebSocket>, log: any[]) => Promise<void>) {
  const port = freePort(), log: any[] = [], all: WebSocket[] = []
  const srv = new RemoteServer({ port, token: () => 'a'.repeat(64), call: async () => null, pingMs: 60, linkLog: { write: (e) => void log.push(e) }, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true } as any)
  await openServer(srv)
  try {
    await fn((autoPong) => new Promise((res, rej) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Authorization: 'Bearer ' + 'a'.repeat(64) }, autoPong })
      all.push(ws)
      ws.once('open', () => res(ws))
      ws.once('error', rej)
    }), log)
  } finally { for (const w of all) w.terminate(); await srv.stop() }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('서버: 오래 답 없는 연결만 정리한다. 핑에 답하거나 말을 하는 폰은 그대로 둔다', () => serve(async (open, log) => {
  const live = await open(true), dead = await open(false), busy = await open(false)
  const iv = setInterval(() => busy.send(JSON.stringify({ id: 1, m: 'ui.visible', a: [true, null] })), 40)
  await wait(130)
  assert.equal(dead.readyState, 1, '핑 한두 번에 답이 없다고 끊지 않는다')
  await wait(600)
  clearInterval(iv)
  assert.equal(dead.readyState, 3)
  assert.equal(live.readyState, 1)
  assert.equal(busy.readyState, 1)
  assert.deepEqual(log.filter((e) => e.ev === 'close').map((e) => [e.c, e.why]), [[2, 'dead']])
}))

test('서버: 자리가 죽은 연결로 다 차도 돌아온 폰이 붙는다', () => serve(async (open, log) => {
  for (let i = 0; i < 8; i++) await open(false)
  await wait(150)
  assert.equal((await open(true)).readyState, 1)
  await wait(20)
  assert.ok(log.some((e) => e.why === 'full'))
}))
