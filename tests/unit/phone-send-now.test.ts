// 폰의 "지금 보내기" 요청(chat.queueSendNow): 받는 값, 거부, 이미 간 항목, 늦은 답. 화면은 phone-send-now-ui.test.ts, 맥의 전달은 send-now.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { peerBlock } from '../../src/main/remote/self-peer'
import type { QueueItem } from '../../src/shared/types'

const M = 'chat.queueSendNow'
function world(send?: (q: QueueItem[], item: string) => Promise<void>) {
  const q = [{ id: 'q1', text: '하나' }, { id: 'q2', text: '둘' }] as QueueItem[]
  const sent: string[] = []
  const go = send ?? (async (l, item) => { const i = l.findIndex((x) => x.id === item); if (i >= 0) sent.push(l.splice(i, 1)[0].text) })
  const b = {
    chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {},
    chatQueue: (id: string) => (id === 'c1' ? q : []), chatQueueSendNow: (_id: string, item: string) => go(q, item), permPending: () => [], permRespond: () => {}
  } as unknown as RemoteBackend
  const call = makeCall(b)
  return { q, sent, b, call: async (...a: unknown[]) => call(M, a) }
}

test('고른 항목만 지금 보내고 나머지는 그대로 둔다', async () => {
  const w = world()
  assert.deepEqual(await w.call('c1', 'q2'), { ok: true })
  assert.deepEqual(w.sent, ['둘'])
  assert.deepEqual(w.q.map((x) => x.id), ['q1'])
})

test('인자는 대화 id와 항목 id 둘뿐이고, 백엔드에 없으면 거부한다', async () => {
  const w = world()
  for (const a of [[], ['c1'], ['c1', ''], ['c1', { id: 'q1' }], ['c1', 1], ['c1', 'x'.repeat(101)], ['c1', 'q1', '다른 글'], [{}, 'q1'], [null, 'q1']]) {
    await assert.rejects(w.call(...a), /bad argument/, JSON.stringify(a))
  }
  assert.deepEqual(w.sent, [])
  const old = makeCall({ ...w.b, chatQueueSendNow: undefined } as RemoteBackend)
  await assert.rejects(async () => old(M, ['c1', 'q1']), /not allowed/)
})

test('없는 항목은 오류가 아니라 이미 간 것으로 답하고 맥에 보내기를 시키지 않는다', async () => {
  let asked = 0
  const w = world(async () => void asked++)
  assert.deepEqual(await w.call('c1', 'nope'), { ok: true, gone: true })
  assert.deepEqual(await w.call('none', 'q1'), { ok: true, gone: true })
  assert.equal(asked, 0)
})

test('늦은 답: 하던 일이 비킬 때까지 기다렸다가 답한다', async () => {
  let done = () => {}
  const w = world((l) => new Promise((r) => { done = () => { l.shift(); r() } }))
  let got: unknown
  const p = w.call('c1', 'q1').then((r) => (got = r))
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(got, undefined)
  done()
  await p
  assert.deepEqual(got, { ok: true })
})

test('보내지 못하고 남으면 알리고, 전달 중이면 간 것으로 본다', async () => {
  const w = world(async () => {})
  assert.deepEqual(await w.call('c1', 'q1'), { ok: true, left: true })
  w.q[0] = { ...w.q[0], state: 'sending' }
  assert.deepEqual(await w.call('c1', 'q1'), { ok: true })
})

test('실패한 까닭에서 맥의 폴더 경로를 가린다', async () => {
  const w = world(async () => { throw new Error('spawn /Users/me/secret-project/bin/claude 실패') })
  await assert.rejects(w.call('c1', 'q1'), (e: Error) => !/Users|secret-project/.test(e.message) && /실패/.test(e.message))
})

test('이 맥에서 연 폰 화면에서는 보낼 수 없다', async () => {
  assert.ok(await peerBlock(Promise.resolve('self'), M, ['c1', 'q1']))
})
