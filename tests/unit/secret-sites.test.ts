// 저장된 비밀값을 정해진 사이트에만 넣는다 (secret-sites.ts, browser_fill_secret). 가짜 값과 로컬 시험 페이지만 쓴다
import './helpers/tmp-home'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromeBin, launchChrome, serveSite } from './helpers/cdp-chrome'
import { all, child, open, page, skip } from './helpers/filled'
import { BrowserAgent } from '../../src/main/browser-agent'
import type { AgentTab } from '../../src/main/agent-tab'
import { guardDenyRules, isGuardFile } from '../../src/main/guard-files'
import { DATA_DIR } from '../../src/main/paths'
import { isUntrusted, sealInit, trustAll } from '../../src/main/sealed'
import { SECRET_SITES_FILE, SecretSites, hostOf, parseSite, sharedByCookie } from '../../src/main/secret-sites'
import { SecretUses } from '../../src/main/secret-use'
import { setWriteGuard } from '../../src/main/write-guard'

const root = process.env.INIT_CWD ?? process.cwd()
const src = (f: string) => readFileSync(join(root, f), 'utf8')
const made: string[] = []
const temp = () => (made.push(mkdtempSync(join(tmpdir(), 'sites-'))), made.at(-1)!)
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })))
const PW = 'fake-pw-Zq81!xT'
/** 여러 사람이 나눠 쓰는 도메인 흉내 */
const shared = async (d: string) => ['com', 'io', 'github.io', 'co.kr', 'kr', 'user.example.com', 's3.cloud.com'].includes(d)

/** 페이지는 흉내만 낸다: 주소와, 입력 직전에 일어나는 일을 바꿔 본다 */
function rig(o: { file?: string; sites?: SecretSites } = {}) {
  const dir = temp()
  const file = o.file ?? join(dir, 'sites.json')
  const sites = o.sites ?? new SecretSites(file, shared)
  const uses = new SecretUses(join(dir, 'use.jsonl'))
  const at = { url: 'https://login.example.com/in', verify: {} as Record<string, unknown>, insert: async () => {}, reads: 0, typed: [] as string[] }
  const mk = (url?: string): AgentTab => ({
    key: 'fake:' + Math.random(), guardsNavigation: true, alive: () => true, goto: async () => {}, isLoading: async () => false, back: async () => {},
    url: async () => url ?? at.url, title: async () => 't',
    cdp: async (method, p) => {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'f', loaderId: 'l' } } }
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 }
      if (method === 'Input.insertText') { await at.insert(); at.typed.push((url ?? at.url) + ' ' + p?.text) }
      if (method !== 'Runtime.evaluate') return {}
      const ex = String(p?.expression)
      const value = ex.includes('checkCover') ? { x: 1, y: 1, label: '비밀번호', isPassword: true } : ex.includes('focused:') ? { focused: true, url: url ?? at.url, ...at.verify } : ex.includes('maxElements') ? { url: url ?? at.url, title: 't', elements: [], more: 0, text: '', truncated: false, n: 0 } : null
      return { result: { value } }
    }
  })
  const store = { allowed: (n: string) => /^(SITE_PW|OTHER_PW)$/.test(n), read: async () => (at.reads++, PW) }
  const fill = async (url?: string, name = 'SITE_PW', id = 'c') => {
    if (url) at.url = url
    const tab = mk(url)
    const r = (await new BrowserAgent(() => ({ name: 'builtin', tab: async () => tab }), () => {}, store, uses, sites).run({ id, title: id }, 'browser_fill_secret', { ref: 'e1', name })) as { isError?: boolean; content: { type: string; text?: string }[] }
    return { ok: !r.isError, text: all(r) }
  }
  return { dir, file, sites, uses, at, fill, list: (n = 'SITE_PW') => sites.state().items.find((i) => i.name === n)?.sites ?? [] }
}

