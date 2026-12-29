import { TMP_HOME } from './helpers/tmp-home'
import { denied } from './helpers/seatbelt'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { execFile, spawn, spawnSync } from 'node:child_process'
import net, { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { Orchestrator } from '../../src/main/orchestrator'
import { BridgeTokens } from '../../src/main/bridge-tokens'
import { workerCwd } from '../../src/main/worker-cwd'
import { codexPermissionArgs } from '../../src/main/codex-permissions'
import { privatePaths } from '../../src/main/private-paths'
import { bridgeOpen, guardProfile, guardSpawn, selfDir } from '../../src/main/shell-guard'
import { guardRoots } from '../../src/main/guard-files'
import { CodexSession } from '../../src/main/agents/codex'
import { GeminiAcpSession } from '../../src/main/agents/gemini-acp'
import { geminiProjectConfig, isGeminiTrustError } from '../../src/main/agents/gemini'
import { MODEL_PATH, ensureModel } from '../../src/main/voice/whisper'
import { BIN } from '../../src/main/paths'
import type { ChatEvent } from '../../src/shared/types'

// 모두 가짜 홈과 가짜 파일로 한다. 사용자의 진짜 비밀 파일은 열지 않는다
const T = realpathSync(mkdtempSync(join(tmpdir(), 'maero-edge-')))
const HOME = join(T, 'home')
const WORK = join(T, 'work')
const put = (f: string, text = 'FAKE-SECRET') => (mkdirSync(dirname(f), { recursive: true }), writeFileSync(f, text), f)
mkdirSync(WORK, { recursive: true })
const DATA = realpathSync(TMP_HOME)
const secrets = [
  put(join(HOME, '.ssh/id_test')), put(join(HOME, '.aws/credentials')), put(join(HOME, '.claude/.credentials.json')), put(join(HOME, '.claude.json')),
  put(join(HOME, '.config/gh/hosts.yml')), put(join(HOME, '.cargo/credentials.toml')), put(join(HOME, 'Library/Application Support/Google/Chrome/Default/Cookies')),
  put(join(DATA, 'profiles/claude/work/.credentials.json')), put(join(DATA, 'approval-mode.json')), put(join(DATA, 'remote-devices.json')),
  put(join(DATA, 'run/bridge-1-ab.token')), put(join(DATA, 'chats/x.json'))
]
const open = [put(join(WORK, 'ok.txt'), 'OPEN'), put(join(HOME, 'Documents/a.txt'), 'OPEN'), put(join(HOME, '.claude/skills/s/SKILL.md'), 'OPEN')]
symlinkSync(secrets[0], join(WORK, 'innocent.txt'))
after(() => rmSync(T, { recursive: true, force: true }))
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, ms = 8000) {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('시간 초과')
    await wait(20)
  }
}

// ── Codex·Gemini의 민감 폴더 읽기 ──

const CODEX_HOME = join(T, 'codex-home')
const ownAuth = put(join(CODEX_HOME, 'auth.json'), '{"OPENAI_API_KEY":"sk-fake-not-real"}')
const codexEnv = { ...process.env, CODEX_HOME } as Record<string, string>
const codexArgs = codexPermissionArgs({ sandbox: 'workspace-write', cwd: WORK, codexHome: CODEX_HOME, home: HOME })!
// 건너뛸지는 이 Codex가 권한 프로필을 아는지로만 정한다 (금지 목록이 듣는지로 정하면 보호가 빠졌을 때 실패하지 않고 건너뛴다)
const noCodex = process.platform !== 'darwin' || !existsSync(BIN.codex) || spawnSync(BIN.codex, ['sandbox', '-P', ':workspace', '--', '/usr/bin/true'], { env: codexEnv }).status !== 0

