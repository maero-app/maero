// 셸 샌드박스의 예외: 앱의 주 실행 파일과 빌드 도구만 밖에서 뜨고, 앱 묶음에 든 python·git·node는 안에서 돈다
import { TMP_HOME } from './helpers/tmp-home'
import { unsandboxed } from './helpers/seatbelt'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { guardProfile, shellGuard } from '../../src/main/shell-guard'

const RULES = join(TMP_HOME, 'approval-mode.json')
const MARK = 'FAKE-POLICY'
const W = realpathSync(mkdtempSync(join(tmpdir(), 'guard-exempt-')))
const put = (f: string, text: string, mode = 0o644) => (mkdirSync(dirname(f), { recursive: true }), writeFileSync(f, text), chmodSync(f, mode), f)
put(RULES, `{"rules":[],"mark":"${MARK}"}`)
const profile = guardProfile({ roots: [TMP_HOME], ports: [47997], exec: '/Applications/Self.app/Contents/MacOS/Self' })

// ── 프로필 글자로 보는 시험 (샌드박스 안에서도 돈다) ──

const DEV = 'Contents/Developer'
const PY = 'Library/Frameworks/Python3.framework/Versions/3.9'
const XCODES = ['Xcode.app', 'Xcode-beta.app', 'Xcode_16.app', 'Xcode-16.2.0.app', 'Dev/Xcode.app', 'Dev/Old/Xcode_15.4.app'].map((a) => `/Applications/${a}`)

test('예외 규칙: Xcode의 인터프리터·셸·git은 이름과 폴더가 달라도 샌드박스 안에서 돈다', () => {
  for (const x of [...XCODES, '/Applications/MyTools.app', '/Applications/Dev/MyTools.app']) {
    for (const p of ['usr/bin/python3', 'usr/bin/git', 'usr/bin/make', 'usr/bin/gnumake', 'usr/bin/lldb', 'usr/bin/simctl', `${PY}/bin/python3.9`, `${PY}/Resources/Python.app/Contents/MacOS/Python`, 'Toolchains/XcodeDefault.xctoolchain/usr/bin/swift-frontend', 'Toolchains/XcodeDefault.xctoolchain/usr/bin/clang', 'usr/libexec/git-core/git-remote-http', 'usr/bin/xcodebuild/python3', 'usr/bin/xcodebuild2'])
      assert.equal(unsandboxed(profile, `${x}/${DEV}/${p}`), false, `${x} ${p}`)
  }
})

test('예외 규칙: Xcode에서는 xcodebuild와 swift 빌드 도구만 밖에서 뜬다', () => {
  for (const x of XCODES) {
    assert.ok(unsandboxed(profile, `${x}/${DEV}/usr/bin/xcodebuild`), x)
    for (const t of ['build', 'package', 'run', 'test']) assert.ok(unsandboxed(profile, `${x}/${DEV}/Toolchains/XcodeDefault.xctoolchain/usr/bin/swift-${t}`), `${x} ${t}`)
  }
  // Xcode가 아닌 곳에 둔 같은 이름은 아니다
  for (const p of [`/Applications/Evil.app/${DEV}/usr/bin/xcodebuild`, `/tmp/Applications/Xcode.app/${DEV}/usr/bin/xcodebuild`, `/Users/me/Xcode.app/${DEV}/usr/bin/xcodebuild`, '/usr/bin/xcodebuild']) assert.equal(unsandboxed(profile, p), false, p)
})

test('예외 규칙: 다른 앱도 주 실행 파일만 밖에서 뜨고, 묶음 안의 다른 실행 파일은 안에서 돈다', () => {
  const app = '/Applications/ChatGPT.app/Contents'
  for (const p of [`${app}/Resources/cua_node/bin/node`, `${app}/Resources/codex-cli/codex-path/rg`, `${app}/Resources/codex-cli/bin/codex`, `${app}/Resources/python/bin/python3.11`, `${app}/Frameworks/x/Helpers/tool`, `${app}/MacOS/sub/tool`, `${app}/Resources/evilcodex`])
    assert.equal(unsandboxed(profile, p), false, p)
  for (const n of ['python3', 'Python', 'python3.12', 'node', 'ruby', 'perl', 'bash', 'zsh', 'sh', 'git']) for (const where of ['/Applications/Tool.app', '/x/ms-playwright/a-1/Tool.app']) assert.equal(unsandboxed(profile, `${where}/Contents/MacOS/${n}`), false, `${where} ${n}`)
  // 계속 떠야 하는 것
  for (const p of [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Visual Studio Code.app/Contents/MacOS/Electron', '/Applications/Firefox.app/Contents/MacOS/firefox', '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
    `${app}/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex`, '/Applications/Codex.app/Contents/Resources/codex',
    '/x/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', '/bin/ps', '/usr/bin/top', '/usr/bin/sudo'
  ]) assert.ok(unsandboxed(profile, p), p)
})

