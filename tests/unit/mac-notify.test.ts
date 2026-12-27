import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MacNotifier, RING_GAP_MS, approvalItem, approvalKind, macChatName, secretItem, type MacNote, type MacNotifyDeps } from '../../src/main/mac-notify'
import { osascriptArgs } from '../../src/main/mac-osascript'
import { PermissionBroker } from '../../src/main/permissions'
import { SecretInputHub } from '../../src/main/secret-input'
import { loadState } from '../../src/main/state'
import { STATE_FILE } from '../../src/main/paths'
import { wire, wireKnows } from '../../src/shared/i18n/wire'
import type { PermissionRequest } from '../../src/shared/types'

interface Shown extends MacNote { closed: boolean; click(): void; fail(e: string): void }

function setup(over: Partial<MacNotifyDeps> = {}) {
  const s = { on: true, supported: true, front: false, now: 1_000_000, notes: [] as Shown[], opened: [] as string[][], timers: [] as (() => void)[], logs: [] as Record<string, unknown>[] }
  const n = new MacNotifier({
    enabled: () => s.on,
    supported: () => s.supported,
    front: () => s.front,
    show: (note, on) => {
      const x: Shown = { ...note, closed: false, click: on.click, fail: on.failed }
      s.notes.push(x)
      return { close: () => void (x.closed = true) }
    },
    open: (ids) => void s.opened.push(ids),
    tr: (ko) => ko,
    now: () => s.now,
    schedule: (fn) => void s.timers.push(fn),
    log: (r) => void s.logs.push(r),
    ...over
  })
  const flush = () => { for (const f of s.timers.splice(0)) f() }
  return { s, n, flush, up: () => s.notes.filter((x) => !x.closed) }
}

const req = (id: string, o: Partial<PermissionRequest> = {}): PermissionRequest => ({ id, chatId: 'c1', chatTitle: '대화', tool: 'Bash', summary: 'ls', ...o })
const item = (id: string, chat = '논문') => approvalItem(req(id), chat)

test('창이 앞에 없으면 알리고, 앞에 있으면 알리지 않는다', () => {
  const a = setup()
  a.n.request(item('1'))
  a.flush()
  assert.deepEqual(a.s.notes.map((x) => [x.title, x.subtitle, x.silent]), [['명령 실행 승인 요청', '논문', false]])

  const b = setup()
  b.s.front = true
  b.n.request(item('1'))
  b.flush()
  assert.equal(b.s.notes.length, 0)
})

test('모으는 사이에 창이 앞으로 오거나 요청이 끝나면 띄우지 않는다', () => {
  const a = setup()
  a.n.request(item('1'))
  a.s.front = true
  a.flush()
  assert.equal(a.s.notes.length, 0)

  const b = setup()
  b.n.request(item('1'))
  b.n.resolved('1')
  b.flush()
  assert.equal(b.s.notes.length, 0)
})

test('한꺼번에 온 요청은 알림 하나로 묶고, 모두 끝나야 닫는다', () => {
  const { s, n, flush, up } = setup()
  for (const id of ['1', '2', '3']) n.request(item(id))
  flush()
  assert.equal(s.notes.length, 1)
  assert.deepEqual([s.notes[0].title, s.notes[0].subtitle], ['승인 요청 3건', '논문'])
  n.resolved('1')
  n.resolved('2')
  assert.equal(up().length, 1)
  n.resolved('3')
  assert.equal(up().length, 0)
  assert.equal(s.notes.length, 1)
})

test('떠 있는 동안 더 오면 하나로 바꾸고, 짧은 간격이면 소리를 내지 않는다', () => {
  const { s, n, flush, up } = setup()
  n.request(item('1'))
  flush()
  s.now += 3000
  n.request(item('2', '다른 대화'))
  flush()
  assert.equal(up().length, 1)
  assert.deepEqual([up()[0].title, up()[0].subtitle, up()[0].silent], ['승인 요청 2건', '', true])
  s.now += RING_GAP_MS
  n.request(item('3'))
  flush()
  assert.deepEqual([up().length, up()[0].title, up()[0].silent], [1, '승인 요청 3건', false])
})

