// 신뢰한 폴더: 설정에서 고른 폴더를 프로젝트마다 작업 폴더로 함께 넘긴다
import { HOME } from './helpers/fake-user'
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { setBin } from './helpers/set-bin'
import { Projects } from '../../src/main/projects'
import { isUntrusted, sealInit } from '../../src/main/sealed'
import { trustProblem } from '../../src/main/trusted-dirs'
import { workerCwd } from '../../src/main/worker-cwd'
import { geminiDirs } from '../../src/main/agents/gemini'

let seq = 0
function rig() {
  const root = join(HOME, `r${++seq}`)
  for (const d of ['alpha/sub', 'beta', 'lib/deep', 'library', 'other']) mkdirSync(join(root, d), { recursive: true })
  const file = join(root, 'projects.json')
  const open = () => new Projects(() => root, file)
  const projects = open()
  const id = (r: { ok: boolean; id?: string }) => (assert.ok(r.ok), r.id!)
  const alpha = id(projects.add(join(root, 'alpha')))
  id(projects.add(join(root, 'beta')))
  return { root, file, projects, open, alpha, at: (d: string) => join(root, d) }
}

test('프로젝트마다 따로 저장되고, 재시작 뒤에도 남고, 빼면 없어진다', () => {
  const g = rig()
  assert.ok(g.projects.trust(g.alpha, g.at('lib')).ok)
  for (const d of ['alpha', 'alpha/sub']) assert.deepEqual(g.open().trustedFor(g.at(d)), [g.at('lib')])
  assert.deepEqual(g.projects.trustedFor(g.at('beta')), [])
  assert.deepEqual(g.projects.trustedFor(''), [], '지휘자를 찾지 못한 작업자')
  assert.ok(g.projects.untrust(g.alpha, g.at('lib')).ok)
  assert.deepEqual(g.open().trustedFor(g.at('alpha')), [])
})

test('너무 넓은 곳과 보호된 위치(와 그 위)는 main이 거부한다', () => {
  const g = rig()
  for (const d of ['.ssh', '.aws', '.claude', '.codex', 'Library/Application Support/x', '.config/gh', 'keys/signing']) mkdirSync(join(HOME, d), { recursive: true })
  const bad = ['/', '/Users', '/Volumes', '/private/tmp', '/etc', '/usr/local', '/Applications', HOME, join(HOME, '..'), ...['.ssh', '.aws', '.claude', '.codex', 'Library', 'Library/Application Support/x', '.config', '.config/gh', 'keys/signing'].map((d) => join(HOME, d)), process.env.MAERO_HOME!]
  for (const d of bad) {
    assert.ok(trustProblem(d), d)
    assert.equal(g.projects.trust(g.alpha, d).ok, false, d)
  }
  assert.deepEqual(g.projects.trustedFor(g.at('alpha')), [])
})

test('없어졌거나 다른 곳을 가리키게 바뀐 폴더는 넘기지 않고 이유를 보인다', () => {
  const g = rig()
  g.projects.trust(g.alpha, g.at('lib'))
  const dirs = () => g.projects.state().projects.find((p) => p.id === g.alpha)!.trustedDirs
  assert.deepEqual(dirs(), [{ path: g.at('lib') }])
  renameSync(g.at('lib'), g.at('lib-old'))
  assert.equal(dirs()[0].problem, '폴더가 없어졌습니다')
  symlinkSync(g.at('other'), g.at('lib'))
  assert.equal(dirs()[0].problem, '다른 곳을 가리키게 바뀌었습니다')
  assert.deepEqual(g.projects.trustedFor(g.at('alpha')), [])
})

test('작업자 시작 폴더: 프로젝트 밖도 묻지 않고, 없는 폴더와 보호 폴더는 거부한다', () => {
  const g = rig()
  assert.equal(workerCwd(g.at('library'), g.at('alpha')), g.at('library'))
  assert.equal(workerCwd(undefined, g.at('alpha')), g.at('alpha'))
  assert.throws(() => workerCwd(g.at('none'), g.at('alpha')), /작업 폴더가 없습니다/)
  const tls = join(process.env.MAERO_HOME!, 'remote-tls')
  mkdirSync(tls, { recursive: true })
  assert.throws(() => workerCwd(tls, g.at('alpha')), /열 수 없습니다/)
})

