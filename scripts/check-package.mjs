// 포장한 .app의 내용물을 검사한다. 사용: node scripts/check-package.mjs <앱.app>   문제가 있으면 exit 1
// 앱 화면은 켜지 않는다. 실행 파일을 node 모드(ELECTRON_RUN_AS_NODE)로만 돌린다.
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { signatureInfo, signatureProblems } from './signature.mjs'

const require = createRequire(import.meta.url)
const asar = createRequire(require.resolve('app-builder-lib/package.json'))('@electron/asar')
const { repo } = require('../build/identity.cjs')
const { entitlementsFor } = require('../build/sign-mac.cjs')
const app = resolve(process.argv[2])
const res = join(app, 'Contents', 'Resources')
const exe = join(app, 'Contents', 'MacOS', execFileSync('plutil', ['-extract', 'CFBundleExecutable', 'raw', join(app, 'Contents', 'Info.plist')], { encoding: 'utf8' }).trim())
const problems = []
const bad = (m) => problems.push(m)

const walk = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n)
  const s = lstatSync(p)
  return s.isSymbolicLink() ? [] : s.isDirectory() ? walk(p) : [p]
})
const archive = join(res, 'app.asar')
// asar 안(밖으로 뺀 파일 제외)과 바깥 파일. Electron 자체(Frameworks)는 내용 검사에서 뺀다
const inside = asar.listPackage(archive).map((p) => p.slice(1)).filter((p) => {
  const st = asar.statFile(archive, p)
  return !st.files && !st.unpacked && !st.link
}).map((p) => ({ name: `app.asar/${p}`, data: () => asar.extractFile(archive, p) }))
const outside = walk(res).filter((p) => p !== archive).map((p) => ({ name: relative(res, p), data: () => readFileSync(p) }))
const files = [...inside, ...outside]

