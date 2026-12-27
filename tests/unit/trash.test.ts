// 휴지통 (trash.ts): trash_files가 옮길 수 있는 것과 없는 것
import { HOME } from './helpers/fake-user'
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Trash, checkTrash } from '../../src/main/trash'

let seq = 0
function rig() {
  const root = join(HOME, `t${++seq}`)
  const at = (...p: string[]) => join(root, ...p)
  const put = (p: string) => (mkdirSync(dirname(at(p)), { recursive: true }), writeFileSync(at(p), 'x'))
  for (const f of ['proj/src/a.ts', 'proj/old.txt', 'proj/dist/x.js', 'proj/.git/HEAD', 'proj/node_modules/.bin/tsc', 'lib/a.txt', 'lib2/a.txt']) put(f)
  return { root, at, put }
}

test('checkTrash: 위험하거나 대상을 확정할 수 없으면 받지 않는다', () => {
  const g = rig()
  const P = g.at('proj')
  const s = { cwd: P, trusted: [g.at('lib')] }
  for (const p of [P + '/old.txt', P + '/dist', P + '/dist/', g.at('lib/a.txt'), P + '/node_modules']) assert.ok(checkTrash(p, s).ok, p)
  g.put('proj/sub/.git/HEAD')
  g.put('proj/keys/server.pem')
  g.put('proj/.env')
  symlinkSync(g.at('lib2'), P + '/link')
  mkdirSync(P + '/nested')
  const no: [string, RegExp][] = [
    [P, /자체/], [P + '/', /자체/], [g.at('lib'), /자체/], [g.root, /밖/], ['/', /./], [HOME, /./], [P + '/.git', /git/], [P + '/.git/HEAD', /git/], [P + '/sub', /git 저장소/], [P + '/keys', /키/], [P + '/.env', /키/],
    [P + '/link', /링크/], [P + '/link/a.txt', /링크/], [g.at('lib2/a.txt'), /밖/], [P + '/../lib2/a.txt', /\.\./], ['old.txt', /절대/], [P + '/dist/*', /없는/], [P + '/$X', /없는/], [P + '/old.txt\0', /절대/]
  ]
  for (const [p, why] of no) {
    const c = checkTrash(p, s)
    assert.ok(!c.ok, p)
    assert.match(c.why, why, p)
  }
  assert.ok(!checkTrash(P + '/nested', { cwd: P, trusted: [P + '/nested/deep', P + '/nested'] }).ok, '신뢰한 폴더 자체')
  assert.ok(!checkTrash(join(HOME, 'x.txt'), { cwd: HOME, trusted: [] }).ok)
})

test('Trash: 하나라도 걸리면 아무것도 옮기지 않고, 옮긴 것만 기록하며, 실패해도 지우지 않는다', async () => {
  const g = rig()
  const P = g.at('proj')
  const bin = mkdtempSync(join(HOME, 'bin-'))
  const done: string[] = []
  let k = 0
  let move = async (p: string) => renameSync(p, join(bin, String(++k)))
  const t = new Trash({ move: (p) => move(p), scope: (id) => (id === 'c' ? { cwd: P, trusted: [] } : null), done: (_c, p) => void done.push(p) })
  const me = { id: 'c', title: '대화' }
  await assert.rejects(t.run(me, { paths: [P + '/old.txt', P + '/.git'] }), /아무것도 옮기지 않았습니다/)
  assert.ok(existsSync(P + '/old.txt'))
  assert.deepEqual(await t.run(me, { paths: [P + '/old.txt', P + '/dist', P + '/dist/x.js', P + '/none'] }), { moved: [P + '/old.txt', P + '/dist'], missing: [P + '/none'], failed: [] })
  assert.deepEqual(done, [P + '/old.txt', P + '/dist'])
  assert.equal(readFileSync(join(bin, '1'), 'utf8'), 'x', '내용은 그대로 남는다')
  move = async () => Promise.reject(new Error('휴지통 없음'))
  assert.deepEqual((await t.run(me, { paths: [P + '/src/a.ts'] })).failed, [{ path: P + '/src/a.ts', why: '휴지통 없음' }])
  move = async () => {}
  assert.match((await t.run(me, { paths: [P + '/src/a.ts'] })).failed[0].why, /그대로/)
  assert.ok(existsSync(P + '/src/a.ts'))
  for (const paths of [undefined, [], 'x', Array.from({ length: 201 }, (_, i) => `${P}/${i}`)]) await assert.rejects(t.run(me, { paths }))
  await assert.rejects(t.run({ id: 'zz', title: '' }, { paths: [P + '/src/a.ts'] }), /폴더를 알 수 없습니다/)
})
