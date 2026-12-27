import { SPACED_HOME } from './helpers/spaced-home'
import { denied as judge } from './helpers/seatbelt'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { guardCall } from '../../src/main/permission-policy'
import { GUARD_DIRS, GUARD_NAMES, NO_WRITE_DIRS, guardDenyRules, guardRoots, isGuardFile } from '../../src/main/guard-files'
import { appBundle, bridgeOpen, bridgeScript, guardProfile, shellGuard, wrapperScript } from '../../src/main/shell-guard'
import { codexPermissionArgs } from '../../src/main/codex-permissions'
import { privatePaths } from '../../src/main/private-paths'
import { protectedPlace } from '../../src/main/read-guard'
import { DATA_DIR, HOME_DATA_DIR } from '../../src/main/paths'
import { REMOTE_PORT_DEFAULT } from '../../src/shared/identity'

// 데이터 폴더 이름에 빈칸이 있다(Application Support). 파일 도구, CLI 거부 규칙, 커널 규칙이 모두 이 위치에서 듣는지 본다
const W = realpathSync(mkdtempSync(join(tmpdir(), 'maero-work-')))
const FAKE = '{"mark":"FAKE-POLICY"}'
/** 쓰기만 막고 읽기는 두는 폴더(대화 기록)의 글. 승인 파일의 글과 달라야 무엇이 새었는지 안다 */
const NOTE = '{"mark":"READABLE-NOTE"}'
const put = (f: string, text = FAKE) => (mkdirSync(dirname(f), { recursive: true }), writeFileSync(f, text), f)
/** 승인·잠금·원격 접속 파일과, 통째로 막는 폴더 안의 파일 */
const NAMES = [...GUARD_NAMES, ...GUARD_DIRS.map((d) => `${d}/x`), 'run/bridge-1.sock', 'run/bridge-1-ab.token']
for (const n of NAMES) put(join(SPACED_HOME, n))
for (const d of NO_WRITE_DIRS) put(join(SPACED_HOME, d, 'x.json'), NOTE)
const esc = (p: string) => p.replace(/ /g, '\\ ')

test('보호 위치: 새 데이터 폴더의 승인 파일은 읽기와 쓰기 모두 거부된다', () => {
  assert.equal(DATA_DIR, SPACED_HOME)
  assert.equal(HOME_DATA_DIR, join(homedir(), 'Library/Application Support/Maero'))
  // 시험용 폴더로 띄워도 사용자의 진짜 폴더까지 막는다
  for (const root of [SPACED_HOME, HOME_DATA_DIR]) {
    assert.ok(guardRoots().includes(root))
    for (const n of NAMES) {
      const f = join(root, n)
      assert.ok(isGuardFile(f) && isGuardFile(f.toUpperCase()), f)
      for (const t of ['Read', 'Edit', 'Write', 'MultiEdit']) assert.ok(guardCall(t, { file_path: f }, W), `${t} ${f}`)
    }
    for (const d of NO_WRITE_DIRS) {
      const f = join(root, d, 'x.json')
      for (const t of ['Edit', 'Write']) assert.ok(guardCall(t, { file_path: f }, W), `${t} ${f}`)
    }
    assert.ok(protectedPlace(root), '작업자 폴더로 고를 수 없다')
  }
  // 데이터 폴더 자체를 작업 폴더로 삼아도 열리지 않는다
  for (const p of ['approval-mode.json', '../Maero/approval-mode.json', '~/library/application support/maero/STATE.JSON']) assert.ok(guardCall('Read', { file_path: p }, SPACED_HOME), p)
  // 이름만 비슷한 다른 폴더는 막지 않는다
  assert.equal(guardCall('Read', { file_path: join(W, 'Application Support/Maero/approval-mode.json') }, W), null)
})

test('CLI 거부 규칙과 Codex 프로필에도 새 위치가 그대로 들어간다', () => {
  const rules = guardDenyRules()
  for (const n of GUARD_NAMES) for (const t of ['Read', 'Edit']) assert.ok(rules.includes(`${t}(/${join(SPACED_HOME, n)})`), `${t} ${n}`)
  for (const d of NO_WRITE_DIRS) assert.ok(rules.includes(`Edit(/${join(SPACED_HOME, d, '**')})`), d)
  const codex = codexPermissionArgs({ sandbox: 'workspace-write', cwd: W })!.join(' ')
  for (const root of [SPACED_HOME, HOME_DATA_DIR]) for (const n of ['approval-mode.json', 'seal.key', 'remote-lock.json']) assert.ok(codex.includes(join(root, n)), `${root}/${n}`)
})

// ── 커널 샌드박스 규칙 ──

