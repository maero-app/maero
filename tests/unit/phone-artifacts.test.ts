import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import vm from 'node:vm'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { WebSocket } from 'ws'
import { AUTO_SIDE, ArtifactStore, artifactPathsInText, cspFor, isSecretName, sipsShrink, thumbStep } from '../../src/main/remote/artifacts'
import { ARTIFACT_JS } from '../../src/main/remote/artifact-client'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { ICONS } from '../../src/main/remote/icons'
import { RemoteServer, parseRange } from '../../src/main/remote/server'
import { makeCall } from '../../src/main/remote/service'
import type { RemoteBackend } from '../../src/main/remote/service'
import { freePort, openServer } from './helpers/port'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a3c80000000049454e44ae426082', 'hex')

// 가짜 ~/Documents/Maero: 프로젝트 폴더, 숨김·비밀 파일, 밖을 가리키는 심볼릭 링크
const base = mkdtempSync(join(tmpdir(), 'artifacts-'))
const ROOT = join(base, 'Work')
const OUT = join(base, 'outside')
for (const d of ['proj/sub', 'proj/shared', '.git', 'proj/.claude', 'proj/empty']) mkdirSync(join(ROOT, d), { recursive: true })
mkdirSync(OUT, { recursive: true })
writeFileSync(join(ROOT, 'proj/sub/index.html'), '<!doctype html><link rel="stylesheet" href="style.css"><img src="../shared/a.png">')
writeFileSync(join(ROOT, 'proj/sub/style.css'), 'body{color:red}')
writeFileSync(join(ROOT, 'proj/sub/app.ts'), 'export {}')
writeFileSync(join(ROOT, 'proj/shared/a.png'), PNG)
writeFileSync(join(ROOT, 'proj/shared/fake.png'), 'not a png')
writeFileSync(join(ROOT, 'proj/shared/icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
writeFileSync(join(ROOT, 'proj/notes.md'), '# 노트')
writeFileSync(join(ROOT, 'proj/report.pdf'), '%PDF-1.4\n%%EOF\n')
writeFileSync(join(ROOT, 'proj/my page.html'), '<p>space</p>')
writeFileSync(join(ROOT, 'proj/credentials.md'), 'names')
writeFileSync(join(ROOT, 'proj/db-credentials.md'), 'x')
writeFileSync(join(ROOT, 'proj/server.pem'), 'x')
writeFileSync(join(ROOT, 'proj/.env.md'), 'x')
writeFileSync(join(ROOT, 'proj/.claude/x.html'), 'x')
writeFileSync(join(ROOT, '.git/x.html'), 'x')
writeFileSync(join(ROOT, 'top.html'), '<p>top</p>')
writeFileSync(join(OUT, 'evil.html'), 'evil')
writeFileSync(join(OUT, 'evil.png'), PNG)
symlinkSync(join(OUT, 'evil.html'), join(ROOT, 'proj/link.html'))
symlinkSync(OUT, join(ROOT, 'proj/sub/outdir'))
symlinkSync(join(ROOT, '.git/x.html'), join(ROOT, 'proj/tohidden.html'))
symlinkSync(join(ROOT, 'proj/notes.md'), join(ROOT, 'proj/sub/alias.md'))

let clock = 1_000_000
const store = () => new ArtifactStore({ root: ROOT, key: Buffer.alloc(32, 7), now: () => clock })
const ORIGIN = 'https://mac.example.ts.net'
const q = new URLSearchParams()
const serve = (s: ArtifactStore, path: string, search = q) => s.serve('GET', path, search, ORIGIN)

test('결과물: 경로 추출 (절대·~·file://·백틱 공백·마크다운 링크, https는 제외)', () => {
  const home = '/Users/me'
  const t = [
    '시안: /Users/me/Documents/Maero/a/index.html 를 보세요.',
    '캡처는 ~/Documents/Maero/a/shot.png, PDF는 [보고서](/Users/me/Documents/Maero/a/r.pdf)',
    'file:///Users/me/Documents/Maero/a/my%20doc.md 와 `~/Documents/Maero/a/공백 있는 파일.html`',
    '외부 https://example.com/x/index.html 는 무시, 줄 번호 /Users/me/Documents/Maero/a/b.md:12 도 경로만',
    '**/Users/me/Documents/Maero/a/bold.svg** 그리고 /Users/me/Documents/Maero/a/index.html 중복',
    '/Users/me/Documents/Maero/a/x.html에서 확인'
  ].join('\n')
  assert.deepEqual(artifactPathsInText(t, home), [
    '/Users/me/Documents/Maero/a/index.html',
    '/Users/me/Documents/Maero/a/shot.png',
    '/Users/me/Documents/Maero/a/r.pdf',
    '/Users/me/Documents/Maero/a/my doc.md',
    '/Users/me/Documents/Maero/a/공백 있는 파일.html',
    '/Users/me/Documents/Maero/a/b.md',
    '/Users/me/Documents/Maero/a/bold.svg',
    '/Users/me/Documents/Maero/a/x.html'
  ])
  assert.deepEqual(artifactPathsInText('그냥 글, a.html 상대 경로, /x/y.txt', home), [])
  assert.deepEqual(artifactPathsInText(42 as unknown as string), [])
})

test('결과물: 허용 검사 (루트 안·숨김·비밀·심볼릭 링크·확장자)', () => {
  const s = store()
  assert.ok(s.check(join(ROOT, 'proj/sub/index.html')))
  assert.ok(s.check(join(ROOT, 'proj/notes.md')))
  assert.ok(s.check(join(ROOT, 'proj/sub/../notes.md')))
  for (const p of [
    join(ROOT, '.git/x.html'),
    join(ROOT, 'proj/.claude/x.html'),
    join(ROOT, 'proj/.env.md'),
    join(ROOT, 'proj/credentials.md'),
    join(ROOT, 'proj/db-credentials.md'),
    join(ROOT, 'proj/server.pem'),
    join(ROOT, 'proj/link.html'), // 밖을 가리키는 링크
    join(ROOT, 'proj/tohidden.html'), // 숨김 폴더를 가리키는 링크
    join(ROOT, 'proj/sub/outdir/evil.html'), // 밖을 가리키는 폴더 링크
    join(ROOT, '../outside/evil.html'),
    join(OUT, 'evil.html'),
    join(ROOT, 'proj/sub/app.ts'), // 카드 확장자 아님
    join(ROOT, 'proj/none.html'),
    join(ROOT, 'proj/empty'),
    'relative/x.html',
    join(ROOT, 'proj/notes.md\0x')
  ]) assert.equal(s.check(p), null, p)
  assert.ok(isSecretName('credentials.md') && isSecretName('id_ed25519') && isSecretName('my-password.txt') && isSecretName('a.p12'))
  assert.ok(!isSecretName('design-tokens.css') && !isSecretName('index.html') && !isSecretName('secretary-notes.md'))
})

test('결과물: 카드는 존재·허용 파일만, 로컬 경로 없이 이름·상대 폴더·토큰 URL', () => {
  const s = store()
  const text = `결과: ${ROOT}/proj/sub/index.html, ${ROOT}/proj/shared/a.png, ${ROOT}/proj/report.pdf, ${ROOT}/proj/notes.md, ${ROOT}/proj/missing.html, ${ROOT}/.git/x.html, ${ROOT}/proj/link.html, \`${ROOT}/proj/my page.html\``
  const cards = s.cards(text)
  assert.deepEqual(cards.map((c) => [c.kind, c.name, c.folder]), [
    ['html', 'index.html', 'proj/sub'],
    ['image', 'a.png', 'proj/shared'],
    ['pdf', 'report.pdf', 'proj'],
    ['md', 'notes.md', 'proj'],
    ['html', 'my page.html', 'proj']
  ])
  assert.ok(!JSON.stringify(cards).includes(base), '로컬 경로가 나가면 안 된다')
  for (const c of cards) {
    assert.match(c.url, /^\/av\/[A-Za-z0-9_.-]+\/[^?]+$/)
    assert.equal(c.dl, c.url + '?dl=1')
  }
  // HTML은 부모 폴더 범위 토큰이라 상대 자원(../shared)까지 같은 토큰 아래에 있다
  assert.match(cards[0].url, /\/sub\/index\.html$/)
  assert.match(cards[4].url, /\/my%20page\.html$/)
  // open: 같은 id로 새 토큰을 받는다. 모르는 id·형식은 null
  const o = s.open(cards[0].id)
  assert.equal(o?.name, 'index.html')
  assert.equal(s.open('0'.repeat(24)), null)
  assert.equal(s.open('../x'), null)
  assert.deepEqual(s.cards(123), [])
})

test('결과물: HTML 토큰 범위는 HTML 폴더의 부모(루트 바로 아래 폴더까지), 루트에 바로 있으면 파일 하나', () => {
  assert.deepEqual(ArtifactStore.htmlScope('proj/sub/index.html'), { rel: 'proj', file: false })
  assert.deepEqual(ArtifactStore.htmlScope('proj/index.html'), { rel: 'proj', file: false })
  assert.deepEqual(ArtifactStore.htmlScope('a/b/c/index.html'), { rel: 'a/b', file: false })
  assert.deepEqual(ArtifactStore.htmlScope('top.html'), { rel: 'top.html', file: true })
})

test('결과물 제공: HTML은 CSP sandbox allow-scripts(같은 출처 없음)·자기 토큰 경로만, 상대 자원도 같은 토큰으로', () => {
  const s = store()
  const [c] = s.cards(`${ROOT}/proj/sub/index.html`)
  const r = serve(s, c.url)
  assert.equal(r.code, 200)
  assert.equal(r.type, 'text/html; charset=utf-8')
  const csp = r.headers['Content-Security-Policy']
  const tokBase = `${ORIGIN}${c.url.replace(/sub\/index\.html$/, '')}`
  assert.match(csp, /^sandbox allow-scripts;/)
  assert.ok(!/allow-same-origin|allow-top-navigation|allow-popups|allow-forms/.test(csp))
  assert.ok(csp.includes(`connect-src ${tokBase};`), csp)
  assert.ok(csp.includes(`img-src ${tokBase} data: blob:`))
  assert.ok(csp.includes(`frame-ancestors ${ORIGIN}`))
  assert.ok(!csp.includes("'self'") && !csp.includes('*'), '앱 출처 전체(API)를 열면 안 된다')
  assert.equal(r.headers['X-Content-Type-Options'], 'nosniff')
  assert.equal(r.headers['Referrer-Policy'], 'no-referrer')
  // 같은 토큰으로 상대 자원: style.css, ../shared/a.png
  const tok = c.url.split('/')[2]
  assert.equal(serve(s, `/av/${tok}/sub/style.css`).code, 200)
  const img = serve(s, `/av/${tok}/shared/a.png`)
  assert.equal(img.code, 200)
  assert.equal(img.type, 'image/png')
  assert.equal(img.headers['Access-Control-Allow-Origin'], '*')
  assert.match(img.headers['Content-Security-Policy'], /^sandbox;/)
  // 다운로드
  assert.match(serve(s, c.url, new URLSearchParams('dl=1')).headers['Content-Disposition'], /^attachment; filename\*=UTF-8''index\.html$/)
})

test('결과물 제공: 경로 탈출·숨김·비밀·링크·형식 위장은 404', () => {
  const s = store()
  const [c] = s.cards(`${ROOT}/proj/sub/index.html`)
  const tok = c.url.split('/')[2]
  for (const p of [
    `/av/${tok}/../top.html`,
    `/av/${tok}/sub/%2e%2e/%2e%2e/top.html`,
    `/av/${tok}/sub/..%2f..%2ftop.html`,
    `/av/${tok}/.claude/x.html`,
    `/av/${tok}/sub/outdir/evil.html`,
    `/av/${tok}/sub/outdir/evil.png`,
    `/av/${tok}/link.html`,
    `/av/${tok}/tohidden.html`,
    `/av/${tok}/credentials.md`,
    `/av/${tok}/server.pem`,
    `/av/${tok}/sub/app.ts`,
    `/av/${tok}/shared/fake.png`,
    `/av/${tok}/sub//style.css`,
    `/av/${tok}/`,
    `/av/${tok}/%E0%A4%A`
  ]) assert.equal(serve(s, p).code, 404, p)
  // 범위(proj) 안 링크가 범위 안을 가리키는 것은 실경로로 준다
  assert.equal(serve(s, `/av/${tok}/notes.md`).code, 200)
  assert.equal(serve(s, `/av/${tok}/sub/alias.md`).code, 200)
})

test('결과물 제공: 파일 토큰은 그 파일 하나만, PDF는 sandbox 없이 하위 자원 차단, SVG는 sandbox', () => {
  const s = store()
  const cards = s.cards(`${ROOT}/proj/report.pdf ${ROOT}/proj/shared/icon.svg ${ROOT}/proj/notes.md`)
  const [pdf, svg, md] = cards
  const p = serve(s, pdf.url)
  assert.equal(p.code, 200)
  assert.equal(p.type, 'application/pdf')
  assert.equal(p.headers['Content-Security-Policy'], `default-src 'none'; object-src 'self'; frame-ancestors ${ORIGIN}`)
  assert.equal(p.headers['Cross-Origin-Resource-Policy'], 'same-origin')
  const v = serve(s, svg.url)
  assert.equal(v.type, 'image/svg+xml')
  assert.match(v.headers['Content-Security-Policy'], /^sandbox; default-src 'none';/)
  assert.ok(!v.headers['Content-Security-Policy'].includes('script-src'))
  assert.equal(serve(s, md.url).type, 'text/plain; charset=utf-8')
  // 파일 토큰으로 옆 파일 읽기 불가
  const tok = pdf.url.split('/')[2]
  assert.equal(serve(s, `/av/${tok}/notes.md`).code, 404)
  assert.equal(serve(s, `/av/${tok}/report.pdf/x`).code, 404)
  assert.match(cspFor('.html', 'B/', 'O'), /sandbox allow-scripts/)
})

test('결과물 토큰: 서명 위조·다른 키·만료는 거부', () => {
  const s = store()
  const [c] = s.cards(`${ROOT}/proj/notes.md`)
  const tok = c.url.split('/')[2]
  const [exp, rel, kind, sig] = tok.split('.')
  // 범위를 루트 전체 폴더로 바꿔 치기
  const forged = `${exp}.${Buffer.from('proj').toString('base64url')}.d.${sig}`
  assert.equal(serve(s, `/av/${forged}/notes.md`).code, 403)
  assert.equal(serve(s, `/av/${exp}.${rel}.${kind}.${'A'.repeat(22)}/notes.md`).code, 403)
  assert.equal(serve(s, `/av/garbage/notes.md`).code, 403)
  // 다른 키(다시 시작한 IDE)
  const other = new ArtifactStore({ root: ROOT, key: Buffer.alloc(32, 9), now: () => clock })
  assert.equal(serve(other, c.url).code, 403)
  // 만료 (15분)
  assert.equal(serve(s, c.url).code, 200)
  clock += 15 * 60_000 + 1
  const r = serve(s, c.url)
  assert.equal(r.code, 410)
  assert.equal(r.body, 'expired')
  // open으로 새 토큰을 받으면 다시 열린다
  assert.equal(serve(s, s.open(c.id)!.url).code, 200)
  assert.equal(s.serve('POST', c.url, q, ORIGIN).code, 405)
})

// ── 서버 통합: 토큰 발급은 로그인된 RPC로만, /av/는 쿠키 없이 토큰으로, 앱 CSP는 같은 출처 iframe만 허용 ──
const TOKEN = 'cd'.repeat(32)
const backend: RemoteBackend = { chatList: () => [], chatHistory: () => [], chatSend: () => {}, chatEnqueue: () => {}, chatStop: () => {}, chatClose: () => {}, chatQueue: () => [], permPending: () => [], permRespond: () => {} }

function get(port: number, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path, headers, method }, (res) => {
      let b = ''
      res.on('data', (c) => (b += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: b }))
    })
    r.on('error', reject)
    r.end()
  })
}
function wsCall(port: number, headers: Record<string, string>, m: string, a: unknown[]): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers })
    ws.on('error', reject)
    ws.on('unexpected-response', (_q, res) => {
      ws.terminate()
      resolve({ status: res.statusCode })
    })
    ws.on('open', () => ws.send(JSON.stringify({ id: 1, m, a })))
    ws.on('message', (d) => {
      ws.close()
      resolve(JSON.parse(d.toString()))
    })
  })
}

