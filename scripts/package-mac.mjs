// 맥 설치 파일(dmg)과 업데이트 파일(zip, latest-mac.yml)을 만든다. 올리지는 않는다. 사용: npm run package:mac [-- --arch=x64]
//  1) out/ 빌드  2) 배포용 이름·번들 ID로 Swift 도우미 빌드(dist/staging)  3) electron-builder  4) 내용물 검사(check-package.mjs)
// 기본은 서명 없는 시험용이고 키체인을 쓰지 않는다. 서명·공증은 MAERO_SIGN=1: 키체인의 Developer ID 인증서와 electron-builder의 공증 환경 변수가 필요하다.
// MAERO_NOTARIZE=0이면 서명만 하고 애플로 보내지 않는다. MAERO_DIST=<폴더>면 결과를 그 폴더에 둔다.
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const root = join(import.meta.dirname, '..')
const { appId, productName } = require('../build/identity.cjs')
const strings = require('../build/usage-strings.cjs')
const { notaryProblem } = require('../build/notary-env.cjs')
const arch = process.argv.find((a) => a.startsWith('--arch='))?.slice(7) ?? process.arch
const sign = process.env.MAERO_SIGN === '1'
if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(arch)) throw new Error('macOS에서 --arch=arm64 또는 x64만 됩니다')
// electron-builder는 공증 정보가 없으면 경고만 하고 공증 없이 끝낸다. 만들기 전에 멈춘다
const notarize = sign && process.env.MAERO_NOTARIZE !== '0'
const problem = notarize && notaryProblem(process.env)
if (problem) throw new Error(problem)

const run = (cmd, args, env = process.env) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', env })
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
const lproj = (dir, t) => {
  for (const lang of ['en', 'ko']) {
    mkdirSync(join(dir, `${lang}.lproj`), { recursive: true })
    writeFileSync(join(dir, `${lang}.lproj`, 'InfoPlist.strings'), Object.entries(t[lang]).map(([k, v]) => `"${k}" = "${esc(v)}";\n`).join(''))
  }
}

// npm이 postinstall을 건너뛰면 spawn-helper에 실행 권한이 없어 포장된 앱의 터미널이 열리지 않는다
chmodSync(join(root, 'node_modules', 'node-pty', 'prebuilds', `darwin-${arch}`, 'spawn-helper'), 0o755)
// npm은 이 맥에 맞는 것만 설치한다. 다른 arch로 포장할 때는 그 패키지를 먼저 넣어야 한다
if (!existsSync(join(root, 'node_modules', `sherpa-onnx-darwin-${arch}`, 'sherpa-onnx.node'))) throw new Error(`sherpa-onnx-darwin-${arch}가 없습니다 (음성 대화). npm install --no-save --force sherpa-onnx-darwin-${arch}@<sherpa-onnx-node와 같은 버전>`)
run('npx', ['electron-vite', 'build', '--logLevel', 'warn'])

const dist = resolve(root, process.env.MAERO_DIST || 'dist')
const stage = join(root, 'dist', 'staging', arch)
rmSync(stage, { recursive: true, force: true })
mkdirSync(join(stage, 'helpers'), { recursive: true })
lproj(join(stage, 'lproj'), strings.app)
for (const [kind, file] of [['dictation', 'Dictation'], ['voice', 'Voice']]) {
  const plist = join(stage, `${kind}.plist`)
  cpSync(join(root, 'native', kind, 'Info.plist'), plist)
  const set = { CFBundleIdentifier: `${appId}.${kind}`, CFBundleName: strings[kind].en.CFBundleDisplayName, CFBundleDevelopmentRegion: 'en', ...strings[kind].en }
  for (const [k, v] of Object.entries(set)) run('plutil', ['-replace', k, '-string', v, plist])
  const app = join(stage, 'helpers', `${file}.app`)
  // 번역 파일을 먼저 넣어야 애드혹 서명에 함께 들어간다
  lproj(join(app, 'Contents', 'Resources'), strings[kind])
  run(process.execPath, [`scripts/build-${kind}.mjs`, '--force', `--out=${app}`, `--plist=${plist}`, `--id=${appId}.${kind}`, `--arch=${arch}`])
  // build-*.mjs는 swiftc가 없으면 경고만 하고 넘어간다. 설치 파일에서는 빠지면 안 된다
  if (!existsSync(join(app, 'Contents', '_CodeSignature'))) throw new Error(`${file}.app을 만들지 못했습니다`)
}

// 받아쓰기 엔진(KoASR-Nano, TinyASR) 도우미. 모델은 넣지 않는다
run(process.execPath, ['scripts/build-dictation-engines.mjs', '--force', `--out=${join(stage, 'helpers')}`, `--arch=${arch}`])
for (const b of ['koasr', 'tinyasr']) if (!existsSync(join(stage, 'helpers', b))) throw new Error(`받아쓰기 엔진 ${b}를 만들지 못했습니다`)

// 말소리 감지 모델은 sherpa가 파일로 직접 연다
cpSync(join(root, 'native', 'voice', 'silero_vad.onnx'), join(stage, 'helpers', 'silero_vad.onnx'))

// 화면에 묶인 패키지와 글꼴의 라이선스 글
run(process.execPath, ['scripts/collect-licenses.mjs', join(stage, 'NPM-LICENSES.txt'), arch])

const env = { ...process.env }
if (!sign) {
  env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
  for (const k of Object.keys(env)) if (/^(CSC_(LINK|KEY_PASSWORD|NAME|KEYCHAIN)|APPLE_)/.test(k)) delete env[k]
}
// 서명만 할 때는 공증 정보를 넘기지 않는다
if (sign && !notarize) for (const k of Object.keys(env)) if (k.startsWith('APPLE_')) delete env[k]
run('npx', ['electron-builder', '--mac', 'dmg', 'zip', `--${arch}`, '--config', 'electron-builder.config.cjs', '--publish', 'never'], env)
run(process.execPath, ['scripts/check-package.mjs', join(dist, process.env.MAERO_UPDATE_URL ? 'localtest' : '', arch === 'arm64' ? 'mac-arm64' : 'mac', `${productName}.app`)])
