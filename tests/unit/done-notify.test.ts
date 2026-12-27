// 완료 알림의 판단 (done-notify.ts). 시계와 타이머는 가짜다. 마지막 시험만 가짜 CLI로 ChatManager까지 잇는다
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { COMMAND_WAIT_MS, DoneJudge, SETTLE_AFTER_COMMAND_MS, SETTLE_MS, questionIn, type DoneEvent, type WorkState } from '../../src/main/done-notify'
import { MacNotifier, type MacNote } from '../../src/main/mac-notify'
import { normalizeMacNotifyKinds } from '../../src/main/auth-settings'
import { setBin } from './helpers/set-bin'
import { SessionPushQueue, type SessNote } from '../../src/main/remote/session-push'
import { loadState, saveState } from '../../src/main/state'
import { wireKnows } from '../../src/shared/i18n/wire'
import type { ChatInfo, ChatStatus } from '../../src/shared/types'

const STALE = 10 * 60_000
const inf = (id: string, status: ChatStatus, o: Partial<ChatInfo> = {}) => ({ id, agent: 'claude', profile: 'p', cwd: '', title: '논문 정리', named: true, role: 'orchestrator', status, rulesInjected: '', commandLine: '', ...o }) as ChatInfo

function clock() {
  let t = 1_000_000
  let timers: { fn: () => void; at: number }[] = []
  return {
    now: () => t,
    schedule: (fn: () => void, ms: number) => {
      const e = { fn, at: t + ms }
      timers.push(e)
      return () => void (timers = timers.filter((x) => x !== e))
    },
    /** 1초씩 나아가며 때가 된 타이머를 부른다 */
    advance(ms: number) {
      for (const end = t + ms; t < end; ) {
        t = Math.min(end, t + 1000)
        const due = timers.filter((x) => x.at <= t)
        timers = timers.filter((x) => x.at > t)
        for (const x of due) x.fn()
      }
    }
  }
}

/** 지휘자 하나의 가짜 상태 */
function setup(id = 'o') {
  const c = clock()
  const out: DoneEvent[] = []
  const fresh: string[] = []
  const s = { status: 'idle' as ChatStatus, busy: false, working: 0, commands: [] as number[], pending: [] as WorkState['pending'], blocked: false, queue: 0, text: '정리했습니다.' }
  const j = new DoneJudge({
    view: () => ({ info: inf(id, s.status), busy: s.busy, working: s.working, commands: s.commands, pending: s.pending, blocked: s.blocked, queue: s.queue }),
    report: () => s.text, emit: (e) => out.push(e), fresh: (x) => fresh.push(x), staleMs: () => STALE, now: c.now, schedule: c.schedule
  })
  const go = (status: ChatStatus, text?: string) => {
    s.status = status
    if (text !== undefined) s.text = text
    j.observe(inf(id, status))
  }
  const say = () => (j.userSent(id), go('running'))
  const got = () => out.map((e) => `${e.kind}:${e.state}${e.stuck ? ':stuck' : ''}`)
  return { ...c, j, s, out, fresh, go, say, got }
}
const pend = (key: string, status: 'done' | 'error' | 'interrupted' = 'done') => ({ key, status, report: `${key} 보고` })

test('작업자 여러 개: 맡긴 턴과 중간 보고에는 없고, 모두 끝나 전달까지 마친 뒤 한 번', () => {
  const h = setup()
  h.say()
  h.s.working = 3
  h.go('done', '세 개를 맡겼습니다.')
  h.advance(60_000)
  assert.deepEqual(h.got(), [])
  // 하나가 끝나 자동으로 깨어난 턴
  h.s.working = 2
  h.s.pending = [pend('w1')]
  h.j.poke('o')
  h.advance(3000)
  h.s.pending = []
  h.go('running')
  h.go('done', '첫 번째가 끝났습니다.')
  h.advance(60_000)
  assert.deepEqual(h.got(), [])
  h.s.working = 0
  h.s.pending = [pend('w2'), pend('w3')]
  h.advance(60_000)
  assert.deepEqual(h.got(), [], '전달할 완료가 남아 있다')
  h.s.pending = []
  h.go('running')
  h.go('done', '모두 끝났습니다.')
  h.advance(SETTLE_MS - 1000)
  assert.deepEqual(h.got(), [], '잠깐 지켜본다')
  h.advance(2000)
  assert.deepEqual(h.out.map((e) => [e.state, e.text]), [['done', '모두 끝났습니다.']])
  // 사용자 말 없이 또 돌아도 다시 알리지 않는다
  h.go('running')
  h.go('done', '덧붙입니다.')
  h.advance(600_000)
  assert.equal(h.out.length, 1)
  h.say()
  h.go('done')
  h.advance(6000)
  assert.equal(h.out.length, 2, '새 메시지는 새로 센다')
})

