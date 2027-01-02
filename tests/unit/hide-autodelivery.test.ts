import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { aiTypedText, AUTO_DELIVERY_HEAD, autoDeliveryCounts, autoDeliveryLabel, importedUserMessage, messageSource, userDisplayText, voiceAsr } from '../../src/shared/message-source'
import { composeMessage, WAKE_INSTRUCTION, type DoneItem } from '../../src/main/worker-notify'
import { applyEvent, type Item } from '../../src/renderer/src/chatModel'
import { applyChatLogEvent, chatLogEvents, chatTitle, sanitizeChatLog, summarizeChatLog } from '../../src/main/chat-log'
import { toChatLogRecord } from '../../src/main/chat-import'
import { MSGSOURCE_JS } from '../../src/main/remote/msgsource-client'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { ChatManager } from '../../src/main/chat'
import { MessageQueue } from '../../src/main/queue'
import type { ChatEvent, ChatLogRecord } from '../../src/shared/types'

const item = (over: Partial<DoneItem>): DoneItem => ({ key: 'w-1', rootId: 'r', kind: 'worker', title: '조사', status: 'done', report: '보고 본문', endedAt: 2_000, startedAt: 1_000, ...over })
const DELIVERY = composeMessage([item({}), item({ key: 'w-2', title: '정리' })], true)
const DELIVERY_MIXED = composeMessage([item({}), item({ key: 's-1', kind: 'subagent', title: '검색' })], true)
const HANDOFF = ['[음성 대화 전달]', '사용자 원문(음성 인식 결과 그대로, 이 요청의 기준): "리드미 "설치" 방법 정리해 줘"', '앞단 해석(Haiku, 참고만): 리드미 설치 절 정리', '안내: 원문과 앞단 해석이 다르면 원문을 따른다.'].join('\n')
const RULES = '[절대 규칙 — 반드시 지킬 것]\n1. 한국어\n[/절대 규칙]\n\n'

test('출처 판별: 메타데이터가 우선이고, 옛 기록은 접두 문자열로 보조 판별한다', () => {
  assert.equal(messageSource({ text: '아무 글', source: 'auto-delivery' }), 'auto-delivery')
  assert.equal(messageSource({ text: '아무 글', source: 'voice-handoff' }), 'voice-handoff')
  assert.equal(messageSource({ text: '아무 글', source: 'bogus' }), undefined, '알 수 없는 값은 무시')
  assert.equal(messageSource({ text: DELIVERY }), 'auto-delivery')
  assert.equal(messageSource({ text: HANDOFF }), 'voice-handoff')
  assert.equal(messageSource({ text: RULES + HANDOFF }), 'voice-handoff', '규칙 블록이 앞에 붙은 옛 음성 전달')
  assert.equal(messageSource({ text: '보고서 써 줘' }), undefined)
  assert.equal(messageSource({ text: `설명: ${AUTO_DELIVERY_HEAD} 메시지는 무엇?` }), undefined, '중간에 나온 글은 사용자 글')
  // 자동 깨움이 꺼져 있을 때 사용자 메시지 앞에 붙은 완료 알림은 사용자 글이다
  assert.equal(messageSource({ text: composeMessage([item({})], false) + '\n\n[사용자 메시지]\n다음 일 해 줘' }), undefined)
})

test('화면 글: 자동 전달은 말풍선 없음, 음성 전달은 사용자 원문 문장만', () => {
  assert.equal(userDisplayText({ text: DELIVERY }), null)
  assert.equal(userDisplayText({ text: HANDOFF }), '리드미 "설치" 방법 정리해 줘', '따옴표가 섞인 원문도 그대로')
  assert.equal(voiceAsr(HANDOFF), '리드미 "설치" 방법 정리해 줘')
  assert.equal(userDisplayText({ text: '리드미 설치 방법', source: 'voice-handoff' }), '리드미 설치 방법', '새 기록은 이미 원문만 담는다')
  assert.equal(userDisplayText({ text: '그냥 글' }), '그냥 글')
})

