// 신뢰한 폴더를 Codex 샌드박스에 넘기기: 진짜 codex sandbox로 확인한다
import './helpers/tmp-home'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { codexEnforces, codexPermissionArgs } from '../../src/main/codex-permissions'
import { BIN } from '../../src/main/paths'

// 임시 폴더(/tmp)는 Codex가 늘 쓸 수 있는 곳이라 저장소 안에 만든다
const T = realpathSync(mkdtempSync(join(process.cwd(), 'tests', 'tmp-codex-')))
after(() => rmSync(T, { recursive: true }))
for (const d of ['user/.codex', 'user/.ssh', 'work', 'lib/.git/hooks', 'lib/sub', 'library', 'other']) mkdirSync(join(T, d), { recursive: true })
writeFileSync(join(T, 'user/.ssh/id'), 'FAKE-SECRET')
symlinkSync(join(T, 'other'), join(T, 'lib/out'))
const env = { ...process.env, CODEX_HOME: join(T, 'user/.codex') } as Record<string, string>
const o = { cwd: join(T, 'work'), codexHome: env.CODEX_HOME, home: join(T, 'user') }
const lib = join(T, 'lib')

test('Codex 인자: 쓰기는 workspace-write일 때만 넘긴다', () => {
  const wide = codexPermissionArgs({ ...o, sandbox: 'workspace-write', trusted: [lib] })!.join(' ')
  assert.ok(wide.includes(`"${lib}"="write"`) && wide.includes(`"${lib}/.git"="read"`))
  assert.ok(!codexPermissionArgs({ ...o, sandbox: 'read-only', trusted: [lib] })!.join(' ').includes(lib))
  assert.equal(codexPermissionArgs({ ...o, sandbox: 'danger-full-access', trusted: [lib] }), null)
})

const off = process.platform !== 'darwin' || !existsSync(BIN.codex) || spawnSync(BIN.codex, ['sandbox', '-P', ':workspace', '--', '/usr/bin/true'], { env }).status !== 0
test('진짜 Codex 샌드박스: 신뢰한 폴더만 쓰기가 열리고 읽기 금지는 그대로다', { skip: off }, () => {
  const wrote = (trusted?: string[]) => {
    const args = codexPermissionArgs({ ...o, sandbox: 'workspace-write', trusted })!
    assert.ok(codexEnforces(BIN.codex, args, env), '읽기 금지가 걸린다')
    const paths = ['work/a', 'lib/a', 'lib/sub/a', 'lib/.git/hooks/a', 'lib/out/a', 'library/a', 'other/a']
    const cmd = paths.map((p) => `(echo x > '${T}/${p}') 2>/dev/null && echo '${p}'`).join('; ') + `; cat '${T}/user/.ssh/id' 2>/dev/null; true`
    return spawnSync(BIN.codex, ['sandbox', '-P', 'maero', ...args, '-C', o.cwd, '--', '/bin/sh', '-c', cmd], { env, encoding: 'utf8', timeout: 20_000 }).stdout.trim().split('\n')
  }
  assert.deepEqual(wrote(), ['work/a'])
  assert.deepEqual(wrote([lib]), ['work/a', 'lib/a', 'lib/sub/a'])
})
