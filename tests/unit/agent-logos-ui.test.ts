// Claude·GPT·Gemini 로고가 맥 화면과 폰 화면(밝은·어두운)에 실제로 그려지는지 본다 (실제 Chrome, 지어낸 대화).
// LOGO_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { ASSETS_BY_LANG } from '../../src/main/remote/mobile-ui'
import { AGENT_LOGO_PATH } from '../../src/shared/agent-logos'
import { chromeBin, launchChrome, type Chrome } from './helpers/cdp-chrome'
import { cleanUp } from './helpers/fake-mac'
import { openApp, type MacApp } from './helpers/mac-app'

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const bin = chromeBin()
const opt = { skip: !bin && 'Chrome 없음', timeout: 60_000 }
const SHOTS = process.env.LOGO_SHOTS
const AI = [['claude', 'Claude', '보고서 초안'], ['codex', 'GPT', '코드 검토'], ['gemini', 'Gemini', '자료 찾기'], ['muse', 'Muse', '글감 모으기']] as const
const LOGOS = Object.entries(AGENT_LOGO_PATH)
const H = 3600_000
const win = (usedPercent: number) => ({ id: 'five_hour', label: '5시간 세션', usedPercent, resetsAt: Date.now() + 2 * H })
const usage = Object.fromEntries([['claude', 28], ['codex', 40], ['gemini', 12]].map(([a, n]) => [a, { agent: a, source: 's', state: 'ok', windows: [win(n as number)], fetchedAt: Date.now() - 60_000 }]))

test('맥: 목록·탭·메뉴에 로고가 그려지고, 이름이 글로 없는 줄은 화면 읽기에 이름을 알린다', opt, async () => {
  const chats = AI.map(([agent, , title], i) => ({ id: 'l' + i, thread: 't' + i, agent, profile: 'default', cwd: '/Users/me/work', title, named: true, role: 'chat', status: i === 1 ? 'running' : 'idle', commandLine: agent, rulesInjected: '' }))
  const app: MacApp = await openApp(bin!, {
    shots: SHOTS,
    data: {
      'chat.list': chats,
      'chatLogs.list': chats.map((c) => ({ id: c.thread, title: c.title, named: true, count: 2, agent: c.agent, profile: 'default', updatedAt: Date.now(), openChatId: c.id, lastText: '정리했어요.' })),
      'usage.get': usage
    }
  })
  try {
    await app.size(1280, 800)
    await app.reload('ko')
    await app.until(`document.querySelectorAll('aside [data-row]').length === 4`)
    const rows: Any[] = await app.js(`[...document.querySelectorAll('aside [data-row]')].map((r) => { const m = r.querySelector('[role=img]'), s = m.querySelector('svg'), b = s.getBoundingClientRect(), p = s.querySelector('path'); return [r.innerText, m.getAttribute('aria-label'), p ? p.getAttribute('d') : s.textContent.trim(), Math.round(b.width), Math.round(b.height), p ? p.getBoundingClientRect().width > 9 : true, getComputedStyle(s).fill] })`)
    for (const [agent, name, title] of AI) {
      const r = rows.find((x) => x[0].includes(title))
      assert.ok(r, title)
      assert.deepEqual(r.slice(1, 6), [name, (AGENT_LOGO_PATH as Any)[agent] ?? 'M', 14, 14, true], agent)
    }
    assert.equal(new Set(rows.slice(0, 3).map((r) => r[6])).size, 3, '색이 서로 다르다')
    await app.until(`['Claude', 'GPT', 'Gemini'].every((n) => [...document.querySelectorAll('button [role=img]')].some((e) => !e.closest('[data-row]') && e.getAttribute('aria-label') === n && Math.round(e.querySelector('svg').getBoundingClientRect().width) === 12))`)
    await app.shot('mac-목록')
    await app.js(`[...document.querySelectorAll('button')].find((b) => b.innerText.includes('명령, 프로젝트, 대화 찾기')).click()`)
    await app.until(`!!document.querySelector('[role=dialog]')`)
    for (const [a, d] of LOGOS) assert.ok(await app.js(`[...document.querySelectorAll('[role=dialog] path')].some((p) => p.getAttribute('d') === ${JSON.stringify(d)})`), `명령 팔레트 ${a}`)
    await app.shot('mac-명령팔레트')
    assert.deepEqual(await app.js('window.__cspFail'), [])
  } finally {
    await app.close()
    await cleanUp()
  }
})