test('지켜보는 사이 다시 시작하거나, 자동 깨움 뒤 새 작업자를 만들면 미룬다', () => {
  const h = setup()
  h.say()
  h.go('done')
  h.advance(3000)
  h.go('running')
  h.advance(10_000)
  assert.deepEqual(h.got(), [])
  h.s.working = 1
  h.go('done', '하나 더 맡겼습니다.')
  h.advance(120_000)
  assert.deepEqual(h.got(), [])
  h.s.working = 0
  h.s.pending = [pend('w9')]
  h.advance(2000)
  h.s.pending = []
  h.go('running')
  h.go('done')
  h.advance(6000)
  assert.deepEqual(h.got(), ['orchestration:done'])
})

test('대기열에 다음 말이 있으면 기다린다', () => {
  const h = setup()
  h.say()
  h.s.queue = 1
  h.go('done')
  h.advance(30_000)
  assert.deepEqual(h.got(), [])
  h.s.queue = 0
  h.advance(30_000)
  assert.deepEqual(h.got(), ['orchestration:done'])
})

test('질문: 작업자가 돌아도 한 번 알리고, 다 끝나면 완료도 알린다. 할 일이 없으면 질문 하나로 끝난다', () => {
  const h = setup()
  h.say()
  h.s.working = 1
  h.go('done', '조사를 맡겼습니다.\n\n표는 영어로 쓸까요?')
  h.advance(60_000)
  assert.deepEqual(h.out.map((e) => [e.state, e.text]), [['ask', '표는 영어로 쓸까요?']])
  h.s.working = 0
  h.go('running')
  h.go('done', '조사가 끝났습니다. 표는 영어로 쓸까요?')
  h.advance(60_000)
  assert.deepEqual(h.got(), ['orchestration:ask', 'orchestration:done'])

  const one = setup()
  one.say()
  one.go('done', '배포할까요?')
  one.advance(600_000)
  assert.deepEqual(one.got(), ['orchestration:ask'])
  // 곧 자동 전달로 다시 돌 때는 묻는 중으로 보지 않는다
  const soon = setup()
  soon.say()
  soon.s.pending = [pend('w')]
  soon.go('done', '진행할까요?')
  soon.advance(30_000)
  assert.deepEqual(soon.got(), [])
})

test('질문 판별: 확실한 것만', () => {
  for (const [text, want] of [
    ['어느 쪽으로 할까요?', '어느 쪽으로 할까요?'],
    ['확인했습니다. **지금 지울까요?**', '지금 지울까요?'],
    ['어느 쪽이 좋으세요?\n\n1. 빠르게\n2. 꼼꼼하게', '어느 쪽이 좋으세요?'],
    ['정할 것\n- 이름은 그대로 둘까요?', '이름은 그대로 둘까요?'],
    ['둘 중 하나를 골라 주세요.', '둘 중 하나를 골라 주세요.'],
    ['언어를 바꿀까요? (기본은 한국어)', '언어를 바꿀까요?'],
    ['Should I deploy it now?', 'Should I deploy it now?'],
    ['Let me know which one you prefer.', 'Let me know which one you prefer.']
  ] as const) assert.equal(questionIn(text), want, text)
  for (const text of [
    '', '끝났습니다.', '왜 그럴까요? 캐시 때문입니다.', '더 필요한 것이 있으신가요?', '무엇을 도와드릴까요?', '필요하면 말씀해 주세요.', '원하시면 알려 주세요',
    '> 배포할까요?', '```\n진행할까요?\n```', '```\n열린 코드\n진행할까요?', '진행할까요?\n\n일단 계속하겠습니다.', '주소: https://a.com/x?', '바꾼 파일\n- a.ts\n- b.ts', 'Let me know if you need anything else.'
  ]) assert.equal(questionIn(text), '', text)
})

