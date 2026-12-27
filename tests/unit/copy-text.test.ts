import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { messageCopyText, userCopyText } from '../../src/shared/copyText'
import { COPY_JS } from '../../src/main/remote/copy-client'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { ICONS } from '../../src/main/remote/icons'

const RULES = '[절대 규칙 — 반드시 지킬 것]\n1. 한국어로 답한다\n2. 커밋하지 않는다\n[/절대 규칙]\n\n'
const GEN = '\n\n[이미지 생성 요청]\n이 메시지는 이미지 생성 요청이다.\n[/이미지 생성 요청]'
const CARRIED = '[작업자 완료 알림]\n- 작업자 A: 끝남\n\n[사용자 메시지]\n'

test('사용자 메시지: 보인 글은 그대로, 끝 공백만 정리', () => {
  assert.equal(messageCopyText({ kind: 'user', text: '첫 줄\n  둘째 줄  \n\n' }), '첫 줄\n  둘째 줄')
})

test('사용자 메시지: 규칙 블록·완료 알림 접두어·이미지 생성 지시문을 뺀다', () => {
  assert.equal(userCopyText(RULES + '보고서 써 줘'), '보고서 써 줘')
  assert.equal(userCopyText(CARRIED + RULES + '다음 일'), '다음 일')
  assert.equal(userCopyText('고양이 그려 줘' + GEN), '고양이 그려 줘')
  assert.equal(userCopyText(CARRIED + RULES + '그림' + GEN), '그림')
})

test('사용자 메시지 중간의 비슷한 글은 건드리지 않는다', () => {
  const t = '규칙 예시:\n[절대 규칙 — 반드시 지킬 것]\nx\n[/절대 규칙]\n\n끝'
  assert.equal(userCopyText(t), t)
})

test('에이전트 답은 마크다운 원문 그대로', () => {
  const md = '## 제목\n\n- **굵게**\n\n```ts\nconst a = 1\n```\n'
  assert.equal(messageCopyText({ kind: 'assistant', text: md }), md.trimEnd())
})

test('그 밖의 항목은 복사 글이 없다', () => {
  assert.equal(messageCopyText({ kind: 'tool', text: 'x' }), '')
  assert.equal(messageCopyText({ kind: 'user' }), '')
})

test('폰 /copy.js는 데스크톱(shared)과 같은 복사 글을 낸다', () => {
  const ctx: { window: { RideCopy?: { text(i: unknown): string } } } = { window: {} }
  vm.runInNewContext(COPY_JS, ctx)
  const phone = ctx.window.RideCopy!
  const cases = [
    { kind: 'user', text: CARRIED + RULES + '그림' + GEN },
    { kind: 'user', text: RULES + '보고서 써 줘\n' },
    { kind: 'user', text: '그냥 글' },
    { kind: 'assistant', text: '답\n\n```\ncode\n```\n\n' },
    { kind: 'tool', text: 'x' },
    { kind: 'user' }
  ]
  for (const c of cases) assert.equal(phone.text(c), messageCopyText(c))
})

test('폰 화면이 /copy.js를 싣고 복사·다시 넣기 아이콘이 스프라이트에 있다', () => {
  assert.ok(ASSETS['/copy.js'])
  assert.match(String(ASSETS['/index.html'].body), /<script src="\/copy\.js"><\/script>[\s\S]*<script src="\/app\.js">/)
  assert.ok(ICONS.copy && ICONS.reuse)
  assert.match(String(ASSETS['/app.js'].body), /RideCopy/)
})
