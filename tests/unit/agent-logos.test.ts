import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { AGENT_LOGO_PATH } from '../../src/shared/agent-logos'
import { AGENT_MARK, USE_LOGOS, agentLogo, type LogoAgent } from '../../src/shared/agent-marks'
import { ACP_AGENTS } from '../../src/shared/acp-agents'
import { ICONS, agentIcon } from '../../src/main/remote/icons'
import { ASSETS } from '../../src/main/remote/mobile-ui'

const AGENTS = Object.keys(AGENT_MARK) as LogoAgent[]
const read = (p: string) => readFileSync(process.cwd() + '/' + p, 'utf8')

test('에이전트 표시: 폰 스프라이트는 공용 로고를 채움으로 그리고, 로고가 없는 에이전트는 글자다', () => {
  const html = String(ASSETS['/index.html'].body)
  const css = String(ASSETS['/app.css'].body)
  assert.equal(USE_LOGOS, true)
  for (const a of AGENTS) {
    assert.equal(ICONS['agent-' + a], `<path class="logo" fill-rule="evenodd" d="${AGENT_LOGO_PATH[a]}"/>`)
    assert.ok(html.includes(`<symbol id="i-agent-${a}"`))
    assert.ok(html.includes(AGENT_LOGO_PATH[a]))
    // 실행 중(.run)에도 에이전트 색이 강조색으로 덮이지 않는다
    assert.ok(css.includes(`.mark.run.ag-${a}{color:var(--c-${a})}`))
  }
  for (const a of ACP_AGENTS) assert.ok(ICONS['agent-' + a.id].includes(`>${a.mark}</text>`))
  assert.ok(css.includes('.mark.run.ag-acp{'))
  assert.match(css, /\.logo\{fill:currentColor;stroke:none\}/)
})

test('에이전트 표시: 로고를 끄면 글자로 돌아간다', () => {
  for (const a of AGENTS) {
    assert.match(AGENT_MARK[a], /^[A-Z][a-z]$/)
    assert.equal(agentLogo(a, false), null)
    const svg = agentIcon(a, null)
    assert.ok(svg.includes(`>${AGENT_MARK[a]}</text>`))
    assert.doesNotMatch(svg, /<path/)
  }
})

test('에이전트 표시: PC 화면도 같은 정본을 쓰고, 로고 파일을 바로 부르지 않는다', () => {
  for (const p of ['src/renderer/src/ui/status.tsx', 'src/main/remote/icons.ts']) {
    assert.match(read(p), /from '@shared\/agent-marks'/)
    assert.doesNotMatch(read(p), /agent-logos'/)
  }
})

test('로고는 출처의 경로 그대로이고, 출처의 라이선스 고지가 있다', () => {
  // @lobehub/icons-static-svg 1.107.0의 claude.svg · openai.svg · gemini.svg에 든 path d의 sha256
  const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16)
  assert.deepEqual(AGENTS.map((a) => sha(AGENT_LOGO_PATH[a])), ['7c9c195500ec3cae', '417519aa39cd4e23', '3cdeb9521c4294cb'])
  assert.match(read('THIRD_PARTY_NOTICES.md'), /@lobehub\/icons-static-svg/)
  assert.match(read('licenses/LOBE-ICONS-LICENSE.txt'), /Copyright \(c\) 2023 LobeHub/)
})