test('Gemini에 넘기는 폴더: 자기 설정이나 .env가 있는 폴더는 빼고 다섯 개까지', () => {
  const g = rig()
  mkdirSync(g.at('other/.gemini'))
  writeFileSync(g.at('library/.env'), '')
  assert.deepEqual(geminiDirs(['/att'], [g.at('lib'), g.at('other'), g.at('library'), '/a,b'], false), ['/att', g.at('lib')])
  assert.equal(geminiDirs([], ['/1', '/2', '/3', '/4', '/5', '/6'], false).length, 5)
})

const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs'), log = (o) => fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(o) + '\\n'), out = (o) => console.log(JSON.stringify(o))
log({ args: process.argv.slice(2) })
process.on('SIGTERM', () => process.exit(0))
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  if (JSON.parse(l).type !== 'user') return
  out({ type: 'system', subtype: 'init', session_id: 's1' })
  out({ type: 'result', session_id: 's1', is_error: false, usage: {} })
})
`
test('Claude 세션: --add-dir로 넘기고, 목록이 바뀌면 다음 메시지에서 이어서 다시 띄운다', async () => {
  const g = rig()
  const log = g.at('log.jsonl')
  writeFileSync(g.at('claude'), FAKE_CLAUDE)
  chmodSync(g.at('claude'), 0o755)
  const undo = setBin({ claude: g.at('claude') })
  process.env.FAKE_LOG = log
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} } as any)
  cm.trustedFor = (cwd) => g.projects.trustedFor(cwd)
  const starts = (): string[][] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l).args) : [])
  const until = async (f: () => unknown) => {
    for (const t = Date.now(); !f(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() - t > 6000) throw new Error('시간 초과 ' + JSON.stringify(starts()))
  }
  const dirsOf = (a: string[]) => a.flatMap((v, i) => (v === '--add-dir' ? [a[i + 1]] : []))
  try {
    g.projects.trust(g.alpha, g.at('lib'))
    const c = cm.open({ agent: 'claude', role: 'orchestrator', profile: 'default', cwd: g.at('alpha') } as any)
    const say = async (n: number) => {
      cm.send(c.id, '안녕')
      await until(() => starts().length === n && cm.get(c.id)!.info.status !== 'running')
    }
    await say(1)
    assert.ok(dirsOf(starts()[0]).includes(g.at('lib')))
    await say(1)
    g.projects.trust(g.alpha, g.at('other'))
    g.projects.untrust(g.alpha, g.at('lib'))
    await say(2)
    const again = starts()[1]
    assert.ok(dirsOf(again).includes(g.at('other')) && !dirsOf(again).includes(g.at('lib')))
    assert.ok(again.includes('--resume'))
  } finally {
    cm.disposeAll()
    undo()
  }
})

// 마지막에 둔다: 서명 검사를 켜면 이 파일의 다른 시험에도 적용된다
test('저장 파일을 밖에서 고치면 신뢰한 폴더가 없는 것으로 본다', () => {
  const g = rig()
  const o = { dir: g.root, files: [g.file], box: { available: () => true, encrypt: (s: string) => Buffer.from(s), decrypt: (b: Buffer) => b.toString() } }
  sealInit(o)
  assert.ok(g.projects.trust(g.alpha, g.at('lib')).ok)
  assert.deepEqual(g.open().trustedFor(g.at('alpha')), [g.at('lib')])
  const d = JSON.parse(readFileSync(g.file, 'utf8'))
  d.projects.find((p: any) => p.id === g.alpha).trusted.push(g.at('other'))
  writeFileSync(g.file, JSON.stringify(d))
  sealInit(o)
  assert.ok(isUntrusted(g.file))
  assert.deepEqual(g.open().trustedFor(g.at('alpha')), [])
  assert.equal(g.open().trust(g.alpha, g.at('other')).ok, false)
})