test('백그라운드 명령: 끝나면 그 답까지 기다리고, 끝나지 않으면 시작 10분 뒤에 알린다. 예전부터 돌던 것은 막지 않는다', () => {
  const h = setup()
  h.say()
  h.s.commands = [h.now()]
  h.go('done')
  h.advance(COMMAND_WAIT_MS - 1000)
  assert.deepEqual(h.got(), [])
  h.advance(60_000)
  assert.deepEqual(h.got(), ['orchestration:done'])
  h.say()
  h.go('done')
  h.advance(SETTLE_AFTER_COMMAND_MS + 1000)
  assert.equal(h.out.length, 2, '이미 오래 돈 감시 명령은 다음 완료를 붙잡지 않는다')

  const b = setup()
  b.say()
  b.s.commands = [b.now()]
  b.go('done', '빌드를 돌려 두었습니다.')
  b.advance(60_000)
  b.s.commands = []
  b.j.poke('o')
  b.advance(10_000) // CLI가 끝났다는 알림을 받고 스스로 답을 시작하기까지
  b.s.busy = true
  b.advance(30_000)
  assert.deepEqual(b.got(), [])
  b.s.busy = false
  b.go('done', '빌드가 통과했습니다.')
  b.advance(30_000)
  assert.deepEqual(b.out.map((e) => e.text), ['빌드가 통과했습니다.'])
})

test('전달이 막히면(자동 전달 끔·깨움 한도·지휘자 멈춤) 막혔다고 한 번 알린다', () => {
  for (const status of ['done', 'stopped'] as const) {
    const h = setup()
    h.say()
    h.s.working = 2
    h.go(status, '맡겼습니다.')
    h.advance(30_000)
    h.s.working = 0
    h.s.blocked = true
    h.s.pending = [pend('w1'), pend('w2', 'error')]
    h.j.poke('o')
    h.j.failure({ key: 'w2', rootId: 'o', title: '빌드', report: 'w2 보고' })
    h.advance(600_000)
    assert.deepEqual(h.got(), ['orchestration:error:stuck'], status)
    assert.equal(h.out[0].text, 'w2 보고')
    h.j.failure({ key: 'w2', rootId: 'o', title: '빌드', report: 'w2 보고' })
    assert.equal(h.out.length, 1, '같은 실패를 또 알리지 않는다')
  }
  // 보낼 수 있는데 쓰다 만 글 때문에 계속 미뤄진다
  const d = setup()
  d.say()
  d.s.pending = [pend('w')]
  d.go('done')
  d.advance(STALE - 5000)
  assert.deepEqual(d.got(), [])
  d.advance(30_000)
  assert.deepEqual(d.got(), ['orchestration:done:stuck'])
})

test('사용자가 멈춘 것은 알리지 않는다', () => {
  const h = setup()
  h.say()
  h.go('stopped')
  h.advance(600_000)
  assert.deepEqual(h.got(), [])
  // 지휘자도 작업자도 사용자가 멈췄다
  h.say()
  h.s.working = 1
  h.go('stopped')
  h.s.working = 0
  h.s.blocked = true
  h.s.pending = [pend('w', 'interrupted')]
  h.advance(600_000)
  assert.deepEqual(h.got(), [])
})

test('지휘자 실패는 알린다. 바로 이어지면(대기열의 다음 말) 알리지 않는다', () => {
  const h = setup()
  h.say()
  h.go('failed')
  h.advance(2000)
  h.go('running')
  h.advance(10_000)
  assert.deepEqual(h.got(), [])
  h.s.working = 1
  h.go('failed')
  h.advance(6000)
  assert.deepEqual(h.got(), ['orchestration:error'])
  h.s.working = 0
  h.s.blocked = true
  h.s.pending = [pend('w')]
  h.advance(60_000)
  assert.deepEqual(h.got(), ['orchestration:error', 'orchestration:done:stuck'], '실패한 뒤 끝난 작업도 묻히지 않는다')
})

test('작업자 실패: 다른 작업자가 돌고 있으면 따로 알리고, 다시 시킨 일은 새로 센다', () => {
  const h = setup()
  h.say()
  h.s.working = 1
  h.s.blocked = true
  h.s.pending = [pend('w', 'error')]
  h.go('stopped')
  const fail = () => h.j.failure({ key: 'w', rootId: 'o', title: '빌드', report: '컴파일 오류' })
  fail()
  fail()
  assert.deepEqual(h.got(), ['failure:error'])
  assert.equal(h.out[0].info.id, 'o', '누르면 지휘자가 열린다')
  h.j.observe(inf('w', 'running', { role: 'worker', parentId: 'o' }))
  fail()
  assert.equal(h.out.filter((e) => e.kind === 'failure').length, 2)
})

