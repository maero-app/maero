// 받아쓰기 헬퍼(native/dictation)를 .app 번들로 빌드한다. macOS 전용.
// 결과: native/dictation/build/Dictation.app/Contents/MacOS/dictation
// 소스보다 결과가 새로우면 건너뛴다. swiftc가 없거나 macOS가 아니면 경고만 하고 넘어간다(설치를 막지 않는다).
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'native', 'dictation')
const { appId } = createRequire(import.meta.url)('../build/identity.cjs')
// 설치 파일을 만들 때(scripts/package-mac.mjs)만 쓰는 옵션: --out=<.app 경로> --plist=<Info.plist> --id=<번들 ID> --arch=arm64|x64
const opt = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const app = opt('out') ?? join(src, 'build', 'Dictation.app')
const bin = join(app, 'Contents', 'MacOS', 'dictation')
const plist = opt('plist') ?? join(src, 'Info.plist')
const sources = [join(src, 'main.swift'), plist]
const force = process.argv.includes('--force')

if (process.platform !== 'darwin') {
  console.log('[dictation] macOS가 아니라 헬퍼 빌드를 건너뜁니다')
  process.exit(0)
}

const mtime = (p) => (existsSync(p) ? statSync(p).mtimeMs : 0)
if (!force && mtime(bin) > Math.max(...sources.map(mtime)) && mtime(join(app, 'Contents', 'Info.plist')) > 0) {
  process.exit(0)
}

try {
  execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' })
} catch {
  console.warn('[dictation] swiftc가 없어 받아쓰기 헬퍼를 빌드하지 못했습니다 (Xcode 또는 Command Line Tools 설치 필요)')
  process.exit(0)
}

mkdirSync(dirname(bin), { recursive: true })
copyFileSync(plist, join(app, 'Contents', 'Info.plist'))
console.log('[dictation] 헬퍼 빌드 중…')
execFileSync(
  'xcrun',
  [
    'swiftc', '-O', '-swift-version', '5',
    '-target', `${(opt('arch') ?? process.arch) === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos13.0`,
    // 번들 밖에서 실행돼도 사용 설명 문자열을 찾을 수 있게 Info.plist를 바이너리에도 넣는다
    '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist,
    '-o', bin, join(src, 'main.swift')
  ],
  { stdio: 'inherit' }
)
// 애드혹 서명 (식별자를 고정해 TCC 권한 항목이 헬퍼 이름으로 보이게)
execFileSync('codesign', ['--force', '--sign', '-', '--identifier', opt('id') ?? `${appId}.dictation`, app], { stdio: 'inherit' })
console.log('[dictation] 완료:', bin)
