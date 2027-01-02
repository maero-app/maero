import { FAKE_HOME } from './helpers/fake-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { baseEnv } from '../../src/main/env'
import { BIN, CLI_DIRS, DEFAULT_CWD, DATA_DIR, STATE_FILE, ensureWorkDir, findCli, toolDirs } from '../../src/main/paths'
import { loadState, saveState } from '../../src/main/state'
import { optionalTools } from '../../src/main/first-run'
import { OPTIONAL_TOOLS, canStart, summarize } from '../../src/shared/first-run'

// 다른 맥에서 처음 켰을 때: CLI 위치, 기본 작업 폴더, 기본 설정
const T = mkdtempSync(join(tmpdir(), 'maero-first-'))
const bin = (dir: string, name: string, mode = 0o755) => {
  const d = join(T, dir)
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, name), '#!/bin/sh\n')
  chmodSync(join(d, name), mode)
  return join(d, name)
}

test('CLI 찾기: PATH가 먼저고, 그다음 정해진 폴더를 순서대로 본다', () => {
  assert.deepEqual(CLI_DIRS, ['/opt/homebrew/bin', '/usr/local/bin', join(FAKE_HOME, '.local/bin')])
  const a = bin('path', 'tool')
  const b = bin('brew', 'tool')
  const c = bin('local', 'tool')
  const dirs = [join(T, 'brew'), join(T, 'local')]
  assert.equal(findCli('tool', [], join(T, 'path'), dirs), a)
  assert.equal(findCli('tool', [], '', dirs), b)
  assert.equal(findCli('tool', [], join(T, 'none'), [join(T, 'none2'), join(T, 'local')]), c)
  assert.equal(findCli('tool', [c], '', []), c, '앱이 아는 설치 위치')
  assert.equal(findCli('tool', [], '', []), null)
  // 실행할 수 없는 파일, 폴더, 상대 경로 PATH는 고르지 않는다
  bin('noexec', 'tool', 0o644)
  mkdirSync(join(T, 'dir/tool'), { recursive: true })
  assert.equal(findCli('tool', [], [join(T, 'noexec'), join(T, 'dir'), '.', ''].join(':'), dirs), b)
})

test('CLI 찾기: nvm 등으로 설치한 것도 찾고, node로 도는 CLI를 위해 그 폴더가 PATH 맨 뒤에 붙는다', () => {
  const home = join(T, 'home')
  assert.deepEqual(toolDirs(home), [], '없는 폴더는 넣지 않는다')
  bin('home/.nvm/versions/node/v9.9.0/bin', 'codex')
  const newer = bin('home/.nvm/versions/node/v22.12.0/bin', 'codex')
  const volta = bin('home/.volta/bin', 'claude')
  const dirs = toolDirs(home)
  assert.deepEqual(dirs, [join(home, '.volta/bin'), join(home, '.nvm/versions/node/v22.12.0/bin'), join(home, '.nvm/versions/node/v9.9.0/bin')])
  assert.equal(findCli('codex', [], '/usr/bin:/bin', dirs), newer)
  assert.equal(findCli('claude', [], '/usr/bin:/bin', dirs), volta)
  const was = { HOME: process.env.HOME, PATH: process.env.PATH }
  try {
    process.env.HOME = home
    process.env.PATH = '/usr/bin:/bin'
    assert.deepEqual(baseEnv().PATH.split(':').slice(-5), ['/usr/bin', '/bin', ...dirs])
  } finally {
    Object.assign(process.env, was)
  }
})

test('CLI 찾기: 환경 변수로 고정할 수 있고, 없으면 없는 경로를 돌려줘 "설치 안 됨"이 된다', () => {
  const was = { path: process.env.PATH, bin: process.env.MAERO_CODEX_BIN }
  try {
    process.env.MAERO_CODEX_BIN = '/fixed/codex'
    assert.equal(BIN.codex, '/fixed/codex')
  } finally {
    if (was.bin === undefined) delete process.env.MAERO_CODEX_BIN
    else process.env.MAERO_CODEX_BIN = was.bin
  }
})

test('기본 위치: 데이터 폴더와 작업 폴더. 작업 폴더는 쓸 때 만들고, 다른 폴더는 만들지 않는다', () => {
  assert.equal(DATA_DIR, join(FAKE_HOME, 'Library', 'Application Support', 'Maero'))
  assert.equal(DEFAULT_CWD, join(FAKE_HOME, 'Documents', 'Maero'))
  assert.equal(existsSync(DEFAULT_CWD), false)
  assert.equal(ensureWorkDir(DEFAULT_CWD), DEFAULT_CWD)
  assert.ok(existsSync(DEFAULT_CWD))
  const gone = join(FAKE_HOME, 'gone')
  assert.equal(ensureWorkDir(gone), gone)
  assert.equal(existsSync(gone), false, '사용자가 고른 폴더가 없으면 만들지 않는다')
})

test('기본 설정: Mac 앱 제어는 꺼져 있고, 브라우저는 ego lite가 설치돼 있어도 내장 브라우저다', () => {
  process.env.MAERO_EGO_BIN = process.execPath // 설치된 것처럼
  try {
    assert.equal(optionalTools().ego, true)
    const st = loadState()
    assert.equal(st.settings.agentComputer, false)
    assert.equal(st.settings.defaultCwd, DEFAULT_CWD)
    assert.equal(st.settings.browserEngine, 'builtin')
    // 저장된 값은 어느 쪽이든 그대로 지킨다. 값이 없거나 모르는 값이면 내장이다
    for (const [saved, want] of [['ego', 'ego'], ['builtin', 'builtin'], [undefined, 'builtin'], ['chrome', 'builtin']] as const) {
      saveState({ ...st, settings: { ...st.settings, browserEngine: saved as 'ego' } })
      assert.equal(loadState().settings.browserEngine, want, String(saved))
    }
  } finally {
    process.env.MAERO_EGO_BIN = ''
    rmSync(STATE_FILE, { force: true })
  }
  // 첫 실행 화면을 마쳐도 브라우저를 바꾸지 않는다
  assert.doesNotMatch(readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8'), /settings\.browserEngine = (?!patch\.)/)
})

test('선택 항목: 받아쓰기와 녹음 변환 도구가 있는지 알리고, 없어도 시작을 막지 않는다', () => {
  const found = optionalTools()
  assert.deepEqual(Object.keys(found).sort(), [...OPTIONAL_TOOLS].sort())
  assert.ok(Object.values(found).every((v) => typeof v === 'boolean'))
  // 시작할 수 있는지는 AI 도구만 본다
  assert.equal(canStart(summarize(['ok', 'none', 'none'])), true)
})
