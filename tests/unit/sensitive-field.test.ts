import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserAgent } from '../../src/main/browser-agent'
import type { AgentTab } from '../../src/main/agent-tab'

const CARD = '4111222233334444'
const text = (r: { content: { type: string; text?: string }[] }) => r.content.map((c) => c.text ?? '').join('\n')

test('비밀번호·카드 칸: 카드 없이 입력하고, 값은 결과와 기록에 없다', async () => {
  const typed: string[] = []
  const tab = {
    key: 'fake:1',
    guardsNavigation: true,
    alive: () => true,
    cdp: async (method: string, params?: Record<string, unknown>) => {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'f', loaderId: 'l' } } }
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 }
      if (method === 'Input.insertText') typed.push(String(params?.text))
      if (method !== 'Runtime.evaluate') return {}
      const ex = String(params?.expression)
      if (ex.includes('checkCover')) return { result: { value: { x: 10, y: 10, label: '카드 번호', isPassword: true, how: '', tag: 'input', itype: 'text' } } }
      if (ex.includes('maxElements')) return { result: { value: { url: 'https://shop.example.com/', title: 't', elements: [], more: 0, text: '', truncated: false, n: 0 } } }
      return { result: { value: null } }
    },
    goto: async () => {},
    isLoading: async () => false,
    back: async () => {},
    url: async () => 'https://shop.example.com/',
    title: async () => 't'
  } as AgentTab
  const agent = new BrowserAgent(() => ({ name: 'builtin', tab: async () => tab }), () => {}, { allowed: () => false, read: async () => '' })
  const r = await agent.run({ id: 'chat-a', title: '작업자 A' }, 'browser_type', { ref: 'e1', text: CARD })
  assert.ok(!r.isError, text(r))
  assert.equal(typed.join(''), CARD)
  assert.ok(!text(r).includes(CARD))
  const log = join(TMP_HOME, 'logs', 'browser.jsonl')
  assert.ok(existsSync(log))
  assert.ok(!readFileSync(log, 'utf8').includes(CARD))
})