test('결과물 서버: 비로그인은 토큰을 못 받고, /av/는 서명 토큰으로만, 앱 CSP frame-src self', async () => {
  const s = new ArtifactStore({ root: ROOT })
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call: makeCall(backend, undefined, s), listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true, artifacts: s })
  await openServer(srv)
  try {
    // 비로그인: WebSocket 거부 → 토큰 URL을 받을 길이 없다
    assert.deepEqual(await wsCall(port, { Origin: `http://127.0.0.1:${port}` }, 'artifact.cards', [`${ROOT}/proj/notes.md`]), { status: 401 })
    assert.deepEqual(await wsCall(port, {}, 'artifact.cards', [`${ROOT}/proj/notes.md`]), { status: 403 })
    // 로그인: 카드와 URL
    const r = (await wsCall(port, { Authorization: `Bearer ${TOKEN}` }, 'artifact.cards', [`보세요 ${ROOT}/proj/sub/index.html`])) as { r: { url: string; id: string }[] }
    assert.equal(r.r.length, 1)
    const url = r.r[0].url
    // 쿠키 없이도 토큰이면 200 (sandbox 페이지는 쿠키를 못 보낸다), 앱 공통 헤더(frame-ancestors 'none', X-Frame-Options DENY)는 쓰지 않는다
    const ok = await get(port, url)
    assert.equal(ok.status, 200)
    assert.match(String(ok.headers['content-security-policy']), /^sandbox allow-scripts;/)
    assert.ok(String(ok.headers['content-security-policy']).includes(`connect-src http://127.0.0.1:${port}/av/`))
    assert.equal(ok.headers['x-frame-options'], 'SAMEORIGIN')
    assert.equal(ok.headers['set-cookie'], undefined)
    assert.equal((await get(port, url.replace(/\.[A-Za-z0-9_-]{22}\//, '.' + 'B'.repeat(22) + '/'))).status, 403)
    // 토큰이 있어도 다른 API는 여전히 로그인 필요
    assert.equal((await get(port, '/api/status')).status, 401)
    // open: 모르는 id는 오류
    const bad = (await wsCall(port, { Authorization: `Bearer ${TOKEN}` }, 'artifact.open', ['f'.repeat(24)])) as { err?: string }
    assert.equal(bad.err, 'not found')
    // 앱 껍데기 CSP: 같은 출처 iframe만 (결과물 뷰어), 자기 자신은 프레임 안에 못 들어간다
    const shell = await get(port, '/', { Authorization: `Bearer ${TOKEN}` })
    assert.match(String(shell.headers['content-security-policy']), /frame-src 'self';/)
    assert.match(String(shell.headers['content-security-policy']), /frame-ancestors 'none'/)
  } finally {
    await srv.stop()
  }
})

// ── 큰 그림: 스트리밍·Range·축소본 (DERP 릴레이 한 줄 회선에서 WebSocket이 막히지 않게) ──
test('결과물 그림 축소: 폴더 범위 <img>는 자동 축소, ?w=는 단계로, 내려받기·파일 범위 원본은 그대로', async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'avimg-'))
  const calls: number[] = []
  const shrink = async (_src: string, out: string, side: number) => {
    calls.push(side)
    writeFileSync(out + '.jpg', Buffer.from('ffd8ffe000104a464946', 'hex'))
    return { file: out + '.jpg', type: 'image/jpeg' }
  }
  const s = new ArtifactStore({ root: ROOT, key: Buffer.alloc(32, 7), now: () => clock, cacheDir, shrink })
  const [c] = s.cards(`${ROOT}/proj/sub/index.html`)
  const tok = c.url.split('/')[2]
  const u = `/av/${tok}/shared/a.png`
  // 성공 응답은 본문 대신 파일 경로(스트리밍)
  const plain = s.serve('GET', u, q, ORIGIN)
  assert.equal(plain.body, '')
  assert.equal(plain.size, PNG.length)
  assert.equal(plain.resize, undefined)
  // 페이지 <img>: 자동 축소본 (같은 그림은 한 번만 만든다)
  const a = await s.respond('GET', u, q, ORIGIN, 'image')
  assert.equal(a.type, 'image/jpeg')
  assert.ok(a.file!.startsWith(cacheDir))
  assert.equal(a.headers['Vary'], 'Sec-Fetch-Dest')
  assert.equal(a.headers['Access-Control-Allow-Origin'], '*')
  assert.match(a.headers['Content-Security-Policy'], /^sandbox;/)
  await Promise.all([s.respond('GET', u, q, ORIGIN, 'image'), s.respond('GET', u, q, ORIGIN, 'image')])
  assert.deepEqual(calls, [AUTO_SIDE])
  // fetch·내려받기는 원본
  assert.equal((await s.respond('GET', u, q, ORIGIN, 'empty')).type, 'image/png')
  assert.equal((await s.respond('GET', u, new URLSearchParams('dl=1&w=100'), ORIGIN, 'image')).type, 'image/png')
  // 명시 ?w=: 단계로 올림
  await s.respond('GET', u, new URLSearchParams('w=100'), ORIGIN)
  assert.deepEqual(calls, [AUTO_SIDE, 160])
  // 파일 범위(사진 카드): 사진 뷰어는 원본, 카드 썸네일은 ?w=
  const [ic] = s.cards(`${ROOT}/proj/shared/a.png`)
  assert.equal((await s.respond('GET', ic.url, q, ORIGIN, 'image')).type, 'image/png')
  assert.equal((await s.respond('GET', ic.url, new URLSearchParams('w=160'), ORIGIN, 'image')).type, 'image/jpeg')
  // 머리 바이트가 그림이 아니면 여전히 404, HTML·글은 축소 대상이 아님
  assert.equal((await s.respond('GET', `/av/${tok}/shared/fake.png`, q, ORIGIN, 'image')).code, 404)
  assert.equal((await s.respond('GET', `/av/${tok}/sub/style.css`, new URLSearchParams('w=160'), ORIGIN)).resize, undefined)
  // 축소 실패 → 원본
  const s2 = new ArtifactStore({ root: ROOT, key: Buffer.alloc(32, 7), now: () => clock, cacheDir: mkdtempSync(join(tmpdir(), 'avimg-')), shrink: async () => null })
  assert.equal((await s2.respond('GET', u, q, ORIGIN, 'image')).type, 'image/png')
  assert.deepEqual([thumbStep(null), thumbStep('x'), thumbStep('1'), thumbStep('161'), thumbStep('99999')], [0, 0, 160, 320, 1920])
})

