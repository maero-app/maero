import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SNIPPET_NAME_MAX, SNIPPET_TEXT_MAX, defaultSnippetName, loadSnippet, looksSecret, mergeRules, parseSnippetInput, sortSnippets } from '../../src/shared/snippets'
import type { Snippet } from '../../src/shared/snippets'
import { SnippetStore } from '../../src/main/snippets'
import { forwardArgs, makeCall } from '../../src/main/remote/service'
import type { RemoteBackend } from '../../src/main/remote/service'
import { SNIPPETS_JS } from '../../src/main/remote/snippets-client'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { ICONS } from '../../src/main/remote/icons'

const tmpFile = () => join(mkdtempSync(join(tmpdir(), 'snip-')), 'snippets.json')

test('입력 검사: 종류·이름·내용·상한·알 수 없는 필드', () => {
  assert.deepEqual(parseSnippetInput({ kind: 'prompt', name: '  요약\n해 줘 ', text: ' 세 줄로 요약해 줘\r\n', extra: 1 }), { ok: true, value: { kind: 'prompt', name: '요약 해 줘', text: '세 줄로 요약해 줘' } })
  assert.equal(parseSnippetInput({ kind: 'memo', name: 'a', text: 'b' }).ok, false)
  assert.equal(parseSnippetInput({ kind: 'rule', name: '', text: 'b' }).ok, false)
  assert.equal(parseSnippetInput({ kind: 'rule', name: 'a', text: '   ' }).ok, false)
  assert.equal(parseSnippetInput({ kind: 'rule', name: 'a'.repeat(SNIPPET_NAME_MAX + 1), text: 'b' }).ok, false)
  assert.equal(parseSnippetInput({ kind: 'rule', name: 'a', text: 'x'.repeat(SNIPPET_TEXT_MAX + 1) }).ok, false)
  assert.equal(parseSnippetInput({ kind: 'rule', name: 'a', text: 'x'.repeat(SNIPPET_TEXT_MAX) }).ok, true)
  assert.equal(parseSnippetInput({ id: '../x', kind: 'rule', name: 'a', text: 'b' }).ok, false)
  assert.equal(parseSnippetInput(['rule', 'a', 'b']).ok, false)
  assert.equal(parseSnippetInput(null).ok, false)
})

test('비밀값처럼 보이는 내용은 거부하고, 규칙 글의 낱말은 막지 않는다', () => {
  assert.ok(looksSecret('키는 sk-ant-' + 'a'.repeat(30)))
  assert.ok(looksSecret('ghp_' + 'A'.repeat(36)))
  assert.ok(looksSecret('password: hunter2hunter2'))
  assert.ok(looksSecret('-----BEGIN OPENSSH PRIVATE KEY-----'))
  assert.equal(parseSnippetInput({ kind: 'prompt', name: 'k', text: 'API_KEY=abcdefgh12345678' }).ok, false)
  assert.equal(looksSecret('비밀번호는 browser_fill_secret으로만 넣는다. 토큰을 출력하지 않는다.'), false)
})

test('세션 규칙 덧붙이기·바꾸기, 상한을 넘으면 null', () => {
  assert.equal(mergeRules('', '새 규칙', 'append'), '새 규칙')
  assert.equal(mergeRules('기존\n', ' 새 규칙 ', 'append'), '기존\n\n새 규칙')
  assert.equal(mergeRules('기존', '새 규칙', 'replace'), '새 규칙')
  assert.equal(mergeRules('a'.repeat(7000), 'b'.repeat(3500), 'append'), null)
  assert.equal(mergeRules('a'.repeat(3000), 'b'.repeat(1500), 'replace'), 'b'.repeat(1500))
})

test('최근 사용순 정렬 (사용 안 했으면 수정 시각)', () => {
  const s = (id: string, updatedAt: number, usedAt: number): Snippet => ({ id, kind: 'prompt', name: id, text: id, createdAt: 0, updatedAt, usedAt })
  assert.deepEqual(sortSnippets([s('a', 10, 0), s('b', 5, 50), s('c', 30, 0)]).map((x) => x.id), ['b', 'c', 'a'])
})

test('손상된 저장 항목은 버리고 알려진 필드만 남긴다', () => {
  assert.equal(loadSnippet({ id: 'x y', kind: 'rule', name: 'a', text: 'b' }), null)
  assert.equal(loadSnippet({ id: 'x', kind: 'rule', name: 'a' }), null)
  assert.deepEqual(loadSnippet({ id: 'x', kind: 'rule', name: 'a', text: 'b', createdAt: 5, evil: '<script>' }), { id: 'x', kind: 'rule', name: 'a', text: 'b', createdAt: 5, updatedAt: 5, usedAt: 0 })
})