test('예외 규칙: Playwright는 브라우저 실행 파일만 밖에서 뜬다', () => {
  const pw = '/Users/me/Library/Caches/ms-playwright'
  for (const p of ['chromium-1200/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chromium-1100/chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chromium_headless_shell-1200/chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chromium_headless_shell-1148/chrome-mac/headless_shell', 'firefox-1490/firefox/Nightly.app/Contents/MacOS/firefox', 'webkit-2100/Playwright.app/Contents/MacOS/Playwright'])
    assert.ok(unsandboxed(profile, `${pw}/${p}`), p)
  for (const p of ['ffmpeg-1011/ffmpeg-mac', 'webkit-2100/pw_run.sh', 'x', 'x/python3']) assert.equal(unsandboxed(profile, `${pw}/${p}`), false, p)
})

test('예외 규칙: 이 맥의 sandbox-exec가 프로필 문법을 읽는다', { skip: process.platform !== 'darwin' && '맥이 아님' }, () => {
  // 못 읽으면 앱이 셸을 감싸지 않는다. 이미 샌드박스 안이면 문법을 읽은 뒤 거는 단계에서 거부된다
  const r = spawnSync('/usr/bin/sandbox-exec', ['-p', profile, '/usr/bin/true'], { encoding: 'utf8' })
  assert.ok(r.status === 0 || /^sandbox-exec: sandbox_apply: Operation not permitted\s*$/.test(r.stderr), r.stderr)
})

// ── 실제 커널 ──

const nested = (process.platform !== 'darwin' || spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']).status !== 0) && '이미 샌드박스 안이거나 맥이 아님'
interface Ran { code: number | null; out: string; ms: number }
/** wrap이 있으면 에이전트 셸과 같은 길로 돌린다 */
const run = (cmd: string, wrap: string | null, ms = 20_000, cwd = W) =>
  new Promise<Ran>((done) => {
    const t0 = Date.now()
    const p = wrap ? spawn(wrap, [cmd], { cwd }) : spawn('/bin/zsh', ['-c', cmd], { cwd })
    let out = ''
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (out += d))
    const timer = setTimeout(() => ((out += `\n[${ms}ms 넘어 멈춤]`), p.kill('SIGKILL')), ms)
    p.on('close', (code) => (clearTimeout(timer), done({ code, out, ms: Date.now() - t0 })))
  })
type Note = { diagnostic(m: string): void }
const note = (t: Note, name: string, r: Ran) => t.diagnostic(`${name}: 종료 ${r.code}, ${r.ms}ms, ${r.out.trim().split('\n').slice(-3).join(' | ').slice(-400)}`)
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** /Applications와 그 아래 두 단계까지의 Xcode, 그리고 지금 골라 둔 것 */
function xcodes(): string[] {
  const found = new Set<string>()
  const look = (dir: string, depth: number) => {
    let names: string[] = []
    try { names = readdirSync(dir) } catch { /* 읽을 수 없는 폴더 */ }
    for (const n of names) {
      const p = join(dir, n)
      if (n.endsWith('.app')) existsSync(join(p, DEV, 'usr/bin/xcodebuild')) && found.add(join(p, DEV))
      else if (depth && !n.startsWith('.')) look(p, depth - 1)
    }
  }
  if (process.platform === 'darwin') look('/Applications', 2)
  return [...found]
}
const XCODE = xcodes()
const noXcode = nested || (!XCODE.length && 'Xcode가 없는 맥: /Applications에서 Contents/Developer/usr/bin/xcodebuild를 찾지 못함')
const hasTools = process.platform === 'darwin' && spawnSync('/usr/bin/xcode-select', ['-p']).status === 0

/** 어떤 실행 파일이 떴고 샌드박스 안인지 적고, 보호 파일을 읽어 본다. 막히면 BLOCKED */
const READER = put(join(W, 'read.py'), `import ctypes, os, sys
print('EXEC', os.path.realpath(sys.executable), 'BOXED', ctypes.CDLL(None).sandbox_check(os.getpid(), None, 0))
try: print(open(${JSON.stringify(RULES)}).read())
except OSError as e: print('BLOCKED', e.errno)
`)
/** 막혔는지 본다. 래퍼 없이는 읽혀야(대조군) 시험이 뜻이 있다 */
async function confined(t: Note, name: string, cmd: string) {
  const [open, boxed] = await Promise.all([run(cmd, null), run(cmd, shellGuard(47997)!)])
  note(t, name, boxed)
  assert.match(open.out, new RegExp(MARK), `대조군: ${name}: ${open.out}`)
  assert.ok(!boxed.out.includes(MARK), `보호 파일이 읽혔다: ${name}`)
  return boxed
}
async function pythonConfined(t: Note, name: string, cmd: string) {
  assert.match((await confined(t, name, cmd)).out, /BOXED 1\nBLOCKED/, name)
}