test('결과물 그림 축소: sips 실제 축소 (긴 변·형식, 작은 그림은 원본)', { skip: process.platform !== 'darwin' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sips-'))
  const big = join(dir, 'big.png')
  // 2400x1200 불투명 PNG를 sips로 만든다 (1x1 PNG를 늘림)
  writeFileSync(join(dir, 'one.png'), PNG)
  await new Promise<void>((res, rej) => execFile('/usr/bin/sips', ['-z', '1200', '2400', '-s', 'format', 'png', join(dir, 'one.png'), '--out', big], (e: Error | null) => (e ? rej(e) : res())))
  const r = await sipsShrink(big, join(dir, 'out'), 640)
  if (r) {
    assert.ok(existsSync(r.file))
    assert.ok(statSync(r.file).size < statSync(big).size)
  }
  // 작은 그림은 원본
  assert.equal(await sipsShrink(join(dir, 'one.png'), join(dir, 'o2'), 640), null)
})

test('결과물 서버: 파일은 스트리밍, Range 206·416, HEAD 길이', async () => {
  assert.deepEqual(parseRange(undefined, 10), null)
  assert.deepEqual(parseRange('bytes=0-3', 10), [0, 3])
  assert.deepEqual(parseRange('bytes=5-', 10), [5, 9])
  assert.deepEqual(parseRange('bytes=-4', 10), [6, 9])
  assert.deepEqual(parseRange('bytes=2-99', 10), [2, 9])
  assert.equal(parseRange('bytes=10-', 10), 'bad')
  assert.equal(parseRange('bytes=0-1,3-4', 10), null)
  const s = new ArtifactStore({ root: ROOT, cacheDir: mkdtempSync(join(tmpdir(), 'avimg-')), shrink: async () => null })
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call: makeCall(backend, undefined, s), listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true, artifacts: s })
  await openServer(srv)
  try {
    const [c] = s.cards(`${ROOT}/proj/notes.md`)
    const full = await get(port, c.url)
    assert.equal(full.status, 200)
    assert.equal(full.body, readFileSync(join(ROOT, 'proj/notes.md'), 'utf8'))
    assert.equal(full.headers['accept-ranges'], 'bytes')
    const part = await get(port, c.url, { Range: 'bytes=0-1' })
    assert.equal(part.status, 206)
    assert.equal(part.body, '# ')
    assert.equal(part.headers['content-range'], `bytes 0-1/${Buffer.byteLength('# 노트')}`)
    assert.equal((await get(port, c.url, { Range: 'bytes=999-' })).status, 416)
    const head = await get(port, c.url, {}, 'HEAD')
    assert.equal(head.status, 200)
    assert.equal(head.headers['content-length'], String(Buffer.byteLength('# 노트')))
    assert.equal((await get(port, c.url.replace(/[^/]+$/, 'x.md'))).status, 404)
  } finally {
    await srv.stop()
  }
})

