// 폰 대기열 시트의 "지금 보내기"를 실제 화면으로 본다 (가짜 맥): 크기와 간격, AI와 상태에 따른 설명, 보내는 중, 늦은 답, 끊김, 실패, 시트까지 가는 길
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { chromeBin, resize } from './helpers/cdp-chrome'
import { CHAT, OTHER, openPhone, sleep, type Assets, type Phone } from './helpers/phone-line'

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const skip = chromeBin() ? false : '크롬 없음'
const LONG = '빌드가 끝나면 결과를 표로 정리하고, 실패한 시험이 있으면 까닭과 함께 맨 위에 적어 주세요. https://example.com/a/very/long/address/that/does/not/break'
let p: Phone
let queue: Any[] = []
let chat: Any = {}
let answer: () => unknown = () => ({ ok: true })
const calls = (m: string) => p.calls.filter((c) => c[0] === m)
const shot = async (name: string) => {
  const dir = process.env.SEND_NOW_SHOT_DIR
  if (!dir) return
  // 보이지 않는 창에서는 떠오르는 움직임이 끝까지 가지 않는다
  await p.js(`document.getAnimations().forEach(a=>{try{a.finish()}catch(e){}})`)
  await sleep(200)
  const r = await p.cdp('Page.captureScreenshot', { format: 'png' }) as { data: string }
  writeFileSync(join(dir, name + '.png'), Buffer.from(r.data, 'base64'))
}
const size = (width: number, height: number) => resize(p, width, height)
const setQueue = (...q: [string, string, string?][]) => { queue = q.map(([id, text, state]) => ({ id, text, attachments: [], ...(state ? { state } : {}) })); p.emit('chat:queue', CHAT, queue) }
const setChat = (o: object) => { chat = { ...chat, ...o }; p.emit('chat:info', { ...base(), ...chat }) }
const base = () => ({ id: CHAT, thread: 't', title: '대화 하나', role: 'orchestrator', agent: 'claude', profile: 'default', status: 'running', cwd: '/x', favorite: false })
const NOW = `document.querySelectorAll('#qsheet .q-now')`
const sheet = () => p.js(`document.querySelector('#qsheet').innerText`)
const openSheet = async () => { await p.until(`!!document.querySelector('.q-open')`); await p.js(`document.querySelector('.q-open').click()`); await p.until(`${NOW}.length > 0`) }
/** 맥이 요청을 받을 때까지 기다린다 (버튼은 누르는 순간 바뀐다) */
const reached = async (n: number) => { for (let i = 0; i < 200 && calls('chat.queueSendNow').length < n; i++) await sleep(20); assert.equal(calls('chat.queueSendNow').length, n) }
/** 눌러도 되는 곳을 실제 손가락 자리로 누른다. 사람처럼, 그것이 화면에서 멈추고 가려지지 않은 뒤에 누른다 */
const tap = async (sel: string) => {
  await p.until(`new Promise((ok)=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return ok(false);const c=()=>{const r=e.getBoundingClientRect();return[r.left+r.width/2,r.top+r.height/2]},a=c();requestAnimationFrame(()=>requestAnimationFrame(()=>{const b=c();ok(a+''===b+''&&e.contains(document.elementFromPoint(b[0],b[1])))}))})`)
  const [x, y] = await p.js(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`)
  for (const type of ['mousePressed', 'mouseReleased']) await p.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
}

before(async () => {
  if (skip) return
  p = await openPhone(ASSETS as Assets, undefined, (m) => {
    if (m === 'chat.list') return [{ ...base(), ...chat }, { ...base(), id: OTHER, thread: 'o', title: '대화 둘' }]
    if (m === 'chat.queue') return queue
    if (m === 'chat.queueSendNow') return answer()
    return undefined
  })
})
after(async () => { await p?.close() })
beforeEach(async () => {
  if (skip) return
  await size(393, 852)
  await p.js(`document.querySelector('#toast').textContent='';document.querySelector('#qsheet .close')?.click()`)
  setChat({ agent: 'claude', status: 'running' })
  setQueue()
  await p.until(`!document.querySelector('.q-open')`)
  p.calls.length = 0
  answer = () => ({ ok: true })
})

test('모든 폭에서 버튼은 44px 이상이고 취소와 24px 넘게 떨어져 있으며 넘치지 않는다', { skip }, async () => {
  setQueue(['q1', LONG], ['q2', '둘째', 'sending'], ['q3', '셋째'])
  await openSheet()
  for (const [w, h] of [[430, 932], [393, 852], [375, 667], [320, 568]]) {
    await size(w, h)
    await sleep(150)
    const r: Any[] = await p.js(`[...document.querySelectorAll('#qsheet .q-item')].map(i=>{const a=i.querySelector('.q-now').getBoundingClientRect(),b=i.querySelector('.q-del').getBoundingClientRect(),c=i.getBoundingClientRect();return {ah:a.height,aw:a.width,bh:b.height,bw:b.width,gap:b.left-a.right,over:b.right>c.right||a.left<c.left||c.right>innerWidth}})`)
    assert.equal(r.length, 3)
    for (const x of r) {
      assert.ok(Math.min(x.ah, x.aw, x.bh, x.bw) >= 44, `${w}: ${JSON.stringify(x)}`)
      assert.ok(x.gap >= 24 && !x.over, `${w}: ${JSON.stringify(x)}`)
    }
    await shot(`sheet-claude-running-${w}`)
  }
})

test('설명은 맥과 같은 뜻이다: 클로드는 백그라운드로, 그 밖은 중단, 쉬는 중이면 바로. 상태가 바뀌면 따라 바뀐다', { skip }, async () => {
  setQueue(['q1', '하나'])
  await openSheet()
  const note = () => p.js(`document.querySelector('#qNow').textContent`)
  assert.match(await note(), /백그라운드로 옮겨 계속 돌리고 바로 보내요.*중단/)
  assert.equal(await p.js(`${NOW}[0].getAttribute('aria-describedby')`), 'qNow')
  for (const agent of ['gemini', 'codex']) {
    setChat({ agent })
    await p.until(`/하던 일을 중단하고 보내요/.test(document.querySelector('#qNow').textContent)`)
    assert.ok(!/백그라운드/.test(await note()))
  }
  await shot('sheet-codex-running-393')
  setChat({ agent: 'claude', status: 'done' })
  await p.until(`/바로 보내요/.test(document.querySelector('#qNow').textContent)&&!/백그라운드/.test(document.querySelector('#qNow').textContent)`)
  assert.ok(!/중단/.test(await note()))
  await shot('sheet-idle-393')
})

test('두 번 눌러도 한 번만 부르고, 늦은 답을 기다리는 동안 보내는 중으로 남아 있다가 목록에서 빠진다', { skip, timeout: 60_000 }, async () => {
  let done = (_: unknown) => {}
  answer = () => new Promise((r) => { done = r })
  setQueue(['q1', '하나'], ['q2', '둘'])
  await openSheet()
  await p.js(`document.querySelector('#qsheet .sheet').__same=1`)
  await tap('#qsheet .q-now')
  await tap('#qsheet .q-now')
  await p.until(`${NOW}[0].disabled`)
  assert.equal(await p.js(`document.querySelector('#qsheet .sheet').__same`), 1, '누를 때마다 시트가 새로 떠오르지 않는다')
  // 기다리는 동안 맥이 목록을 여러 번 알려도(맨 앞으로 옮김, 전달 중) 표시는 그대로다. 10초가 넘어도 실패로 바뀌지 않는다
  setQueue(['q1', '하나', 'sending'], ['q2', '둘'])
  await sleep(11_000)
  assert.equal(calls('chat.queueSendNow').length, 1)
  assert.deepEqual(calls('chat.queueSendNow')[0][1], [CHAT, 'q1'])
  assert.deepEqual(await p.js(`[...${NOW}].map(b=>[b.innerText.trim(),b.disabled,b.nextSibling.disabled])`), [['보내는 중', true, true], ['지금 보내기', false, false]])
  assert.match(await p.js(`document.querySelector('.mwrap.queued').innerText`), /보내는 중/)
  assert.equal(await p.js(`document.querySelector('#toast').innerText`), '')
  assert.equal(await p.js(`document.querySelector('#net').hidden`), true, '연결이 끊긴 것으로 보지 않는다')
  await shot('sheet-sending-393')
  setQueue(['q2', '둘'])
  done({ ok: true })
  await p.until(`${NOW}.length === 1 && ${NOW}[0].innerText.trim() === '지금 보내기'`)
  assert.ok(!/못했/.test(await sheet()))
})

test('이미 전달된 항목이면 오류 없이 목록만 맞춘다', { skip }, async () => {
  setQueue(['q1', '하나'], ['q2', '둘'])
  await openSheet()
  answer = () => { queue = queue.slice(1); return { ok: true, gone: true } } // 맥의 알림(chat:queue)이 오지 않았어도
  await tap('#qsheet .q-now')
  await p.until(`${NOW}.length === 1`)
  assert.ok(!/못했/.test(await sheet()))
  assert.equal(await p.js(`document.querySelector('#toast').innerText`), '')
})

test('실패하면 항목이 남아 있다는 것과 까닭을 그 항목에 적고 다시 누를 수 있다. 시트를 닫았으면 토스트로 알린다', { skip }, async () => {
  setQueue(['q1', '하나'])
  await openSheet()
  answer = () => { throw new Error('대화를 이어갈 수 없습니다') }
  await tap('#qsheet .q-now')
  await p.until(`!!document.querySelector('#qsheet .q-err')`)
  assert.match(await sheet(), /대기 목록에 그대로 있어요\. 대화를 이어갈 수 없습니다/)
  assert.equal(await p.js(`${NOW}[0].disabled`), false)
  await shot('sheet-failed-393')
  answer = () => ({ ok: true, left: true })
  await tap('#qsheet .q-now')
  await p.until(`/그사이 대화가 중지되었거나/.test(document.querySelector('#qsheet').innerText)`)
  let fail = (_: Error) => {}
  answer = () => new Promise((_, j) => { fail = j })
  await tap('#qsheet .q-now')
  await p.until(`${NOW}[0].disabled`)
  await reached(3)
  await p.js(`document.querySelector('#qsheet .close').click()`)
  fail(new Error('까닭'))
  await p.until(`/그대로 있어요\\. 까닭/.test(document.querySelector('#toast').innerText)`)
})

test('답을 받기 전에 끊기면 다시 보내지 않고, 다시 붙어 받은 목록으로 정한다', { skip, timeout: 60_000 }, async () => {
  for (const went of [true, false]) {
    p.calls.length = 0
    answer = () => new Promise(() => {})
    setQueue(['q1', '하나'], ['q2', '둘'])
    await openSheet()
    await tap('#qsheet .q-now')
    await p.until(`${NOW}[0].disabled`)
    await reached(1)
    if (went) queue = queue.slice(1)
    p.kill(true)
    await p.until(went ? `${NOW}.length === 1` : `/확인하지 못했어요/.test(document.querySelector('#qsheet').innerText)`, 15_000)
    assert.equal(/못했/.test(await sheet()), !went)
    assert.equal(await p.js(`${NOW}[0].disabled`), false)
    await sleep(500)
    assert.equal(calls('chat.queueSendNow').length, 1)
    await p.js(`document.querySelector('#qsheet .close').click()`)
  }
})

test('쌓인 말이 있으면 어디서든 한 번에 시트를 연다: 점선 말풍선의 상태 글이나 대기 칩', { skip }, async () => {
  setQueue(['q1', '하나'])
  await p.until(`!!document.querySelector('.q-open')`)
  await p.js(`document.querySelector('#msgs').scrollTop = 1e6`)
  await p.until(`document.querySelector('#strip .qbtn').hidden`)
  assert.ok(await p.js(`document.querySelector('.q-open').getBoundingClientRect().height`) >= 44)
  await shot('chat-bubble-393')
  await size(320, 568)
  await p.js(`document.querySelector('#msgs').scrollTop = 1e6`)
  await sleep(200)
  assert.equal(await p.js(`document.documentElement.scrollWidth <= 320 && document.querySelector('.mwrap.queued .qx').getBoundingClientRect().right <= 320`), true)
  await shot('chat-bubble-320')
  await tap('.q-open')
  await p.until(`${NOW}.length === 1`)
  await p.js(`document.querySelector('#qsheet .close').click()`)
  await p.js(`document.querySelector('#msgs').scrollTop = 0`)
  await p.until(`!document.querySelector('#strip .qbtn').hidden`)
  // 키보드가 올라와 있어도 칩은 남는다
  await p.js(`document.documentElement.classList.add('kb');document.querySelector('#msgs').dispatchEvent(new Event('scroll'))`)
  assert.equal(await p.js(`document.querySelector('#strip .qbtn').hidden`), false)
  await p.js(`document.documentElement.classList.remove('kb')`)
  await tap('#strip .qbtn')
  await p.until(`${NOW}.length === 1`)
})
