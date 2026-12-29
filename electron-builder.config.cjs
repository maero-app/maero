// 맥 설치 파일(dmg)과 업데이트 파일(zip, latest-mac.yml) 설정. 직접 부르지 말고 `npm run package:mac`을 쓴다 (도우미를 먼저 만든다: scripts/package-mac.mjs).
// 기본은 서명 없는 시험용이고 키체인을 쓰지 않는다. MAERO_SIGN=1이면 Developer ID 서명과 공증까지 한다.
// MAERO_NOTARIZE=0을 더하면 서명만 하고 애플로 보내지 않는다(이름에 -unnotarized). 공증은 scripts/notarize-mac.mjs로 따로 한다. MAERO_DIST는 결과 폴더.
const { appId, name, productName, repo } = require('./build/identity.cjs')
const { app: strings } = require('./build/usage-strings.cjs')

const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

const sign = process.env.MAERO_SIGN === '1'
const notarize = sign && process.env.MAERO_NOTARIZE !== '0'
const dist = process.env.MAERO_DIST || 'dist'
const [owner, repoName] = repo.split('/')
// 시험용: 올리지 않고 이 맥의 서버에서 업데이트를 받아 보는 앱을 만든다 (예: http://127.0.0.1:8123). 배포하면 안 된다
const testUrl = process.env.MAERO_UPDATE_URL
if (testUrl && !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(testUrl)) throw new Error('MAERO_UPDATE_URL은 http://127.0.0.1:<포트>만 됩니다')
// 시험용에서만: 버전, 그리고 새 버전이 스스로 다시 열릴 때 쓸 데이터 폴더(진짜 데이터 폴더를 건드리지 않게)
const testVersion = testUrl && process.env.MAERO_TEST_VERSION
const testHome = testUrl && process.env.MAERO_TEST_HOME
/** electron-updater와 그것이 쓰는 것 전부. 빠지면 포장한 앱에서 업데이트 확인이 실패한다 (tests/unit/updater.test.ts가 package-lock.json과 맞춰 본다) */
const updater = ['electron-updater', 'argparse', 'builder-util-runtime', 'debug', 'fs-extra', 'graceful-fs', 'js-yaml', 'jsonfile', 'lazy-val', 'lodash.escaperegexp', 'lodash.isequal', 'ms', 'sax', 'semver', 'tiny-typed-emitter', 'universalify']

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId,
  productName,
  // 이름을 바꿔 두어야 userData와 "Safe Storage" 키체인 항목이 앱 이름을 따른다
  extraMetadata: { name, productName, description: 'Maero', author: 'maero-app', ...(testVersion ? { version: testVersion } : {}) },
  // 시험용은 폴더를 나눈다: 같은 이름의 latest-mac.yml이 배포용과 섞이지 않게
  directories: { output: testUrl ? join(dist, 'localtest') : dist, buildResources: 'build' },
  artifactName: '${productName}-${version}-${arch}' + (!sign ? '-unsigned' : notarize ? '' : '-unnotarized') + (testUrl ? '-localtest' : '') + '.${ext}',
  // 허용 목록: 여기 적은 것만 들어간다. 화면 쪽 패키지는 out/renderer에 이미 묶여 있다
  files: [
    'package.json',
    'out/**/*',
    '!**/*.map',
    '!node_modules/**/*',
    ...['ws', 'qrcode', 'dijkstrajs', 'pngjs'].map((m) => `node_modules/${m}/**/*`),
    '!node_modules/{ws,qrcode,dijkstrajs,pngjs}/**/{test,tests,example,examples,docs,*.md,*.map,*.ts}',
    ...updater.map((m) => `node_modules/${m}/**/*`),
    // 라이선스 글(LICENSE.md)은 남긴다
    ...updater.map((m) => `!node_modules/${m}/**/{test,tests,docs,README.md,CHANGELOG.md,*.map,*.ts,*.mts}`),
    'node_modules/node-pty/{package.json,LICENSE}',
    'node_modules/node-pty/lib/**/!(*.test).js',
    'node_modules/node-pty/prebuilds/darwin-${arch}/*',
    // 음성 대화: 합성과 말소리 감지
    'node_modules/sherpa-onnx-node/{package.json,*.js}',
    'node_modules/sherpa-onnx-darwin-${arch}/*'
  ],
  asar: true,
  // .node, .dylib, spawn-helper는 asar 안에서 실행할 수 없다
  asarUnpack: ['node_modules/node-pty/**', 'node_modules/sherpa-onnx-darwin-*/**'],
  extraResources: [
    // 에이전트의 셸이 부르는 실행 파일 (사용자 화면에만 보이는 카드)
    { from: 'bin', to: 'bin' },
    { from: 'dist/staging/${arch}/helpers', to: 'helpers' },
    { from: 'dist/staging/${arch}/lproj', to: '.' },
    // 음성 모델 조건(내려받기 전에 보여 준다)과 함께 배포하는 구성 요소의 라이선스
    { from: 'licenses', to: 'licenses' },
    { from: 'dist/staging/${arch}/NPM-LICENSES.txt', to: 'licenses/NPM-LICENSES.txt' },
    { from: 'LICENSE', to: 'licenses/LICENSE-APACHE-2.0.txt' },
    { from: 'THIRD_PARTY_NOTICES.md', to: 'licenses/THIRD_PARTY_NOTICES.md' }
  ],
  // node-pty는 N-API 미리 빌드를 쓰므로 Electron용으로 다시 빌드하지 않는다
  npmRebuild: false,
  electronLanguages: ['en', 'ko'],
  electronFuses: {
    runAsNode: true, // bridge-server(MCP)를 앱 실행 파일로 띄운다. 끄면 오케스트레이터가 멈춘다
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    resetAdHocDarwinSignature: !sign // 서명하지 않을 때 Apple Silicon에서 실행 파일이 거부되지 않게
  },
  // Electron 기본 Info.plist에 있지만 마에로가 쓰지 않는 권한 문구를 뺀다 (서명 전에 실행된다)
  afterPack: (c) => {
    const plist = join(c.appOutDir, `${productName}.app`, 'Contents', 'Info.plist')
    for (const k of ['NSCameraUsageDescription', 'NSBluetoothAlwaysUsageDescription', 'NSBluetoothPeripheralUsageDescription', 'NSAudioCaptureUsageDescription']) execFileSync('plutil', ['-remove', k, plist])
  },
  forceCodeSigning: sign,
  mac: {
    category: 'public.app-category.developer-tools',
    icon: 'build/icon.icns',
    target: ['dmg', 'zip'], // zip은 자동 업데이트가 받는 파일
    ...(sign ? { sign: 'build/sign-mac.cjs' } : { identity: null }),
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.inherit.plist',
    notarize,
    extendInfo: { ...strings.en, NSBonjourServices: ['_https._tcp'], CFBundleDevelopmentRegion: 'en', ...(testHome ? { LSEnvironment: { MAERO_HOME: testHome } } : {}) }
  },
  dmg: { title: `${productName} \${version}`, sign: false, writeUpdateInfo: false },
  // 앱 안에 새 버전을 확인할 주소(app-update.yml)를 적고 latest-mac.yml을 만든다. 올리지는 않는다 (package-mac.mjs가 --publish never로 부른다)
  publish: testUrl ? { provider: 'generic', url: testUrl } : { provider: 'github', owner, repo: repoName, releaseType: 'draft' }
}