// ── 폰 클라이언트 ──
interface AM {
  pcLayout(W: number, H: number, z: number): { fit: number; s: number; fw: number; fh: number; ww: number; wh: number; pct: number }
  nextZoom(z: number, d: number): number
  okUrl(u: unknown): boolean
  looks(t: unknown): boolean
  SANDBOX: string
  PCW: number
}
function am(): AM {
  const ctx: { window: { RideArtifacts?: { math: AM } } } = { window: {} }
  vm.runInNewContext(ARTIFACT_JS, ctx)
  return ctx.window.RideArtifacts!.math
}

test('결과물 뷰어(폰): iframe sandbox는 allow-scripts만, PC 크기 배율, 주소 검사', () => {
  const m = am()
  assert.equal(m.SANDBOX, 'allow-scripts')
  assert.ok(!ARTIFACT_JS.includes('allow-same-origin'))
  assert.ok(ARTIFACT_JS.includes("f.setAttribute('sandbox', SANDBOX)"))
  const L = JSON.parse(JSON.stringify(m.pcLayout(375, 700, 1)))
  assert.equal(L.fw, 1440)
  assert.ok(Math.abs(L.s - 375 / 1440) < 1e-9)
  assert.equal(L.ww, 375)
  assert.equal(L.fh, Math.round(700 / (375 / 1440)))
  assert.equal(L.pct, 26)
  assert.equal(m.pcLayout(375, 700, 2).ww, 750)
  // 확대해도 iframe은 보이는 높이만큼만 (그림 메모리가 배율 제곱으로 늘지 않게): 바깥 틀 높이 = 화면 높이
  const Z = m.pcLayout(375, 700, 4)
  assert.equal(Z.fh, Math.round(700 / (4 * 375 / 1440)))
  assert.ok(Math.abs(Z.wh - 700) <= 1)
  assert.ok(Z.fh * Z.fw < L.fh * L.fw)
  assert.equal(m.nextZoom(1, 1), 1.5)
  assert.equal(m.nextZoom(1, -1), 1)
  assert.equal(m.nextZoom(4, 1), 4)
  assert.ok(m.okUrl('/av/abc.def.d.xyz/sub/index.html'))
  assert.ok(m.okUrl('/av/t/a.png?dl=1'))
  for (const u of ['https://evil/av/x/a.html', '//evil/av/x/a', '/api/status', 'javascript:alert(1)', '/av/x/', 3]) assert.ok(!m.okUrl(u), String(u))
  assert.ok(m.looks('봐: ~/Documents/Maero/a/b.html'))
  assert.ok(!m.looks('그냥 글 a.html'))
  // 자산·아이콘
  assert.ok(ASSETS['/artifact.js'])
  assert.ok(String(ASSETS['/index.html'].body).includes('<script src="/artifact.js"></script>'))
  // 카드 썸네일은 축소본, 같은 카드 다시 열기는 받은 주소 재사용, 만료 주소는 다시 받기
  assert.ok(ARTIFACT_JS.includes("c.url + '?w=' + THUMB_W"))
  assert.ok(ARTIFACT_JS.includes('revive: function'))
  // 연결 확인: 응답이 늦어도 메시지가 오고 있으면 끊지 않는다, iframe에서 돌아오는 focus는 15초에 한 번만
  const app = Object.values(ASSETS).map((a) => String(a.body)).join('\n')
  assert.ok(app.includes('SILENT_MS = 20000') && app.includes('st.lastRx = Date.now()'))
  assert.ok(!/setTimeout\(function \(\) \{ if \(!done && st\.ws === ws\)/.test(app), '8초 응답 지연만으로 끊던 코드가 남아 있으면 안 된다')
  for (const n of ['minus', 'external', 'phone', 'monitor', 'share', 'window', 'file', 'image', 'x']) assert.ok(ICONS[n], n)
})