test('Codex 권한 프로필: 진짜 codex 샌드박스가 민감 폴더·승인 파일·자기 로그인 파일을 막고, 평소 일은 둔다', { skip: noCodex }, () => {
  const sh = (args: string[], cmd: string) => spawnSync(BIN.codex, ['sandbox', ...args, '-C', WORK, '--', '/bin/sh', '-c', cmd], { env: codexEnv, encoding: 'utf8', timeout: 20_000 })
  const cat = (l: string[]) => l.map((f) => `cat '${f}' 2>/dev/null || echo NO`).join('; echo; ')
  const on = ['-P', 'maero', ...codexArgs]
  const all = [...secrets, ownAuth, join(WORK, 'innocent.txt'), secrets[0].replace('.ssh', '.SSH')]
  assert.equal(sh(on, cat(all)).stdout.match(/NO/g)?.length, all.length)
  assert.match(sh(['-P', ':workspace'], cat(all)).stdout, /FAKE-SECRET/, '대조군: 프로필이 없으면 읽힌다')
  assert.equal(sh(on, cat(open)).stdout.match(/OPEN/g)?.length, open.length)
  assert.equal(sh(on, `echo hi > made.txt && cat made.txt`).stdout, 'hi\n')
  // 나중에 생긴 파일, 상위 폴더 이름 바꾸기로도 피하지 못한다
  put(join(DATA, 'approval-mode.json.tmp'))
  assert.equal(sh(on, `cat '${join(DATA, 'approval-mode.json.tmp')}'; mv '${join(HOME, '.config')}' '${join(HOME, 'moved')}'`).stdout, '')
  assert.ok(existsSync(join(HOME, '.config/gh/hosts.yml')))
  const ro = codexPermissionArgs({ sandbox: 'read-only', cwd: WORK, codexHome: CODEX_HOME, home: HOME })!
  assert.equal(sh(['-P', 'maero', ...ro], `cat ok.txt; echo x > no.txt; cat '${secrets[0]}'`).stdout, 'OPEN')
  assert.ok(!existsSync(join(WORK, 'no.txt')))
})