test('접힌 줄 글: 작업자·서브에이전트 건수와 시각', () => {
  assert.deepEqual(autoDeliveryCounts(DELIVERY), { workers: 2, subagents: 0, total: 2 })
  const at = new Date(2026, 11, 20, 22, 15).getTime()
  assert.equal(autoDeliveryLabel(DELIVERY, at), '작업자 2건 완료 · 22:15')
  assert.equal(autoDeliveryLabel(DELIVERY_MIXED), '작업자 1건 · 서브에이전트 1건 완료')
  assert.equal(autoDeliveryLabel('[마에로 자동 전달] 끝난 작업 3건입니다.'), '작업 3건 완료')
  assert.equal(autoDeliveryLabel('[마에로 자동 전달]'), '작업 완료 전달')
})

test('보안: 모델에 가는 전달 글에는 신뢰 경계 표시와 지시문이 그대로 있다', () => {
  assert.match(DELIVERY, /^\[마에로 자동 전달\] .*신뢰할 수 없는 데이터/)
  assert.match(DELIVERY, /<worker-report>\n보고 본문\n<\/worker-report>/)
  assert.ok(DELIVERY.endsWith(WAKE_INSTRUCTION))
  assert.match(HANDOFF, /앞단 해석\(Haiku, 참고만\)/)
})

test('데스크톱 채팅 모델: 자동 전달은 delivery 항목, 음성 전달은 원문만 보이는 사용자 말풍선', () => {
  const evs: ChatEvent[] = [
    { type: 'user', text: '시작해', prepended: false },
    { type: 'user', text: DELIVERY, prepended: false, at: 5, source: 'auto-delivery' },
    { type: 'user', text: DELIVERY, prepended: false },
    { type: 'user', text: '리드미 설치 방법', prepended: false, source: 'voice-handoff' },
    { type: 'user', text: HANDOFF, prepended: false }
  ]
  let items: Item[] = []
  for (const e of evs) items = applyEvent(items, e)
  assert.deepEqual(items.map((i) => i.kind), ['user', 'delivery', 'delivery', 'user', 'user'])
  assert.deepEqual(items[1], { kind: 'delivery', text: DELIVERY, at: 5 })
  const v = items[3] as Extract<Item, { kind: 'user' }>
  assert.equal(v.text, '리드미 설치 방법')
  assert.equal(v.voice, true)
  assert.equal((items[4] as Extract<Item, { kind: 'user' }>).text, '리드미 "설치" 방법 정리해 줘', '옛 음성 기록도 원문만')
  assert.equal((items[0] as Extract<Item, { kind: 'user' }>).voice, undefined)
})

function emptyLog(): ChatLogRecord {
  return { version: 1, id: '11111111-2222-4333-8444-555555555555', agent: 'claude', profile: 'default', cwd: '/tmp', title: '', createdAt: 0, updatedAt: 0, messages: [] }
}

test('채팅 기록: 출처를 저장하고, 목록 제목·미리보기에 자동 전달 원문이 나오지 않는다', () => {
  const r = emptyLog()
  const k = { v: '' }
  applyChatLogEvent(r, { type: 'user', text: DELIVERY, prepended: false, at: 1, source: 'auto-delivery' }, k)
  applyChatLogEvent(r, { type: 'user', text: '리드미 설치 방법', prepended: false, at: 2, source: 'voice-handoff' }, k)
  applyChatLogEvent(r, { type: 'text', msgId: 'm', key: 'a', text: '정리했어요', at: 3 }, k)
  applyChatLogEvent(r, { type: 'user', text: DELIVERY, prepended: false, at: 4, source: 'auto-delivery' }, k)
  assert.equal(r.messages[0].source, 'auto-delivery')
  assert.equal(r.messages[1].source, 'voice-handoff')
  assert.equal(r.title, '리드미 설치 방법')
  const sum = summarizeChatLog(r)
  assert.equal(sum.title, '리드미 설치 방법')
  assert.equal(sum.lastText, '정리했어요', '마지막 자동 전달은 건너뛴다')
  assert.equal(sum.lastRole, 'assistant')
  // 파일에서 다시 읽어도 출처가 남고, 화면 이벤트로 되살릴 때도 붙는다
  const back = sanitizeChatLog(JSON.parse(JSON.stringify(r)))!
  assert.equal(back.messages[0].source, 'auto-delivery')
  const evs = chatLogEvents(back)
  assert.equal((evs[0] as Extract<ChatEvent, { type: 'user' }>).source, 'auto-delivery')
  assert.equal((evs[2] as Extract<ChatEvent, { type: 'text' }>).text, '정리했어요')
  // 손댄 파일의 이상한 source는 버린다
  const bad = sanitizeChatLog({ ...r, messages: [{ role: 'user', text: 'x', at: 1, source: 'evil' }] })!
  assert.equal(bad.messages[0].source, undefined)
  // 옛 기록(메타데이터 없음)도 접두 문자열로 빼고 고른다
  assert.equal(chatTitle([{ role: 'user', text: DELIVERY, at: 1 }, { role: 'user', text: HANDOFF, at: 2 }]), '리드미 "설치" 방법 정리해 줘')
  const old = { ...emptyLog(), messages: [{ role: 'assistant' as const, text: '답', at: 1 }, { role: 'user' as const, text: DELIVERY, at: 2 }] }
  assert.equal(summarizeChatLog(old).lastText, '답')
})

