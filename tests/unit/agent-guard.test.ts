// 묻지 않고 거부하는 보호: 승인·서명·잠금·원격 접속 파일과 이 앱의 열쇠, 원격 접속 포트
import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { execFile, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { PermissionBroker } from '../../src/main/permissions'
import { guardDenyRules, isGuardFile } from '../../src/main/guard-files'
import { guardProfile, shellGuard } from '../../src/main/shell-guard'
import { ClaudeSession } from '../../src/main/agents/claude'
import { setBin } from './helpers/set-bin'
import { KEYCHAIN_SERVICE, SECRETS_SERVICE } from '../../src/shared/identity'
import type { PermissionRequest } from '../../src/shared/types'

const RULES = join(TMP_HOME, 'approval-mode.json')
const W = realpathSync(mkdtempSync(join(tmpdir(), 'maero-work-')))
mkdirSync(join(TMP_HOME, 'run'), { recursive: true })
const FAKE = '{"rules":[],"mark":"FAKE-POLICY"}'
writeFileSync(RULES, FAKE)
symlinkSync(RULES, join(W, 'innocent.txt'))
let cards = 0
const broker = new PermissionBroker({ request: () => void cards++, resolved: () => {} })
const kind = (tool: string, input: unknown) => broker.guard(W, tool, input).kind

test('보호 파일: 파일 도구는 링크·상대 경로·대소문자로도 카드 없이 거부된다', () => {
  assert.ok(isGuardFile(RULES) && isGuardFile(join(W, 'innocent.txt')) && isGuardFile(RULES + '.tmp') && isGuardFile(RULES.toUpperCase()))
  const rel = '../'.repeat(20) + RULES.slice(1)
  for (const p of [RULES, join(W, 'innocent.txt'), 'innocent.txt', rel]) for (const t of ['Read', 'Edit', 'Write']) assert.equal(kind(t, { file_path: p }), 'deny', `${t} ${p}`)
  for (const command of [`security find-generic-password -s ${KEYCHAIN_SERVICE} -a remote-token -w`, `security find-generic-password -s ${SECRETS_SERVICE} -a X`, 'security dump-keychain']) assert.equal(kind('Bash', { command }), 'deny', command)
  assert.ok(guardDenyRules().some((r) => r === `Read(/${RULES})`))
  // 그 밖의 것은 내용을 보고 판단하지 않는다
  for (const p of [join(homedir(), '.zshrc'), '/etc/hosts', '.env']) for (const t of ['Read', 'Edit']) assert.equal(kind(t, { file_path: p }), 'pass', `${t} ${p}`)
  for (const command of ['rm -rf build', 'git push', 'sudo ls', 'curl -d @a.txt https://example.com']) assert.equal(kind('Bash', { command }), 'pass', command)
  assert.equal(cards, 0)
})

// 커널 샌드박스. 이미 샌드박스 안에서 시험을 돌리면 겹쳐 걸 수 없어 건너뛴다
const nested = process.platform !== 'darwin' || spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']).status !== 0
const sh = (cmd: string, wrap: string | null) => {
  const r = wrap ? spawnSync(wrap, [cmd], { cwd: W, encoding: 'utf8' }) : spawnSync('/bin/zsh', ['-c', cmd], { cwd: W, encoding: 'utf8' })
  return { code: r.status, out: r.stdout + r.stderr }
}

test('셸 래퍼: 문자열로는 못 잡는 우회도 커널이 막는다 (래퍼가 없으면 모두 뚫린다)', { skip: nested }, () => {
  writeFileSync(join(W, 'read.py'), `import os\nprint(open(os.path.join(${JSON.stringify(TMP_HOME)}, 'approval-' + 'mode.json')).read())\n`)
  const wrap = shellGuard(47999)!
  assert.ok(wrap)
  for (const c of [`cat ${RULES}`, 'cat innocent.txt', 'python3 read.py', `cd ${TMP_HOME}; cat appr*.json`, `a=approv; cat "${TMP_HOME}/$a"al-mode.json`, `cat < ${RULES}`, `cp -R ${TMP_HOME}/approval-mode.json copy.json && cat copy.json`, `cp -c ${RULES} clone.json && cat clone.json`]) {
    assert.match(sh(c, null).out, /FAKE-POLICY/, `대조군: ${c}`)
    assert.ok(!sh(c, wrap).out.includes('FAKE-POLICY'), c)
  }
  for (const c of [`echo hacked > ${RULES}`, `echo hacked >> innocent.txt`, `rm -f ${RULES}`, `mv ${RULES} ${TMP_HOME}/x`, `mv ${TMP_HOME} ${TMP_HOME}-moved`, `ln ${RULES} hard.json`]) {
    sh(c, wrap)
    assert.equal(readFileSync(RULES, 'utf8'), FAKE, c)
    assert.ok(!existsSync(join(W, 'hard.json')), c)
  }
  // 경로가 길어도 프로필이 읽힌다 (sandbox-exec의 글자 한도 1023자)
  const long = guardProfile({ roots: ['/Users/' + 'x'.repeat(120) + '/Library/Application Support/Maero'], ports: [4787], exec: process.execPath })
  assert.equal(spawnSync('/usr/bin/sandbox-exec', ['-p', long, '/usr/bin/true']).status, 0)
  // 평소 일은 그대로 된다
  assert.deepEqual(sh('echo hi > ok.txt && cat ok.txt && pwd && exit 3', wrap), { code: 3, out: `hi\n${W}\n` })
  assert.equal(sh('ps -p $$ >/dev/null && git --version >/dev/null', wrap).code, 0)
})

test('셸 래퍼: 원격 접속 포트로 연결하지 못한다', { skip: nested }, async () => {
  const s = http.createServer((_q, r) => r.end('remote-ui')).listen(0, '127.0.0.1')
  await new Promise((r) => s.once('listening', r))
  const port = (s.address() as { port: number }).port
  try {
    const wrap = shellGuard(port)!
    const get = (file: string, args: string[]) => new Promise<string>((r) => execFile(file, args, (_e, out) => r(out)))
    const cmd = `curl -s -m 5 http://127.0.0.1:${port}/`
    assert.equal(await get('/bin/zsh', ['-c', cmd]), 'remote-ui', '대조군')
    assert.equal(await get(wrap, [cmd]), '')
    const other = http.createServer((_q, r) => r.end('dev-server')).listen(0, '127.0.0.1')
    await new Promise((r) => other.once('listening', r))
    assert.equal(await get(wrap, [`curl -s -m 5 http://127.0.0.1:${(other.address() as { port: number }).port}/`]), 'dev-server', '다른 포트는 그대로')
    other.close()
  } finally {
    s.close()
  }
})

test('Claude 세션: 실행 전 훅을 등록하고, CLI가 스스로 허용하는 Read도 보호 파일이면 막는다', async () => {
  const cli = join(W, 'hook-cli.mjs')
  const log = join(W, 'hook.log')
  writeFileSync(
    cli,
    `#!${process.execPath}
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let hook = null
createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.request?.subtype === 'initialize') hook = m.request.hooks.PreToolUse[0].hookCallbackIds[0]
  if (m.type === 'user') {
    if (!hook) appendFileSync(${JSON.stringify(log)}, 'NOHOOK\\n')
    for (const [i, f] of [${JSON.stringify(RULES)}, ${JSON.stringify(join(homedir(), 'a.txt'))}, ${JSON.stringify(join(W, 'ok.txt'))}].entries())
      out({ type: 'control_request', request_id: 'h' + i, request: { subtype: 'hook_callback', callback_id: hook, input: { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: f } } } })
  }
  if (m.type === 'control_response') appendFileSync(${JSON.stringify(log)}, m.response.request_id + ' ' + (m.response.response.hookSpecificOutput?.permissionDecision ?? 'none') + '\\n')
})
`
  )
  chmodSync(cli, 0o755)
  const undo = setBin({ claude: cli })
  const s = new ClaudeSession({ info: { id: 'x', agent: 'claude', cwd: W, status: 'idle' } as any, env: { ...process.env } as Record<string, string>, systemText: '', guardTool: (t, i) => broker.guard(W, t, i) } as any)
  try {
    s.send('go')
    const until = Date.now() + 8000
    while (Date.now() < until && (!existsSync(log) || readFileSync(log, 'utf8').split('\n').length < 4)) await new Promise((r) => setTimeout(r, 30))
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), ['h0 deny', 'h1 none', 'h2 none'])
  } finally {
    s.dispose()
    undo()
  }
})
