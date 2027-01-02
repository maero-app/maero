// 설정 › 계정·AI의 "새 대화 기본값"과 프로젝트 설정, 폰의 같은 화면을 실제 Chrome으로 확인한다 (지어낸 값).
// DEFAULTS_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { ASSETS_BY_LANG } from '../../src/main/remote/mobile-ui'
import { buildAgentModels, mergeModelDefaults } from '../../src/shared/models'
import type { ModelDefaults } from '../../src/shared/types'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'
import { cleanUp } from './helpers/fake-mac'
import { openApp, type MacApp } from './helpers/mac-app'

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const bin = chromeBin()
const opt = { skip: !bin && 'Chrome 없음', timeout: 90_000 }
const SHOTS = process.env.DEFAULTS_SHOTS
const q = (s: string) => JSON.stringify(s)

test('맥: AI마다 한 줄로 고르고, 바꾼 AI만 저장하며, 프로젝트 설정은 전체 기본값을 따른다고 보인다', opt, async () => {
  const app: MacApp = await openApp(bin!, {
    shots: SHOTS,
    data: { 'acp.status': [], 'first-run.optional': [], 'projects.list': { projects: [{ id: 'p1', name: '논문', path: '/Users/me/work', addedAt: 1, lastUsedAt: 1, models: { codex: { model: 'gpt-6-luna' } } }], last: { projectId: 'p1', kind: 'chat', agent: 'claude', profiles: {} } } }
  })
  /** 메인처럼 저장하고 전체 설정을 돌려준다 */
  const store = (start: ModelDefaults) => app.js(`(async () => { const s = await window.api.settings.get(); let now = { ...s, modelDefaults: ${JSON.stringify(start)} }; window.__sets = []; window.api.settings = { get: () => Promise.resolve(now), set: (p) => { window.__sets.push(p); now = { ...now, ...p, modelDefaults: { ...now.modelDefaults, ...p.modelDefaults } }; return Promise.resolve(now) } }; window.__on['rules.onChanged']() })()`)
  const row = (a: string) => `document.querySelector('[data-model-default=${a}]')`
  const shown = (a: string): Promise<string[]> => app.js(`[...${row(a)}.querySelectorAll('[role=combobox]')].map((e) => e.innerText.trim())`)
  const open = async () => {
    await app.js(`[...document.querySelectorAll('header button')].at(-1).click()`)
    await app.until(`!!document.querySelector('[data-settings]')`)
    await app.js(`[...document.querySelectorAll('[data-settings] [role=tab]')].find((t) => /계정|Accounts/.test(t.innerText)).focus()`)
    await app.until(`!!${row('gemini')}`)
    await app.js(`document.querySelector('[data-setting=newChatModels]').scrollIntoView({ block: 'center' })`)
  }
  const choose = async (trigger: string, label: string) => {
    await app.js(`${trigger}.focus()`)
    await app.key('Enter')
    await app.until(`[...document.querySelectorAll('[role=option]')].some((o) => o.innerText.trim() === ${q(label)})`)
    await app.js(`[...document.querySelectorAll('[role=option]')].find((o) => o.innerText.trim() === ${q(label)}).focus()`)
    await app.key('Enter')
    await app.until(`!document.querySelector('[role=option]')`)
  }
  try {
    await app.until(`!!window.__on?.['rules.onChanged']`)
    await store({})
    await open()
    assert.deepEqual([await shown('claude'), await shown('codex'), await shown('gemini')], [['기본값 (Opus 5.6)', '추론 기본값'], ['기본값', '추론 기본값'], ['기본값 (Gemini Neon (High))']])
    assert.ok(await app.js(`document.querySelector('[data-setting=newChatModels]').innerText.includes('새로 만드는 대화에만 적용되고')`))
    assert.ok(await app.js(`document.querySelector('[data-setting=newChatModels]').hasAttribute('data-guard')`), 'AI가 조작하는 동안 잠긴다')
    await choose('document.querySelector("#new-claude")', 'Sonnet 5.6')
    await app.until(`document.querySelector('#new-claude').innerText.includes('Sonnet 5.6')`)
    await choose('document.querySelector("#new-claude-effort")', 'high')
    await app.until(`document.querySelector('#new-claude-effort').innerText.includes('high')`)
    assert.deepEqual(await app.js('window.__sets'), [{ modelDefaults: { claude: { model: 'claude-sonnet-5-6' } } }, { modelDefaults: { claude: { model: 'claude-sonnet-5-6', effort: 'high' } } }])
    await app.shot('settings-default-model-mac')
    await app.size(760, 700)
    assert.ok(await app.js(`[...document.querySelectorAll('[data-setting=newChatModels] *')].every((e) => e.getBoundingClientRect().right <= innerWidth)`), '좁은 창에서도 넘치지 않는다')
    await app.size(1440, 900)
    await choose('document.querySelector("#new-claude-effort")', '추론 기본값')
    await choose('document.querySelector("#new-claude")', '기본값 (Opus 5.6)')
    assert.deepEqual((await app.js('window.__sets')).at(-1), { modelDefaults: { claude: {} } })
    await app.key('Escape')
    await app.until(`!document.querySelector('[data-settings]')`)

    // 프로젝트 설정
    await store({ claude: { model: 'claude-sonnet-5-6', effort: 'high' }, codex: { model: 'gpt-6.2-sol', effort: 'low' }, gemini: { model: 'gone' } })
    const menu = async (name: string) => {
      await app.js(`(() => { const b = [...document.querySelectorAll('aside button')].find((e) => (e.getAttribute('aria-label') || '').includes('논문') && e.getAttribute('aria-haspopup')); b.focus() })()`)
      await app.key('Enter')
      await app.until(`[...document.querySelectorAll('[role=menuitem]')].some((e) => e.innerText.includes(${q(name)}))`)
      await app.js(`[...document.querySelectorAll('[role=menuitem]')].find((e) => e.innerText.includes(${q(name)})).click()`)
    }
    await menu('이름·기본 모델·지시문')
    await app.until(`document.querySelector('#ps-claude')?.innerText.includes('Sonnet')`)
    assert.deepEqual(await app.js(`['ps-claude', 'ps-claude-effort', 'ps-codex', 'ps-codex-effort', 'ps-gemini'].map((i) => document.getElementById(i).innerText.trim())`), ['전체 기본값 (Sonnet 5.6)', '전체 기본 추론 (high)', 'gpt-6-luna', '추론 기본값', '전체 기본값'])
    await app.shot('settings-default-model-project')
    await app.key('Escape')

    await app.reload('en')
    await app.until(`!!window.__on?.['rules.onChanged']`)
    await store({ codex: { model: 'gpt-6.2-sol', effort: 'low' } })
    await open()
    await app.until(`document.querySelector('#new-codex').innerText.includes('sol')`)
    assert.ok(await app.js(`document.querySelector('[data-setting=newChatModels]').innerText.includes('New chat defaults')`))
    assert.ok(!/[가-힣]/.test(await app.js(`document.querySelector('[data-setting=newChatModels]').innerText`)))
    await app.shot('settings-default-model-mac-en')
    assert.deepEqual(await app.js('window.__errors'), [])
  } finally {
    await app.close()
    await cleanUp()
  }
})

