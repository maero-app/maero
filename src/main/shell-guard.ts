import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DATA_DIR, ensureDir } from './paths'
import { spawnSync } from 'node:child_process'
import { guardPatterns, guardRoots, socketPattern, NO_WRITE_DIRS, realPath } from './guard-files'
import { REMOTE_PORT_DEFAULT } from '@shared/identity'
import { parentsOf, type PrivatePaths } from './private-paths'

/**
 * 에이전트 셸을 macOS 커널 샌드박스(sandbox-exec) 안에서 돌린다. 문자열 검사와 달리 심볼릭 링크·변수·스크립트·자식 프로세스에도 걸린다.
 * 막는 것은 승인 관련 파일과 원격 접속 포트뿐이고 나머지는 그대로 둔다. 물어볼 훅이 없는 CLI(Gemini, agy)는 홈의 민감 폴더 읽기도 막는다(private-paths.ts).
 *
 * 막지 못하는 것: 샌드박스 밖에서 새로 뜨는 프로세스(launchd에 맡긴 작업, 다른 앱에 시킨 일)와 아래 예외 프로그램.
 * 예외가 있는 이유: Chrome·Electron·Codex는 스스로 샌드박스를 걸어서 이 안에서는 뜨지 못하고, ps·top·sudo는 setuid라 거부된다. 어느 실행 파일까지인지는 아래 FREE에 있다.
 *
 * 이 앱 자신은 예외가 아니다. 실행 파일이 ELECTRON_RUN_AS_NODE로 아무 node 코드나 돌리므로, 예외로 두면 에이전트가 앱을 거쳐 샌드박스 밖으로 나간다.
 * 브리지(bridge-server.js)도 같은 실행 파일로 돌지만 샌드박스 규칙은 인자를 보지 못한다. 그래서 Claude의 브리지는 인자까지 박아 둔
 * 스크립트(guard/bridge.sh)로만 밖에서 띄우고(bridgeCommand), 통째로 감싼 Codex와 Gemini의 브리지는 안에서 돌리며 자기 토큰과 소켓만 열어 준다(open).
 */
const SANDBOX = '/usr/bin/sandbox-exec'
const DIR = join(DATA_DIR, 'guard')

const q = (s: string) => `"${s.replace(/[\\"]/g, '\\$&')}"`
/** seatbelt 정규식은 대소문자를 가린다: 글자마다 [aA]로 푼다 */
const anyCase = (re: string) => re.replace(/\\.|[a-z]/gi, (c) => (c.length > 1 ? c : `[${c.toLowerCase()}${c.toUpperCase()}]`))
const rx = (re: string) => `(regex #"${anyCase(re)}")`

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** 끝이 *면 같은 폴더에서 뒤에 붙는 글자까지, 아니면 그 파일이나 폴더 통째로 */
const place = (p: string) => (p.endsWith('*') ? rx(`^${escRe(p.slice(0, -1))}[^/]*(/|$)`) : rx(`^${escRe(p)}(/|$)`))

/**
 * seatbelt는 이름이 좁은 동작의 규칙을 먼저 본다: file-read-data에 맞는 규칙이 있으면 뒤에 적은 file-read*는 보지 않는다.
 * 그래서 막을 때 좁은 이름을 쓴 동작은, 다시 열거나 다시 막을 때도 같은 이름을 함께 적어야 한다.
 */
const READ = 'file-read* file-read-data file-read-xattr'
/** 다른 이름을 붙이는 동작(하드 링크, 복제)은 file-write*에 들지 않는다. 이 동작을 모르는 macOS에서 프로필 전체가 깨지지 않게 있을 때만 막는다 */
const also = (ops: string[], verb: 'deny' | 'allow', where: string) => ops.map((op) => `(when (defined? '${op}) (${verb} ${op} ${where}))`)