test('재시작 복원: 열기만 해서는 아무것도 알리지 않고, 밀린 완료를 전달받아 돈 결과만 한 번', () => {
  const h = setup()
  h.s.pending = [pend('w', 'error')]
  for (let i = 0; i < 5; i++) h.j.poke('o')
  h.advance(600_000)
  assert.deepEqual(h.got(), [])
  h.s.pending = []
  h.go('running')
  h.go('done')
  h.advance(60_000)
  assert.deepEqual(h.got(), ['orchestration:done'])
})

// ── 폰과 맥이 같은 판단을 받는다 ──
function both(o: { phone?: boolean; front?: boolean; watching?: boolean } = {}) {
  const c = clock()
  const phone: SessNote[] = []
  const mac: (MacNote & { click(): void; closed: boolean })[] = []
  const opened: string[] = []
  const s = { ...o, info: inf('o', 'idle'), text: '', kinds: normalizeMacNotifyKinds(null), prefs: { sessionStart: false, sessionDone: true, workerDone: false, worker: true } }
  const q = new SessionPushQueue({ prefs: () => s.prefs, deliver: (n) => phone.push(...n), enabled: () => s.phone !== false, watching: () => !!s.watching, now: c.now, schedule: (f, ms) => void c.schedule(f, ms) })
  const m = new MacNotifier({
    enabled: () => true, supported: () => true, front: () => !!s.front, kinds: () => s.kinds, open: () => {}, openChat: (id) => opened.push(id), tr: (x) => x, now: c.now, schedule: (f, ms) => void c.schedule(f, ms),
    show: (n, on) => {
      const x = { ...n, click: on.click, closed: false }
      mac.push(x)
      return { close: () => void (x.closed = true) }
    }
  })
  const j = new DoneJudge({
    view: () => ({ info: s.info, busy: false, working: 0, commands: [], pending: [], blocked: false, queue: 0 }),
    report: () => s.text, emit: (e) => (q.note(e), m.finished(e)), fresh: (id) => (q.fresh(id), m.fresh(id)), staleMs: () => STALE, now: c.now, schedule: c.schedule
  })
  const run = (text: string, info: Partial<ChatInfo> = {}) => {
    s.text = text
    const i = { ...s.info, ...info }
    if (i.role === 'orchestrator') j.userSent(i.id)
    j.observe({ ...i, status: 'running' })
    s.info = i.role === 'orchestrator' ? { ...i, status: 'done' } : s.info
    j.observe({ ...i, status: 'done' })
    c.advance(45_000)
  }
  return { s, q, m, phone, mac, opened, run, j, c }
}

test('폰 연결이 없어도 맥 알림은 온다: 대화 이름과 가린 첫 줄, 누르면 그 대화', () => {
  const h = both({ phone: false })
  h.run('## 결과\n키 sk-ant-abcdefghijklmnop1234 를 바꿨습니다.\n둘째 줄')
  assert.deepEqual(h.phone, [])
  assert.deepEqual(h.mac.map((n) => [n.title, n.subtitle, n.body]), [['작업이 끝났어요', '논문 정리', '키 [가림] 를 바꿨습니다.']])
  h.mac[0].click()
  assert.deepEqual(h.opened, ['o'])
  h.run('다음 일도 끝', { named: undefined, title: '첫 메시지 앞부분' })
  assert.equal(h.mac[1].subtitle, '오케스트레이터', '자동 제목은 싣지 않는다')
  h.run('')
  assert.equal(h.mac[2].body, '눌러서 대화를 확인하세요')
  assert.equal(h.mac[1].closed, true, '같은 대화의 지난 알림은 거둔다')
})