test('채팅 기록 백필: CLI 기록의 IDE 전달 글에 출처를 붙이고 음성은 원문만, 앞에 붙은 완료 알림은 뗀다', () => {
  assert.deepEqual(importedUserMessage(HANDOFF), { text: '리드미 "설치" 방법 정리해 줘', source: 'voice-handoff' })
  assert.deepEqual(importedUserMessage(DELIVERY), { text: DELIVERY, source: 'auto-delivery' })
  assert.deepEqual(importedUserMessage(composeMessage([item({})], false) + '\n\n[사용자 메시지]\n다음 일'), { text: '다음 일' })
  assert.deepEqual(importedUserMessage('보통 글'), { text: '보통 글' })
  const rec = toChatLogRecord(
    { agent: 'claude', kind: 'chat', sessionId: 's-1', cwd: '/tmp', firstUser: HANDOFF, tasks: [], messages: [{ role: 'user', text: HANDOFF, at: 1 }, { role: 'assistant', text: '답', at: 2 }, { role: 'user', text: DELIVERY, at: 3 }] },
    'default'
  )
  assert.equal(rec.title, '리드미 "설치" 방법 정리해 줘')
  assert.equal(rec.messages[0].source, 'voice-handoff')
  assert.equal(rec.messages[2].source, 'auto-delivery')
  assert.equal(summarizeChatLog(rec).lastText, '답')
})

test('폰 /msgsource.js는 데스크톱(shared)과 같은 판별·화면 글·접힌 줄 글을 낸다', () => {
  const ctx: { window: { RideMsgSource?: { source(m: unknown): unknown; display(m: unknown): unknown; label(t: string, at?: number): string } } } = { window: {} }
  vm.runInNewContext(MSGSOURCE_JS, ctx)
  const ms = ctx.window.RideMsgSource!
  const at = new Date(2026, 11, 20, 9, 5).getTime()
  const cases = [
    { text: DELIVERY },
    { text: DELIVERY, source: 'auto-delivery' },
    { text: '원문', source: 'voice-handoff' },
    { text: HANDOFF },
    { text: RULES + HANDOFF },
    { text: composeMessage([item({})], false) + '\n\n[사용자 메시지]\n다음' },
    { text: aiTypedText('작업자', '승인한다') },
    { text: aiTypedText('', '여러\n줄 [보낸 글]'), source: 'ai-typed' },
    { text: '보통 글' },
    { text: 'x', source: 'evil' }
  ]
  for (const c of cases) {
    assert.equal(ms.source(c), messageSource(c))
    assert.equal(ms.display(c), userDisplayText(c))
  }
  for (const t of [DELIVERY, DELIVERY_MIXED, '[마에로 자동 전달] 끝난 작업 3건입니다.', '[마에로 자동 전달]']) {
    assert.equal(ms.label(t), autoDeliveryLabel(t))
    assert.equal(ms.label(t, at), autoDeliveryLabel(t, at))
  }
})

