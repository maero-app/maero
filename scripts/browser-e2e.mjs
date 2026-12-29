// 에이전트 브라우저 엔진 e2e (로컬 시험 페이지만, 외부 요청 없음).
//   node scripts/browser-e2e.mjs builtin [이름 일부]   # 내장 브라우저: 임시 프로필의 Electron
//   node scripts/browser-e2e.mjs ego [이름 일부]       # ego lite: 시험용 공간만 만들고 닫는다 (앱이 켜져 있어야 함)
//   node scripts/browser-e2e.mjs identity [이름 일부]  # 브라우저 이름: 모든 호스트를 이 맥의 가짜 https 서버로 돌린다
import { createServer } from 'node:net'
import { rolldown } from 'rolldown'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { serveEngineSite } from '../tests/e2e/engine-site.mjs'

const engine = ['ego', 'identity'].includes(process.argv[2]) ? process.argv[2] : 'builtin'
const root = resolve(import.meta.dirname, '..')
// 유닉스 소켓 경로 길이 제한 때문에 짧은 폴더를 쓴다
mkdirSync('/tmp/maero-e2e', { recursive: true, mode: 0o700 })
const tmp = mkdtempSync('/tmp/maero-e2e/t-')
const site = await serveEngineSite()
// Electron이 켜지기 전에 정해져 있어야 하는 빈 포트
const tlsPort = await new Promise((r) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address()
    s.close(() => r(port))
  })
})
let code = 1
try {
  const file = join(tmp, 'e2e.mjs')
  const stub = join(tmp, 'electron-stub.mjs')
  writeFileSync(stub, 'export const BrowserWindow = class {}; export const WebContentsView = class {}; export const app = {}; export const shell = {}; export const dialog = {}; export default {}\n')
  const b = await rolldown({ input: join(root, `tests/e2e/browser-${engine}.ts`), platform: 'node', external: [/^node:/, ...(engine === 'ego' ? [] : ['electron'])], resolve: { alias: { '@shared': join(root, 'src/shared'), ...(engine === 'ego' ? { electron: stub } : {}) } }, logLevel: 'warn' })
  await b.write({ file, format: 'esm', codeSplitting: false })
  const [bin, args] = engine === 'ego' ? [process.execPath, [file]] : [join(root, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), [file, `--user-data-dir=${join(tmp, 'prof')}`, '--use-mock-keychain']]
  const p = spawn(bin, args, {
    stdio: ['ignore', 'inherit', process.env.DEBUG ? 'inherit' : 'ignore'],
    env: { ...process.env, E2E_PORT: String(site.address().port), E2E_TLS_PORT: String(tlsPort), E2E_ONLY: process.argv[3] ?? '', E2E_TMP: tmp, MAERO_HOME: join(tmp, 'home') }
  })
  const kill = setTimeout(() => p.kill('SIGKILL'), 110_000)
  code = await new Promise((r) => p.on('exit', (c) => r(c ?? 1)))
  clearTimeout(kill)
} finally {
  site.closeAllConnections()
  site.close()
  rmSync(tmp, { recursive: true, force: true })
}
console.log(`${engine}: ${code === 0 ? 'OK' : 'FAIL'}`)
process.exit(code)
