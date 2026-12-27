import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AGENT_MARK, type LogoAgent } from '../../src/shared/agent-marks'
import { ACP_AGENTS } from '../../src/shared/acp-agents'
import { ICONS } from '../../src/main/remote/icons'
import { ASSETS } from '../../src/main/remote/mobile-ui'

test('에이전트 표시: 폰 스프라이트는 회사 로고 대신 공용 글자를 쓴다', () => {
  const html = String(ASSETS['/index.html'].body)
  const css = String(ASSETS['/app.css'].body)
  for (const a of Object.keys(AGENT_MARK) as LogoAgent[]) {
    assert.match(AGENT_MARK[a], /^[A-Z][a-z]$/)
    assert.ok(ICONS['agent-' + a].includes(`>${AGENT_MARK[a]}</text>`))
    assert.doesNotMatch(ICONS['agent-' + a], /<path/)
    assert.ok(html.includes(`<symbol id="i-agent-${a}"`))
    // 실행 중(.run)에도 에이전트 색이 강조색으로 덮이지 않는다
    assert.ok(css.includes(`.mark.run.ag-${a}{color:var(--c-${a})}`))
  }
  for (const a of ACP_AGENTS) assert.ok(ICONS['agent-' + a.id].includes(`>${a.mark}</text>`))
  assert.ok(css.includes('.mark.run.ag-acp{'))
})

test('에이전트 표시: PC 화면도 같은 정본을 쓴다', () => {
  assert.match(readFileSync(process.cwd() + '/src/renderer/src/ui/status.tsx', 'utf8'), /from '@shared\/agent-marks'/)
})