test('저장소: 추가·수정·사용·삭제가 권한 600 파일에 남고 다시 읽힌다', () => {
  const f = tmpFile()
  const store = new SnippetStore(f)
  let changes = 0
  store.onChange = () => changes++
  const a = store.save({ kind: 'prompt', name: '요약', text: '세 줄 요약' }, 100)
  const b = store.save({ kind: 'rule', name: '표', text: '답은 표로' }, 200)
  assert.ok(a.ok && b.ok)
  if (!a.ok || !b.ok) return
  assert.deepEqual(store.list('prompt').map((s) => s.name), ['요약'])
  assert.deepEqual(store.list().map((s) => s.name), ['표', '요약'])
  assert.ok(store.touch(a.item.id, 300))
  assert.deepEqual(store.list().map((s) => s.name), ['요약', '표'])
  const up = store.save({ id: b.item.id, kind: 'rule', name: '표 형식', text: '답은 항상 표로' }, 400)
  assert.ok(up.ok)
  assert.equal(store.save({ id: b.item.id, kind: 'prompt', name: 'x', text: 'y' }).ok, false)
  assert.equal(store.save({ id: 'nope', kind: 'rule', name: 'x', text: 'y' }).ok, false)
  assert.equal(statSync(f).mode & 0o777, 0o600)
  const again = new SnippetStore(f)
  assert.deepEqual(again.list().map((s) => [s.name, s.text]), [['표 형식', '답은 항상 표로'], ['요약', '세 줄 요약']])
  assert.ok(store.remove(a.item.id))
  assert.equal(store.remove(a.item.id), false)
  assert.equal(store.remove(42), false)
  assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')).items.map((s: Snippet) => s.name), ['표 형식'])
  assert.equal(changes, 5)
})

test('저장소: 깨진 파일은 빈 저장소로 연다', () => {
  const f = tmpFile()
  writeFileSync(f, '{oops')
  assert.deepEqual(new SnippetStore(f).list(), [])
})

test('폰 RPC: snippets.* 는 저장소 검사를 거치고, 저장소가 없으면 거부한다', async () => {
  const store = new SnippetStore(tmpFile())
  const base: RemoteBackend = { chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [], permPending: () => [], permRespond: () => {} }
  const call = makeCall({ ...base, snippets: store })
  const it = (await call('snippets.save', [{ kind: 'prompt', name: '번역', text: '영어로 번역해 줘' }])) as Snippet
  assert.equal(it.name, '번역')
  assert.equal(((await call('snippets.list', [])) as Snippet[]).length, 1)
  await assert.rejects(call('snippets.save', [{ kind: 'prompt', name: '', text: 'x' }]), /이름/)
  await assert.rejects(call('snippets.save', [{ kind: 'prompt', name: 'k', text: 'token=abcdef1234567890' }]), /비밀값/)
  await assert.rejects(call('snippets.save', [{ kind: 'prompt', name: 'a', text: 'b' }, 'extra']), /bad argument/)
  assert.equal(await call('snippets.touch', [it.id]), true)
  await assert.rejects(call('snippets.remove', [123]), /bad argument/)
  assert.equal(await call('snippets.remove', [it.id]), true)
  await assert.rejects(makeCall(base)('snippets.list', []), /not allowed/)
  assert.deepEqual(forwardArgs('snippets:changed', []), [])
})

test('폰 /snippets.js: 규칙 합치기가 데스크톱(shared)과 같고, 화면에 실린다', () => {
  const ctx: { window: { RideSnippets?: { mergeRules(c: string, a: string, m: string): string | null; defaultName(t: string): string } } } = { window: {} }
  vm.runInNewContext(SNIPPETS_JS, ctx)
  const phone = ctx.window.RideSnippets!
  const cases: [string, string, 'append' | 'replace'][] = [
    ['', '새', 'append'],
    ['기존\n', ' 새 ', 'append'],
    ['기존', '새', 'replace'],
    ['a'.repeat(3000), 'b'.repeat(1500), 'append'],
    ['a'.repeat(3998), 'b', 'append']
  ]
  for (const [c, a, m] of cases) assert.equal(phone.mergeRules(c, a, m), mergeRules(c, a, m))
  for (const t of ['짧은 규칙\n둘째 줄', 'x'.repeat(40), '  ']) assert.equal(phone.defaultName(t), defaultSnippetName(t))
  assert.ok(ASSETS['/snippets.js'])
  assert.match(String(ASSETS['/index.html'].body), /<script src="\/copy\.js"><\/script>[\s\S]*<script src="\/snippets\.js"><\/script>[\s\S]*<script src="\/app\.js">/)
  // 저장소는 채팅 헤더 더보기 메뉴에서 연다 (헤더 버튼이 넷이던 것을 하나로 합침)
  assert.match(String(ASSETS['/app.js'].body), /menuItem\('snips', 'bookmark', '저장소'/)
  assert.match(String(ASSETS['/app.js'].body), /RideSnippets\.rulesBar/)
  for (const n of ['bookmark', 'bookmark-plus', 'pencil', 'trash', 'append', 'replace']) assert.ok(ICONS[n], n)
})