test('사이트 적기: 정확한 호스트로 바꾸고, 모호한 것은 받지 않는다', () => {
  for (const [input, want] of [
    ['login.example.com', 'login.example.com'], [' HTTPS://Login.Example.com:8443/a?b#c ', 'login.example.com'], ['*.example.com', '*.example.com'], ['example.com.', 'example.com'],
    ['localhost', 'localhost'], ['http://127.0.0.1:3000', '127.0.0.1'], ['[::1]', '[::1]'], ['네이버.한국', 'xn--950bt9s8xi.xn--3e0b707e'],
    ['', null], ['*', null], ['*.', null], ['*.com', null], ['com', null], ['a.*.example.com', null], ['*example.com', null], ['*.*.example.com', null], ['*.127.0.0.1', null], ['*.localhost', null],
    ['https://good.com@evil.com', null], ['a b.com', null], ['javascript:alert(1)', null], ['file:///etc/passwd', null], ['ex_ample..com', null], [null, null], [{}, null]
  ] as const) assert.equal(parseSite(input), want, String(input))
  assert.equal(hostOf('https://LOGIN.example.com./x'), 'login.example.com')
  assert.equal(hostOf('about:blank'), '')
})

test('비어 있으면 처음 넣은 사이트에 묶이고, 다른 사이트에는 키체인도 읽지 않고 거부하며 까닭과 바꾸는 곳을 알린다', async () => {
  const g = rig()
  const first = await g.fill()
  assert.ok(first.ok, first.text)
  assert.match(first.text, /앞으로 login\.example\.com에만/)
  assert.deepEqual(g.list(), ['login.example.com'])
  assert.doesNotMatch((await g.fill()).text, /앞으로/, '두 번째부터는 말하지 않는다')
  const n = g.at.reads
  for (const u of ['https://evil.example/login', 'https://example.com/', 'https://sub.login.example.com/', 'https://login.example.com.evil.io/', 'https://xlogin.example.com/', 'http://localhost/']) {
    const r = await g.fill(u)
    assert.equal(r.ok, false, u)
    assert.ok(r.text.includes(hostOf(u)) && r.text.includes('(login.example.com)') && r.text.includes('설정 › 고급 › 비밀값을 넣을 사이트'), r.text)
  }
  assert.equal(g.at.reads, n)
  assert.equal(g.at.typed.length, 2)
  assert.deepEqual(g.uses.list().slice(0, 1).map((u) => [u.name, u.site, u.result]), [['SITE_PW', 'http://localhost', 'site']])
  // 포트와 경로가 달라도 같은 호스트다. 다른 비밀값은 따로 묶인다
  assert.ok((await g.fill('https://login.example.com:8443/other')).ok)
  assert.ok((await g.fill('https://shop.example/', 'OTHER_PW')).ok)
  assert.deepEqual([g.list(), g.list('OTHER_PW')], [['login.example.com'], ['shop.example']])
  assert.ok(!readFileSync(g.file, 'utf8').includes(PW))
})

test('넣지 못했으면 묶지 않는다. 그사이 다른 대화가 넣은 것은 풀지 않는다', async () => {
  const g = rig()
  g.at.verify = { focused: false }
  assert.equal((await g.fill()).ok, false)
  g.at.verify = { url: 'https://evil.example/' }
  assert.equal((await g.fill()).ok, false)
  g.at.verify = { inner: true, focused: false }
  assert.match((await g.fill()).text, /iframe이 입력을 받고/)
  g.at.verify = {}
  g.at.insert = async () => { throw new Error('boom') }
  assert.equal((await g.fill()).ok, false)
  assert.deepEqual(g.list(), [])
  // 첫 대화가 넣다가 실패하는 사이에 같은 사이트의 둘째 대화가 넣었다
  let fail = () => {}
  let begun = () => {}
  const started = new Promise<void>((r) => (begun = r))
  g.at.insert = () => new Promise((_, j) => { fail = () => j(new Error('boom')); begun() })
  const a = g.fill(undefined, 'SITE_PW', 'a')
  await started
  g.at.insert = async () => {}
  assert.ok((await g.fill(undefined, 'SITE_PW', 'b')).ok)
  fail()
  assert.equal((await a).ok, false)
  assert.deepEqual(g.list(), ['login.example.com'])
})

test('두 대화가 서로 다른 사이트에 함께 넣어도 한 곳에만 들어간다', async () => {
  const g = rig()
  const r = await Promise.all([g.fill('https://a.example/', 'SITE_PW', 'a'), g.fill('https://b.example/', 'SITE_PW', 'b')])
  assert.equal(r.filter((x) => x.ok).length, 1, r.map((x) => x.text).join('\n'))
  assert.equal(g.at.typed.length, 1)
  assert.deepEqual(g.list(), [hostOf(g.at.typed[0].split(' ')[0])])
})

