import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanUserAgent, historyUrl, popupUrlAllowed } from '../../src/main/browser-url'
import { BrowserLibraryStore, type Codec } from '../../src/main/browser-history'
import { checkUpload, downloadPath } from '../../src/main/browser-files'
import { SECRET_PATH } from '../../src/main/permission-policy'

const codec: Codec = { available: () => true, encrypt: (s) => Buffer.from(Buffer.from(s).map((b) => b ^ 0x5a)), decrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)).toString() }
const dir = () => realpathSync(mkdtempSync(join(tmpdir(), 'lib-')))
const files = (d: string) => ({ history: join(d, 'browser-history.json'), bookmarks: join(d, 'browser-bookmarks.json') })

test('방문 기록 주소: 사용자 정보·토큰류 쿼리·해시를 남기지 않는다', () => {
  assert.equal(historyUrl('https://kim:pw@a.com/x?q=hi&access_token=abc&sid=1&v=9f8e7d6c5b4a39281706fedc'), 'https://a.com/x?q=hi')
  assert.equal(historyUrl('https://a.com/cb#access_token=abc&x=1'), 'https://a.com/cb')
  assert.equal(historyUrl('https://a.com/docs#section-2'), 'https://a.com/docs#section-2')
  assert.equal(historyUrl('https://a.com/reset-password/9f8e7d6c5b4a39281706fedc'), null)
  for (const u of ['file:///etc/hosts', 'data:text/html,x', 'about:blank', 'javascript:1', '엉터리']) assert.equal(historyUrl(u), null, u)
})

