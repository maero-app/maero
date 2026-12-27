import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { PermissionBroker } from '../../src/main/permissions'
import { PERM_HISTORY_MAX, PermHistory, scrub } from '../../src/main/perm-history'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { RemoteServer } from '../../src/main/remote/server'
import { forwardArgs, makeCall } from '../../src/main/remote/service'
import type { RemoteBackend } from '../../src/main/remote/service'
import type { PermHistoryEntry, UserApprovalInfo } from '../../src/shared/types'
import { freePort, openServer } from './helpers/port'

const TOKEN = 'ef'.repeat(32)
const bearer = { Authorization: `Bearer ${TOKEN}` }
const SECRET_TEXT = 'S3cretPassw0rd-hunter2'
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const pay = { summary: '결제 승인 요청: 책 12,000원', approval: { kind: 'payment', title: '책', items: [{ label: '메모', value: SECRET_TEXT }], detail: '교재 구입' } as UserApprovalInfo }

function setup(file = join(mkdtempSync(join(tmpdir(), 'ph-')), 'perm-history.json')) {
  let srv!: RemoteServer
  const history = new PermHistory(file)
  const events: { ch: string; a: unknown[] }[] = []
  const broker = new PermissionBroker(
    {
      request: (r) => void srv.broadcast('perm:request', forwardArgs('perm:request', [r])!),
      resolved: (id, result) => {
        events.push({ ch: 'perm:resolved', a: [id, result] })
        srv.broadcast('perm:resolved', [id, result])
      }
    },
    history
  )
  const backend: RemoteBackend = {
    chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [],
    permPending: () => broker.pendingList(),
    permRespond: (id, d) => broker.respond(id, d, 'phone'),
    permHistory: () => history.list()
  }
  const port = freePort()
  srv = new RemoteServer({ port, token: () => TOKEN, call: makeCall(backend), permHistory: backend.permHistory, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true })
  return { srv, broker, history, events, port, file }
}

function get(port: number, path: string, headers: Record<string, string> = bearer): Promise<{ status: number; body: string }> {
  return new Promise((resolve) => http.get({ host: '127.0.0.1', port, path, headers }, (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve({ status: res.statusCode ?? 0, body: b })) }))
}
async function hist(port: number): Promise<PermHistoryEntry[]> {
  const r = await get(port, '/api/perms/history')
  assert.equal(r.status, 200)
  return JSON.parse(r.body).items
}
async function open(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: bearer })
  await new Promise((r) => ws.on('open', r))
  return ws
}
function call(ws: WebSocket, m: string, a: unknown[] = []): Promise<any> {
  const id = Math.floor(Math.random() * 1e9)
  return new Promise((resolve) => {
    const h = (d: any) => { const j = JSON.parse(d.toString()); if (j.id === id) (ws.off('message', h), resolve(j)) }
    ws.on('message', h)
    ws.send(JSON.stringify({ id, m, a }))
  })
}

test('폰에서 허용·맥에서 거부·시간 초과가 결과·채널과 함께 내역에 남고 resolved에 result가 실린다', async () => {
  const { srv, broker, events, port } = setup()
  await openServer(srv)
  try {
    const ws = await open(port)
    const got: any[] = []
    ws.on('message', (d) => { const j = JSON.parse(d.toString()); if (j.e) got.push(j) })
    assert.deepEqual(await hist(port), [])

    const p1 = broker.askUser({ id: 'c1', title: '구매 작업' }, pay, 5000)
    await wait(60)
    const id1 = broker.pendingList()[0].id
    await call(ws, 'perm.respond', [id1, 'once'])
    assert.deepEqual([(await p1).allow, (await p1).channel], [true, 'phone'])

    const p2 = broker.decide({ id: 'c1', title: '구매 작업' }, 'Bash', { command: 'make' })
    broker.respond(broker.pendingList()[0].id, 'deny', 'desktop')
    assert.equal((await p2).allow, false)

    const p3 = broker.askUser({ id: 'c2', title: '다른 작업' }, pay, 120)
    assert.equal((await p3).timedOut, true)
    await wait(60)

    const items = await hist(port)
    assert.deepEqual(items.map((e) => [e.kind, e.result, e.channel]), [['approval', 'timeout', 'system'], ['tool', 'deny', 'desktop'], ['approval', 'allow', 'phone']])
    assert.deepEqual([items[2].target, items[2].reason], [pay.summary, '교재 구입'])
    assert.ok(items.every((e) => e.at >= e.requestedAt))
    // resolved 이벤트: 서버가 결과를 직접 싣는다
    assert.deepEqual(got.filter((x) => x.e === 'perm:resolved').map((x) => x.a[1]), ['allow', 'deny', 'timeout'])
    assert.deepEqual(events.map((e) => e.a[1]), ['allow', 'deny', 'timeout'])
    ws.close()
  } finally {
    await srv.stop()
  }
})

