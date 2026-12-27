import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { openRoots } from '../../src/main/file-roots'
import { checkImage, clearImageRootsForTest, readImageDataUrl, setProjectImageRoots } from '../../src/main/gen-images'
import { Projects } from '../../src/main/projects'
import { ARTIFACT_JS } from '../../src/main/remote/artifact-client'
import { ArtifactStore } from '../../src/main/remote/artifacts'

// 기본 작업 공간(~/Documents/Maero) 밖에 있는 등록된 프로젝트의 결과물·이미지
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a3c80000000049454e44ae426082', 'hex')
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'proots-')))
const ROOT = join(base, 'Work')
const APP = join(base, '앱 모음')
const OTHER = join(base, 'other')
const put = (p: string, v: string | Buffer = 'x') => (mkdirSync(dirname(p), { recursive: true }), writeFileSync(p, v), p)
const home = put(join(ROOT, 'paper/a.md'))
const page = put(join(APP, 'ide/docs/site/index.html'), '<p>x</p>')
put(join(APP, 'ide/docs/shared.css'))
const shot = put(join(APP, 'shots/a.png'), PNG)
const top = put(join(APP, 'top.html'), '<p>top</p>')
const stray = put(join(OTHER, 'b.html'), '<p>b</p>')
const strayPng = put(join(OTHER, 'b.png'), PNG)
const blocked = [
  'github-release/signing/README.md', 'github-release/signing/qr.png', 'github-release/signing/deep/x.html', 'github-release/Signing2/devid.key',
  'ide/.git/x.html', 'ide/.claude/x.png', 'ide/.env.md', 'ide/credentials.md', 'ide/api-credentials.md', 'ide/server.pem', 'ide/my-password.png', 'ide/secrets/a.md', 'ide/a.ts'
].map((p) => put(join(APP, p), p.endsWith('.png') ? PNG : 'x'))
symlinkSync(stray, join(APP, 'ide/link.html'))
symlinkSync(strayPng, join(APP, 'ide/link.png'))
symlinkSync(join(APP, 'github-release/signing'), join(APP, 'ide/keys-link'))
symlinkSync(OTHER, join(APP, 'ide/docs/out'))

let n = 0
function rig() {
  const p = new Projects(() => ROOT, join(base, `projects-${++n}.json`))
  const s = new ArtifactStore({ root: ROOT, key: Buffer.alloc(32, 7), projects: () => p.list() })
  const add = (path: string): string => {
    const r = p.add(path)
    assert.ok(r.ok, r.ok ? '' : r.reason)
    return r.id
  }
  const get = (url: string) => s.serve('GET', url, new URLSearchParams(), 'https://mac').code
  return { p, s, add, get }
}

test('결과물: 등록된 프로젝트만 열리고, 추가·빼기가 바로 반영된다 (이미 준 주소와 카드 id도)', () => {
  const { p, s, add, get } = rig()
  const text = `\`${page}\` \`${shot}\` ${home} ${stray}`
  assert.deepEqual(s.cards(text).map((c) => c.name), ['a.md'])
  const id = add(APP)
  const cards = s.cards(text)
  assert.deepEqual(cards.map((c) => [c.name, c.project, c.folder]), [['index.html', '앱 모음', 'ide/docs/site'], ['a.png', '앱 모음', 'shots'], ['a.md', undefined, 'paper']])
  assert.ok(!JSON.stringify(cards).includes(base))
  for (const c of cards) {
    assert.equal(get(c.url), 200)
    assert.ok(!Buffer.from(c.url.split('/')[2].split('.')[2], 'base64url').toString().includes(base), '토큰에도 로컬 경로가 없다')
  }
  p.update(id, { name: '마에로' })
  assert.equal(s.open(cards[0].id)?.project, '마에로')
  assert.ok(p.remove(id).ok)
  assert.equal(get(cards[0].url), 403)
  assert.equal(get(cards[1].url), 403)
  assert.equal(s.open(cards[0].id), null)
  assert.equal(get(cards[2].url), 200, '기본 작업 공간은 그대로')
})

test('결과물: 숨김·비밀 파일·키 폴더·밖을 가리키는 링크는 프로젝트에서도 막는다', () => {
  const { s, add, get } = rig()
  add(APP)
  for (const f of [...blocked, join(APP, 'ide/link.html'), join(APP, 'ide/keys-link/README.md'), stray]) assert.equal(s.check(f), null, f)
  // 같은 HTML 토큰 범위로도 새지 않는다
  put(join(APP, 'github-release/web/index.html'), '<p>x</p>')
  const c = s.cards(`\`${join(APP, 'github-release/web/index.html')}\``)[0]
  const tok = c.url.split('/')[2]
  assert.equal(get(c.url), 200)
  for (const f of ['signing/README.md', 'signing/qr.png', 'signing/deep/x.html', '../ide/a.md', '%2e%2e/top.html']) assert.equal(get(`/av/${tok}/${f}`), 404, f)
})

