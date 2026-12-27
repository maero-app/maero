// 음성 대화 헬퍼(native/voice)를 .app 번들 하나로 빌드한다. macOS 전용.
// 결과: native/voice/build/Voice.app/Contents/MacOS/{rvaudio,appleasr}
//  - rvaudio: 마이크(에코 제거)·파일 주입 입력 + 합성한 소리 재생
//  - appleasr: Apple SpeechAnalyzer 온디바이스 인식 상주 프로세스 (macOS 26+)
// 소스보다 결과가 새로우면 건너뛴다. swiftc가 없거나 macOS가 아니면 경고만 하고 넘어간다(설치를 막지 않는다).
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'native', 'voice')
const { appId } = createRequire(import.meta.url)('../build/identity.cjs')
// 설치 파일을 만들 때(scripts/package-mac.mjs)만 쓰는 옵션: --out=<.app 경로> --plist=<Info.plist> --id=<번들 ID> --arch=arm64|x64
const opt = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const id = opt('id') ?? `${appId}.voice`
const app = opt('out') ?? join(src, 'build', 'Voice.app')
const macos = join(app, 'Contents', 'MacOS')
const plist = opt('plist') ?? join(src, 'Info.plist')
const bins = ['rvaudio', 'appleasr']
const force = process.argv.includes('--force')

if (process.platform !== 'darwin') {
  console.log('[voice] macOS가 아니라 음성 헬퍼 빌드를 건너뜁니다')
  process.exit(0)
}

const mtime = (p) => (existsSync(p) ? statSync(p).mtimeMs : 0)
const newest = Math.max(mtime(plist), ...bins.map((b) => mtime(join(src, `${b}.swift`))))
if (!force && bins.every((b) => mtime(join(macos, b)) > newest)) process.exit(0)

try {
  execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' })
} catch {
  console.warn('[voice] swiftc가 없어 음성 헬퍼를 빌드하지 못했습니다 (Xcode 또는 Command Line Tools 설치 필요)')
  process.exit(0)
}

// SpeechAnalyzer는 macOS 26 SDK부터 있다. 낮은 SDK에서는 음성 대화만 빠지고 앱은 그대로 쓴다
const sdk = execFileSync('xcrun', ['--sdk', 'macosx', '--show-sdk-version'], { encoding: 'utf8' }).trim()
if (Number.parseInt(sdk, 10) < 26) {
  console.warn(`[voice] macOS SDK ${sdk}로는 음성 대화 헬퍼를 빌드할 수 없습니다 (macOS 26 SDK 필요). 음성 대화 없이 계속합니다`)
  process.exit(0)
}

mkdirSync(macos, { recursive: true })
copyFileSync(plist, join(app, 'Contents', 'Info.plist'))
for (const b of bins) {
  console.log(`[voice] ${b} 빌드 중…`)
  execFileSync(
    'xcrun',
    [
      'swiftc', '-O', '-swift-version', '5',
      '-target', `${(opt('arch') ?? process.arch) === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos26.0`,
      '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist,
      '-o', join(macos, b), join(src, `${b}.swift`)
    ],
    { stdio: 'inherit' }
  )
}
// 애드혹 서명 (식별자를 고정해 TCC 권한 항목이 헬퍼 이름으로 보이게)
execFileSync('codesign', ['--force', '--sign', '-', '--identifier', `${id}.appleasr`, join(macos, 'appleasr')], { stdio: 'inherit' })
execFileSync('codesign', ['--force', '--sign', '-', '--identifier', id, app], { stdio: 'inherit' })
console.log('[voice] 완료:', macos)