test('보고 있을 때: 맥 창이 앞이면 맥에 없고, 보이는 대화면 폰에도 없다. 다른 대화를 보는 중이면 폰에는 온다', () => {
  const seen = both({ front: true, watching: true })
  seen.run('끝')
  assert.deepEqual([seen.phone.length, seen.mac.length, seen.q.unreadIds().length], [0, 0, 0])
  const other = both({ front: true })
  other.run('끝')
  assert.deepEqual([other.phone.length, other.mac.length], [1, 0])
  assert.deepEqual(other.q.unreadIds(), ['o'], '끝난 오케스트레이션도 안 읽음')
  other.j.userSent('o')
  assert.deepEqual(other.q.unreadIds(), [])
})

test('설정은 맥과 폰이 따로다. 작업자 완료는 둘 다 기본 꺼짐', () => {
  const h = both()
  const worker = { id: 'w', role: 'worker' as const, parentId: 'x' }
  h.run('끝', worker)
  assert.deepEqual([h.phone.length, h.mac.length], [0, 0])
  h.s.kinds.worker = true
  h.run('끝', worker)
  assert.deepEqual([h.phone.length, h.mac.length], [0, 1])
  h.s.kinds.done = false
  h.run('모두 끝')
  assert.deepEqual([h.phone.length, h.mac.length], [1, 1])
  assert.deepEqual(normalizeMacNotifyKinds({ done: false, worker: 'yes', x: 1 }), { done: false, worker: false, failure: true })
})

test('맥 문구는 모두 영어로도 있다', () => {
  for (const s of ['작업이 끝났어요', '작업이 오류로 끝났어요', '답을 기다리고 있어요', '작업자가 끝났어요', '작업자가 실패했거나 결과가 전달되지 않았어요', '눌러서 대화를 확인하세요', '마에로 창에서 대화를 확인하세요']) assert.ok(wireKnows(s), s)
})

test('가짜 CLI로 끝까지: 작업자 둘 → 자동 전달 → 지휘자 보고, 완료는 한 번', async () => {
  const bin = join(mkdtempSync(join(tmpdir(), 'done-')), 'claude')
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const out = (m) => console.log(JSON.stringify(m)); let n = 0
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l); if (m.type !== 'user') return
  const t = m.message.content.map((c) => c.text || '').join('')
  const say = t.includes('작업자 완료') ? '모두 확인했습니다.' : t.includes('SLOW') ? '작업 끝' : '맡겼습니다.'
  setTimeout(() => {
    out({ type: 'assistant', message: { id: 'a' + process.pid + n++, content: [{ type: 'text', text: say }] } })
    out({ type: 'result', session_id: 's' + process.pid, is_error: false, result: say, usage: {} })
  }, t.includes('SLOW') ? 400 : 50)
}).on('close', () => process.exit(0))
`
  )
  chmodSync(bin, 0o755)
  const undo = setBin({ claude: bin })
  const st = loadState()
  st.settings.workerDone = { ...st.settings.workerDone, debounceSec: 0 }
  saveState(st)
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  try {
    const out: DoneEvent[] = []
    const speed = 20 // 지켜보는 시간만 줄인다
    const j = new DoneJudge({
      view: (id) => cm.workState(id), report: (id) => cm.lastReport(id), emit: (e) => out.push(e), fresh: () => {}, staleMs: () => STALE, now: () => Date.now() * speed,
      schedule: (fn, ms) => { const t = setTimeout(fn, ms / speed + 5); return () => clearTimeout(t) }
    })
    cm.onStatus = (i) => j.observe(i)
    cm.onUserSent = (id) => j.userSent(id)
    cm.onNotifyChange = (n) => j.poke(n.rootId)
    const cwd = tmpdir()
    const root = cm.open({ agent: 'claude', profile: 'default', cwd, injectRules: false, role: 'orchestrator' })
    const w = [1, 2].map((i) => cm.open({ agent: 'claude', profile: 'default', cwd, injectRules: false, role: 'worker', title: `w${i}` }, root.id))
    cm.send(root.id, '둘을 맡겨')
    for (const x of w) cm.send(x.id, 'SLOW')
    const of = () => out.filter((e) => e.kind === 'orchestration')
    for (const end = Date.now() + 15_000; !of().length && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20))
    await new Promise((r) => setTimeout(r, 600))
    assert.deepEqual(of().map((e) => [e.state, e.text, !!e.stuck]), [['done', '모두 확인했습니다.', false]])
    assert.equal(out.filter((e) => e.kind === 'worker' && e.state === 'done').length, 2)
  } finally {
    cm.disposeAll()
    undo()
  }
})