test('결과물: HTML 토큰은 프로젝트 전체를 열지 않고, 다른 루트의 토큰으로 쓸 수 없다', () => {
  const { s, add, get } = rig()
  add(APP)
  const [c, t, h] = s.cards(`\`${page}\` \`${top}\` ${home}`)
  const tok = c.url.split('/')[2]
  assert.equal(get(`/av/${tok}/shared.css`), 200)
  assert.equal(get(`/av/${tok}/out/b.html`), 404)
  assert.equal(t.url.split('/')[2].split('.')[3], 'f', '루트에 바로 있는 HTML은 파일 하나만')
  const parts = tok.split('.')
  parts[1] = h.url.split('/')[2].split('.')[1]
  assert.equal(get(`/av/${parts.join('.')}/shared.css`), 403, '루트 표식도 서명에 들어 있다')
})

test('결과물: 프로젝트가 겹치면 좁은 쪽 이름으로 보이고, 하나를 빼도 다른 하나로 열린다', () => {
  const { p, s, add } = rig()
  add(APP)
  const inner = add(join(APP, 'ide'))
  const c = s.cards(`\`${page}\``)[0]
  assert.deepEqual([c.project, c.folder], ['ide', 'docs/site'])
  p.remove(inner)
  assert.deepEqual([s.open(c.id)?.project, s.open(c.id)?.folder], ['앱 모음', 'ide/docs/site'])
  // 기본 작업 공간 안의 프로젝트는 지금처럼 ~/Documents/Maero 기준
  add(join(ROOT, 'paper'))
  assert.equal(s.cards(home)[0].project, undefined)
})

test('허용 폴더: 숨김·홈·보호된 곳·링크로 바뀐 폴더는 목록에 있어도 열지 않는다', () => {
  const h = homedir()
  const bad = ['/', h, dirname(h), join(h, '.ssh'), join(h, 'Library/Messages'), join(APP, 'ide/.git'), `${base}/x/../other`, 'rel']
  assert.deepEqual(openRoots(bad.map((path) => ({ name: 'x', path }))), [])
  assert.equal(openRoots([{ name: 'a', path: APP }]).length, 1)
  const dir = join(base, 'swap')
  put(join(dir, 'a.html'))
  const list = [{ name: 's', path: dir }]
  const s = new ArtifactStore({ root: ROOT, projects: () => list })
  assert.ok(s.check(join(dir, 'a.html')))
  renameSync(dir, dir + '-old')
  symlinkSync(OTHER, dir)
  assert.equal(s.check(join(dir, 'b.html')), null)
})

test('기본 작업 공간이 없어도 프로젝트는 열린다', () => {
  const s = new ArtifactStore({ root: join(base, 'none'), projects: () => [{ name: 'a', path: APP }] })
  assert.ok(s.check(page))
})

test('생성 이미지: 등록된 프로젝트의 이미지만, 빼면 바로 막힌다', () => {
  clearImageRootsForTest()
  const { p, add } = rig()
  setProjectImageRoots(() => p.list())
  assert.equal(checkImage(shot), null)
  const id = add(APP)
  assert.equal(checkImage(shot), shot)
  assert.ok(readImageDataUrl(shot))
  for (const f of [...blocked.filter((x) => x.endsWith('.png')), join(APP, 'ide/link.png'), join(APP, 'ide/keys-link/qr.png'), strayPng]) assert.equal(checkImage(f), null, f)
  p.remove(id)
  assert.equal(checkImage(shot), null)
  setProjectImageRoots(() => [])
})

test('폰 카드의 폴더 글: 기본 작업 공간은 ~/Documents/Maero, 프로젝트는 이름부터', () => {
  const ctx: { window: { RideArtifacts?: { math: { folderText(c: object): string } } } } = { window: {} }
  vm.runInNewContext(ARTIFACT_JS, ctx)
  const f = ctx.window.RideArtifacts!.math.folderText
  assert.deepEqual([f({ folder: 'a/b' }), f({ folder: '' }), f({ folder: 'docs', project: '마에로' }), f({ folder: '', project: '마에로' })], ['~/Documents/Maero/a/b', '~/Documents/Maero', '마에로/docs', '마에로'])
})
