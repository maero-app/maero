// 에이전트의 프로젝트 등록(request_add_project): 카드 없이 등록하되, 등록할 수 없는 곳은 이유와 함께 거부한다
import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { addProject, checkAddable } from '../../src/main/add-project'
import { toolGroup } from '../../src/main/bridge-tokens'
import { ChatManager, ORCHESTRATOR_PROMPT, WORKER_PROMPT } from '../../src/main/chat'
import { Orchestrator } from '../../src/main/orchestrator'
import { Projects } from '../../src/main/projects'
import { forwardArgs } from '../../src/main/remote/service'

const tick = () => new Promise((r) => setTimeout(r, 5))

function rig() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'addp-')))
  const base = join(root, 'Work')
  const target = join(root, 'maero')
  for (const d of [base, target, join(root, 'other')]) mkdirSync(d)
  const projects = new Projects(() => base, join(root, 'projects.json'))
  let changed = 0
  projects.onChange = () => void changed++
  return { root, base, target, projects, add: (p: unknown) => addProject(projects, p), changed: () => changed }
}

test('등록: 링크는 실제 경로로 등록하고 목록 알림이 간다', () => {
  const r = rig()
  symlinkSync(r.target, join(r.root, 'link'))
  const out = r.add(join(r.root, 'link'))
  assert.deepEqual([out.status, out.name], ['added', 'maero'])
  assert.deepEqual(r.projects.list().map((p) => [p.name, p.path]), [['maero', r.target]])
  assert.equal(r.changed(), 1)
  assert.deepEqual(forwardArgs('projects:changed', []), [], '폰에도 바로 알린다')
})

test('등록할 수 없는 곳은 이유와 함께 거부한다', () => {
  const r = rig()
  mkdirSync(join(r.root, '.hidden', 'in'), { recursive: true })
  mkdirSync(join(r.root, 'signing'))
  symlinkSync(join(r.root, '.hidden'), join(r.root, 'plain'))
  symlinkSync(homedir(), join(r.root, 'home'))
  const cases: [unknown, RegExp][] = [
    [join(r.root, '없음'), /찾을 수 없습니다/], [r.base, /일반/], [r.root, /넓은 폴더/], ['/', /./], ['~', /./], ['~/', /./], [homedir(), /./], [join(r.root, 'home'), /./],
    [join(homedir(), '..'), /./], [TMP_HOME, /./], ['~/.ssh', /./], [join(homedir(), 'Library'), /./],
    [join(r.root, '.hidden'), /숨김/], [join(r.root, '.hidden', 'in'), /숨김/], [join(r.root, 'plain'), /숨김/], [join(r.root, 'signing'), /비밀값/],
    ['maero', /절대 경로/], ['', /절대 경로/], [null, /절대 경로/], [{}, /절대 경로/], [`${r.target}\0`, /./]
  ]
  for (const [p, why] of cases) {
    const out = r.add(p)
    assert.equal(out.status, 'refused', String(p))
    assert.match(out.message, why, String(p))
  }
  assert.equal(r.add(r.target).status, 'added')
  assert.match(r.add(r.target).message, /이미 있는 프로젝트/)
  assert.equal(r.projects.list().length, 1)
  assert.deepEqual(checkAddable({ check: (p) => ({ ok: false, reason: String(p) }) }, '~/a b'), { ok: false, reason: join(homedir(), 'a b') }, '~/를 푼다')
})

test('누가 부르나: 지휘자와 일반 채팅만. 작업자는 도구가 없고 소켓으로 직접 불러도 거부된다', async () => {
  assert.match(ORCHESTRATOR_PROMPT, /request_add_project\(path/)
  assert.ok(!WORKER_PROMPT.includes('request_add_project'))
  const r = rig()
  const cm = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
  const orch = new Orchestrator(cm, 'bridge.js', () => {})
  const env = new Map<string, Record<string, string>>()
  const launch = cm.bridgeLaunch!
  cm.bridgeLaunch = (id, tools) => {
    const l = launch(id, tools)
    env.set(id, l.env)
    return l
  }
  const call = (id: string, params: object) =>
    new Promise<any>((resolve, reject) => {
      const s = connect(orch.socketPath)
      s.on('error', reject)
      s.write(JSON.stringify({ id: 1, token: readFileSync(env.get(id)!.IDE_BRIDGE_TOKEN_FILE, 'utf8'), method: 'request_add_project', params }) + '\n')
      createInterface({ input: s }).once('line', (l) => (s.end(), resolve(JSON.parse(l))))
    })
  const open = (role: 'orchestrator' | 'chat' | 'worker', agent: string, parent?: string) => cm.open({ agent, profile: 'default', cwd: r.base, injectRules: false, role, title: 'T' } as any, parent).id
  orch.start()
  try {
    while (!existsSync(orch.socketPath)) await tick()
    const boss = open('orchestrator', 'claude')
    const plain = open('chat', 'codex')
    const workers = [open('worker', 'claude', boss), open('worker', 'codex', boss), open('chat', 'claude', boss)]
    assert.match((await call(boss, { path: r.target })).error, /쓸 수 없습니다/, '연결되지 않았으면 등록하지 않는다')
    orch.addProject = r.add
    for (const w of workers) {
      assert.ok(!env.get(w)!.IDE_BRIDGE_TOOLS.split(',').includes('project'))
      assert.match((await call(w, { path: r.target, parent: boss })).error, /쓸 수 없는 도구/)
      await assert.rejects((orch as any).handle('request_add_project', { parent: w, path: r.target }), /작업자는/)
    }
    assert.equal(r.projects.list().length, 0)
    assert.equal((await call(plain, { path: r.target })).result.status, 'added')
    assert.equal((await call(boss, { path: join(r.root, 'other') })).result.status, 'added')
    // 브리지를 붙이지 않는 에이전트에는 도구 자체가 없다
    assert.ok(!env.has(open('chat', 'gemini')))
  } finally {
    cm.disposeAll()
    orch.stop()
  }
  assert.equal(toolGroup('request_add_project'), 'project')
})

test('도구 목록: project 묶음을 켠 세션에만 보인다', () => {
  const out = join(mkdtempSync(join(TMP_HOME, 'bridge-')), 'bridge.mjs')
  const b = spawnSync(process.execPath, ['--input-type=module', '-e', `import { rolldown } from 'rolldown'; const b = await rolldown({ input: 'src/mcp/bridge-server.ts', platform: 'node', resolve: { alias: { '@shared': process.cwd() + '/src/shared' } } }); await b.write({ file: ${JSON.stringify(out)}, format: 'esm' })`], { encoding: 'utf8' })
  assert.equal(b.status, 0, b.stderr)
  const names = (tools: string): string[] => {
    const p = spawnSync(process.execPath, [out], { input: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n', encoding: 'utf8', env: { ...process.env, IDE_BRIDGE_TOOLS: tools, IDE_BRIDGE_TOKEN_FILE: '' } })
    return JSON.parse(p.stdout).result.tools.map((t: { name: string }) => t.name)
  }
  assert.deepEqual(names('project'), ['request_add_project'])
  assert.ok(!names('orchestrator,ide,approval').includes('request_add_project'))
})
