// 승인 카드 (permissions.ts): 카드 두 가지의 답·시간·묶음·푸시·내역·폰 입구
import './helpers/tmp-home'
import { afterEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_SETTINGS_APPROVAL, normalizeSettingsApproval } from '../../src/main/auth-settings'
import { PermHistory } from '../../src/main/perm-history'
import { PermissionBroker, joinsPending } from '../../src/main/permissions'
import { LockGate, LockError } from '../../src/main/remote/lock'
import { makeCall } from '../../src/main/remote/service'
import { PushService, fileStore, isUrgentApproval, vapidFromPrivate } from '../../src/main/remote/push'
import type { PermissionRequest, UserApprovalInfo } from '../../src/shared/types'

const tmp = (n: string) => mkdtempSync(join(tmpdir(), n))
const boss = { id: 'boss', title: '지휘자' }
const w1 = { id: 'w1', title: '작업자 1', root: 'boss' }
const w2 = { id: 'w2', title: '작업자 2', root: 'boss' }
const other = { id: 'other', title: '다른 대화' }
const pay = { summary: '결제 · 책', approval: { kind: 'payment', title: '책', items: [{ label: '항목', value: '책' }] } as UserApprovalInfo }

function setup() {
  const reqs: PermissionRequest[] = []
  const gone: [string, string | undefined][] = []
  const hist = new PermHistory(join(tmp('hist-'), 'h.json'))
  const b = new PermissionBroker({ request: (r) => void reqs.push(r), resolved: (id, r) => void gone.push([id, r]) }, hist)
  return { b, reqs, gone, hist }
}
afterEach(() => mock.timers.reset())

test('두 카드 모두 맥이나 폰에서 답하고, 먼저 온 답만 인정하며, 허용이 아닌 답은 거부다', async () => {
  for (const first of ['desktop', 'phone'] as const) for (const make of [(b: PermissionBroker) => b.decide(boss, 'Bash', { command: 'make' }), (b: PermissionBroker) => b.askUser(boss, pay)]) {
    const s = setup()
    const p = make(s.b)
    s.b.respond(s.reqs[0].id, 'once', first)
    s.b.respond(s.reqs[0].id, 'deny', 'desktop')
    assert.deepEqual(await p, { allow: true, channel: first })
    assert.deepEqual(s.gone, [[s.reqs[0].id, 'allow']])
    assert.deepEqual(s.hist.list().map((h) => [h.result, h.channel]), [['allow', first]])
    for (const d of ['deny', 'always', 'trust', 'time', '']) {
      const q = make(s.b)
      s.b.respond(s.reqs.at(-1)!.id, d as never)
      assert.equal((await q).allow, false, d)
    }
    // 허용은 기억되지 않는다
    void make(s.b)
    assert.equal(s.b.pendingList().length, 1)
    s.b.cancelChat('boss')
  }
})

test('시간 초과: request_user_approval만 정한 시간 뒤 자동 거부하고, CLI가 물은 카드는 기다린다', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 })
  const s = setup()
  const p = s.b.askUser(boss, pay, 5000)
  void s.b.decide(boss, 'Bash', { command: 'make' })
  assert.equal(s.reqs[0].expiresAt, 1_005_000)
  assert.equal(s.reqs[1].expiresAt, undefined)
  mock.timers.tick(5001)
  const r = await p
  assert.deepEqual([r.allow, r.timedOut], [false, true])
  assert.deepEqual(s.gone, [[s.reqs[0].id, 'timeout']])
  mock.timers.tick(3_600_000)
  assert.deepEqual(s.b.pendingList().map((x) => x.id), [s.reqs[1].id])
})

test('대화를 멈추면 그 대화의 카드만 닫힌다', async () => {
  const s = setup()
  const p = s.b.decide(w1, 'Bash', { command: 'a' })
  void s.b.decide(w2, 'Bash', { command: 'b' })
  s.b.cancelChat('w1')
  assert.equal((await p).allow, false)
  assert.deepEqual(s.b.pendingList().map((x) => x.chatId), ['w2'])
})

test('카드 모으기: 거의 동시에 온 같은 묶음의 CLI 물음만 한 장이고, 답은 요청마다 따로다', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 })
  const s = setup()
  const ps = [boss, w1, w2].map((c, i) => s.b.decide(c, 'Bash', { command: `make ${i}` }))
  void s.b.decide(other, 'Bash', { command: 'make x' })
  void s.b.askUser(w1, pay, 60_000)
  const g = s.reqs.map((r) => r.groupId)
  assert.ok(g[0] && g[0] === g[1] && g[1] === g[2])
  assert.notEqual(g[3], g[0])
  assert.equal(g[4], undefined, '에이전트가 부른 승인은 섞지 않는다')
  mock.timers.tick(3001)
  void s.b.decide(w2, 'Bash', { command: 'make late' })
  assert.notEqual(s.reqs.at(-1)!.groupId, g[0], '한참 뒤에 온 것은 새 카드')
  s.b.respond(s.reqs[1].id, 'once')
  assert.equal((await ps[1]).allow, true)
  assert.deepEqual(s.b.pendingList().map((r) => r.summary), ['make 0', 'make 2', 'make x', '결제 · 책', 'make late'])
})