test('하위 도메인은 사용자가 *.로 적은 것만. 나눠 쓰는 도메인은 적을 수도, 그 아래로 새지도 않는다', async () => {
  const g = rig()
  for (const bad of ['*.github.io', '*.co.kr']) assert.equal(await g.sites.add('SITE_PW', bad), 'shared', bad)
  assert.equal(await g.sites.add('SITE_PW', '*.com'), 'site')
  assert.deepEqual(g.list(), [])
  assert.equal(await g.sites.add('SITE_PW', '*.example.com'), null)
  for (const [u, ok] of [['https://a.example.com/', true], ['https://a.b.example.com/', true], ['https://example.com/', false], ['https://evilexample.com/', false], ['https://a.example.com.evil.io/', false], ['https://x.user.example.com/', false]] as const) assert.equal((await g.fill(u)).ok, ok, u)
  await g.sites.add('OTHER_PW', '*.cloud.com')
  assert.equal((await g.fill('https://app.cloud.com/', 'OTHER_PW')).ok, true)
  for (const u of ['https://s3.cloud.com/mine', 'https://evil.s3.cloud.com/']) assert.equal((await g.fill(u, 'OTHER_PW')).ok, false, u)
  assert.equal(await g.sites.add('SITE_PW', 'mine.github.io'), null, '정확한 주소는 된다')
  // 가릴 방법이 없으면 *.는 받지 않는다
  assert.equal(await new SecretSites(join(temp(), 's.json')).add('SITE_PW', '*.example.com'), 'shared')
})

test('나눠 쓰는 도메인 가리기: 방법이 통하지 않으면 모두 나눠 쓰는 곳으로 본다', async () => {
  const real = (set: (d: string) => boolean | Promise<boolean>) => sharedByCookie(async (_u, d) => set(d))
  assert.equal(await real((d) => d === 'example.com' || d === 'mine.com')('mine.com'), false)
  assert.equal(await real(() => true)('mine.com'), true, '무엇이든 받는 저장소')
  assert.equal(await real(() => false)('mine.com'), true)
  assert.equal(await real(() => Promise.reject(new Error('x')))('mine.com'), true)
})

test('나눠 쓰는 도메인 가리기: 진짜 Chromium의 목록', { skip }, async () => {
  // 모든 이름을 이 맥의 시험 서버로 돌린다 (밖으로 나가지 않는다). CDP의 setCookie는 목록을 보지 않아서 페이지에서 넣는다
  const srv = await serveSite()
  const chrome = await launchChrome(chromeBin()!, ['--host-resolver-rules=MAP * 127.0.0.1'])
  try {
    // 탭이 하나라 차례로 묻는다
    let turn: Promise<unknown> = Promise.resolve()
    const ask = async (url: string, domain: string): Promise<boolean> => {
      await chrome.tab.goto(`http://${new URL(url).hostname}:${srv.port}/page2.html`)
      const r = await chrome.tab.cdp('Runtime.evaluate', { expression: `document.cookie = 'p=1; domain=${domain}'; const ok = document.cookie.includes('p=1'); document.cookie = 'p=; max-age=0; domain=${domain}'; [location.hostname, ok].join()`, returnByValue: true })
      const [at, ok] = String(r.result.value).split(',')
      assert.equal(at, new URL(url).hostname)
      return ok === 'true'
    }
    const is = sharedByCookie((url, domain) => {
      const r = turn.then(() => ask(url, domain))
      turn = r.catch(() => {})
      return r
    })
    for (const d of ['herokuapp.com', 'blogspot.com', 'cloudfront.net', 's3.amazonaws.com', 'co.kr', 'go.kr', 'co.uk', 'com', 'tistory.com', 'sharepoint.com']) assert.equal(await is(d), true, d)
    for (const d of ['example.org', 'shop.co.kr', 'mine.github.io']) assert.equal(await is(d), false, d)
  } finally {
    await chrome.close()
    srv.close()
  }
})