test('같은 요청으로 두 번 울리지 않는다 (누른 뒤에도)', () => {
  const { s, n, flush } = setup()
  n.request(item('1'))
  n.request(item('1'))
  flush()
  n.request(item('1'))
  flush()
  s.notes[0].click()
  n.request(item('1'))
  flush()
  assert.equal(s.notes.length, 1)
})

test('누르면 아직 남은 요청의 카드를 연다. 그 뒤의 새 요청은 따로 센다', () => {
  const { s, n, flush } = setup()
  n.request(item('1'))
  n.request(item('2'))
  flush()
  n.resolved('1')
  s.notes[0].click()
  assert.deepEqual(s.opened, [['2']])
  n.request(item('3'))
  flush()
  assert.equal(s.notes[1].title, '명령 실행 승인 요청')
})

test('설정을 끄면 띄우지 않고, 끄는 순간 떠 있던 것도 닫는다', () => {
  const { s, n, flush, up } = setup()
  n.request(item('1'))
  flush()
  assert.equal(up().length, 1)
  s.on = false
  n.clear()
  assert.equal(up().length, 0)
  n.request(item('2'))
  flush()
  assert.equal(s.notes.length, 1)
})

/** 진짜 PermissionBroker에 index.ts와 같은 모양으로 잇는다 */
function brokerWith(t: ReturnType<typeof setup>) {
  return new PermissionBroker({
    request: (r) => t.n.request(approvalItem(r, '')),
    resolved: (id) => t.n.resolved(id)
  })
}
const chat = { id: 'c1', title: '대화' }
const ask = { summary: 's', approval: { kind: 'other' as const, title: 't', items: [] } }

test('승인 경로: 맥 응답·폰 응답·시간 초과·대화 중지 모두 알림을 닫는다', async () => {
  const ends: [string, (b: PermissionBroker) => void, number][] = [
    ['desktop', (b) => b.respond(b.pendingList()[0].id, 'once', 'desktop'), 60_000],
    ['phone', (b) => b.respond(b.pendingList()[0].id, 'deny', 'phone'), 60_000],
    ['stop', (b) => b.cancelChat('c1'), 60_000],
    ['timeout', () => {}, 20]
  ]
  for (const [name, end, ms] of ends) {
    const t = setup()
    const b = brokerWith(t)
    // 타이머가 unref라 시험 프로세스를 붙잡아 둔다
    const hold = setTimeout(() => {}, 5000)
    const p = b.askUser(chat, ask, ms)
    t.flush()
    assert.equal(t.up().length, 1, name)
    end(b)
    const r = await p
    clearTimeout(hold)
    assert.equal(t.up().length, 0, name)
    if (name === 'timeout') assert.equal(r.timedOut, true)
  }
})

test('일반 도구 요청도 알린다', async () => {
  const t = setup()
  const b = brokerWith(t)
  const p = b.decide(chat, 'Bash', { command: 'rm -rf /tmp/other/비밀폴더' })
  t.flush()
  assert.equal(t.up()[0].title, '명령 실행 승인 요청')
  b.respond(b.pendingList()[0].id, 'deny')
  assert.equal((await p).allow, false)
  assert.equal(t.up().length, 0)
})

test('미지원·표시 실패·예외가 나도 승인은 그대로 된다', async () => {
  const boom = () => { throw new Error('boom') }
  for (const over of [{ supported: () => false }, { supported: boom }, { show: boom }, { front: boom }, { enabled: boom }, { schedule: boom }, { show: boom, log: boom }] as Partial<MacNotifyDeps>[]) {
    const t = setup(over)
    const b = brokerWith(t)
    const p = b.askUser(chat, ask, 60_000)
    t.flush()
    assert.equal(t.s.notes.length, 0)
    b.respond(b.pendingList()[0].id, 'once')
    assert.equal((await p).allow, true)
  }
})

test('나중에 온 실패(알림 권한 꺼짐)는 기록하고, 다음 요청은 새로 센다', () => {
  const { s, n, flush } = setup()
  n.request(item('1'))
  flush()
  s.notes[0].fail('Notifications are not allowed for this application')
  assert.equal(s.logs.at(-1)?.event, 'failed')
  n.request(item('2'))
  flush()
  assert.equal(s.notes[1].title, '명령 실행 승인 요청')
})