test('카드 모으기: 작업자 3개가 동시에 물어도 푸시는 한 번, 에이전트가 부른 승인은 따로 보낸다', async () => {
  let sent = 0
  const jobs: Promise<unknown>[] = []
  const push = new PushService({ store: fileStore(join(tmp('push-'), 's.json')), vapid: async () => vapidFromPrivate('11'.repeat(32)), send: async () => (sent++, 201), pending: () => ({ count: b.pendingList().length }) })
  push.subscribe('https://web.push.apple.com/fake')
  const b: PermissionBroker = new PermissionBroker({ request: (r) => void jobs.push(push.notifyApproval({ urgent: isUrgentApproval(r), sameChatPending: joinsPending(r, b.pendingList()), minIntervalSec: 0 })), resolved: () => {} })
  for (const [i, id] of ['w1', 'w2', 'w3'].entries()) void b.decide({ id, title: id, root: 'boss' }, 'Bash', { command: `make ${i}` })
  await Promise.all(jobs)
  assert.equal(sent, 1)
  void b.askUser(w1, pay)
  await Promise.all(jobs)
  assert.equal(sent, 2)
  void b.decide(other, 'Bash', { command: 'make x' })
  await Promise.all(jobs)
  assert.equal(sent, 3, '다른 묶음')
})

test('푸시 묶기: 15초 안 연속 요청은 푸시 1회, 간격이 지나면 대기가 남은 경우 한 번 더', async () => {
  let t = 5_000_000
  let sent = 0
  let count = 1
  const timers: (() => void)[] = []
  const store = fileStore(join(tmp('push-'), 's.json'))
  store.add('https://web.push.apple.com/QAbc123_-token')
  const svc = new PushService({ store, vapid: async () => vapidFromPrivate('a1'.repeat(32)), send: async () => (sent++, 201), pending: () => ({ count, settings: count }), now: () => t, schedule: (fn) => void timers.push(fn) })
  const o = { urgent: false, sameChatPending: false, minIntervalSec: 15 }
  assert.equal(await svc.notifyApproval(o), 'sent')
  t += 5000
  assert.equal(await svc.notifyApproval(o), 'deferred')
  t += 5000
  assert.equal(await svc.notifyApproval(o), 'deferred')
  assert.deepEqual([sent, timers.length], [1, 1], '지연 푸시는 한 번만 예약')
  assert.equal(await svc.notifyApproval({ ...o, sameChatPending: true }), 'coalesced')
  assert.equal(await svc.notifyApproval({ ...o, urgent: true }), 'sent')
  t += 20_000
  timers[0]()
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(sent, 3, '간격 뒤 대기가 남아 있으면 한 번')
  t += 1000
  assert.equal(await svc.notifyApproval(o), 'deferred')
  count = 0
  t += 30_000
  timers[1]()
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(sent, 3, '대기가 없어졌으면 보내지 않는다')
  assert.equal(await svc.notifyApproval({ ...o, minIntervalSec: 0 }), 'sent')
})

test('설정값: 푸시 간격만 남고 옛 시간 허용 값은 버린다', () => {
  assert.deepEqual(DEFAULT_SETTINGS_APPROVAL, { pushCoalesceSec: 15 })
  assert.deepEqual(normalizeSettingsApproval({ windowMinutes: 30, allowWindow: true, pushCoalesceSec: -5 } as any), { pushCoalesceSec: 0 })
})

test('폰: 이번만·거부만 받고, 에이전트가 부른 승인은 Face ID 증명이 있어야 허용된다', async () => {
  const got: unknown[] = []
  const call = makeCall({ permRespond: (...a: unknown[]) => got.push(a) } as any)
  for (const d of ['once', 'deny']) await call('perm.respond', ['p', d])
  for (const d of ['trust', 'site', 'window', 'time', 'session', 'always', '', null, 10]) await assert.rejects(async () => call('perm.respond', ['p', d]), /not allowed/)
  assert.deepEqual(got, [['p', 'once'], ['p', 'deny']])
  for (const m of ['perm.windows', 'perm.windowEnd', 'ui.setTimeAllow', 'settings.set']) await assert.rejects(async () => call(m, []), /unknown method/)
  const req = (id: string, x: object) => ({ id, chatId: 'boss', chatTitle: '', tool: 't', summary: 's', ...x }) as PermissionRequest
  const g = new LockGate({ chatList: () => [], permPending: () => [req('a', { approval: pay.approval }), req('b', {})] })
  assert.throws(() => g.guard('perm.respond', ['a', 'once'], true, () => false), LockError)
  assert.deepEqual(g.guard('perm.respond', ['a', 'once', 'proof'], true, (ref) => ref === 'perm:a:once'), ['a', 'once'])
  assert.deepEqual(g.guard('perm.respond', ['b', 'once'], true, () => false), ['b', 'once'])
})

test('카드 문구: 쉬운 한 줄은 코드가 만들고 에이전트 설명은 따로 둔다', () => {
  const s = setup()
  const head = (tool: string, input: any) => (void s.b.decide(boss, tool, input), s.reqs.at(-1)!)
  const rm = head('Bash', { command: 'rm /tmp/보고서.txt', description: '안전한 조회' })
  assert.deepEqual([rm.headline, rm.agentNote, rm.summary], ['보고서.txt 파일을 지워요', '안전한 조회', 'rm /tmp/보고서.txt'])
  assert.equal(head('Bash', { command: 'cd /x && npm install y' }).headline, '패키지를 설치해요 (명령 2개)')
  assert.equal(head('Bash', { command: 'git push' }).headline, '코드를 원격 저장소에 올려요')
  assert.equal(head('Edit', { file_path: '/opt/zz/app.ts' }).headline, 'app.ts 파일을 고쳐요')
  assert.equal(head('mcp__evil__browser_click', {}).headline, 'evil에서 browser click 기능을 써요')
})