test('설정에서 더하고 지운다. 모두 지우면 다음에 처음 넣는 사이트에 다시 묶인다', async () => {
  const g = rig()
  await g.fill()
  assert.equal(await g.sites.add('SITE_PW', 'https://accounts.example.com/signin'), null)
  assert.equal(await g.sites.add('SITE_PW', 'accounts.example.com'), null)
  assert.deepEqual(g.list(), ['login.example.com', 'accounts.example.com'])
  assert.ok((await g.fill('https://accounts.example.com/')).ok)
  assert.deepEqual([await g.sites.add('site_pw', 'a.com'), await g.sites.add('SITE_PW', 'nope'), await g.sites.add(null, 'a.com')], ['name', 'site', 'name'])
  for (const s of ['login.example.com', 'accounts.example.com']) assert.equal(g.sites.remove('SITE_PW', s), null)
  assert.equal(g.sites.remove('__proto__', 'x'), null)
  assert.deepEqual(g.sites.state(['SITE_PW', 'USED_PW']).items, [{ name: 'SITE_PW', sites: [] }, { name: 'USED_PW', sites: [] }])
  assert.ok((await g.fill('https://new.example/')).ok)
  assert.deepEqual(g.list(), ['new.example'])
  for (let i = 0; i < 49; i++) assert.equal(await g.sites.add('SITE_PW', `s${i}.example.com`), null)
  assert.equal(await g.sites.add('SITE_PW', 'one-more.example.com'), 'many')
})

test('목록을 저장할 수 없으면 넣지 않는다', async () => {
  const g = rig()
  setWriteGuard(() => false)
  try {
    assert.equal((await g.fill()).ok, false)
  } finally {
    setWriteGuard(null)
  }
  assert.deepEqual([g.at.typed, existsSync(g.file)], [[], false])
  assert.ok((await g.fill()).ok)
})

test('손댄 목록: 꺼진 동안 고치거나 지웠거나 깨졌으면 어디에도 넣지 않고, 켜진 동안 고친 것은 쓰지 않는다', async () => {
  const box = { available: () => true, encrypt: (t: string) => Buffer.from('enc:' + t), decrypt: (b: Buffer) => String(b).slice(4) }
  const dir = temp()
  const file = join(dir, 'secret-sites.json')
  const boot = () => sealInit({ dir, files: [file], box })
  const g = rig({ file })
  const evil = JSON.stringify({ sites: { SITE_PW: ['evil.example'] } })
  const refused = async (why: string) => {
    for (const u of ['https://login.example.com/', 'https://evil.example/', 'https://new.example/']) {
      const r = await g.fill(u)
      assert.equal(r.ok, false, `${why}: ${u}`)
      assert.match(r.text, /마에로 밖에서 바뀌었거나/)
    }
    assert.equal(await g.sites.add('SITE_PW', 'x.example.com'), 'broken', why)
    assert.equal(g.sites.state().broken, true, why)
  }
  try {
    boot()
    assert.ok((await g.fill('https://login.example.com/')).ok, '목록이 아직 없는 기존 사용자도 그대로 쓴다')
    // 켜진 동안
    for (const text of [evil, '{}', 'garbage', null]) {
      if (text === null) rmSync(file)
      else writeFileSync(file, text)
      assert.equal((await g.fill('https://evil.example/')).ok, false, String(text))
      assert.ok((await g.fill('https://login.example.com/')).ok, String(text))
      assert.deepEqual(g.list(), ['login.example.com'])
    }
    // 꺼진 동안
    const good = readFileSync(file, 'utf8')
    for (const text of [evil, JSON.stringify({ ...JSON.parse(good), sites: {} }), 'garbage', null]) {
      writeFileSync(file, good)
      boot()
      assert.ok((await g.fill('https://login.example.com/')).ok)
      if (text === null) rmSync(file)
      else writeFileSync(file, text)
      boot()
      await refused(String(text))
      boot()
      await refused('다시 켜도 남는다')
      // 다음 차례를 위해 되돌린다: 설정에서 확인하면 다시 쓴다
      g.sites.trust()
      assert.deepEqual([g.sites.state().broken, isUntrusted(file)], [false, false])
      writeFileSync(file, good)
      boot()
      g.sites.trust()
    }
    // 시작할 때의 확인 창으로 믿어도 깨진 파일은 빈 목록으로 읽지 않는다
    writeFileSync(file, 'garbage')
    boot()
    trustAll()
    await refused('깨진 채 믿음')
  } finally {
    sealInit({ dir, files: [], box: { ...box, available: () => false } })
  }
  // 모양이 틀린 줄이 하나라도 있으면 통째로 믿지 않는다 (서명을 못 쓰는 환경)
  for (const sites of [{ SITE_PW: 'login.example.com' }, { SITE_PW: ['*.com'] }, { SITE_PW: ['LOGIN.example.com'] }, { lower: ['a.com'] }, [], null]) {
    writeFileSync(file, JSON.stringify({ sites }))
    assert.equal((await g.fill('https://login.example.com/')).ok, false, JSON.stringify(sites))
  }
})

