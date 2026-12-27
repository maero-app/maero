import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupItems, isSubagentTool, shortToolName, summarizeTools, summaryText, toolSummary, type ToolItem } from '../../src/renderer/src/lib/toolGroups'
import type { Item } from '../../src/renderer/src/chatModel'

const tool = (id: string, name: string, status: ToolItem['status'] = 'done', input = ''): ToolItem => ({ kind: 'tool', toolId: id, name, input, status })
const text = (t: string): Item => ({ kind: 'assistant', key: t, msgId: t, text: t, streaming: false })
const user = (t: string): Item => ({ kind: 'user', text: t, prepended: false })

test('연속된 도구만 한 그룹, 글이 끼면 나뉜다', () => {
  const items: Item[] = [user('a'), tool('1', 'Bash'), tool('2', 'Read'), text('중간 설명'), tool('3', 'Edit'), text('끝')]
  const g = groupItems(items)
  assert.deepEqual(g.map((b) => b.kind), ['item', 'tools', 'item', 'tools', 'item'])
  const first = g[1]
  assert.equal(first.kind === 'tools' && first.tools.length, 2)
  assert.equal(first.kind === 'tools' && first.key, 'tools:1')
  assert.equal(g[2].kind === 'item' && g[2].index, 3)
})

test('요약: 개수, 이름별 많은 순, 실패', () => {
  const s = summarizeTools([...Array.from({ length: 8 }, (_, i) => tool(`b${i}`, 'Bash')), tool('r1', 'Read'), tool('r2', 'Read'), tool('r3', 'Read'), tool('e', 'Edit', 'failed')])
  assert.equal(s.total, 12)
  assert.equal(s.failed, 1)
  assert.equal(s.running, 0)
  assert.deepEqual(s.byName, [['Bash', 8], ['Read', 3], ['Edit', 1]])
  assert.equal(summaryText(s), '도구 12개 실행 · Bash 8, Read 3, Edit 1 · 실패 1')
})

test('실행 중: 가장 최근 실행 도구를 현재로, 문구는 실행 중', () => {
  const s = summarizeTools([tool('1', 'Bash'), tool('2', 'Bash', 'running', '{"command":"npm test"}'), tool('3', 'Read', 'running')])
  assert.equal(s.running, 2)
  assert.equal(s.current?.toolId, '3')
  assert.match(summaryText(s), /^도구 3개 실행 중/)
})

test('권한 대기는 요청이 있고 실행 중 도구가 있을 때만', () => {
  const run = [tool('1', 'Bash', 'running')]
  assert.equal(summarizeTools(run, true).waiting, true)
  assert.equal(summarizeTools(run, false).waiting, false)
  assert.equal(summarizeTools([tool('1', 'Bash')], true).waiting, false)
})

test('종류가 많으면 앞 4종과 "외 N종"', () => {
  const s = summarizeTools(['A', 'B', 'C', 'D', 'E', 'F'].map((n, i) => tool(String(i), n)))
  assert.equal(summaryText(s), '도구 6개 실행 · A 1, B 1, C 1, D 1 외 2종')
})

test('이름 정리와 서브에이전트 판별', () => {
  assert.equal(shortToolName('mcp__maero__spawn_worker'), 'spawn_worker')
  assert.equal(shortToolName('maero.wait'), 'wait')
  assert.equal(shortToolName('Bash'), 'Bash')
  assert.equal(shortToolName(''), '도구')
  assert.equal(isSubagentTool('Agent'), true)
  assert.equal(isSubagentTool('Bash'), false)
})

test('도구 입력 한 줄 요약은 길면 말줄임', () => {
  assert.equal(toolSummary('{"command":"ls -la"}'), 'ls -la')
  const long = toolSummary(JSON.stringify({ command: 'x'.repeat(300) }), 90)
  assert.equal(long.length, 91)
  assert.ok(long.endsWith('…'))
})

// ── 폰 채팅: 같은 접기 기준 ──
import vm from 'node:vm'
import { groupItems as sharedGroup, summarizeTools as sharedSummarize, summaryText as sharedText, shortToolName as sharedShort } from '../../src/shared/toolGroups'
import { TOOLGROUP_JS } from '../../src/main/remote/toolgroup-client'
import { ASSETS } from '../../src/main/remote/mobile-ui'

interface PhoneTG {
  shortName(n: string): string
  group(items: unknown[]): { kind: string; key?: string; tools?: ToolItem[]; index: number }[]
  summarize(t: ToolItem[]): { total: number; running: number; failed: number; byName: [string, number][]; current: ToolItem | null }
  text(s: unknown, max?: number): string
}
const phone = (): PhoneTG => {
  const ctx: { window: { RideToolGroups?: PhoneTG } } = { window: {} }
  vm.runInNewContext(TOOLGROUP_JS, ctx)
  return ctx.window.RideToolGroups as PhoneTG
}

test('폰 접기는 데스크톱(shared)과 같은 묶음·이름·요약을 낸다', () => {
  const tg = phone()
  const items: Item[] = [
    user('a'),
    tool('1', 'mcp__maero__spawn_worker'),
    tool('2', 'Bash', 'running', '{"command":"ls"}'),
    tool('3', 'Bash', 'failed'),
    text('중간'),
    ...['A', 'B', 'C', 'D', 'E', 'F'].map((n, i) => tool(`x${i}`, n)),
    tool('9', 'maero.wait')
  ]
  for (const n of ['mcp__maero__spawn_worker', 'maero.wait', 'Bash', '']) assert.equal(tg.shortName(n), sharedShort(n))
  const a = tg.group(items)
  const b = sharedGroup(items)
  assert.deepEqual(JSON.parse(JSON.stringify(a.map((x) => [x.kind, x.key ?? null, x.index]))), b.map((x) => [x.kind, x.kind === 'tools' ? x.key : null, x.index]))
  b.forEach((blk, i) => {
    if (blk.kind !== 'tools') return
    const ps = tg.summarize(a[i].tools as ToolItem[])
    const ss = sharedSummarize(blk.tools)
    assert.equal(tg.text(ps), sharedText(ss))
    assert.equal(ps.running, ss.running)
    assert.equal(ps.current?.toolId, ss.current?.toolId)
  })
})

test('폰 화면: 도구는 접힌 그룹으로, 작업 중이면 진행 줄의 문구', () => {
  assert.ok(ASSETS['/toolgroup.js'])
  assert.match(String(ASSETS['/index.html'].body), /<script src="\/toolgroup\.js"><\/script>/)
  const js = String(ASSETS['/app.js'].body)
  assert.match(js, /RideToolGroups/)
  assert.match(js, /도구 실행 중/)
  assert.match(js, /c\.status === 'running'/)
  assert.match(String(ASSETS['/app.css'].body), /\.toolgrp/)
  // 도구마다 한 줄씩 그리던 경로는 그룹 안쪽에서만 쓴다
  assert.equal((js.match(/toolLine\(/g) ?? []).length, 2)
})