function privateRules(p: PrivatePaths): string[] {
  const up = parentsOf(p.deny, p.home)
  const deny = p.deny.map(place).join(' ')
  const read = p.read.map(place).join(' ')
  return [
    // 이름·크기(metadata)는 둔다: 막으면 홈 폴더 목록 보기까지 오류가 난다
    `(deny file-read-data file-read-xattr file-write* ${deny})`,
    ...also(['file-link', 'file-clone'], 'deny', deny),
    ...(read ? [`(allow file-read-data file-read-xattr ${read})`, ...also(['file-clone'], 'allow', read)] : []),
    ...(up.length ? [`(deny file-write-unlink ${up.map((d) => `(literal ${q(d)})`).join(' ')})`] : [])
  ]
}

/**
 * CLI 자신이 예외 폴더(/Applications)에 있으면 예외에서 뺄 폴더. 실행 파일 하나만 빼면 안 된다:
 * Homebrew의 codex는 같은 앱 안의 다른 실행 파일을 다시 띄우는 셸 스크립트라, 두 번째 실행에서 샌드박스가 풀린다.
 */
export function selfDir(real: string): string {
  const d = dirname(real)
  return /\/bin$/.test(d) ? dirname(d) : d
}

/**
 * 샌드박스 밖에서 뜨는 실행 파일. 앱 묶음을 통째로 열면 안 된다: Xcode.app에는 python3·git·make가, 다른 앱에도 node·python이 들어 있고,
 * /usr/bin/python3와 /usr/bin/git은 xcode-select가 가리키는 Xcode 안의 것을 띄운다. 그래서 앱의 주 실행 파일(Contents/MacOS 바로 아래)만 연다.
 * 도우미 프로세스는 이미 밖에 있는 주 실행 파일이 띄우므로 따로 열지 않는다.
 *
 * Xcode에서는 xcodebuild와 swift build·test·run·package만 연다. 둘 다 Package.swift와 빌드 스크립트를 sandbox-exec로 감싸 돌려서 이 안에서는 실패한다
 * (sandbox_apply: Operation not permitted). swift·swiftc 자신은 스크립트를 돌리는 인터프리터이기도 해서 열지 않는다.
 *
 * 남는 위험: 여기 있는 것이 띄우는 프로세스는 모두 밖에서 돈다. 빌드 스크립트와 swift run으로 돌린 프로그램, node로 바꿔 띄운 다른 Electron 앱, 스크립트를 받는 앱이 그렇다.
 * 경로로만 가리므로 이 경로에 새로 만든 실행 파일도 밖에서 돈다. SECURITY.md의 "샌드박스 예외 프로그램"에도 적었다.
 */
const FREE = [
  '^/Applications/[^/]+\\.app/Contents/MacOS/[^/]+$',
  // ChatGPT·Codex 앱에 든 codex. 같은 이름의 셸 스크립트(codex-cli/bin/codex)는 열지 않는다: PATH의 다른 프로그램을 부른다
  '^/Applications/[^/]+\\.app/Contents/Resources/(([^/]+/)*[^/]+\\.app/Contents/MacOS/)?codex$',
  '^/Applications/([^/]+/)*Xcode[^/]*\\.app/Contents/Developer/(usr/bin/xcodebuild|Toolchains/[^/]+\\.xctoolchain/usr/bin/swift-(build|package|run|test))$',
  '/node_modules/electron/dist/Electron\\.app/Contents/MacOS/Electron$',
  '/ms-playwright/([^/]+/)*([^/]+\\.app/Contents/MacOS/[^/]+|chrome-headless-shell|headless_shell)$'
]
/** 주 실행 파일 자리에 있어도 열지 않는 이름: 인터프리터, 셸, git */
const NEVER_FREE = '/Contents/MacOS/((ba|z|da|k|c|tc|fi)?sh|pythonw?|pypy|perl|ruby|node|deno|bun|php|lua|git)[0-9.]*$'

/** 실행 파일이 든 가장 바깥 .app (없으면 그 파일) */
export const appBundle = (exec: string): string => /^.*?\.app(?=\/)/.exec(exec)?.[0] ?? exec