const FORBIDDEN_NAME = /\.map$|\.test\.|\.pdb$|(^|\/)(tests?|docs|bench|\.claude|\.git|scripts)\/|\.env|\.(ts|tsx|swift|p8|p12|pem|key|cer|mobileprovision|log|jsonl)$|win32/
const user = userInfo().username
const FORBIDDEN_TEXT = [
  ['이 맥의 홈 경로', new RegExp(homedir().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))],
  ['사용자 이름', new RegExp(`\\b${user}`, 'i')],
  ['비밀 키', /-----BEGIN [A-Z ]*PRIVATE KEY-----\s*\n?[A-Za-z0-9+/=]{20}/],
  ['API 키·토큰', /\b(sk-(ant-|proj-)?[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[A-Za-z0-9_-]{35}|AKIA[A-Z0-9]{16}|xox[abpr]-[A-Za-z0-9-]{20,})/],
  ['메일 주소', /[A-Za-z0-9._%+-]+@(gmail|naver|icloud|outlook|hanmail|daum)\.[a-z]+/],
  ['소스맵 연결', /sourceMappingURL=data:/]
]
for (const f of files) {
  if (FORBIDDEN_NAME.test(f.name)) bad(`들어가면 안 되는 파일: ${f.name}`)
  const text = f.data().toString('latin1')
  for (const [what, re] of FORBIDDEN_TEXT) {
    // 다른 사람이 만든 패키지와 라이선스 글에는 만든 사람의 공개 메일이 있다
    if (what === '메일 주소' && /node_modules\/|^LICENSE|^licenses\//.test(f.name)) continue
    const m = re.exec(text)
    if (m) bad(`${what}: ${f.name} … ${JSON.stringify(text.slice(Math.max(0, m.index - 30), m.index + 40))}`)
  }
}

for (const p of ['helpers/Dictation.app/Contents/MacOS/dictation', 'helpers/Voice.app/Contents/MacOS/rvaudio', 'helpers/Voice.app/Contents/MacOS/appleasr', 'helpers/silero_vad.onnx', 'helpers/koasr', 'helpers/tinyasr', 'bin/maero-show', 'bin/maero-show.cjs', 'licenses/SUPERTONIC-3-LICENSE.txt', 'licenses/TRANSCRIBE-CPP-LICENSE.txt', 'licenses/GGML-LICENSE.txt', 'licenses/MINIZ-LICENSE.txt', 'licenses/LOBE-ICONS-LICENSE.txt', 'licenses/NPM-LICENSES.txt', 'ko.lproj/InfoPlist.strings', 'en.lproj/InfoPlist.strings'])
  if (!existsSync(join(res, p))) bad(`빠진 파일: ${p}`)

// 새 버전을 확인할 주소: 우리 저장소여야 하고 토큰이 있으면 안 된다
const feed = existsSync(join(res, 'app-update.yml')) ? readFileSync(join(res, 'app-update.yml'), 'utf8') : ''
if (process.env.MAERO_UPDATE_URL) console.log('주의: 이 맥의 서버에서 업데이트를 받는 시험용 앱입니다. 배포하지 마세요')
else if (!feed.includes('provider: github') || repo.split('/').some((v, i) => !new RegExp(`^${['owner', 'repo'][i]}: ${v}$`, 'm').test(feed)) || /token/i.test(feed)) bad(`app-update.yml이 다름: ${feed || '없음'}`)

// ── 네이티브 모듈: 포장된 실행 파일로 불러와 실제로 써 본다 (빈 HOME, 앱 데이터는 건드리지 않는다) ──
const home = mkdtempSync(join(tmpdir(), 'maero-pkg-'))
const node = (code, extra = {}) => spawnSync(exe, ['-e', code], { cwd: '/', encoding: 'utf8', timeout: 30_000, env: { HOME: home, PATH: '/usr/bin:/bin', ELECTRON_RUN_AS_NODE: '1', ...extra }, input: '' })
const check = (name, r, want) => {
  const ok = r.status === 0 && r.stdout.includes(want)
  console.log(`${ok ? '통과' : '실패'}  ${name}`)
  if (!ok) bad(`${name}: exit ${r.status} ${r.signal ?? ''} ${(r.stderr || r.stdout || String(r.error ?? '')).slice(0, 600)}`)
}
const req = `const r=require('module').createRequire(${JSON.stringify(join(archive, 'out/main/index.js'))});`
try {
  check('node-pty: 가상 터미널에서 명령 실행', node(`${req}const p=r('node-pty').spawn('/bin/echo',['pty-ok'],{});let o='';p.onData(d=>o+=d);p.onExit(e=>{console.log(o,e.exitCode);process.exit(e.exitCode)})`), 'pty-ok')
  check('ws, qrcode 불러오기', node(`${req}r('ws').WebSocketServer;r('qrcode').toString('x',{type:'svg'}).then(s=>console.log(s.includes('<svg')?'qr-ok':'x'))`), 'qr-ok')
  check('electron-updater 불러오기', node(`${req}console.log(typeof r('electron-updater').MacUpdater==='function'?'updater-ok':'x')`), 'updater-ok')
  check('sherpa-onnx: 말소리 감지 모델을 올려 소리 한 조각 처리', node(`${req}const s=r('sherpa-onnx-node');const v=new s.Vad({sileroVad:{model:${JSON.stringify(join(res, 'helpers/silero_vad.onnx'))},threshold:0.5,minSilenceDuration:0.05,minSpeechDuration:0.064,windowSize:512,maxSpeechDuration:60},sampleRate:16000,debug:0,numThreads:1},5);v.acceptWaveform(new Float32Array(512));console.log(typeof s.OfflineTts==='function'&&v.isDetected()===false?'vad-ok':'x')`), 'vad-ok')
  if (!asar.listPackage(archive).includes('/out/main/supertonic-worker.js')) bad('빠진 파일: supertonic-worker.js')
  // maero-show: Node가 없는 PATH에서도 앱의 실행 파일로 돈다. 받을 앱이 없으니 카드를 띄우지 못했다는 말만 나오고, 값은 나오지 않아야 한다
  const show = spawnSync(join(res, 'bin/maero-show'), ['시험', '--', '/bin/echo', 'maero-value'], { cwd: '/', encoding: 'utf8', timeout: 10_000, input: '', env: { HOME: home, PATH: '/usr/bin:/bin' } })
  check('maero-show: 앱의 실행 파일로 떠서 상태만 적음', { ...show, status: show.status === 3 && !(show.stdout + show.stderr).includes('maero-value') ? 0 : 1 }, '연결하지 못해')
  // bridge-server: 가짜 소켓 정보로 띄워 MCP initialize 응답만 본다
  writeFileSync(join(home, 'token'), 'x')
  const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '0' } } }) + '\n'
  check('bridge-server: 별도 프로세스로 떠서 MCP 응답', spawnSync(exe, [join(archive, 'out/main/bridge-server.js')], { cwd: '/', encoding: 'utf8', timeout: 10_000, input: init, env: { HOME: home, PATH: '/usr/bin:/bin', ELECTRON_RUN_AS_NODE: '1', IDE_BRIDGE_SOCK: join(home, 'none.sock'), IDE_BRIDGE_TOKEN_FILE: join(home, 'token'), IDE_BRIDGE_TOOLS: 'orchestrate' } }), '"serverInfo"')
} finally {
  rmSync(home, { recursive: true, force: true })
}