test('팝업 주소와 브라우저 이름', () => {
  for (const u of ['', 'about:blank', 'https://a.com', 'http://127.0.0.1:1/']) assert.ok(popupUrlAllowed(u), u)
  for (const u of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/hosts', 'mailto:a@b.c', 'about:blankx', 'chrome://gpu']) assert.ok(!popupUrlAllowed(u), u)
  const ua = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) maero/45.8.2 Chrome/156.0.0.0 Electron/45.8.2 Safari/537.36'
  assert.equal(cleanUserAgent(ua, ['maero', 'Maero']), 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36')
})

test('기록: 저장은 암호화 + 0600, 다시 읽히고, 끄기·하나씩·전체 지우기·기간이 된다', () => {
  const d = dir()
  let now = Date.UTC(2026, 0, 1)
  const make = () => new BrowserLibraryStore(codec, () => {}, files(d), () => now)
  const s = make()
  s.visit('https://a.com/1?token=SECRET', '가')
  s.visit('https://b.com/2', '나')
  s.visit('https://b.com/2', '나')
  s.toggleBookmark('https://c.com/3', '다')
  s.flush()
  for (const f of Object.values(files(d))) {
    assert.equal(statSync(f).mode & 0o777, 0o600)
    assert.ok(!readFileSync(f, 'latin1').includes('.com'), '평문 주소가 보임')
  }
  const t = make()
  assert.deepEqual(t.get().visits.map((v) => [v.url, v.count]), [['https://b.com/2', 2], ['https://a.com/1', 1]])
  assert.ok(t.isBookmarked('https://c.com/3'))
  t.removeVisit(t.get().visits[1].id)
  assert.equal(t.get().visits.length, 1)
  t.configure({ on: false })
  t.visit('https://d.com/', '라')
  assert.equal(t.get().visits.length, 1, '꺼도 남김')
  t.configure({ on: true, days: 7 })
  t.configure({ days: 9999, on: '예' })
  assert.equal(t.get().days, 7, '모르는 기간을 받음')
  now += 8 * 86400_000
  assert.equal(make().get().visits.length, 0, '기간이 지나도 남음')
  t.visit('https://e.com/', '마')
  t.clearVisits()
  assert.equal(make().get().visits.length, 0)
  assert.equal(make().get().bookmarks.length, 1, '기록을 지웠는데 북마크도 사라짐')
})

test('기록: 암호화를 쓸 수 없으면 디스크에 남기지 않고, 풀지 못한 파일을 덮어쓰지 않는다', () => {
  const d = dir()
  const off = new BrowserLibraryStore({ ...codec, available: () => false }, () => {}, files(d))
  off.visit('https://a.com/', '가')
  off.toggleBookmark('https://a.com/', '가')
  off.flush()
  assert.deepEqual(readdirSync(d), [])
  assert.equal(off.get().saved, false)
  writeFileSync(files(d).bookmarks, 'BROKEN')
  const bad = new BrowserLibraryStore({ ...codec, decrypt: () => { throw new Error('잠김') } }, () => {}, files(d))
  bad.toggleBookmark('https://b.com/', '나')
  assert.equal(readFileSync(files(d).bookmarks, 'utf8'), 'BROKEN')
})

test('자동 완성: 북마크가 먼저, 자주 본 쪽이 다음', () => {
  const s = new BrowserLibraryStore({ ...codec, available: () => false })
  s.visit('https://news.com/a', '뉴스 하나')
  s.visit('https://news.com/b', '뉴스 둘')
  s.visit('https://news.com/b', '뉴스 둘')
  s.toggleBookmark('https://news.com/', '뉴스')
  assert.deepEqual(s.suggest('뉴스').map((x) => x.url), ['https://news.com/', 'https://news.com/b', 'https://news.com/a'])
  assert.deepEqual(s.suggest('news 하나').map((x) => x.url), ['https://news.com/a'])
  assert.deepEqual(s.suggest('  '), [])
})

test('기록·북마크 파일은 에이전트 도구의 보호 경로다', () => {
  for (const p of ['/Users/x/Library/Application Support/Maero/browser-history.json', '/Users/x/Library/Application Support/Maero/browser-bookmarks.json.tmp']) assert.ok(SECRET_PATH.test(p), p)
})

test('내려받기 이름: 폴더 밖으로 나가지 못하고, 있는 파일을 덮지 않는다', () => {
  const d = dir()
  for (const n of ['../../evil.sh', '/etc/passwd', '..', '.', '', '.zshrc', 'a\u0000b.txt', 'a/../../b', 'x'.repeat(400) + '.pdf']) {
    const p = downloadPath(n, d)
    assert.equal(join(p, '..'), d, n)
    assert.ok(!/^\./.test(p.slice(d.length + 1)), `숨김 이름: ${n}`)
    assert.ok(Buffer.byteLength(p.slice(d.length + 1)) <= 250, n.slice(0, 10))
  }
  writeFileSync(join(d, 'r.pdf'), '')
  const second = downloadPath('r.pdf', d)
  assert.ok(second !== join(d, 'r.pdf') && !existsSync(second))
  assert.notEqual(downloadPath('n.txt', d), downloadPath('n.txt', d, new Set([downloadPath('n.txt', d)])))
})

test('올리기: 실제 경로로 판정하고 보호 경로·비밀 파일·숨김 폴더는 거부한다', () => {
  const home = dir()
  for (const x of ['docs', '.cfg', 'Library']) mkdirSync(join(home, x))
  const put = (p: string) => (writeFileSync(join(home, p), 'x'), join(home, p))
  assert.equal(checkUpload(put('docs/a.pdf'), home).name, 'a.pdf')
  for (const p of ['.cfg/a.txt', 'Library/a.txt', 'docs/.env', 'docs/my.pem', 'docs/id_rsa', 'docs/credentials.json']) assert.throws(() => checkUpload(put(p), home), p)
  symlinkSync(join(home, '.cfg/a.txt'), join(home, 'docs/innocent.txt'))
  assert.throws(() => checkUpload(join(home, 'docs/innocent.txt'), home), '링크를 따라 숨김 파일이 나감')
  assert.throws(() => checkUpload('/etc/hosts', home))
  assert.throws(() => checkUpload(join(home, 'docs'), home), '폴더')
  assert.throws(() => checkUpload(join(home, 'docs/none'), home))
})
