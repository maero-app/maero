// 받아쓰기 엔진 도우미(native/dictation-engines)를 빌드한다. macOS 전용. git, cmake, cargo(Rust 1.85 이상)가 필요하다.
// 결과: native/dictation-engines/build/{koasr,tinyasr}   모델은 넣지 않는다 (앱이 설정에서 받는다: src/main/voice/dictation-models.ts)
// 엔진 소스는 아래 커밋으로 고정해 임시 폴더에 받고, 끝나면 지운다. 커밋 해시가 곧 내용의 해시라 다른 내용이 오면 git이 거절한다.
// 도구나 네트워크가 없으면 경고만 하고 넘어간다(Whisper와 Apple은 그대로 쓸 수 있다). 설치 파일에서는 빠지면 안 되므로 package-mac.mjs가 확인한다.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const root = join(import.meta.dirname, '..')
const src = join(root, 'native', 'dictation-engines')
const { appId } = createRequire(import.meta.url)('../build/identity.cjs')
// 설치 파일을 만들 때(scripts/package-mac.mjs)만 쓰는 옵션: --out=<폴더> --arch=arm64|x64
const opt = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const out = opt('out') ?? join(src, 'build')
const arch = opt('arch') ?? process.arch
const force = process.argv.includes('--force')
const MIN_MACOS = '13.0'

/** 커밋을 바꾸면 THIRD_PARTY_NOTICES.md와 licenses/의 글도 확인한다 */
const SOURCES = {
  'transcribe.cpp': { url: 'https://github.com/handy-computer/transcribe.cpp', commit: 'fcdf11ce393741db1bf7a84c9d3b6d74c6684866' }, // v0.6.0
  tinyasr: { url: 'https://github.com/dkaraush/tinyasr', commit: '82df8aaa266baacd80f54f80459028dd24e55b31', only: ['/src/', '/include/', '/Cargo.toml', '/LICENSE'] } // 모델(1GB 남짓)은 받지 않는다
}
const BINS = ['koasr', 'tinyasr']

if (process.platform !== 'darwin') {
  console.log('[dictation-engines] macOS가 아니라 받아쓰기 엔진 빌드를 건너뜁니다')
  process.exit(0)
}
const mtime = (p) => (existsSync(p) ? statSync(p).mtimeMs : 0)
const newest = Math.max(mtime(fileURLToPath(import.meta.url)), ...readdirSync(src).filter((f) => /\.(c|cpp|h)$/.test(f)).map((f) => mtime(join(src, f))))
if (!force && BINS.every((b) => mtime(join(out, b)) > newest)) process.exit(0)

const has = (cmd) => {
  try {
    execFileSync(cmd, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const missing = ['git', 'cmake', 'cargo', 'clang'].filter((c) => !has(c))
if (missing.length) {
  console.warn(`[dictation-engines] ${missing.join(', ')}가 없어 KoASR-Nano와 TinyASR 도우미를 빌드하지 못했습니다. 두 엔진 없이 계속합니다`)
  process.exit(0)
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'maero-engines-')))
const env = { ...process.env, MACOSX_DEPLOYMENT_TARGET: MIN_MACOS }
const run = (cmd, args, cwd = tmp, more = {}) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'ignore', 'inherit'], env: { ...env, ...more } })
const target = arch === 'arm64' ? 'arm64' : 'x86_64'
// 실행 파일에 빌드한 폴더의 경로가 남지 않게 한다
const clang = ['-O2', '-arch', target, `-mmacosx-version-min=${MIN_MACOS}`, `-ffile-prefix-map=${tmp}=.`, `-ffile-prefix-map=${src}=.`, '-Wl,-dead_strip']

try {
  for (const [name, s] of Object.entries(SOURCES)) {
    console.log(`[dictation-engines] ${name} ${s.commit.slice(0, 8)} 받는 중…`)
    const dir = join(tmp, name)
    run('git', ['init', '-q', dir])
    run('git', ['remote', 'add', 'origin', s.url], dir)
    if (s.only) run('git', ['sparse-checkout', 'set', '--no-cone', ...s.only], dir)
    run('git', ['fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', s.commit], dir)
    run('git', ['-c', 'advice.detachedHead=false', 'checkout', '-q', s.commit], dir)
  }

  console.log('[dictation-engines] koasr 빌드 중…')
  const t = join(tmp, 'transcribe.cpp')
  const flags = `-ffile-prefix-map=${tmp}=.`
  run('cmake', [
    '-S', t, '-B', join(t, 'build'), '-DCMAKE_BUILD_TYPE=Release', `-DCMAKE_OSX_ARCHITECTURES=${target}`, `-DCMAKE_SYSTEM_PROCESSOR=${target}`, `-DCMAKE_OSX_DEPLOYMENT_TARGET=${MIN_MACOS}`,
    `-DCMAKE_C_FLAGS=${flags}`, `-DCMAKE_CXX_FLAGS=${flags}`, `-DCMAKE_INSTALL_PREFIX=${join(tmp, 'install')}`,
    '-DGGML_NATIVE=OFF', '-DGGML_METAL_EMBED_LIBRARY=ON', `-DTRANSCRIBE_METAL=${arch === 'arm64' ? 'ON' : 'OFF'}`, '-DTRANSCRIBE_BUILD_TESTS=OFF', '-DTRANSCRIBE_BUILD_EXAMPLES=OFF'
  ])
  run('cmake', ['--build', join(t, 'build'), '-j', String(availableParallelism())])
  run('cmake', ['--install', join(t, 'build')])
  const libs = readdirSync(join(tmp, 'install', 'lib')).filter((f) => f.endsWith('.a')).map((f) => join(tmp, 'install', 'lib', f))
  const frameworks = ['Foundation', 'Accelerate', ...(arch === 'arm64' ? ['Metal', 'MetalKit'] : [])].flatMap((f) => ['-framework', f])
  run('clang++', [...clang, '-std=c++17', '-I', join(tmp, 'install', 'include'), '-o', join(tmp, 'koasr'), join(src, 'koasr.cpp'), ...libs, ...frameworks])

  console.log('[dictation-engines] tinyasr 빌드 중…')
  const triple = arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin'
  const ta = join(tmp, 'tinyasr')
  // 외부 크레이트가 없어 Cargo.lock이 필요 없다. --offline이라 생기면 실패한다
  run('cargo', ['build', '-q', '--release', '--offline', '--features', 'c-api', '--target', triple], ta, { CARGO_TARGET_DIR: join(ta, 'target'), RUSTFLAGS: `--remap-path-prefix=${tmp}=.` })
  const tinybin = join(tmp, 'tinyasr-bin')
  run('clang', [...clang, '-I', join(ta, 'include'), '-o', tinybin, join(src, 'tinyasr.c'), join(ta, 'target', triple, 'release', 'libtinyasr.a')])

  mkdirSync(out, { recursive: true })
  for (const [b, from] of [['koasr', join(tmp, 'koasr')], ['tinyasr', tinybin]]) {
    run('strip', ['-x', from])
    copyFileSync(from, join(out, b))
    // 애드혹 서명. 배포용 서명은 electron-builder가 다시 한다 (build/sign-mac.cjs: 권한 없음)
    run('codesign', ['--force', '--sign', '-', '--identifier', `${appId}.${b}`, join(out, b)])
  }
  console.log('[dictation-engines] 완료:', out)
} catch (e) {
  // package-mac.mjs는 결과가 없으면 멈춘다
  console.warn(`[dictation-engines] 빌드하지 못했습니다. KoASR-Nano와 TinyASR 없이 계속합니다: ${e.message.split('\n')[0]}`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