/** 샌드박스 안에서 도는 브리지에 열어 줄 자기 토큰 파일과 소켓 */
export interface BridgeOpen {
  token: string
  sock: string
}

export const bridgeOpen = (env?: Record<string, string>): BridgeOpen | undefined =>
  env?.IDE_BRIDGE_TOKEN_FILE && env.IDE_BRIDGE_SOCK ? { token: env.IDE_BRIDGE_TOKEN_FILE, sock: env.IDE_BRIDGE_SOCK } : undefined

/** exec: 이 앱의 실행 파일 (예외 폴더에 있어도 앱 묶음 전체를 예외에서 뺀다). self: 자기 자신이 예외 폴더(/Applications)에 있는 CLI를 통째로 감쌀 때 그 폴더를 예외에서 뺀다 */
export function guardProfile(o: { roots: string[]; ports: number[]; exec: string; self?: string; priv?: PrivatePaths; open?: BridgeOpen }): string {
  const files = o.roots.flatMap(guardPatterns).map(rx).join(' ')
  const noWrite = o.roots.flatMap((r) => NO_WRITE_DIRS.map((d) => `(subpath ${q(join(r, d))})`)).join(' ')
  const dirs = o.roots.flatMap((r) => [r, join(r, 'run'), join(r, 'logs')].map((d) => `(literal ${q(d)})`))
  return [
    '(version 1)',
    '(allow default)',
    ...(o.priv ? privateRules(o.priv) : []),
    `(deny ${READ} file-write* ${files})`,
    ...also(['file-link', 'file-clone'], 'deny', files),
    // 폴더 이름을 바꿔 위 규칙을 피하지 못하게 폴더 자신도 고치지 못한다
    `(deny file-write* ${noWrite} ${dirs.join(' ')})`,
    ...also(['file-link'], 'deny', noWrite),
    `(deny network-outbound ${o.roots.map((r) => rx(socketPattern(r))).join(' ')} ${o.ports.map((p) => `(remote tcp "localhost:${p}")`).join(' ')})`,
    '(allow process-exec (with no-sandbox) (literal "/bin/ps") (literal "/usr/bin/top") (literal "/usr/bin/sudo")',
    `  ${FREE.map((r) => `(regex #"${r}")`).join(' ')})`,
    `(allow process-exec ${rx(NEVER_FREE)})`,
    `(allow process-exec (subpath ${q(appBundle(o.exec))}))`,
    ...(o.self ? [`(allow process-exec (subpath ${q(o.self)}))`] : []),
    ...(o.open ? [`(allow ${READ} (literal ${q(realPath(o.open.token))}))`, `(allow network-outbound (literal ${q(realPath(o.open.sock))}))`] : []),
    ''
  ].join('\n')
}

function put(name: string, text: string, mode: number): string {
  const f = join(ensureDir(DIR), name)
  if (!existsSync(f) || readFileSync(f, 'utf8') !== text) writeFileSync(f, text, { mode })
  chmodSync(f, mode)
  return f
}

const checked = new Map<string, boolean>()
/** 이 맥이 프로필을 읽는가. 못 읽으면 셸 명령이 모두 실패하므로 감싸지 않고 알린다 (문자열 검사와 CLI 거부 규칙은 남는다) */
function usable(text: string): boolean {
  let ok = checked.get(text)
  if (ok === undefined) {
    const r = spawnSync(SANDBOX, ['-p', text, '/usr/bin/true'], { encoding: 'utf8', timeout: 5000 })
    ok = r.status === 0
    checked.set(text, ok)
    if (!ok) console.error('[shell-guard] 셸 샌드박스를 쓸 수 없어 감싸지 않습니다:', String(r.stderr).split('\n')[0])
  }
  return ok
}

const on = () => process.platform === 'darwin' && process.env.MAERO_SHELL_GUARD !== 'off' && existsSync(SANDBOX)
const profile = (port: number, self?: string, priv?: PrivatePaths, open?: BridgeOpen) => guardProfile({ roots: guardRoots(), ports: [...new Set([REMOTE_PORT_DEFAULT, port])], exec: realPath(process.execPath), self, priv, open })

/** 샌드박스 안에서는 읽히지 않는 파일. 읽히면 샌드박스가 걸리지 않은 것이다 */
export const guardProbe = (): string => put('probe', 'ok\n', 0o600)

const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const BRIDGE = join(DIR, 'bridge.sh')
const BRIDGE_VARS = ['IDE_BRIDGE_TOKEN_FILE', 'IDE_BRIDGE_TOOLS', 'IDE_BRIDGE_ACP']

/** 브리지만 띄우는 스크립트. 실행 파일·스크립트·소켓이 박혀 있고 인자를 받지 않으며, 물려받은 환경 변수(NODE_OPTIONS 등)를 버린다 */
export const bridgeScript = (exec: string, script: string, sock: string): string =>
  `#!/bin/sh -p\nexec /usr/bin/env -i "HOME=$HOME" PATH=/usr/bin:/bin ELECTRON_RUN_AS_NODE=1 ${sh('IDE_BRIDGE_SOCK=' + sock)} ${BRIDGE_VARS.map((v) => `"${v}=$${v}"`).join(' ')} ${sh(exec)} ${sh(script)}\n`

/** Claude에 줄 MCP 실행 명령 (shellGuard를 쓸 때만). shell.sh가 이 경로 하나만 샌드박스 밖에서 띄운다 */
export function bridgeCommand(exec: string, script: string, sock: string): string {
  return put('bridge.sh', bridgeScript(exec, script, sock), 0o700)
}

/** 셸 래퍼. CLI는 인자 하나로 명령을 준다. 브리지와 글자가 똑같은 명령만 그대로 띄우고 나머지는 모두 샌드박스에 넣는다 */
export const wrapperScript = (o: { probe: string; sb: string; bridge: string }): string =>
  `#!/bin/sh -p
if [ "$#" = 1 ]; then case "$1" in ${[sh(o.bridge), o.bridge, o.bridge.replace(/[^\w\/.-]/g, '\\$&')].map(sh).join('|')}) exec ${sh(o.bridge)} ;; esac; fi
case "$SHELL" in */zsh|*/bash) s=$SHELL ;; *) s=/bin/zsh ;; esac
if [ -r ${sh(o.probe)} ]; then exec ${SANDBOX} -f ${sh(o.sb)} "$s" -c "$1"; fi
exec "$s" -c "$1"
`

/**
 * CLAUDE_CODE_SHELL_PREFIX에 넣을 래퍼 경로 (없으면 null). CLI가 셸 명령·훅·MCP 서버를 `<래퍼> '<명령>'`으로 띄운다.
 * 이미 이 안이면(에이전트가 claude를 또 띄운 경우) 겹쳐 걸 수 없으므로 그대로 실행한다: probe는 샌드박스 안에서 읽히지 않는다.
 */
export function shellGuard(port = REMOTE_PORT_DEFAULT): string | null {
  if (!on()) return null
  const text = profile(port)
  if (!usable(text)) return null
  const sb = put('agent.sb', text, 0o600)
  const probe = guardProbe()
  return put('shell.sh', wrapperScript({ probe, sb, bridge: BRIDGE }), 0o700)
}

/** 자기 샌드박스가 없는 CLI(gemini, agy, danger-full-access의 codex)를 통째로 감싼다. priv는 CLI 자신도 못 읽으므로 자기 로그인 위치를 넣지 않는다. open은 이 CLI가 띄우는 브리지의 것 */
export function guardSpawn(bin: string, args: string[], port = REMOTE_PORT_DEFAULT, priv?: PrivatePaths, open?: BridgeOpen): [string, string[]] {
  if (!on()) return [bin, args]
  const real = realPath(bin)
  const text = profile(port, real.startsWith('/Applications/') ? selfDir(real) : undefined, priv, open)
  return usable(text) ? [SANDBOX, ['-p', text, bin, ...args]] : [bin, args]
}