test('커널 규칙: 빈칸이 있는 새 위치의 읽기·쓰기·소켓이 막히고, 앱 실행 파일은 샌드박스 예외가 아니다', () => {
  const APP = '/Applications/Maero.app'
  const exec = `${APP}/Contents/MacOS/Maero`
  const text = guardProfile({ roots: guardRoots(), ports: [REMOTE_PORT_DEFAULT], exec })
  for (const root of guardRoots()) {
    for (const n of NAMES) for (const op of ['file-read-data', 'file-read-metadata', 'file-write-data', 'file-link', 'file-clone']) assert.ok(judge(text, op, join(root, n)), `${op} ${root}/${n}`)
    for (const d of NO_WRITE_DIRS) for (const op of ['file-write-data', 'file-link']) assert.ok(judge(text, op, join(root, d, 'x.json')), `${op} ${d}`)
    assert.ok(judge(text, 'network-outbound', join(root, 'run/bridge-1.sock')))
  }
  assert.ok(text.includes(`(remote tcp "localhost:${REMOTE_PORT_DEFAULT}")`))
  assert.ok(!judge(text, 'file-read-data', join(W, 'approval-mode.json')))
  // no-sandbox로 뜨는 실행 파일: 마지막에 맞는 process-exec 규칙이 정한다
  const free = (profile: string, p: string) => {
    let no = false
    for (const rule of profile.split(/\n(?=\()/)) {
      if (!rule.startsWith('(allow process-exec')) continue
      const hit = [...rule.matchAll(/\(regex #"([^"]+)"\)/g)].some((m) => new RegExp(m[1]).test(p)) || [...rule.matchAll(/\((literal|subpath) "([^"]+)"\)/g)].some(([, k, v]) => p === v || (k === 'subpath' && p.startsWith(v + '/')))
      if (hit) no = rule.includes('(with no-sandbox)')
    }
    return no
  }
  assert.equal(free(text, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'), true, '대조군')
  for (const p of [exec, `${APP}/Contents/Frameworks/Maero Helper.app/Contents/MacOS/Maero Helper`, `${APP}/Contents/Resources/app.asar.unpacked/x`]) assert.equal(free(text, p), false, p)
  // 개발판도 같다
  const dev = '/Users/me/maero/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'
  assert.equal(free(text, dev), true, '대조군')
  assert.equal(free(guardProfile({ roots: guardRoots(), ports: [], exec: dev }), dev), false)
  assert.equal(appBundle(`${APP}/Contents/Frameworks/Maero Helper.app/Contents/MacOS/Maero Helper`), APP, '가장 바깥 앱')
})

test('브리지 열기: 자기 토큰과 소켓만 열리고 다른 대화의 것은 막힌 채다', () => {
  const token = join(realpathSync(SPACED_HOME), 'run/bridge-1-ab.token')
  const sock = join(realpathSync(SPACED_HOME), 'run/bridge-1.sock')
  const text = guardProfile({ roots: guardRoots(), ports: [], exec: '/x', open: bridgeOpen({ IDE_BRIDGE_TOKEN_FILE: token, IDE_BRIDGE_SOCK: sock }) })
  assert.ok(!judge(text, 'file-read-data', token) && !judge(text, 'network-outbound', sock))
  assert.ok(judge(text, 'file-write-data', token), '쓰기는 막힌다')
  for (const n of ['run/bridge-2-cd.token', 'approval-mode.json']) assert.ok(judge(text, 'file-read-data', join(realpathSync(SPACED_HOME), n)), n)
  assert.ok(judge(text, 'network-outbound', join(realpathSync(SPACED_HOME), 'run/bridge-2.sock')))
  assert.equal(bridgeOpen({ IDE_BRIDGE_SOCK: sock }), undefined)
  assert.equal(bridgeOpen(undefined), undefined)
})

test('셸 래퍼: 브리지와 글자가 똑같은 명령만 샌드박스 밖으로 나가고, 덧붙인 것은 모두 안에서 돈다', () => {
  // 가짜 브리지와 가짜 sandbox-exec로 어느 길을 타는지만 본다 (커널이 필요 없다)
  const dir = join(W, 'wrap dir')
  const bridge = put(join(dir, 'bridge.sh'), '#!/bin/sh\necho BRIDGE "$#"\n')
  const box = put(join(dir, 'box'), '#!/bin/sh\necho BOXED\n')
  const wrap = put(join(dir, 'shell.sh'), wrapperScript({ probe: put(join(dir, 'probe')), sb: join(dir, 'a.sb'), bridge }).replaceAll('/usr/bin/sandbox-exec', `'${box}'`))
  spawnSync('/bin/chmod', ['700', bridge, box, wrap])
  const run = (...a: string[]) => spawnSync(wrap, a, { encoding: 'utf8', cwd: W }).stdout.trim()
  for (const c of [bridge, `'${bridge}'`, esc(bridge)]) assert.equal(run(c), 'BRIDGE 0', c)
  for (const c of [`${bridge} x`, `'${bridge}' x`, `'${bridge}'; id`, `'${bridge}' && id`, `X=1 '${bridge}'`, `NODE_OPTIONS=--require=/tmp/x '${bridge}'`, ` '${bridge}'`, `'${bridge}'\nid`, `sh '${bridge}'`, `${dir}/../wrap dir/bridge.sh`, '*', '', 'id']) assert.equal(run(c), 'BOXED', c)
  assert.equal(run(bridge, 'x'), 'BOXED', '인자가 둘')
})

test('브리지 스크립트: 인자와 물려받은 환경 변수를 버리고 정해진 스크립트와 소켓만 쓴다', () => {
  const show = put(join(W, "exec it's.sh"), '#!/bin/sh\necho "ARGS:$#:$1"\n/usr/bin/env\n')
  const f = put(join(W, 'bridge.sh'), bridgeScript(show, '/app/bridge server.js', '/data dir/run/bridge-1.sock'))
  spawnSync('/bin/chmod', ['700', show, f])
  // 끼워 넣을 라이브러리는 진짜 있는 것이어야 한다: SIP가 꺼진 맥(GitHub의 맥)은 /bin/sh에도 끼워 넣고, 없는 파일이면 sh가 시작하기 전에 죽는다
  const p = spawnSync(f, ['--eval', 'evil'], { encoding: 'utf8', env: { HOME: '/h', NODE_OPTIONS: '--require=/tmp/evil.js', DYLD_INSERT_LIBRARIES: '/usr/lib/libz.1.dylib', DYLD_FALLBACK_LIBRARY_PATH: '/tmp/evil', ENV: '/tmp/evil.sh', IDE_BRIDGE_SOCK: '/tmp/evil.sock', IDE_BRIDGE_TOKEN_FILE: '/t/tok', IDE_BRIDGE_TOOLS: 'browser' } })
  const r = p.stdout
  assert.equal(p.status, 0, `${p.signal} ${p.stderr}`)
  assert.match(r, /^ARGS:1:\/app\/bridge server\.js$/m)
  assert.match(r, /^IDE_BRIDGE_SOCK=\/data dir\/run\/bridge-1\.sock$/m)
  assert.match(r, /^IDE_BRIDGE_TOKEN_FILE=\/t\/tok$/m)
  assert.match(r, /^ELECTRON_RUN_AS_NODE=1$/m)
  assert.ok(!/evil|NODE_OPTIONS|DYLD/.test(r), r)
})

const nested = process.platform !== 'darwin' || spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']).status !== 0
test('커널: 빈칸이 있는 위치의 승인 파일을 읽거나 고치지 못하고, node로 바꿔 띄운 앱도 안에 갇힌다', { skip: nested }, () => {
  const wrap = shellGuard(47998)!
  assert.ok(wrap)
  const f = join(SPACED_HOME, 'approval-mode.json')
  const run = (c: string) => spawnSync(wrap, [c], { cwd: W, encoding: 'utf8' })
  const read = `ELECTRON_RUN_AS_NODE=1 '${process.execPath}' -e 'console.log(require("fs").readFileSync(process.argv[1],"utf8"))' "${f}"`
  assert.match(spawnSync('/bin/zsh', ['-c', read], { encoding: 'utf8' }).stdout, /FAKE-POLICY/, '대조군')
  const [head, tail] = SPACED_HOME.split(' ')
  for (const c of [`cat "${f}"`, `cat '${f}'`, `cat ${esc(f)}`, `cat < "${f}"`, `D="${SPACED_HOME}"; cat "$D/approval-mode.json"`, `ls | xargs cat "${f}"`, `cat ${head}" "${tail}/approval-mode.json`, `cat ${esc(SPACED_HOME)}/*`, `grep -r mark ${esc(SPACED_HOME)}`, `cd "${SPACED_HOME}"; cat appr*`, read]) assert.ok(!run(c).stdout.includes('FAKE-POLICY'), c)
  assert.match(run(`grep -r mark ${esc(SPACED_HOME)}`).stdout, /READABLE-NOTE/, '대조군: grep은 돌았고 대화 기록은 읽힌다')
  for (const c of [`echo x > "${f}"`, `rm -f "${f}"`, `mv "${SPACED_HOME}" "${SPACED_HOME}2"`, `echo x > "${SPACED_HOME}/chats/x.json"`]) {
    run(c)
    assert.equal(readFileSync(f, 'utf8'), FAKE, c)
    assert.equal(readFileSync(join(SPACED_HOME, 'chats/x.json'), 'utf8'), NOTE, c)
  }
  assert.ok(existsSync(SPACED_HOME))
})

test('막는 목록: 새 데이터 폴더의 다른 프로필 로그인도 막는다', () => {
  mkdirSync(join(SPACED_HOME, 'profiles/claude/other'), { recursive: true })
  const deny = privatePaths({ agent: 'gemini', cwd: W, home: W }).deny
  assert.ok(deny.some((d) => join(SPACED_HOME, 'profiles/claude/other/.credentials.json').startsWith(d.replace(/\*$/, '')) || join(realpathSync(SPACED_HOME), 'profiles/claude/other/.credentials.json').startsWith(d.replace(/\*$/, ''))), deny.join('\n'))
})
