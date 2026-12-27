// 서명만 해 둔 앱(MAERO_NOTARIZE=0)을 애플에 보내 공증받고, 확인표를 붙인 앱으로 dmg, zip, latest-mac.yml을 다시 만든다.
// 사용: node scripts/notarize-mac.mjs <서명한 Maero.app> --out=<결과 폴더> [--profile=maero-notary] [--send]
// --send가 없으면 검사하고 무엇을 할지만 보여 준다. 앱이 애플 서버로 전송되므로 --send는 실행 직전에 승인받는다.
// 시험에 쓴 앱을 그대로 보낸다(다시 빌드하거나 서명하지 않는다). 깃허브에는 올리지 않는다.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { signatureProblems, signatureInfo } from './signature.mjs'

const require = createRequire(import.meta.url)
const root = join(import.meta.dirname, '..')
const { appId, productName } = require('../build/identity.cjs')
const { version } = require('../package.json')
const args = process.argv.slice(2)
const opt = (k) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const send = args.includes('--send')
const profile = opt('profile') ?? 'maero-notary'
const src = args.find((a) => !a.startsWith('--'))
if (!src || !opt('out')) throw new Error('사용: node scripts/notarize-mac.mjs <서명한 Maero.app> --out=<결과 폴더> [--send]')
const app = resolve(src)
const out = resolve(opt('out'))
const text = (cmd, a) => { const r = spawnSync(cmd, a, { encoding: 'utf8' }); return { ok: r.status === 0, all: `${r.stdout}${r.stderr}` } }
const plist = (k) => text('plutil', ['-extract', k, 'raw', join(app, 'Contents', 'Info.plist')]).all.trim()

// 보내기 전 검사: 잘못된 앱을 보내지 않는다
const problems = []
const sig = text('codesign', ['-d', '--verbose=4', app]).all
problems.push(...signatureProblems(sig, signatureInfo(sig).team))
if (!text('codesign', ['--verify', '--deep', '--strict', app]).ok) problems.push('codesign 검사 실패')
if (plist('CFBundleIdentifier') !== appId) problems.push(`번들 ID가 다름: ${plist('CFBundleIdentifier')}`)
if (plist('CFBundleShortVersionString') !== version) problems.push(`버전이 package.json(${version})과 다름: ${plist('CFBundleShortVersionString')}`)
const feed = join(app, 'Contents', 'Resources', 'app-update.yml')
if (!existsSync(feed) || !readFileSync(feed, 'utf8').includes('provider: github')) problems.push('업데이트 주소가 GitHub가 아님 (시험용 앱)')
if (existsSync(out) && readdirSync(out).length) problems.push(`결과 폴더가 비어 있지 않음: ${out}`)
if (problems.length) {
  console.error(`보낼 수 없습니다\n- ${problems.join('\n- ')}`)
  process.exit(1)
}
console.log(`보낼 앱: ${productName} ${version} (${appId}), 키체인 프로필: ${profile}, 결과: ${out}`)
if (!send) {
  console.log('검사만 했습니다. 애플로 보내려면 승인받은 뒤 --send를 붙이세요')
  process.exit(0)
}

const tmp = mkdtempSync(join(tmpdir(), 'maero-notary-'))
try {
  const zip = join(tmp, `${productName}.zip`)
  execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip])
  const r = spawnSync('xcrun', ['notarytool', 'submit', zip, '--keychain-profile', profile, '--wait', '--output-format', 'json'], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] })
  let res = {}
  try { res = JSON.parse(r.stdout) } catch { /* 아래에서 실패로 다룬다 */ }
  console.log(`제출 ID ${res.id ?? '없음'}, 결과 ${res.status ?? '알 수 없음'}`)
  if (r.status !== 0 || res.status !== 'Accepted') throw new Error(`공증되지 않았습니다. 이유: xcrun notarytool log ${res.id ?? '<제출 ID>'} --keychain-profile ${profile}`)
  mkdirSync(join(out, 'mac-arm64'), { recursive: true })
  const done = join(out, 'mac-arm64', `${productName}.app`)
  execFileSync('ditto', [app, done])
  execFileSync('xcrun', ['stapler', 'staple', done], { stdio: 'inherit' })
  const env = { ...process.env, MAERO_SIGN: '1', MAERO_NOTARIZE: '', MAERO_UPDATE_URL: '', MAERO_DIST: out }
  execFileSync('npx', ['electron-builder', '--mac', 'dmg', 'zip', '--arm64', '--prepackaged', done, '--config', 'electron-builder.config.cjs', '--publish', 'never'], { cwd: root, stdio: 'inherit', env })
  execFileSync(process.execPath, ['scripts/check-package.mjs', done], { cwd: root, stdio: 'inherit', env })
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