test('일반 도구 권한 카드와 대화 중지 취소도 내역에 남는다', async () => {
  const { srv, broker, port } = setup()
  await openServer(srv)
  try {
    const chat = { id: 'c9', title: '코드 작업', cwd: '/tmp' }
    const d = broker.decide(chat, 'Bash', { command: 'curl -H "Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345" https://x.test --data password=hunter2' })
    await wait(30)
    assert.equal(broker.pendingList().length, 1)
    broker.respond(broker.pendingList()[0].id, 'once', 'phone')
    assert.equal((await d).allow, true)
    const d2 = broker.decide(chat, 'Bash', { command: 'rm -rf /tmp/zzz-ph' })
    await wait(30)
    broker.cancelChat('c9')
    assert.equal((await d2).allow, false)
    const items = await hist(port)
    assert.deepEqual(items.map((e) => [e.kind, e.result, e.channel]), [['tool', 'deny', 'system'], ['tool', 'allow', 'phone']])
    assert.equal(items[1].tool, 'Bash')
    const raw = JSON.stringify(items)
    assert.ok(!raw.includes('hunter2') && !raw.includes('abcdefghijklmnopqrstuvwxyz012345'))
    assert.match(items[1].target, /Bash: /)
  } finally {
    await srv.stop()
  }
})

test('승인 카드의 항목 값은 내역 응답과 파일 어디에도 없다', async () => {
  const { srv, broker, port, file } = setup()
  await openServer(srv)
  try {
    const p = broker.askUser({ id: 'c1', title: '작업' }, pay, 5000)
    broker.respond(broker.pendingList()[0].id, 'once', 'phone')
    await p
    for (const t of [(await get(port, '/api/perms/history')).body, readFileSync(file, 'utf8')]) assert.ok(!t.includes(SECRET_TEXT) && !t.includes('"items":[{"label'))
    assert.equal(scrub('password=hunter2 and Bearer abc.def'), '[숨김] and [숨김]')
  } finally {
    await srv.stop()
  }
})

test('인증 안 된 호출은 거부되고, 내역을 지우는 입구는 없다', async () => {
  const { srv, port } = setup()
  await openServer(srv)
  try {
    assert.equal((await get(port, '/api/perms/history', {})).status, 401)
    assert.equal((await get(port, '/api/perms/history', { Authorization: 'Bearer ' + '00'.repeat(32) })).status, 401)
    const ws = await open(port)
    for (const m of ['perm.history', 'perm.clear', 'perm.history.clear']) assert.match((await call(ws, m)).err, /unknown method/)
    const del: number = await new Promise((r) => { const q = http.request({ host: '127.0.0.1', port, path: '/api/perms/history', method: 'DELETE', headers: bearer }, (res) => { res.resume(); r(res.statusCode ?? 0) }); q.end() })
    assert.equal(del, 404)
    ws.close()
  } finally {
    await srv.stop()
  }
})

test('내역 파일은 권한 600이고 50건을 넘으면 오래된 것부터 빠지며 다시 읽어도 유지된다', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'ph-')), 'perm-history.json')
  const h = new PermHistory(file)
  const mk = (i: number): PermHistoryEntry => ({ id: 'id' + i, at: 1000 + i, requestedAt: 1000 + i, kind: 'tool', target: 'Bash: ls ' + i, result: 'allow', channel: 'phone', chatTitle: 't' })
  for (let i = 0; i < PERM_HISTORY_MAX + 7; i++) h.record(mk(i))
  const l = h.list()
  assert.equal(l.length, PERM_HISTORY_MAX)
  assert.equal(l[0].id, 'id56')
  assert.equal(l[l.length - 1].id, 'id7')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const again = new PermHistory(file)
  assert.deepEqual(again.list().map((e) => e.id), l.map((e) => e.id))
  assert.equal(statSync(file).mode & 0o777, 0o600)
  // 손상된 파일은 빈 내역으로 시작한다
  assert.deepEqual(new PermHistory('/nonexistent/x.json').list(), [])
})

test('폰 화면에 승인 탭·내역 호출·카드 코드가 들어 있다 (에이전트가 부른 승인은 길게 누르기, 시간 초과는 서버 result)', () => {
  const js = ASSETS['/app.js'].body.toString()
  const html = ASSETS['/index.html'].body.toString()
  assert.match(html, /id="tab-perms"[^>]*><svg[^>]*><use href="#i-inbox"><\/use><\/svg><span>승인<\/span>/)
  assert.match(html, /id="v-perms"/)
  assert.match(html, /id="permbar"/)
  assert.ok(js.includes('/api/perms/history') && js.includes('최근 처리 내역') && js.includes('지금 승인할 요청이 없어요'))
  assert.ok(js.includes("a[1] === 'timeout'") && js.includes('시간 초과로 거부됨'))
  assert.ok(js.includes("if (sys) RidePerm.hold(yes, 1200"))
  assert.match(js, /ph\.length/)
  assert.ok(!/내역 지우기|clearHistory/.test(js))
})
