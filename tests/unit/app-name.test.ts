import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { APP_NAME, APP_NAME_EN } from '../../src/shared/app-name'
import { BUNDLE_ID, DATA_DIR_PARTS, KEYCHAIN_SERVICE, REMOTE_PORT_DEFAULT, SECRETS_SERVICE } from '../../src/shared/identity'
import { DEFAULT_REMOTE_CONFIG } from '../../src/shared/remote-config'
import { DEFAULT_CWD, HOME_DATA_DIR } from '../../src/main/paths'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { caPageHtml } from '../../src/main/remote/ca-page'

const body = (p: string) => String(ASSETS[p].body)
const src = (p: string) => readFileSync(p, 'utf8')

test('폰: 제목·매니페스트·알림이 새 이름이고, 치환 표시가 남지 않는다', () => {
  assert.equal(APP_NAME, '마에로')
  assert.equal(APP_NAME_EN, 'Maero')
  const html = body('/index.html')
  for (const s of [`<title>${APP_NAME}</title>`, `<h1>${APP_NAME}</h1>`, `apple-mobile-web-app-title" content="${APP_NAME}"`]) assert.ok(html.includes(s), s)
  const m = JSON.parse(body('/manifest.webmanifest'))
  assert.equal(m.name, APP_NAME)
  assert.equal(m.short_name, APP_NAME)
  assert.match(m.description, /마에로/)
  assert.match(body('/sw.js'), /showNotification\('마에로'/)
  assert.match(body('/sw.js'), /tag: 'maero-approval'/)
  assert.match(body('/app.js'), /document\.title = .*'마에로'/)
  for (const [p, a] of Object.entries(ASSETS)) {
    if (typeof a.body !== 'string') continue
    assert.ok(!a.body.includes('__APP_NAME__'), p)
  }
})

test('맥: 창 제목은 상수를 쓴다', () => {
  assert.match(src('src/renderer/index.html'), /<title>%APP_NAME%<\/title>/)
  assert.match(src('src/main/index.ts'), /title: APP_NAME,/)
})

test('인증서 안내: 화면 이름과 CA 이름', () => {
  const h = caPageHtml({ fingerprint: 'AA:BB', hostLabel: 'mac' })
  assert.match(h, /<h1>마에로 인증서 설치/)
  assert.match(h, /<b>Maero Local CA<\/b>/)
})

test('개인판과 겹치지 않는다: 저장된 데이터와 묶이는 이름은 identity.ts 한곳에서 나온다', () => {
  assert.deepEqual([...DATA_DIR_PARTS], ['Library', 'Application Support', 'Maero'])
  assert.equal(HOME_DATA_DIR, join(homedir(), ...DATA_DIR_PARTS))
  assert.equal(DEFAULT_CWD, join(homedir(), 'Documents', 'Maero'))
  assert.notEqual(REMOTE_PORT_DEFAULT, 4777)
  assert.equal(DEFAULT_REMOTE_CONFIG.port, REMOTE_PORT_DEFAULT)
  assert.ok(KEYCHAIN_SERVICE.startsWith(BUNDLE_ID + '.') && SECRETS_SERVICE.startsWith(BUNDLE_ID + '.') && KEYCHAIN_SERVICE !== SECRETS_SERVICE)
  // 번들 ID는 identity.ts 밖에 글자로 적지 않는다 (바꿀 때 한 곳만 고치게)
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []))
  assert.deepEqual(files('src').filter((f) => src(f).includes(BUNDLE_ID)), ['src/shared/identity.ts'])
})