let chrome: Chrome, srv: http.Server, wss: WebSocketServer
const js = async (expression: string): Promise<Any> => {
  const r: Any = await chrome.tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
const until = async (expr: string) => {
  for (const t = Date.now(); !(await js(expr)); await new Promise((r) => setTimeout(r, 30))) if (Date.now() - t > 6000) throw new Error(`시간 초과: ${expr}\n${await js('document.body.innerText.slice(0, 800)')}`)
}
const reply = (m: string): unknown => {
  const chats = AI.map(([agent, , title], i) => ({ id: 'c' + i, agent, profile: 'default', cwd: '/tmp/ex', status: i === 1 ? 'running' : 'done', permissionMode: 'default', title, role: i ? 'worker' : 'orchestrator', ...(i ? { parentId: 'c0' } : {}) }))
  if (m === 'chat.list') return chats
  if (m === 'usage.get') return usage
  if (m === 'profiles.list') return Object.fromEntries(['claude', 'codex', 'gemini'].map((a) => [a, { active: 'default', items: [{ id: 'default' }] }]))
  if (m === 'account.names') return { claude: {}, codex: {}, gemini: {} }
  if (m === 'chat.page') return { events: [{ type: 'user', text: '목차를 잡아 줘' }, { type: 'text', msgId: 'm', key: 'm:0', text: '초안을 만들었습니다.' }], from: 0, total: 2 }
  if (m === 'projects.list') return { projects: [], last: null }
  if (m === 'lock.state' || m === 'lock.use') return { on: false, open: false, gap: 300_000, can: false }
  return /(list|history|queue|pending|unread)$/.test(m) ? [] : null
}
before(async () => {
  if (!bin) return
  srv = http.createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]
    if (p.startsWith('/api/')) return void res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    const f = ASSETS_BY_LANG.ko[p === '/' ? '/index.html' : p]
    if (!f) return void res.writeHead(404).end()
    res.writeHead(200, { 'content-type': f.type, 'cache-control': 'no-store' }).end(f.body)
  })
  wss = new WebSocketServer({ server: srv, path: '/ws' })
  wss.on('connection', (w) => w.on('message', (d) => {
    const { id, m } = JSON.parse(String(d))
    w.send(JSON.stringify({ id, r: reply(m) }))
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

for (const theme of ['light', 'dark'] as const)
  test(`폰: 목록·대화·계정에 로고가 그려지고, 바탕과 3:1 넘게 구분되며, 실행 중에도 색이 그대로다 (${theme})`, opt, async () => {
    const shot = async (name: string) => {
      if (!SHOTS) return
      await new Promise((r) => setTimeout(r, 400))
      mkdirSync(SHOTS, { recursive: true })
      writeFileSync(join(SHOTS, `phone-${name}-${theme}.png`), Buffer.from(((await chrome.tab.cdp('Page.captureScreenshot', { format: 'png' })) as Any).data, 'base64'))
    }
    await chrome.tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
    await chrome.tab.goto(`http://localhost:${(srv.address() as { port: number }).port}/?chat=c0`)
    await until(`!!document.querySelector('#msgs .who .mark.ag-claude')`)
    await shot('대화')
    await js(`document.querySelector('#back').click()`)
    await until(`!!document.querySelector('#chatsPane .fold')`)
    await js(`document.querySelector('#chatsPane .fold').click()`) // 쉬는 작업자를 편다
    await until(`document.querySelectorAll('#chatsPane .row .mark.av').length === 4`)
    const marks: Any[] = await js(`(() => {
      const lum = (c) => { const [r, g, b] = c.match(/[\\d.]+/g).slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      const bg = lum(getComputedStyle(document.body).backgroundColor)
      return [...document.querySelectorAll('#chatsPane .row')].map((r) => { const m = r.querySelector('.mark'), s = m.querySelector('svg'), b = s.getBoundingClientRect(), c = getComputedStyle(m), f = lum(c.color), sym = document.querySelector(s.querySelector('use').getAttribute('href')); return { text: r.innerText, cls: m.className, w: b.width, d: sym.querySelector('path')?.getAttribute('d') ?? sym.textContent.trim(), ratio: (Math.max(f, bg) + 0.05) / (Math.min(f, bg) + 0.05), ring: c.boxShadow !== 'none', spin: getComputedStyle(s).animationName } })
    })()`)
    for (const [agent, name] of AI) {
      const m = marks.find((x) => x.text.includes(name))
      assert.ok(m, `${name}: 이름이 글로도 있다`)
      assert.equal(m.d, (AGENT_LOGO_PATH as Any)[agent] ?? 'M')
      assert.ok(m.w >= 14, `${name} 크기 ${m.w}`)
      assert.ok(m.ratio >= 3, `${name} 대비 ${m.ratio.toFixed(2)}`)
      assert.deepEqual([m.ring, m.spin], [agent === 'codex', 'none'], '실행 중에는 돌리지 않고 링만 두른다')
    }
    await shot('목록')
    await js(`document.querySelector('#tab-settings').click()`)
    await until(`!!document.querySelector('#set-account')`)
    await js(`document.querySelector('#set-account').click()`)
    await until(`document.querySelectorAll('#setsheet .acct-row .mark.av').length === 3`)
    await shot('계정')
  })