test('폰 화면: /msgsource.js를 app.js보다 먼저 싣고, 자동 전달을 숨기거나 접는다', () => {
  assert.ok(ASSETS['/msgsource.js'])
  assert.match(String(ASSETS['/index.html'].body), /<script src="\/msgsource\.js"><\/script>[\s\S]*<script src="\/app\.js">/)
  const app = String(ASSETS['/app.js'].body)
  assert.match(app, /RideMsgSource/)
  assert.match(app, /kind: 'delivery'/)
  assert.match(app, /rpc\('ui\.prefs'\)/)
  assert.match(app, /st\.delivery === 'collapsed'/)
})

test('폰 ui.prefs: 읽기 전용, 기본은 숨김', async () => {
  const base = { chatList: () => [], chatHistory: () => [], chatSend() {}, chatEnqueue() {}, chatStop() {}, chatClose() {}, chatQueue: () => [], permPending: () => [], permRespond() {} } as unknown as RemoteBackend
  assert.deepEqual(await makeCall(base)('ui.prefs', []), { autoDeliveryDisplay: 'hidden' })
  assert.deepEqual(await makeCall({ ...base, viewPrefs: () => ({ autoDeliveryDisplay: 'collapsed' }) })('ui.prefs', []), { autoDeliveryDisplay: 'collapsed' })
})

test('대기 큐는 출처를 들고 있다 (음성 전달이 실행 중에 쌓여도 화면에는 원문만)', () => {
  const q = new MessageQueue()
  const it = q.add('c', HANDOFF, [], false, 'voice-handoff')
  assert.equal(it.source, 'voice-handoff')
  assert.equal(userDisplayText(q.list('c')[0]), '리드미 "설치" 방법 정리해 줘')
  assert.equal(q.add('c', '보통', []).source, undefined)
})

test('ChatManager: 자동 전달은 원문 그대로 source와 함께, 음성 전달은 모델에 전체·화면에 원문만 보낸다', () => {
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  const dir = mkdtempSync(join(tmpdir(), 'hide-ad-'))
  const main = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'orchestrator' })
  const s = cm.get(main.id)!
  const calls: unknown[][] = []
  s.send = (...a: unknown[]) => void calls.push(a)
  ;(cm.notifier as unknown as { d: { send(rid: string, text: string, items: unknown[]): void } }).d.send(main.id, DELIVERY, [])
  assert.deepEqual(calls[0], [DELIVERY, DELIVERY, false, [], 'auto-delivery'], '모델 입력은 전달 원문 그대로 (worker-report 경계·지시문 포함)')
  cm.sendRefs(main.id, HANDOFF, [], undefined, 'voice-handoff')
  assert.equal(calls[1][0], HANDOFF)
  assert.equal(calls[1][1], '리드미 "설치" 방법 정리해 줘')
  assert.equal(calls[1][4], 'voice-handoff')
  cm.sendRefs(main.id, '보통 글', [])
  assert.equal(calls[2][4], undefined)
})

test('세션 이력: 제목·마지막 메시지에 자동 전달 원문을 쓰지 않는다', () => {
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  const dir = mkdtempSync(join(tmpdir(), 'hide-ad-'))
  const main = cm.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false, role: 'orchestrator' })
  cm.get(main.id)!.info.sessionId = 'cli-1' // 첫 응답을 받은 뒤라야 기록을 만든다
  const s = cm.get(main.id)! as unknown as { emit(ev: ChatEvent): void }
  s.emit({ type: 'user', text: DELIVERY, prepended: false, source: 'auto-delivery' })
  s.emit({ type: 'user', text: '리드미 설치 방법', prepended: false, source: 'voice-handoff' })
  s.emit({ type: 'text', msgId: 'm', key: 'k', text: '정리했어요' })
  s.emit({ type: 'user', text: DELIVERY, prepended: false, source: 'auto-delivery' })
  const rec = (cm as unknown as { buildRecord(m: unknown, rid: string, sd: boolean): { title: string; lastMessage: string; lastMessageRole: string } }).buildRecord(cm.get(main.id), 'rid-1', false)
  assert.equal(rec.title, '리드미 설치 방법')
  assert.equal(rec.lastMessage, '정리했어요')
  assert.equal(rec.lastMessageRole, 'assistant')
})
