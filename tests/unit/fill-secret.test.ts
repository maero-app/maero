import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserAgent, PAGE_HELPERS } from '../../src/main/browser-agent'
import { keychainStore, registerHint, type SecretStore } from '../../src/main/secrets'
import { SECRETS_SERVICE } from '../../src/shared/identity'
import { SecretUses, secretOrigin } from '../../src/main/secret-use'
import { SecretSites } from '../../src/main/secret-sites'
import type { AgentTab } from '../../src/main/agent-tab'

// 가짜 값. 실제 키체인은 읽지 않는다.
const FAKE = 'fake-pw-Zq81!xT'
const actor = { id: 'c1', title: 'test' }

function store(opts: { names?: string[]; read?: () => Promise<string> } = {}) {
  const names = new Set(opts.names ?? ['TEST_PASSWORD'])
  const calls = { read: 0 }
  const s: SecretStore = {
    allowed: (n) => names.has(n),
    read: async () => {
      calls.read++
      return opts.read ? opts.read() : FAKE
    }
  }
  return { s, calls }
}

/** 페이지 함수 실행은 흉내만 낸다. field가 resolve 결과(칸 분류)다 */
function fakeTab(field: Record<string, unknown>, o: { url?: string; insertError?: string; unfocused?: boolean; movedTo?: string } = {}) {
  const sent: { method: string; params?: Record<string, unknown> }[] = []
  const tab: AgentTab = {
    key: 'fake:' + Math.random(),
    guardsNavigation: true,
    alive: () => true,
    cdp: async (method, params) => {
      sent.push({ method, params })
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'f', loaderId: 'l' } } }
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 }
      if (method === 'Input.insertText' && o.insertError) throw new Error(o.insertError)
      if (method === 'Runtime.evaluate') {
        const ex = String(params?.expression)
        let value: unknown = null
        if (ex.includes('checkCover')) value = { x: 10, y: 10, label: '비밀번호', how: '', tag: 'input', itype: 'password', ...field }
        else if (ex.includes('focused:')) value = { focused: !o.unfocused, url: o.movedTo ?? o.url ?? 'https://example.com/login' }
        else if (ex.includes('labels')) value = { labels: ['로그인'] }
        else if (ex.includes('maxElements')) value = { url: o.url ?? 'https://example.com/login', title: 't', elements: [], more: 0, text: '로그인', truncated: false, n: 0 }
        return { result: { value } }
      }
      return {}
    },
    goto: async () => {},
    isLoading: async () => false,
    back: async () => {},
    url: async () => o.url ?? 'https://example.com/login',
    title: async () => 't'
  }
  return { tab, sent }
}

const agent = (tab: AgentTab, s: SecretStore, uses = new SecretUses(join(mkdtempSync(join(tmpdir(), 'uses-')), 'use.jsonl'))) => new BrowserAgent(() => ({ name: 'builtin', tab: async () => tab }), () => {}, s, uses, new SecretSites(join(mkdtempSync(join(tmpdir(), 'sites-')), 's.json')))
const all = (r: { content: { type: string; text?: string }[] }) => r.content.map((c) => c.text ?? '').join('\n')
const PW = { isPassword: true }

test('등록되지 않은 이름은 키체인을 읽기 전에 거부한다', async () => {
  const { s, calls } = store()
  const { tab, sent } = fakeTab(PW)
  const r = await agent(tab, s).run(actor, 'browser_fill_secret', { ref: 'e1', name: 'NOT_REGISTERED' })
  assert.equal(r.isError, true)
  assert.match(all(r), /등록되지 않은/)
  assert.equal(calls.read, 0)
  assert.ok(!sent.some((c) => c.method === 'Input.insertText'))
})

test('카드·일반 입력칸에도 비밀값을 넣을 수 있다', async () => {
  const { s, calls } = store()
  const { tab, sent } = fakeTab({ isPassword: false })
  const r = await agent(tab, s).run(actor, 'browser_fill_secret', { ref: 'e1', name: 'TEST_PASSWORD' })
  assert.ok(!r.isError, all(r))
  assert.equal(calls.read, 1)
  assert.ok(sent.some((c) => c.method === 'Input.insertText'))
})

test('암호화된 사이트(https)와 이 맥(localhost)에만 넣는다', async () => {
  for (const [url, ok] of [['https://example.com/a', 'https://example.com'], ['http://localhost:3000/', 'http://localhost:3000'], ['http://127.0.0.1:80/', 'http://127.0.0.1'], ['http://shop.example/', null], ['http://localhost.evil.example/', null], ['file:///a', null], ['about:blank', null], ['', null]] as const) assert.equal(secretOrigin(url), ok, url)
  for (const url of ['about:blank', 'http://shop.example/login']) {
    const { s, calls } = store()
    const { tab, sent } = fakeTab(PW, { url })
    assert.equal((await agent(tab, s).run(actor, 'browser_fill_secret', { ref: 'e1', name: 'TEST_PASSWORD' })).isError, true, url)
    assert.equal(calls.read, 0)
    assert.ok(!sent.some((c) => c.method === 'Input.insertText'))
  }
})