let chrome: Chrome, srv: http.Server, wss: WebSocketServer
let lang: 'ko' | 'en' = 'ko'
let saved: ModelDefaults = {}
let calls: Any[] = []
const js = async (expression: string): Promise<Any> => {
  const r: Any = await chrome.tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
const until = async (expr: string) => {
  for (const t = Date.now(); !(await js(expr)); await new Promise((r) => setTimeout(r, 30))) if (Date.now() - t > 6000) throw new Error(`시간 초과: ${expr}\n${await js('document.body.innerText.slice(0, 800)')}`)
}
const reply = (m: string, a: Any[]): unknown => {
  if (m === 'ui.modelDefaults') return saved
  if (m === 'ui.setModelDefault') {
    calls.push(a)
    const n = mergeModelDefaults(saved, { [a[0]]: { model: a[1], effort: a[2] } })
    if (!n) throw new Error('목록에 없는 모델입니다')
    return (saved = n)
  }
  if (m === 'models.list') return buildAgentModels('agy')
  if (m === 'projects.list') return { projects: [], last: null }
  if (m === 'lock.state' || m === 'lock.use') return { on: false, open: false, gap: 300_000, can: false }
  return /(list|history|queue|pending|unread)$/.test(m) ? [] : null
}
before(async () => {
  if (!bin) return
  srv = http.createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]
    if (p.startsWith('/api/')) return void res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    const f = ASSETS_BY_LANG[lang][p === '/' ? '/index.html' : p]
    if (!f) return void res.writeHead(404).end()
    res.writeHead(200, { 'content-type': f.type, 'cache-control': 'no-store' }).end(f.body)
  })
  wss = new WebSocketServer({ server: srv, path: '/ws' })
  wss.on('connection', (w) => w.on('message', (d) => {
    const { id, m, a } = JSON.parse(String(d))
    try {
      w.send(JSON.stringify({ id, r: reply(m, a) }))
    } catch (e) {
      w.send(JSON.stringify({ id, err: (e as Error).message }))
    }
  }))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  chrome = await launchChrome(bin)
  await chrome.tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
})
after(async () => {
  await chrome?.close()
  wss?.close()
  srv?.closeAllConnections()
  srv?.close()
})