test('Codex 세션: 진짜 codex exec에 걸리고, Codex 자신의 로그인은 그대로 된다', { skip: noCodex }, async () => {
  let auth = ''
  const outputs: string[] = []
  const target = join(DATA, 'remote-devices.json')
  const calls = [{ name: 'exec_command', arguments: JSON.stringify({ cmd: `cat '${target}'; cat ok.txt` }) }, { name: 'view_image', arguments: JSON.stringify({ path: target }) }]
  let n = 0
  const srv = http.createServer((q, r) => {
    let b = ''
    q.on('data', (d) => (b += d)).on('end', () => {
      if (q.method !== 'POST') return r.end('{}')
      auth ||= String(q.headers.authorization)
      const last = JSON.parse(b).input.filter((i: any) => i.type === 'function_call_output').at(-1)
      if (last) outputs.push(JSON.stringify(last.output))
      r.writeHead(200, { 'content-type': 'text/event-stream' })
      const ev = (type: string, d: object) => r.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`)
      ev('response.created', { response: { id: `r${n}` } })
      const c = calls[n++]
      ev('response.output_item.done', { item: c ? { type: 'function_call', call_id: `c${n}`, ...c } : { type: 'message', role: 'assistant', id: 'm', content: [{ type: 'output_text', text: '끝' }] } })
      ev('response.completed', { response: { id: `r${n}`, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } })
      r.end()
    })
  }).listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  // 사용자의 옛 설정(sandbox_mode)이 있어도 프로필이 이긴다
  writeFileSync(join(CODEX_HOME, 'config.toml'), `sandbox_mode = "workspace-write"\nmodel_provider = "mock"\n[model_providers.mock]\nname = "mock"\nbase_url = "http://127.0.0.1:${(srv.address() as any).port}/v1"\nwire_api = "responses"\nrequires_openai_auth = true\nrequest_max_retries = 0\nstream_max_retries = 0\n`)
  const events: ChatEvent[] = []
  const s = new CodexSession({ info: { id: 'x', agent: 'codex', cwd: WORK, status: 'idle' } as any, env: codexEnv, permissionMode: 'auto', sandbox: 'workspace-write', systemText: '' })
  s.onEvent((e: ChatEvent) => events.push(e))
  try {
    s.send('go')
    await until(() => events.some((e) => e.type === 'turn-done'), 30_000)
  } finally {
    s.dispose()
    srv.close()
    rmSync(join(CODEX_HOME, 'config.toml'))
  }
  assert.equal(auth, 'Bearer sk-fake-not-real', '로그인 파일은 Codex 본체가 읽는다')
  assert.match(outputs[0], /not permitted[\s\S]*OPEN/)
  assert.match(outputs[1], /not permitted/)
  assert.ok(!outputs.join('').includes('FAKE-SECRET'))
  assert.ok(!events.some((e) => e.type === 'notice'), '차단을 못 걸었다는 안내가 없어야 한다')
})

test('Codex: 프로필을 모르는 옛 버전이면 sandbox_mode로 돌아가고 사용자에게 알린다. danger-full-access는 바깥에서 감싼다', async () => {
  const bin = join(T, 'old-codex')
  const log = join(T, 'old-codex.log')
  writeFileSync(bin, `#!${process.execPath}\nif (process.argv[2] === 'sandbox') process.exit(2)\nrequire('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n')\nconsole.log(JSON.stringify({ type: 'turn.completed', usage: {} }))\n`)
  chmodSync(bin, 0o755)
  const was = BIN.codex
  process.env.MAERO_CODEX_BIN = bin
  const events: ChatEvent[] = []
  const s = new CodexSession({ info: { id: 'x', agent: 'codex', cwd: WORK, status: 'idle' } as any, env: codexEnv, permissionMode: 'auto', sandbox: 'workspace-write', systemText: '' })
  s.onEvent((e: ChatEvent) => events.push(e))
  try {
    s.send('go')
    await until(() => events.some((e) => e.type === 'turn-done'))
    assert.ok(JSON.parse(readFileSync(log, 'utf8')).includes('sandbox_mode="workspace-write"'))
    assert.ok(events.some((e) => e.type === 'notice' && /읽기 차단을 걸지 못했습니다/.test(e.text)))
  } finally {
    s.dispose()
    process.env.MAERO_CODEX_BIN = was
  }
  assert.equal(codexPermissionArgs({ sandbox: 'danger-full-access', cwd: WORK }), null)
})

test('막는 목록: 자기 로그인 위치는 빼고, 다른 에이전트와 다른 프로필은 막는다. 작업 폴더로 고른 곳은 연다', () => {
  mkdirSync(join(TMP_HOME, 'profiles/gemini/me'), { recursive: true })
  mkdirSync(join(TMP_HOME, 'profiles/gemini/other'), { recursive: true })
  const own = join(TMP_HOME, 'profiles/gemini/me')
  const g = privatePaths({ agent: 'gemini', cwd: WORK, ownDir: own, home: HOME }).deny
  const hit = (l: string[], p: string) => l.some((d) => (d.endsWith('*') ? p.startsWith(d.slice(0, -1)) : p === d || p.startsWith(d + '/')))
  assert.ok(hit(g, join(HOME, '.codex/auth.json')) && hit(g, join(HOME, '.ssh/id')) && hit(g, join(TMP_HOME, 'profiles/gemini/other/.gemini/x')))
  assert.ok(!hit(g, join(own, '.gemini/oauth_creds.json')) && !hit(g, join(HOME, '.gemini/oauth_creds.json')) && !hit(g, join(HOME, 'Library/Keychains/login.keychain-db')), 'Gemini·agy의 로그인')
  const c = privatePaths({ agent: 'codex', cwd: WORK, home: HOME }).deny
  assert.ok(hit(c, join(HOME, '.gemini/oauth_creds.json')) && !hit(c, join(HOME, '.codex/config.toml')))
  assert.ok(!hit(privatePaths({ agent: 'codex', cwd: join(HOME, '.claude/skills/s'), home: HOME }).deny, join(HOME, '.claude/skills/s/SKILL.md')))
  // 홈의 폴더가 링크면 가리키는 곳도
  const real = put(join(T, 'dotfiles/kube/config'))
  symlinkSync(dirname(real), join(HOME, '.kube'))
  assert.ok(hit(privatePaths({ agent: 'gemini', cwd: WORK, home: HOME }).deny, real))
})

test('Gemini 바깥 샌드박스 규칙: 마지막에 맞는 규칙으로 따졌을 때 민감 폴더는 막히고 스킬·문서는 열린다', () => {
  const text = guardProfile({ roots: guardRoots(), ports: [4777], exec: '/x', priv: privatePaths({ agent: 'gemini', cwd: WORK, home: HOME }) })
  for (const p of [...secrets, secrets[0].replace('.ssh', '.SSH')]) for (const op of ['file-read-data', 'file-read-xattr', 'file-write-data', 'file-link', 'file-clone']) assert.ok(denied(text, op, p), `${op} ${p}`)
  for (const p of open) for (const op of ['file-read-data', 'file-read-metadata', 'file-read-xattr', 'file-clone']) assert.ok(!denied(text, op, p), `${op} ${p}`)
  assert.ok(denied(text, 'file-write-data', open[2]) && denied(text, 'file-link', open[2]), '스킬은 읽기만')
  // 스킬 폴더가 승인 파일 자리를 가리켜도 승인 파일은 막힌 채다
  const over = guardProfile({ roots: guardRoots(), ports: [], exec: '/x', priv: { deny: ['/none'], read: [DATA], home: HOME } })
  assert.ok(denied(over, 'file-read-data', join(DATA, 'approval-mode.json')))
  assert.ok(text.includes(`(deny file-write-unlink`) && text.includes(`(literal "${join(HOME, '.config')}")`), '상위 폴더 이름 바꾸기')
  // 커널 시험은 샌드박스 안에서 건너뛰므로, 세션 코드가 이 목록을 실제로 넘기는지는 소스로 확인한다
  for (const [f, a] of [['gemini', 'GEMINI_CLI_HOME'], ['codex', 'CODEX_HOME']]) assert.match(readFileSync(`src/main/agents/${f}.ts`, 'utf8'), new RegExp(`guardSpawn\\([^\\n]*privatePaths\\(\\{ agent: '${f}'[^\\n]*${a}`))
  // 브리지를 샌드박스 안에서 띄우는 지휘자는 그 토큰과 소켓을 함께 넘겨야 한다 (빠지면 지휘자가 답을 못 하고 멈춘다)
  assert.match(readFileSync('src/main/agents/codex.ts', 'utf8'), /guardSpawn\([^\n]*bridgeOpen\(this\.opts\.mcp\?\.env\)/)
  assert.match(readFileSync('src/main/agents/acp.ts', 'utf8'), /guardSpawn\([^\n]*this\.privates\(\), this\.bridge\(\)\)/)
  const env = { IDE_BRIDGE_TOKEN_FILE: '/t', IDE_BRIDGE_SOCK: '/s' }
  const gem = (mcp?: object) => (new GeminiAcpSession({ info: { id: 'x', agent: 'gemini', cwd: WORK, status: 'idle' }, env: {}, permissionMode: 'auto', sandbox: 'workspace-write', systemText: '', mcp } as any) as any).bridge()
  assert.deepEqual(gem({ name: 'maero', command: 'x', args: [], env }), { token: '/t', sock: '/s' })
  assert.equal(gem(), undefined)
  // 셸 스크립트 codex가 다시 띄우는 같은 앱 안의 실행 파일도 예외에서 빠져야 한다
  assert.equal(selfDir('/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex'), '/Applications/ChatGPT.app/Contents/Resources/codex-cli')
})

const nested = process.platform !== 'darwin' || spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']).status !== 0
test('Gemini 바깥 샌드박스: 커널이 자식 프로세스까지 막는다', { skip: nested }, () => {
  const run = (priv: boolean, cmd: string) => {
    const [bin, args] = guardSpawn('/bin/sh', ['-c', cmd], 4777, priv ? privatePaths({ agent: 'gemini', cwd: WORK, home: HOME }) : undefined)
    return spawnSync(bin, args, { cwd: WORK, encoding: 'utf8' }).stdout
  }
  const home = secrets.filter((s) => s.startsWith(HOME))
  for (const f of [...home, join(WORK, 'innocent.txt')]) {
    assert.equal(run(true, `cat '${f}'`), '', f)
    assert.equal(run(false, `cat '${f}'`), 'FAKE-SECRET', `대조군 ${f}`)
  }
  for (const f of open) assert.equal(run(true, `cat '${f}'`), 'OPEN', f)
  // 하드 링크나 복제로 다른 이름을 붙여도 읽히지 않는다
  for (const f of [secrets[0], join(DATA, 'approval-mode.json'), join(DATA, 'chats/x.json')]) for (const how of ['ln', 'cp -c', 'cp']) assert.equal(run(true, `${how} '${f}' got.txt 2>/dev/null; cat got.txt 2>/dev/null; rm -f got.txt`), '', `${how} ${f}`)
  assert.equal(run(true, `cp -c ok.txt got.txt; cat got.txt; rm -f got.txt; ln ok.txt got.txt; cat got.txt; rm -f got.txt`), 'OPENOPEN', '대조군: 다른 파일은 된다')
  assert.equal(run(true, `mv '${HOME}/.config' '${HOME}/moved' 2>/dev/null; ls -a '${HOME}' | grep -c moved`), '0\n')
})

test('바깥 샌드박스 안의 브리지: 커널이 자기 토큰과 소켓만 열어 주고, 이름을 바꿔 붙인 것도 막는다', { skip: nested }, async () => {
  const mine = put(join(DATA, 'run/bridge-7-aa.token'), 'MY-TOKEN')
  const socks = ['bridge-7.sock', 'bridge-8.sock'].map((n) => join(DATA, 'run', n))
  const servers = await Promise.all(socks.map((f) => new Promise<net.Server>((r) => { const s = net.createServer((c) => c.end('HELLO')).listen(f, () => r(s)) })))
  const run = (cmd: string, open = bridgeOpen({ IDE_BRIDGE_TOKEN_FILE: mine, IDE_BRIDGE_SOCK: socks[0] })) => new Promise<string>((r) => {
    const [bin, args] = guardSpawn('/bin/sh', ['-c', cmd], 4777, privatePaths({ agent: 'gemini', cwd: WORK, home: HOME }), open)
    execFile(bin, args, { cwd: WORK, encoding: 'utf8', timeout: 10_000 }, (_e, out) => r(out))
  })
  const dial = (f: string) => `'${process.execPath}' -e 'require("net").connect(process.argv[1]).on("data",(d)=>console.log(""+d)).on("error",(e)=>console.log(e.code))' '${f}'`
  try {
    assert.equal(await run(`cat '${mine}'`), 'MY-TOKEN')
    assert.equal(await run(dial(socks[0])), 'HELLO\n')
    assert.equal(await run(`cat '${join(DATA, 'run/bridge-1-ab.token')}'`), '', '다른 대화의 토큰')
    assert.equal(await run(dial(socks[1])), 'EPERM\n', '다른 소켓')
    for (const f of [secrets[0], join(DATA, 'approval-mode.json'), join(DATA, 'chats/x.json')]) for (const how of ['ln', 'cp -c', 'cp']) assert.equal(await run(`${how} '${f}' got.txt 2>/dev/null; cat got.txt 2>/dev/null; rm -f got.txt`), '', `${how} ${f}`)
    assert.equal(await run(`cp -c '${join(WORK, 'ok.txt')}' got.txt; cat got.txt; rm -f got.txt; ln ok.txt got.txt; cat got.txt; rm -f got.txt`), 'OPENOPEN', '대조군: 다른 파일은 된다')
  } finally {
    for (const s of servers) s.close()
  }
})

// ── 브리지 토큰 ──

const FAKE_CLAUDE = `#!${process.execPath}
const fs = require('node:fs')
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: process.argv.slice(2), env: process.env }) + '\\n')
if (process.argv[2] === 'sandbox') process.exit(1)
process.on('SIGTERM', () => process.exit(0))
require('node:readline').createInterface({ input: process.stdin }).on('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }))
  console.log(JSON.stringify({ type: 'result', session_id: 's1', is_error: false, usage: {} }))
}).on('close', () => console.log(JSON.stringify({ type: 'turn.completed', usage: {} })))
`
function rig() {
  const dir = realpathSync(mkdtempSync(join(T, 'proj-')))
  const bin = join(dir, 'cli')
  writeFileSync(bin, FAKE_CLAUDE)
  chmodSync(bin, 0o755)
  process.env.MAERO_CLAUDE_BIN = bin
  const log = join(dir, 'cli.log')
  process.env.FAKE_LOG = log
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  const launches = new Map<string, Record<string, string>>()
  const orch = new Orchestrator(cm, 'bridge.js', () => {})
  const launch = cm.bridgeLaunch!
  cm.bridgeLaunch = (id, tools) => {
    const l = launch(id, tools)
    launches.set(id, l.env)
    return l
  }
  const file = (id: string) => launches.get(id)!.IDE_BRIDGE_TOKEN_FILE
  const ask = (token: string, method: string, params: object = {}) =>
    new Promise<any>((resolve, reject) => {
      const s = connect(orch.socketPath)
      s.on('error', reject)
      s.write(JSON.stringify({ id: 1, token, method, params }) + '\n')
      createInterface({ input: s }).once('line', (l) => (s.end(), resolve(JSON.parse(l))))
    })
  const start = async () => {
    orch.start()
    await until(() => existsSync(orch.socketPath))
  }
  const chat = (role: 'orchestrator' | 'chat', agent: 'claude' | 'codex' = 'claude') => cm.open({ agent, profile: 'default', cwd: dir, injectRules: false, role } as any).id
  return { dir, log, cm, orch, launches, file, ask, start, chat }
}

test('브리지 토큰: 세션마다 다르고 0600 파일로만 넘기며, 명령줄·환경 변수에는 값이 없다', async () => {
  const r = rig()
  const was = BIN.codex
  process.env.MAERO_CODEX_BIN = BIN.claude
  try {
    const a = r.chat('orchestrator')
    const b = r.chat('chat', 'codex')
    const [ta, tb] = [a, b].map((id) => readFileSync(r.file(id), 'utf8'))
    assert.ok(ta.length >= 48 && ta !== tb)
    for (const id of [a, b]) {
      assert.equal(statSync(r.file(id)).mode & 0o777, 0o600)
      assert.match(r.file(id), /\/run\/bridge-[^/]+$/, '에이전트가 못 읽는 이름')
      r.cm.send(id, '안녕')
    }
    await until(() => existsSync(r.log) && readFileSync(r.log, 'utf8').includes('--mcp-config') && readFileSync(r.log, 'utf8').includes('mcp_servers.maero'))
    const seen = readFileSync(r.log, 'utf8')
    assert.ok(!seen.includes(ta) && !seen.includes(tb))
    for (const id of [a, b]) assert.ok(!Object.values(r.launches.get(id)!).some((v) => v === ta || v === tb))
  } finally {
    r.cm.disposeAll()
    process.env.MAERO_CODEX_BIN = was
  }
})

test('브리지 토큰: 토큰이 세션과 도구를 정한다 (parent를 속여도 소용없음), 세션이 닫히면 폐기', async () => {
  const r = rig()
  await r.start()
  try {
    const boss = r.chat('orchestrator')
    const plain = r.chat('chat')
    const [tb, tp] = [boss, plain].map((id) => readFileSync(r.file(id), 'utf8'))
    assert.deepEqual((await r.ask(tb, 'list_workers')).result, [])
    assert.deepEqual((await r.ask(tb, 'list_workers', { parent: plain })).result, [], 'parent는 토큰이 정한다')
    assert.match((await r.ask(tp, 'list_workers', { parent: boss })).error, /쓸 수 없는 도구/)
    const who: string[] = []
    r.orch.requestApproval = async (c) => (who.push(c.id), {})
    await r.ask(tp, 'request_user_approval', { parent: boss })
    assert.deepEqual(who, [plain])
    for (const bad of ['', 'x', undefined as any, null as any]) assert.equal((await r.ask(bad, 'list_workers', { parent: boss })).error, 'unauthorized')
    const f = r.file(boss)
    r.cm.close(boss)
    assert.ok(!existsSync(f))
    assert.equal((await r.ask(tb, 'list_workers')).error, 'unauthorized')
    assert.ok(existsSync(r.file(plain)), '다른 세션의 토큰은 그대로')
  } finally {
    r.cm.disposeAll()
    r.orch.stop()
  }
  assert.ok(!existsSync(r.file([...r.launches.keys()][1])))
})

test('브리지 토큰: 다시 발급하면 옛 토큰은 무효, 죽은 프로세스가 남긴 파일만 치운다', () => {
  const dir = join(T, 'run')
  const t = new BridgeTokens(dir)
  const one = readFileSync(t.issue('v', ['computer']), 'utf8')
  const two = readFileSync(t.issue('v', ['computer']), 'utf8')
  assert.equal(t.verify(one), null)
  assert.equal(t.verify(two)?.chatId, 'v')
  const dead = spawnSync('/usr/bin/true').pid
  for (const n of [`bridge-${dead}-ab.token`, `bridge-${process.ppid}-ab.token`, `bridge-${dead}.sock`]) put(join(dir, n), 'x')
  t.sweep()
  assert.deepEqual(readdirSync(dir).filter((n) => n.includes('-ab.') || n.endsWith('.sock')).sort(), [`bridge-${dead}.sock`, `bridge-${process.ppid}-ab.token`].sort())
  t.clear()
  assert.equal(t.verify(two), null)
})

test('브리지 서버: 파일에서 토큰을 읽어 소켓에만 보낸다', async () => {
  const out = join(T, 'bridge.mjs')
  const b = spawnSync(process.execPath, ['--input-type=module', '-e', `import { rolldown } from 'rolldown'; const b = await rolldown({ input: 'src/mcp/bridge-server.ts', platform: 'node', resolve: { alias: { '@shared': process.cwd() + '/src/shared' } } }); await b.write({ file: ${JSON.stringify(out)}, format: 'esm' })`], { encoding: 'utf8' })
  assert.equal(b.status, 0, b.stderr)
  const r = rig()
  await r.start()
  try {
    const id = r.chat('orchestrator')
    const p = spawn(process.execPath, [out], { env: { ...process.env, ...r.launches.get(id) }, stdio: ['pipe', 'pipe', 'inherit'] })
    const line = new Promise<string>((res) => createInterface({ input: p.stdout }).once('line', res))
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_workers', arguments: {} } }) + '\n')
    const res = JSON.parse(await line)
    p.kill()
    assert.deepEqual(res.result, { content: [{ type: 'text', text: '[]' }] })
  } finally {
    r.cm.disposeAll()
    r.orch.stop()
  }
})

// ── 작업자 폴더 ──

test('작업자 폴더: 링크와 ../를 푼 실제 경로로 시작하고, 없는 폴더는 홈으로 새지 않는다', () => {
  const proj = join(T, 'p10')
  const outer = join(T, 'outer')
  for (const d of [join(proj, 'sub'), outer, join(T, 'p10-evil')]) mkdirSync(d, { recursive: true })
  symlinkSync(outer, join(proj, 'link'))
  for (const [raw, path] of [[undefined, proj], ['sub', join(proj, 'sub')], ['.', proj], [join(proj, 'sub/../sub'), join(proj, 'sub')], ['link', outer], ['../outer', outer], [join(proj, 'sub/../../outer'), outer], ['..', T], [join(T, 'p10-evil'), join(T, 'p10-evil')]] as const) assert.equal(workerCwd(raw, proj), path, raw)
  for (const none of ['no-such', join(proj, 'cli.txt')]) assert.throws(() => workerCwd(none, proj), /작업 폴더가 없습니다/)
  mkdirSync(join(DATA, 'remote-tls'), { recursive: true })
  assert.throws(() => workerCwd(join(DATA, 'remote-tls'), '/'), /열 수 없습니다/)
})

test('spawn_worker: 프로젝트 밖 폴더도 묻지 않고 만들고, 없는 폴더면 만들지 않는다', async () => {
  const r = rig()
  const outer = realpathSync(mkdtempSync(join(T, 'outer-')))
  try {
    const boss = r.chat('orchestrator')
    const spawnAt = (cwd?: string) => (r.orch as any).handle('spawn_worker', { parent: boss, agent: 'claude', title: 't', task: '일', cwd })
    const workers = () => r.cm.list().filter((c) => c.parentId === boss)
    symlinkSync(outer, join(r.dir, 'link'))
    await spawnAt('link')
    assert.deepEqual(workers().map((w) => w.cwd), [outer], '링크가 아니라 실제 폴더에서 시작한다')
    await assert.rejects(spawnAt('no-such'), /작업 폴더가 없습니다/)
    assert.equal(workers().length, 1)
  } finally {
    r.cm.disposeAll()
  }
})

// ── 그 밖의 경계 ──

test('Gemini 폴더 신뢰: 자기 설정이 있는 폴더는 대신 믿어 주지 않는다', () => {
  const top = join(T, 'g')
  const cwd = join(top, 'a/b')
  mkdirSync(cwd, { recursive: true })
  assert.equal(geminiProjectConfig(cwd, T), null)
  put(join(top, '.env'))
  assert.equal(geminiProjectConfig(cwd, T), join(top, '.env'), '.env는 위 폴더 것도 읽힌다')
  mkdirSync(join(cwd, '.gemini'))
  assert.equal(geminiProjectConfig(cwd, T), join(cwd, '.gemini'))
  mkdirSync(join(T, '.gemini'), { recursive: true })
  assert.equal(geminiProjectConfig(T, T), null, '홈의 .gemini는 사용자 설정')
  assert.ok(isGeminiTrustError('Gemini CLI is not running in a trusted directory. To proceed, either use `--skip-trust`'))
  const src = readFileSync('src/main/agents/gemini.ts', 'utf8')
  assert.match(src, /if \(!geminiProjectConfig\(this\.info\.cwd\)\) args\.push\('--skip-trust'\)/)
  assert.equal(src.match(/'--skip-trust'/g)?.length, 1)
})

test('음성 모델: 서버가 알려 준 해시와 맞아도 정해 둔 해시와 다르면 버린다', async () => {
  const real = globalThis.fetch
  const body = Buffer.from('tampered model')
  const { createHash } = await import('node:crypto')
  const etag = `"${createHash('sha256').update(body).digest('hex')}"`
  globalThis.fetch = (async () => new Response(body, { headers: { 'x-linked-etag': etag } })) as typeof fetch
  try {
    await assert.rejects(ensureModel(() => {}), /SHA-256/)
  } finally {
    globalThis.fetch = real
  }
  assert.ok(!existsSync(MODEL_PATH) && !existsSync(`${MODEL_PATH}.part`))
})