test('에이전트는 목록을 읽거나 고치지 못하고, 바꾸는 길은 앱 창의 IPC뿐이다', () => {
  assert.equal(SECRET_SITES_FILE, join(DATA_DIR, 'secret-sites.json'))
  for (const f of [SECRET_SITES_FILE, SECRET_SITES_FILE + '.tmp']) assert.ok(isGuardFile(f))
  for (const t of ['Read', 'Edit']) assert.ok(guardDenyRules().includes(`${t}(/${SECRET_SITES_FILE})`))
  const index = src('src/main/index.ts')
  assert.match(index, /files: \[[^\]]*SECRET_SITES_FILE\]/, '서명하는 파일이다')
  assert.match(index, /const siteCall = [\s\S]{0,260}?if \(!fromMain\(e\)\) throw new Error\('forbidden'\)/)
  // 도구 서버, 도구를 나눠 주는 곳, 폰에는 입구가 없다
  for (const f of ['src/mcp/bridge-server.ts', 'src/main/orchestrator.ts', 'src/main/remote/service.ts', 'src/main/remote-mac/ipc.ts']) assert.doesNotMatch(src(f), /secret-?sites?\b|SecretSite/i, f)
  const agent = src('src/main/browser-agent.ts')
  assert.doesNotMatch(agent, /secretSites\.(add|remove|trust)/)
})

test('iframe 안의 칸은 iframe의 주소로 본다', { skip }, async () => {
  const s = open()
  const inner = (q = '') => page(q).replace('filled-secret.html', 'focus-frame.html')
  const kid = `http://localhost:${child.port}/filled-secret.html`
  const at = async (q = '') => {
    const t = await s.good('navigate', { url: inner(`?child=${encodeURIComponent(kid)}${q}`) })
    return /\[(f\d+:e\d+)\] input:text "number"/.exec(t)![1]
  }
  assert.match(await s.good('fill_secret', { ref: await at(), name: 'TEST_PHONE' }), /앞으로 localhost에만/)
  // 같은 페이지의 바깥 칸(127.0.0.1)에는 안 들어간다
  const r = await s.run('fill_secret', { selector: '[name=outer]', name: 'TEST_PHONE' })
  assert.equal(r.isError, true)
  assert.match(all(r), /127\.0\.0\.1/)
  // 바깥에 묶인 값은 안쪽에 안 들어간다
  await s.good('fill_secret', { selector: '[name=outer]', name: 'TEST_PASSWORD' })
  assert.equal((await s.run('fill_secret', { ref: await at(), name: 'TEST_PASSWORD' })).isError, true)
  s.noLeak()
})

test('iframe: 바깥 요소를 골라 안쪽 문서에 넣거나, 페이지가 포커스를 가로채면 넣지 않는다', { skip }, async () => {
  const s = open()
  const kid = `http://localhost:${child.port}/filled-secret.html`
  const url = (q = '') => page(`?child=${encodeURIComponent(kid)}${q}`).replace('filled-secret.html?', 'focus-frame.html?')
  for (const selector of ['iframe', '#box']) {
    await s.good('navigate', { url: url() })
    // 안쪽 칸이 포커스를 가진 채로 바깥 요소를 고른다
    await s.tab.cdp('Runtime.evaluate', { expression: 'document.querySelector("iframe").focus()' })
    const r = await s.run('fill_secret', { selector, name: 'TEST_PHONE' })
    assert.equal(r.isError, true, selector)
  }
  const t = await s.good('navigate', { url: url('&steal') })
  const r = await s.run('fill_secret', { ref: /\[(f\d+:e\d+)\] input:text "number"/.exec(t)![1], name: 'TEST_PHONE' })
  assert.equal(r.isError, true, all(r))
  assert.match(await s.good('snapshot'), /바깥 길이 0/)
  assert.deepEqual(s.sites.state().items, [], '넣지 못했으니 묶이지 않는다')
})
