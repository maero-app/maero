// node-pty 1.x 프리빌드의 spawn-helper가 실행 권한 없이 풀리는 문제를 고친다.
const fs = require('fs')
const path = require('path')
const dir = path.join(__dirname, '..', 'node_modules', 'node-pty', 'prebuilds')
if (fs.existsSync(dir)) {
  for (const sub of fs.readdirSync(dir)) {
    const helper = path.join(dir, sub, 'spawn-helper')
    if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755)
  }
}

// 받아쓰기·음성 대화 헬퍼(Swift)를 빌드한다. 실패해도 설치는 계속한다.
for (const kind of ['dictation', 'voice']) {
  try {
    require('child_process').execFileSync(process.execPath, [path.join(__dirname, `build-${kind}.mjs`)], { stdio: 'inherit' })
  } catch (e) {
    console.warn(`[${kind}] 헬퍼 빌드 실패:`, e.message)
  }
}

// Electron은 패키지만 설치되고 실행 파일은 처음 쓸 때 받는다. electron-vite(dev·start)는 받지 않고 멈추므로 여기서 받는다.
// 받지 못해도 설치는 계속한다 (ELECTRON_SKIP_BINARY_DOWNLOAD=1이면 건너뛴다)
try {
  if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD !== '1') require('child_process').execFileSync(process.execPath, [require.resolve('electron/install.js')], { stdio: 'inherit' })
} catch (e) {
  console.warn('[electron] 실행 파일을 받지 못했습니다. npx install-electron 으로 다시 받으세요:', e.message)
}