/** 대신 띄우기를 기록하는 목 */
function withFallback(over: Partial<MacNotifyDeps> = {}) {
  const alt: { note: MacNote; done(e?: string): void }[] = []
  return { ...setup({ fallback: (note, done) => void alt.push({ note, done }), ...over }), alt }
}

test('표시에 실패하면 대신 한 번만 띄우고, 어느 방식으로 떴는지 남긴다', () => {
  const { s, n, flush, alt } = withFallback()
  n.request(item('1'))
  flush()
  s.notes[0].fail('UNErrorDomain 1')
  s.notes[0].fail('UNErrorDomain 1')
  n.request(item('1'))
  flush()
  assert.deepEqual(alt.map((x) => x.note), [{ title: '명령 실행 승인 요청', subtitle: '논문', body: '마에로 창에서 승인 카드를 확인하세요', silent: false }])
  alt[0].done()
  assert.deepEqual(s.logs.filter((l) => l.event === 'show').map((l) => l.via), ['electron', 'osascript'])
  n.request(item('2'))
  flush()
  s.notes[1].fail('x')
  alt[1].done('exit 1')
  assert.deepEqual([alt[1].note.title, alt[1].note.silent], ['명령 실행 승인 요청', true])
  assert.deepEqual(s.logs.at(-1), { event: 'failed', via: 'osascript', kind: 'approval', error: 'exit 1' })
  for (const x of alt) assert.ok(wireKnows(x.note.title) && wireKnows(x.note.body))
  for (const x of ['마에로 창에서 승인 카드를 확인하세요. 시간이 지나면 자동으로 거부돼요']) assert.ok(wireKnows(x))
})

test('늦은 실패: 끝난 요청·바뀐 알림·창이 앞·설정 끔이면 대신 띄우지 않고, 남은 요청만 센다', () => {
  const ends: ((t: ReturnType<typeof withFallback>) => void)[] = [
    (t) => t.n.resolved('1'),
    (t) => t.s.notes[0].click(),
    (t) => t.n.clear(),
    (t) => void (t.s.front = true),
    (t) => void (t.s.on = false)
  ]
  for (const end of ends) {
    const t = withFallback()
    t.n.request(item('1'))
    t.flush()
    end(t)
    t.s.notes[0].fail('x')
    assert.equal(t.alt.length, 0)
  }
  const t = withFallback()
  for (const id of ['1', '2', '3']) t.n.request(item(id))
  t.flush()
  t.n.resolved('2')
  t.s.notes[0].fail('x')
  assert.equal(t.alt[0].note.title, '승인 요청 2건')
  const u = withFallback()
  u.n.request(item('1'))
  u.flush()
  u.n.request(item('2'))
  u.flush()
  u.s.notes[0].fail('x') // 이미 새 알림으로 바뀌었다
  assert.equal(u.alt.length, 0)
  u.s.notes[1].fail('x')
  assert.equal(u.alt[0].note.title, '승인 요청 2건')
})

test('대신 띄우기까지 실패해도 승인은 그대로 된다', async () => {
  const boom = () => { throw new Error('boom') }
  const t = withFallback({ show: boom, fallback: boom })
  const b = brokerWith(t)
  const p = b.askUser(chat, ask, 60_000)
  t.flush()
  b.respond(b.pendingList()[0].id, 'once')
  assert.equal((await p).allow, true)
})

