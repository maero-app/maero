// "AI 바꾸기"를 실제 CLI와 이 맥의 로그인으로 확인한다. 주의: 내 요금제의 사용량을 쓴다 (1~4번은 하나에 3~7번 부른다). 보통 시험과 CI에서는 돌지 않는다.
// Claude Code, Codex, Antigravity CLI에 모두 로그인되어 있어야 하고, CLI에 시험 대화 기록이 남는다.
// 시험은 tests/unit/live-switch.test.ts.
//   node scripts/live-switch.mjs 4        # 번호는 그 시험의 이름 앞 숫자, 여러 개는 쉼표
// 따로 띄운 Electron에서 돌린다: 앱처럼 바깥 샌드박스가 걸리고 마에로 브리지도 Electron으로 뜬다. 데이터·프로필·작업 폴더는 임시 폴더다.
import { rolldown } from 'rolldown'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'

const which = process.argv[2]
if (!which) {
  console.error('확인할 번호를 주세요 (예: node scripts/live-switch.mjs 1,2)')
  process.exit(2)
}
console.log('실제 AI를 부릅니다. 내 요금제의 사용량이 줄고, 각 CLI에 시험 대화 기록이 남습니다.')
const root = resolve(import.meta.dirname, '..')
mkdirSync('/tmp/maero-e2e', { recursive: true, mode: 0o700 })
const tmp = mkdtempSync('/tmp/maero-e2e/l-')
let code = 1
try {
  const file = join(tmp, 'live.mjs')
  const b = await rolldown({ input: join(root, 'tests/unit/live-switch.test.ts'), platform: 'node', external: [/^node:/, 'electron'], resolve: { alias: { '@shared': join(root, 'src/shared') } }, logLevel: 'warn' })
  await b.write({ file, format: 'esm', codeSplitting: false })
  const p = spawn(join(root, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), [file, `--user-data-dir=${join(tmp, 'prof')}`, '--use-mock-keychain'], {
    cwd: root,
    stdio: ['ignore', 'inherit', process.env.DEBUG ? 'inherit' : 'ignore'],
    env: { ...process.env, TMPDIR: tmp, MAERO_LIVE_SWITCH: which }
  })
  const kill = setTimeout(() => p.kill('SIGKILL'), 900_000)
  code = await new Promise((r) => p.on('exit', (c) => r(c ?? 1)))
  clearTimeout(kill)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
process.exit(code)
