// 계정마다 로그인한 사람: CLI의 공식 명령이 준 글만 읽는다. 가짜 명령과 지어낸 주소로만 본다
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AccountNamer, parseAgyStatus, parseClaudeAuth, parseCodexAccount, run } from '../../src/main/account-names'
import { maskLogin, maskNames, type AccountWho } from '../../src/shared/account'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { peerBlock } from '../../src/main/remote/self-peer'

test('각 CLI의 답에서 이름과 요금제만 읽고, 모르는 모양이면 짐작하지 않는다', () => {
  assert.deepEqual(parseClaudeAuth('{"loggedIn":true,"email":"a@ex.example","subscriptionType":"max","orgId":"SECRET"}'), { state: 'ok', login: 'a@ex.example', plan: 'max' })
  assert.deepEqual(parseClaudeAuth('{"loggedIn":true,"email":"<b>"}'), { state: 'ok' })
  assert.deepEqual(parseClaudeAuth('{"loggedIn":false}'), { state: 'login-required' })
  for (const x of ['', 'error: unknown command', '{}', 'null', '[]']) assert.deepEqual(parseClaudeAuth(x), { state: 'unknown' }, x)
  assert.deepEqual(parseCodexAccount({ account: { type: 'chatgpt', email: 'g@ex.example', planType: 'plus' }, requiresOpenaiAuth: true }), { state: 'ok', login: 'g@ex.example', plan: 'plus' })
  assert.deepEqual(parseCodexAccount({ account: { type: 'apiKey' } }), { state: 'ok', plan: 'API key' })
  assert.deepEqual(parseCodexAccount({ account: null, requiresOpenaiAuth: true }), { state: 'login-required' })
  for (const x of [undefined, null, {}, 'x']) assert.deepEqual(parseCodexAccount(x), { state: 'unknown' })
  assert.deepEqual(parseAgyStatus(0, '\x1b[32mSigned in as m@ex.example.\x1b[0m\n'), { state: 'ok', login: 'm@ex.example' })
  assert.deepEqual(parseAgyStatus(0, 'OK (contact help@ex.example)'), { state: 'ok' })
  assert.deepEqual(parseAgyStatus(1, 'Not signed in'), { state: 'login-required' })
  assert.deepEqual(parseAgyStatus(null, ''), { state: 'unknown' })
})

test('폰에는 메일을 가려 보낸다', async () => {
  assert.deepEqual(['minsu@ex.example', 'ab@ex.example', 'a@ex.example', 'nomail', '@x'].map(maskLogin), ['mi***@ex.example', 'a***@ex.example', 'a***@ex.example', '***', '***'])
  const names = { claude: { default: { state: 'ok', login: 'minsu@ex.example', plan: 'max' } as AccountWho, work: { state: 'unknown' } as AccountWho }, codex: {}, gemini: {} }
  const call = makeCall({ accountNames: async () => names } as unknown as RemoteBackend)
  const got = await call('account.names', [])
  assert.deepEqual(got, { claude: { default: { state: 'ok', login: 'mi***@ex.example', plan: 'max' }, work: { state: 'unknown' } }, codex: {}, gemini: {} })
  assert.equal(names.claude.default.login, 'minsu@ex.example', '원래 값은 그대로')
  assert.deepEqual(maskNames(names), got)
  await assert.rejects(call('account.names', ['x']), /bad argument/)
  await assert.rejects(makeCall({} as RemoteBackend)('account.names', []), /not allowed/)
  assert.ok(await peerBlock(Promise.resolve('self'), 'account.names', []))
})

test('이름은 계정마다 한 번만 묻고, 로그인하지 않은 것은 다시 보며, 하나가 실패해도 나머지는 보인다', async () => {
  let t = 0
  const asked: string[] = []
  let teamIn = false
  const n = new AccountNamer({
    now: () => t,
    names: (a) => (a === 'claude' ? ['default', 'team'] : ['default']),
    read: async (a, name) => {
      asked.push(`${a}/${name}`)
      if (a === 'gemini') throw new Error('x')
      return name === 'team' && !teamIn ? { state: 'login-required' } : { state: 'ok', login: `${name}@ex.example` }
    }
  })
  const [x, y] = await Promise.all([n.all(), n.all()])
  assert.deepEqual(x, y)
  assert.deepEqual(asked.sort(), ['claude/default', 'claude/team', 'codex/default', 'gemini/default'])
  assert.deepEqual(x, { claude: { default: { state: 'ok', login: 'default@ex.example' }, team: { state: 'login-required' } }, codex: { default: { state: 'ok', login: 'default@ex.example' } }, gemini: { default: { state: 'unknown' } } })
  asked.length = 0
  teamIn = true
  assert.equal((await n.all()).claude.team.state, 'ok')
  assert.deepEqual(asked.sort(), ['claude/team', 'gemini/default'])
  asked.length = 0
  t += 61_000
  await n.all()
  assert.equal(asked.length, 4)
})

test('명령: 글과 종료 코드를 받고, 없는 명령이면 code가 null이다', async () => {
  const env = { PATH: process.env.PATH, HOME: process.cwd() }
  assert.deepEqual(await run(process.execPath, ['-e', 'console.log("a");process.exit(3)'], env), { code: 3, out: 'a\n' })
  assert.equal((await run('/nope/claude', [], env)).code, null)
})