test('osascript 인자: 글은 스크립트에 들어가지 않고 "--" 뒤 argv로만 간다', () => {
  const evil = '-e" & (do shell script "id") & "'
  const a = osascriptArgs({ title: evil, subtitle: evil, body: evil, silent: true })
  const cut = a.indexOf('--')
  assert.deepEqual(a.slice(cut + 1), [evil, evil, evil])
  assert.ok(!a.slice(0, cut).join('\n').includes('shell'))
  assert.doesNotMatch(a.join(' '), /sound name/)
  assert.match(osascriptArgs({ title: 't', subtitle: '', body: 'b', silent: false }).join(' '), /sound name/)
  assert.doesNotMatch(readFileSync('src/main/mac-osascript.ts', 'utf8'), /shell: true|exec\(|\.message/)
})

test('비밀값 입력 요청: 알리고, 끝나면 닫고, 변수명·설명·토큰은 없다', () => {
  const t = setup()
  const hub = new SecretInputHub({
    store: async () => {},
    emit: (ch, args) => (ch === 'secret:request' ? t.n.request(secretItem((args[0] as { id: string }).id)) : t.n.resolved(secretItem(String(args[0])).id)),
    phoneReady: () => true,
    allowed: () => true,
    newToken: () => 'TOKENMARK'
  })
  const r = hub.open('NAMEMARK', '설명MARK', () => {})
  t.flush()
  assert.equal(t.up()[0].title, '비밀값 입력 요청')
  assert.doesNotMatch(JSON.stringify(t.s.notes) + JSON.stringify(t.s.logs), /MARK/)
  assert.ok(r.ok && hub.claim(r.id))
  assert.equal(t.up().length, 0)
})

const everyKind: PermissionRequest[] = [
  ...['Bash', 'Write', 'Edit', 'Read', 'Grep', 'WebFetch', 'mcp__MARK__MARK'].map((tool) => req(tool, { tool })),
  ...(['payment', 'send', 'delete', 'publish', 'other'] as const).map((kind) => req(`a-${kind}`, { expiresAt: 1, approval: { kind, title: 'MARK', items: [{ label: 'MARK', value: 'MARK' }], amount: { value: 98765, currency: 'KRW' }, detail: 'MARK' } }))
]

test('문구에 명령·파일·메시지·비밀값·금액이 없고, 영어 문구가 모두 있다', () => {
  for (const base of everyKind) {
    const r = { ...base, chatTitle: 'MARK', summary: 'MARK', headline: 'MARK', agentNote: 'MARK' }
    for (const n of [1, 2]) {
      const t = setup()
      for (let i = 0; i < n; i++) t.n.request(approvalItem({ ...r, id: String(i) }, ''))
      t.flush()
      const x = t.s.notes[0]
      const all = JSON.stringify([x, t.s.logs])
      assert.doesNotMatch(all, /MARK|98765|98,765/, base.id)
      for (const ko of [x.title, x.body]) {
        assert.ok(wireKnows(ko), ko)
        assert.doesNotMatch(wire('en', ko), /[가-힣]/)
      }
    }
  }
  assert.ok(wireKnows(secretItem('1').title) && wireKnows(secretItem('1').body))
  assert.equal(approvalKind(req('1', { approval: { kind: 'payment', title: '', items: [] } })), '결제 승인 요청')
  assert.equal(wire('en', '승인 요청 3건'), '3 approval requests')
})

test('대화 이름: 정한 이름과 작업자 이름만, 자동 제목(첫 메시지)은 역할 이름으로', () => {
  const tr = (s: string) => s
  assert.equal(macChatName(undefined, tr), '')
  assert.equal(macChatName({ title: '내 비밀 메시지 앞부분', role: 'orchestrator' }, tr), '오케스트레이터')
  assert.equal(macChatName({ title: '내 비밀 메시지 앞부분', role: 'chat' }, tr), '채팅')
  assert.equal(macChatName({ title: '논문 정리', named: true, role: 'chat' }, tr), '논문 정리')
  assert.equal(macChatName({ title: '자료 조사', parentId: 'p', role: 'worker' }, tr), '자료 조사')
  assert.doesNotMatch(macChatName({ title: '배포 token=abcd1234', named: true, role: 'chat' }, tr), /abcd1234/)
})

test('설정: 기본 켜짐, 끈 값은 남고, 이상한 값은 켜짐', () => {
  mkdirSync(join(STATE_FILE, '..'), { recursive: true })
  rmSync(STATE_FILE, { force: true })
  assert.equal(loadState().settings.macNotify, true)
  for (const [raw, want] of [[{}, true], [{ macNotify: false }, false], [{ macNotify: 'no' }, true]] as const) {
    writeFileSync(STATE_FILE, JSON.stringify({ settings: raw, active: {} }))
    assert.equal(loadState().settings.macNotify, want)
  }
  rmSync(STATE_FILE, { force: true })
})

test('판단 모듈은 electron과 음성 기능에 기대지 않는다', () => {
  const src = readFileSync('src/main/mac-notify.ts', 'utf8')
  assert.doesNotMatch(src, /from '(electron|.*voice.*)'/)
})