for (const [theme, l] of [['light', 'ko'], ['dark', 'en']] as const)
  test(`폰: 설정에서 AI를 고르고 모델과 추론을 정한다 (${theme}, ${l})`, opt, async () => {
    const shot = async (name: string) => {
      if (!SHOTS) return
      await new Promise((r) => setTimeout(r, 400))
      mkdirSync(SHOTS, { recursive: true })
      writeFileSync(join(SHOTS, `settings-default-model-phone-${name}-${theme}.png`), Buffer.from(((await chrome.tab.cdp('Page.captureScreenshot', { format: 'png' })) as Any).data, 'base64'))
    }
    const text = (sel: string): Promise<string> => js(`document.querySelector(${q(sel)}).innerText.replace(/\\s+/g, ' ')`)
    lang = l
    saved = { codex: { model: 'gpt-6.2-sol', effort: 'low' }, gemini: { model: 'gone' } }
    calls = []
    await chrome.tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
    await chrome.tab.goto(`http://localhost:${(srv.address() as { port: number }).port}/`)
    await until(`!!document.querySelector('#tab-settings')`)
    await js(`document.querySelector('#tab-settings').click()`)
    await until(`!!document.querySelector('#set-models')`)
    await js(`document.querySelector('#set-models').click()`)
    await until(`document.querySelectorAll('#setsheet [data-def^="ai:"]').length === 3`)
    const def = l === 'ko' ? '기본값' : 'Default'
    assert.ok((await text('[data-def="ai:claude"]')).includes(`${def} (Opus 5.6)`))
    assert.match(await text('[data-def="ai:codex"]'), /gpt-6\.2-sol .*low/)
    assert.ok((await text('[data-def="ai:gemini"]')).includes(`${def} (Gemini Neon (High))`), '사라진 모델은 쓰이지 않는다')
    await shot('list')
    await js(`document.querySelector('[data-def="ai:claude"]').click()`)
    await until(`!!document.querySelector('[data-def="m:claude-sonnet-5-6"]')`)
    await js(`document.querySelector('[data-def="m:claude-sonnet-5-6"]').click()`)
    await until(`document.querySelector('[data-def="m:claude-sonnet-5-6"]').getAttribute('aria-checked') === 'true'`)
    await js(`document.querySelector('[data-def="e:high"]').click()`)
    await until(`document.querySelector('[data-def="e:high"]').getAttribute('aria-checked') === 'true'`)
    assert.deepEqual(calls, [['claude', 'claude-sonnet-5-6', ''], ['claude', 'claude-sonnet-5-6', 'high']])
    if (l === 'en') assert.ok(!/[가-힣]/.test(await text('#setsheet')))
    await shot('pick')
    await js(`document.querySelector('[data-def=back]').click()`)
    await until(`!!document.querySelector('[data-def="ai:gemini"]')`)
    assert.match(await text('[data-def="ai:claude"]'), /Sonnet 5\.6 .*high/)
    await js(`document.querySelector('[data-def="ai:gemini"]').click()`)
    await until(`!!document.querySelector('[data-def="m:"]')`)
    assert.equal(await js(`document.querySelectorAll('[data-def^="e:"]').length`), 0, '추론을 고를 수 없는 AI')
    await js(`document.querySelector('[data-def="m:gemini-4-carbon-high"]').click()`)
    await until(`document.querySelector('[data-def="m:gemini-4-carbon-high"]').getAttribute('aria-checked') === 'true'`)
    await js(`document.querySelector('[data-def="m:"]').click()`)
    await until(`document.querySelector('[data-def="m:"]').getAttribute('aria-checked') === 'true'`)
    assert.deepEqual(saved, { codex: { model: 'gpt-6.2-sol', effort: 'low' }, claude: { model: 'claude-sonnet-5-6', effort: 'high' } })
  })