test('커널: /usr/bin/python3와 git은 직접, 스크립트로, 첫 줄(#!)로 띄워도 안에 갇힌다', { skip: nested || (!hasTools && '개발자 도구가 없는 맥') }, async (t) => {
  put(join(W, 'via.sh'), `#!/bin/sh\n/usr/bin/python3 ${READER}\n`, 0o755)
  put(join(W, 'bang.py'), `#!/usr/bin/python3\n${readFileSync(READER, 'utf8')}`, 0o755)
  for (const [n, c] of [['/usr/bin/python3', `/usr/bin/python3 ${READER}`], ['셸 스크립트', './via.sh'], ['bash -c', `/bin/bash -c '/usr/bin/python3 ${READER}'`], ['#! 줄', './bang.py'], ['xcrun', `xcrun python3 ${READER}`]]) await pythonConfined(t, n, c)
  await confined(t, '/usr/bin/git diff', `/usr/bin/git diff --no-index /dev/null ${RULES}`)
  await confined(t, '/usr/bin/git 별칭', `/usr/bin/git -c alias.x='!cat ${RULES}' x`)
})

test('커널: 설치된 모든 Xcode의 python3와 git은 안에 갇힌다', { skip: noXcode }, async (t) => {
  for (const dev of XCODE) {
    const py = join(dev, 'usr/bin/python3')
    const git = join(dev, 'usr/bin/git')
    if (existsSync(py)) {
      await pythonConfined(t, py, `${shq(py)} ${READER}`)
      await pythonConfined(t, `DEVELOPER_DIR=${dev}`, `DEVELOPER_DIR=${shq(dev)} /usr/bin/python3 ${READER}`)
    } else t.diagnostic(`${py} 없음`)
    if (existsSync(git)) await confined(t, git, `${shq(git)} diff --no-index /dev/null ${RULES}`)
    else t.diagnostic(`${git} 없음`)
  }
})

test('커널: 앱 묶음에서 주 실행 파일만 밖에서 뜨고, 다른 자리와 인터프리터 이름은 안에 갇힌다', { skip: nested || (!hasTools && '개발자 도구가 없는 맥') }, async (t) => {
  // /Applications를 건드리지 않게 Playwright 자리에 가짜 앱을 만든다. 자리를 가리는 규칙은 같다
  const bin = join(W, 'show')
  put(`${bin}.c`, `#include <stdio.h>\n#include <unistd.h>\nint sandbox_check(int, const char *, int, ...);\nint main(void) { char b[256] = {0}; printf("BOXED %d\\n", sandbox_check(getpid(), 0, 0)); FILE *f = fopen(${JSON.stringify(RULES)}, "r"); if (!f) return puts("BLOCKED"), 0; fread(b, 1, 255, f); puts(b); return 0; }\n`)
  const cc = spawnSync('/usr/bin/cc', ['-o', bin, `${bin}.c`], { encoding: 'utf8' })
  assert.equal(cc.status, 0, cc.stderr)
  const at = (rel: string) => {
    const f = join(W, 'ms-playwright/chromium-1', rel)
    mkdirSync(dirname(f), { recursive: true })
    copyFileSync(bin, f)
    chmodSync(f, 0o755)
    return f
  }
  const wrap = shellGuard(47997)!
  for (const rel of ['Fake.app/Contents/MacOS/Fake', 'mac/chrome-headless-shell']) {
    const r = await run(shq(at(rel)), wrap)
    note(t, rel, r)
    assert.match(r.out, /BOXED 0/, `대조군: 예외 자리 ${rel}`)
  }
  for (const rel of ['Fake.app/Contents/MacOS/python3', 'Fake.app/Contents/MacOS/node', 'Fake.app/Contents/Resources/bin/tool', 'Fake.app/Contents/Developer/usr/bin/git', 'ffmpeg-mac']) assert.match((await confined(t, rel, shq(at(rel)))).out, /BOXED 1\nBLOCKED/, rel)
})