// 서명 없는 판도 Apple Silicon에서는 실행 파일의 애드혹 서명이 맞아야 켜진다
for (const p of [exe, join(res, 'helpers/Dictation.app'), join(res, 'helpers/Voice.app'), join(res, 'helpers/Voice.app/Contents/MacOS/appleasr'), join(res, 'helpers/koasr'), join(res, 'helpers/tinyasr')]) {
  const r = spawnSync('codesign', ['--verify', '--strict', p], { encoding: 'utf8' })
  if (r.status !== 0) bad(`서명이 깨짐: ${r.stderr.trim()}`)
}

// 서명본: 실행되는 파일마다 같은 팀의 Developer ID, hardened runtime, 시각 도장이 있고 공증 확인표가 붙었는지 본다
const macho = walk(app).filter((p) => ['cffaedfe', 'cafebabe'].includes(readFileSync(p).subarray(0, 4).toString('hex')))
const notarized = process.env.MAERO_NOTARIZE !== '0'
if (process.env.MAERO_SIGN === '1') {
  const sig = (p) => spawnSync('codesign', ['-d', '--verbose=4', p], { encoding: 'utf8' }).stderr
  const team = signatureInfo(sig(app)).team
  for (const p of macho) for (const m of signatureProblems(sig(p), team)) bad(`서명: ${relative(app, p)}: ${m}`)
  for (const p of macho) if (/get-task-allow/.test(spawnSync('codesign', ['-d', '--entitlements', '-', p], { encoding: 'utf8' }).stdout)) bad(`서명: 디버그 권한이 있음: ${relative(app, p)}`)
  for (const [cmd, ...a] of [['codesign', '--verify', '--deep', '--strict', app], ...(notarized ? [['xcrun', 'stapler', 'validate', app], ['spctl', '-a', '-t', 'exec', app]] : [])]) {
    const r = spawnSync(cmd, a, { encoding: 'utf8' })
    if (r.status !== 0) bad(`${cmd} ${a[0]}: ${(r.stderr || r.stdout).trim().slice(0, 300)}`)
  }
  // 권한: 파일마다 build/sign-mac.cjs가 정한 것과 정확히 같아야 한다
  const keys = (xml) => [...xml.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]).sort().join(', ')
  for (const p of macho) {
    const want = entitlementsFor(app, p)
    const has = keys(spawnSync('codesign', ['-d', '--entitlements', '-', '--xml', p], { encoding: 'utf8' }).stdout)
    if (has !== (want ? keys(readFileSync(want, 'utf8')) : '')) bad(`서명: 권한이 다름: ${relative(app, p)}: ${has || '없음'}`)
  }
  console.log(`서명 확인: 실행 파일 ${macho.length}개${notarized ? '' : ' (공증 전)'}`)
}

// 업데이트 파일: yml이 옆에 있는 zip을 가리키고, 배포용에는 시험용 이름이 없어야 한다
const dir = join(app, '../..')
const yml = existsSync(join(dir, 'latest-mac.yml')) ? readFileSync(join(dir, 'latest-mac.yml'), 'utf8') : ''
const zip = /^path: (.+)$/m.exec(yml)?.[1]
if (!zip || !existsSync(join(dir, zip))) bad('latest-mac.yml이 가리키는 zip이 없음')
else {
  if (createHash('sha512').update(readFileSync(join(dir, zip))).digest('base64') !== /^sha512: (.+)$/m.exec(yml)?.[1]) bad('latest-mac.yml의 sha512가 zip과 다름')
  if (zip.includes('-unsigned') === (process.env.MAERO_SIGN === '1') || zip.includes('-localtest') !== !!process.env.MAERO_UPDATE_URL || zip.includes('-unnotarized') !== (process.env.MAERO_SIGN === '1' && !notarized)) bad(`파일 이름이 포장 종류와 다름: ${zip}`)
}

const mb = (n) => `${(n / 1e6).toFixed(1)}MB`
const size = (p) => (lstatSync(p).isDirectory() ? walk(p).reduce((a, f) => a + lstatSync(f).size, 0) : lstatSync(p).size)
console.log(`앱 ${mb(size(app))} (Frameworks ${mb(size(join(app, 'Contents/Frameworks')))}, app.asar ${mb(size(archive))}, unpacked ${mb(size(join(res, 'app.asar.unpacked')))}, helpers ${mb(size(join(res, 'helpers')))}), 검사한 파일 ${files.length}개`)
if (problems.length) {
  console.error(`문제 ${problems.length}건\n- ${problems.join('\n- ')}`)
  process.exit(1)
}
console.log('내용물 검사 통과')