test('넣기 직전에 포커스를 잃거나 다른 사이트로 옮겨 가면 넣지 않는다', async () => {
  for (const o of [{ unfocused: true }, { movedTo: 'https://evil.example/login' }]) {
    const { tab, sent } = fakeTab(PW, o)
    assert.equal((await agent(tab, store().s).run(actor, 'browser_fill_secret', { ref: 'e1', name: 'TEST_PASSWORD' })).isError, true, JSON.stringify(o))
    assert.ok(!sent.some((c) => c.method === 'Input.insertText'))
  }
})

test('사용 기록: 이름과 사이트만 남고 값은 없다', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'uses-')), 'use.jsonl')
  const uses = new SecretUses(file)
  await agent(fakeTab(PW).tab, store().s, uses).run(actor, 'browser_fill_secret', { ref: 'e1', name: 'TEST_PASSWORD' })
  assert.deepEqual(uses.list().map((u) => [u.name, u.site]), [['TEST_PASSWORD', 'https://example.com']])
  assert.ok(!readFileSync(file, 'utf8').includes(FAKE))
})

test('성공: 값은 칸에만 들어가고 결과·로그에는 없다', async () => {
  const { s, calls } = store()
  const { tab, sent } = fakeTab(PW)
  const r = await agent(tab, s).run(actor, 'browser_fill_secret', { ref: 'e1', name: 'TEST_PASSWORD', submit: true })
  assert.ok(!r.isError, all(r))
  assert.equal(calls.read, 1)
  assert.equal(sent.filter((c) => c.method === 'Input.insertText').map((c) => c.params?.text).join(), FAKE)
  const text = all(r)
  assert.match(text, /입력함: "비밀번호" ← 비밀값\(TEST_PASSWORD\)/)
  assert.ok(!text.includes(FAKE))
  const log = join(process.env.MAERO_HOME!, 'logs', 'browser.jsonl')
  assert.ok(existsSync(log))
  assert.ok(!readFileSync(log, 'utf8').includes(FAKE))
})

test('입력 중 오류 메시지에 값이 섞여도 지운다', async () => {
  const { s } = store()
  const { tab } = fakeTab(PW, { insertError: `boom ${FAKE}` })
  const r = await agent(tab, s).run(actor, 'browser_fill_secret', { ref: 'e1', name: 'TEST_PASSWORD' })
  assert.equal(r.isError, true)
  assert.ok(!all(r).includes(FAKE))
  const log = readFileSync(join(process.env.MAERO_HOME!, 'logs', 'browser.jsonl'), 'utf8')
  assert.ok(!log.includes(FAKE))
})

test('file: 주소는 열리고, 보호 파일과 javascript:·chrome:은 안 열린다', async () => {
  const { s } = store()
  const { tab } = fakeTab(PW)
  ;(tab as any).guardsNavigation = false
  const opened: string[] = []
  tab.goto = async (u: string) => void opened.push(u)
  const ag = agent(tab, s)
  assert.equal((await ag.run(actor, 'browser_navigate', { url: 'file://' + join(process.env.MAERO_HOME!, 'approval-mode.json') })).isError, true)
  assert.equal((await ag.run(actor, 'browser_navigate', { url: 'javascript://%0Aalert(1)' })).isError, true)
  assert.equal((await ag.run(actor, 'browser_navigate', { url: 'chrome://settings/passwords' })).isError, true)
  assert.deepEqual(opened, [])
  const ok = await ag.run(actor, 'browser_navigate', { url: 'file:///tmp/a.html' })
  assert.ok(!ok.isError, all(ok))
  assert.deepEqual(opened, ['file:///tmp/a.html'])
})

test('값을 가리는 칸: 비밀번호·카드·계좌·인증번호', () => {
  const isSecret = new Function(`${PAGE_HELPERS}; return isSecret`)() as (el: unknown) => boolean
  const el = (o: Record<string, string>) => ({
    tagName: 'INPUT',
    type: 'text',
    name: '',
    id: '',
    placeholder: '',
    getAttribute: (k: string) => o[k] ?? null,
    ...Object.fromEntries(Object.entries(o).filter(([k]) => ['type', 'name', 'id', 'placeholder'].includes(k)))
  })
  for (const o of [{ type: 'password' }, { autocomplete: 'new-password' }, { autocomplete: 'cc-number' }, { autocomplete: 'one-time-code' }, { name: 'cvc' }, { placeholder: '카드 번호' }, { placeholder: '인증번호' }, { name: 'account', 'aria-label': '계좌번호' }, { name: 'pin' }] as Record<string, string>[]) assert.equal(isSecret(el(o)), true, JSON.stringify(o))
  assert.equal(isSecret(el({ type: 'text' })), false)
})

