// tests/unit/*.test.ts를 rolldown으로 묶어(electron은 빈 모듈로 대체) node:test로 실행한다.
import { rolldown } from 'rolldown'
import { mkdtempSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve(import.meta.dirname, '..')
const out = mkdtempSync(join(tmpdir(), 'ide-test-'))
const stub = join(out, 'electron-stub.mjs')
writeFileSync(stub, 'export const BrowserWindow = class {}; export const WebContentsView = class {}; export const app = {}; export const shell = {}; export const dialog = {}; export default {}\n')
const dir = join(root, 'tests/unit')
const only = process.argv[2] // 선택: 파일 이름 일부만 실행
const files = readdirSync(dir).filter((f) => f.endsWith('.test.ts') && (!only || f.includes(only)))
let code = 0
try {
  // 묶기는 서로 상관이 없으므로 몇 개씩 나눠 동시에 한다
  const queue = [...files]
  const bundle = async (f) => {
    const b = await rolldown({
      input: join(dir, f),
      platform: 'node',
      external: [/^node:/],
      resolve: { alias: { electron: stub, '@shared': join(root, 'src/shared') } },
      logLevel: 'warn',
      // 화면 컴포넌트를 그리는 시험: 라이브러리의 "use client" 표시는 여기서 뜻이 없다
      onLog: (level, log, next) => log.code !== 'MODULE_LEVEL_DIRECTIVE' && next(level, log)
    })
    // 데이터 폴더는 파일마다 따로 둔다: 시험 파일은 동시에 돌아서, 함께 쓰면 한 시험이 바꾼 설정(자동 전송 끄기 등)이 다른 시험에 섞인다
    const home = join(out, `h${files.indexOf(f)}`)
    await b.write({ file: join(out, f.replace(/\.ts$/, '.mjs')), format: 'esm', banner: `process.env.MAERO_HOME = ${JSON.stringify(home)}` })
  }
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let f; (f = queue.shift()); ) await bundle(f)
  }))
  const r = spawnSync(process.execPath, ['--test', ...files.map((f) => join(out, f.replace(/\.ts$/, '.mjs')))], {
    stdio: 'inherit'
  })
  code = r.status ?? 1
} finally {
  rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
process.exit(code)