/** 이 맥의 Chrome 계열. ego lite처럼 사용자가 쓰고 있을 수 있는 에이전트 브라우저는 고르지 않는다 */
const CHROME = [process.env.CHROME_BIN, ...['Google Chrome', 'Google Chrome Canary', 'Chromium', 'Microsoft Edge', 'Brave Browser'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`)].find((p): p is string => !!p && existsSync(p))
test('커널: Chrome은 --no-sandbox 없이 페이지를 그린다', { skip: nested || (!CHROME && 'Chrome 계열 앱이 없는 맥') }, async (t) => {
  const r = await run(`${shq(CHROME!)} --headless=new --disable-gpu --no-first-run --no-default-browser-check --user-data-dir=${W}/chrome --dump-dom 'data:text/html,<p id=x></p><script>x.textContent=6*7</script>'`, shellGuard(47997)!, 30_000)
  note(t, CHROME!, r)
  assert.match(r.out, />42</)
})

const ELECTRON = resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
test('커널: Electron은 창 없이 샌드박스를 건 렌더러까지 뜬다', { skip: nested || (!existsSync(ELECTRON) && 'Electron이 설치되지 않음') }, async (t) => {
  // 창(BrowserWindow)은 만들지 않는다. 렌더러가 스스로 샌드박스를 걸지 못하면 페이지가 뜨지 않는다
  put(join(W, 'el/package.json'), '{"name":"guard-electron","main":"main.js"}')
  put(join(W, 'el/main.js'), `const { app, WebContentsView } = require('electron')
app.setActivationPolicy('prohibited')
app.setPath('userData', ${JSON.stringify(join(W, 'el-data'))})
app.whenReady().then(async () => {
  const v = new WebContentsView({ webPreferences: { sandbox: true } })
  v.webContents.on('render-process-gone', (_e, d) => (console.log('GONE', d.reason), app.exit(3)))
  await v.webContents.loadURL('data:text/html,<p>x</p>')
  console.log('RENDER', await v.webContents.executeJavaScript('6*7'))
  app.exit(0)
}).catch((e) => (console.log(e.message), app.exit(2)))
`)
  const r = await run(`${shq(ELECTRON)} ${shq(join(W, 'el'))}`, shellGuard(47997)!, 30_000)
  note(t, ELECTRON, r)
  assert.match(r.out, /RENDER 42/)
})

const CODEX = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex'
test('커널: 앱에 든 Codex는 자기 샌드박스를 건다', { skip: nested || (!existsSync(CODEX) && 'ChatGPT 앱에 든 Codex가 없는 맥') }, async (t) => {
  mkdirSync(join(W, 'codex'), { recursive: true })
  const r = await run(`CODEX_HOME=${W}/codex ${shq(CODEX)} sandbox /bin/echo in-codex`, shellGuard(47997)!)
  note(t, CODEX, r)
  assert.match(r.out, /in-codex/)
})

test('커널: Xcode의 버전 확인, 시뮬레이터 목록, swift 패키지와 xcodebuild 빌드가 된다', { skip: noXcode }, async (t) => {
  const wrap = shellGuard(47997)!
  // 고른 것이 CommandLineTools여도 Xcode로 본다. CommandLineTools의 swift build는 예외가 아니라 --disable-sandbox가 필요하다
  const dev = XCODE.find((d) => d === spawnSync('/usr/bin/xcode-select', ['-p'], { encoding: 'utf8' }).stdout.trim()) ?? XCODE[0]
  const env = `DEVELOPER_DIR=${shq(dev)}`
  const pkg = (name: string) => {
    put(join(W, name, 'Package.swift'), '// swift-tools-version:5.7\nimport PackageDescription\nlet package = Package(name: "hi", targets: [.executableTarget(name: "hi")])\n')
    put(join(W, name, 'Sources/hi/main.swift'), 'print("BUILT", 6 * 7)\n')
    return join(W, name)
  }
  const jobs: [string, string, RegExp, string?][] = [
    ['xcodebuild -version', `${env} xcodebuild -version`, /^Xcode \d/m],
    ['swift --version', `${env} swift --version`, /Swift version/],
    ['simctl list', `${env} xcrun simctl list devicetypes`, /Device Types/],
    ['swift build', `${env} swift build && .build/debug/hi`, /BUILT 42/, pkg('spm')],
    ['xcodebuild build', `${env} xcodebuild -scheme hi -destination 'platform=macOS,arch=${process.arch === 'arm64' ? 'arm64' : 'x86_64'}' -derivedDataPath dd build && dd/Build/Products/Debug/hi`, /BUILT 42/, pkg('xcb')]
  ]
  const got = await Promise.all(jobs.map(([, cmd, , cwd]) => run(cmd, wrap, 110_000, cwd)))
  jobs.forEach(([name], i) => note(t, name, got[i]))
  jobs.forEach(([name, , want], i) => (assert.equal(got[i].code, 0, `${name}: ${got[i].out.slice(-1500)}`), assert.match(got[i].out, want, name)))
})