test('키체인에 등록된 이름만 허용한다: 값은 묻지 않고, 메모를 읽는다', () => {
  const asked: string[][] = []
  const items: Record<string, string> = { GMAIL_ID: '    "icmt"<blob>="메일 주소"', TEST_PASSWORD: '    "icmt"<blob>=0xEAB2B0ECA09CEC9AA9  "\\352..."', NO_NOTE: '    "icmt"<blob>=<NULL>' }
  const k = keychainStore((args) => {
    asked.push(args)
    const v = items[args[args.indexOf('-a') + 1]]
    if (v === undefined) throw new Error('The specified item could not be found in the keychain.')
    return v
  })
  assert.equal(k.allowed('TEST_PASSWORD'), true)
  assert.equal(k.allowed('NOT_REGISTERED'), false)
  assert.equal(k.note!('GMAIL_ID'), '메일 주소')
  assert.equal(k.note!('TEST_PASSWORD'), '결제용')
  assert.equal(k.note!('NO_NOTE'), '')
  // 모양이 틀린 이름은 키체인에 묻지도 않는다
  const n = asked.length
  for (const bad of ['lower_case', '-w', 'A B', '']) assert.equal(k.allowed(bad), false, bad)
  assert.equal(asked.length, n)
  // 값을 달라는 옵션(-w, -g)을 쓰지 않고, 이 앱의 서비스만 본다
  for (const a of asked) {
    assert.ok(!a.includes('-w') && !a.includes('-g'), a.join(' '))
    assert.equal(a[a.indexOf('-s') + 1], SECRETS_SERVICE)
  }
  assert.match(registerHint('TEST_PASSWORD'), /-a TEST_PASSWORD .*-w /)
  assert.ok(!registerHint('x; rm -rf ~').includes('rm -rf'), '이름이 아닌 글은 명령에 넣지 않는다')
})

// 가짜 키체인: 진짜 security처럼 -w는 ASCII가 아닌 값을 16진수로, -g는 stderr에 0x 표시와 함께 준다
const FAKE_SECURITY = `#!${process.execPath}
const a = process.argv.slice(2)
const items = JSON.parse(require('node:fs').readFileSync(__dirname + '/items.json', 'utf8'))
const hex = items[a[a.indexOf('-a') + 1]]
if (hex === undefined || a[a.indexOf('-s') + 1] !== '${SECRETS_SERVICE}') { process.stderr.write('could not be found: SECRET-IN-ERROR'); process.exit(44) }
const raw = Buffer.from(hex, 'hex')
const plain = raw.every((b) => b >= 0x20 && b < 0x7f)
if (a.includes('-w')) process.stdout.write((plain ? raw.toString() : raw.toString('hex')) + '\\n')
if (a.includes('-g')) process.stderr.write(plain ? 'password: "' + raw + '"\\n' : 'password: 0x' + raw.toString('hex').toUpperCase() + '  "..."\\n')
`

test('키체인 값 읽기: 한글과 줄바꿈은 원래 글로, 진짜 16진수 값은 그대로 돌려준다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-keychain-'))
  try {
    const bin = join(dir, 'security.cjs')
    writeFileSync(bin, FAKE_SECURITY)
    chmodSync(bin, 0o700)
    const values: Record<string, string> = {
      PLAIN: 'pa ss-Word1', KOREAN: '비밀번호1!', LINES: 'first\nsecond\n', EMOJI: 'é✓',
      HEX_KEY: 'deadbeef00112233', DIGITS: '123456', HEX_OF_KOREAN: Buffer.from('비밀').toString('hex'), LOOKS: '0xABCD', EMPTY: ''
    }
    const items = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Buffer.from(v).toString('hex')]))
    writeFileSync(join(dir, 'items.json'), JSON.stringify({ ...items, BINARY: 'ff00fe' }))
    const k = keychainStore(() => '', bin)
    for (const [name, v] of Object.entries(values)) if (v) assert.equal(await k.read(name), v, name)
    await assert.rejects(k.read('EMPTY'), /비어 있습니다/)
    await assert.rejects(k.read('BINARY'), (e: Error) => /읽지 못했습니다/.test(e.message) && !/ff00fe/i.test(e.message))
    await assert.rejects(k.read('MISSING'), (e: Error) => /읽지 못했습니다/.test(e.message) && !e.message.includes('SECRET-IN-ERROR'))
    await assert.rejects(k.read('bad name'), /이름이 잘못/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
