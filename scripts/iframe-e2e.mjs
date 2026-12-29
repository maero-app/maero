// 다른 출처 iframe 조작 e2e: 실제 엔진으로 tests/e2e/iframe-scenario.ts를 돌린다 (로컬 테스트 페이지만).
//   node scripts/iframe-e2e.mjs electron   # Electron 내장 브라우저(webContents.debugger)
//   node scripts/iframe-e2e.mjs ego        # ego lite (앱이 켜져 있어야 함, 테스트용 TaskSpace를 만들고 끝나면 닫는다)
import { rolldown } from 'rolldown'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { spawn } from 'node:child_process'

const engine = process.argv[2] === 'ego' ? 'ego' : 'electron'
const root = resolve(import.meta.dirname, '..')
const site = join(root, 'tests/agent-site')
const out = mkdtempSync(join(tmpdir(), 'ide-e2e-'))
const serve = () =>
  new Promise((r) => {
    const s = createServer((req, res) => {
      const p = join(site, decodeURIComponent((req.url || '/').split('?')[0]).replace(/\.\.+/g, ''))
      if (!p.startsWith(site) || !existsSync(p)) return res.writeHead(404).end()
      res.writeHead(200, { 'content-type': extname(p) === '.html' ? 'text/html; charset=utf-8' : 'application/octet-stream' }).end(readFileSync(p))
    })
    s.listen(0, '127.0.0.1', () => r(s))
  })
const [a, b] = [await serve(), await serve()]
const url = `http://127.0.0.1:${a.address().port}/iframe-pay.html?child=http://localhost:${b.address().port}`
let code = 1
try {
  const stub = join(out, 'electron-stub.mjs')
  writeFileSync(stub, 'export const BrowserWindow = class {}; export const WebContentsView = class {}; export const shell = {}; export const dialog = {}; export default {}\n')
  const bundle = await rolldown({
    input: join(root, `tests/e2e/iframe-${engine}.ts`),
    platform: 'node',
    external: engine === 'electron' ? [/^node:/, 'electron'] : [/^node:/],
    resolve: { alias: { '@shared': join(root, 'src/shared'), ...(engine === 'ego' ? { electron: stub } : {}) } },
    logLevel: 'warn'
  })
  const file = join(out, 'e2e.mjs')
  await bundle.write({ file, format: 'esm' })
  const env = { ...process.env, E2E_URL: url, MAERO_HOME: join(out, 'home') }
  const cmd = engine === 'electron' ? join(root, 'node_modules/.bin/electron') : process.execPath
  const r = spawn(cmd, engine === 'electron' ? [file, '--use-mock-keychain'] : [file], { stdio: 'inherit', env })
  code = await new Promise((res) => r.on('exit', (c) => res(c ?? 1)))
} finally {
  a.close()
  b.close()
  rmSync(out, { recursive: true, force: true })
}
console.log(`${engine}: ${code === 0 ? 'OK' : 'FAIL'}`)
process.exit(code)
