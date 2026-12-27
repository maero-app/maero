import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import vm from 'node:vm'
import { VIEWER_JS, VIEWER_CSS } from '../../src/main/remote/viewer-client'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { ICONS } from '../../src/main/remote/icons'
import { RemoteServer } from '../../src/main/remote/server'
import { AttachStore } from '../../src/main/remote/attach'
import { freePort, openServer } from './helpers/port'

interface M {
  fitSize(W: number, H: number, nw: number, nh: number): { w: number; h: number }
  maxScale(W: number, H: number, nw: number, nh: number): number
  zoomAt(s0: number, x0: number, y0: number, s1: number, px: number, py: number, W: number, H: number): { s: number; x: number; y: number }
  clampPan(s: number, x: number, y: number, W: number, H: number, fw: number, fh: number): { x: number; y: number }
  swipeDir(dx: number, ms: number, W: number, i: number, n: number): number
  shouldDismiss(dy: number, ms: number, H: number): boolean
  fileName(name: string, type: string): string
  dlUrl(url: string): string
  shownRef(url: string): { kind: string; chat: string; id: string } | null
}
function math(): M {
  const ctx: { window: { RideViewer?: { math: M } } } = { window: {} }
  vm.runInNewContext(VIEWER_JS, ctx)
  return ctx.window.RideViewer!.math
}
// vm 안에서 만든 객체는 프로토타입이 달라 deepEqual이 실패하므로 평범한 값으로 바꾼다
const plain = (o: unknown) => JSON.parse(JSON.stringify(o))
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)

test('뷰어: 사진을 화면에 맞춘 크기와 최대 배율', () => {
  const m = math()
  assert.deepEqual(plain(m.fitSize(400, 800, 2000, 1000)), { w: 400, h: 200 })
  assert.deepEqual(plain(m.fitSize(400, 800, 500, 2000)), { w: 200, h: 800 })
  assert.deepEqual(plain(m.fitSize(400, 800, 0, 0)), { w: 400, h: 800 })
  assert.equal(m.maxScale(400, 800, 100, 100), 4) // 작은 사진도 최소 4배
  assert.equal(m.maxScale(400, 800, 4000, 3000), 10) // 큰 원본은 10배에서 멈춘다
  near(m.maxScale(400, 800, 1200, 900), 6)
})

test('뷰어: 확대할 때 손가락 아래 지점이 제자리에 남는다', () => {
  const m = math()
  const W = 390, H = 844
  for (const [s0, x0, y0, s1, px, py] of [[1, 0, 0, 2.5, 100, 200], [2, -30, 40, 3, 300, 600], [3, 50, -20, 1.2, 10, 10]]) {
    const z = m.zoomAt(s0, x0, y0, s1, px, py, W, H)
    // 화면 좌표 p에 있던 사진 좌표 u = (p - c - t)/s 가 그대로여야 한다
    near((px - W / 2 - x0) / s0, (px - W / 2 - z.x) / z.s)
    near((py - H / 2 - y0) / s0, (py - H / 2 - z.y) / z.s)
    assert.equal(z.s, s1)
  }
  assert.deepEqual(plain(m.zoomAt(1, 0, 0, 2, 195, 422, 390, 844)), { s: 2, x: 0, y: 0 }) // 가운데를 확대하면 이동 없음
})

test('뷰어: 이동은 사진 가장자리 밖으로 나가지 않고, 화면보다 작은 축은 가운데', () => {
  const m = math()
  // 390x844 화면, 맞춘 크기 390x292 → 2배면 가로 780(여유 195), 세로 584(<844 → 0)
  assert.deepEqual(plain(m.clampPan(2, 500, 300, 390, 844, 390, 292)), { x: 195, y: 0 })
  assert.deepEqual(plain(m.clampPan(2, -500, -300, 390, 844, 390, 292)), { x: -195, y: 0 })
  assert.deepEqual(plain(m.clampPan(1, 40, 40, 390, 844, 390, 292)), { x: 0, y: 0 })
  assert.deepEqual(plain(m.clampPan(4, 100, -100, 390, 844, 390, 292)), { x: 100, y: -100 })
})

test('뷰어: 좌우 넘기기와 아래로 쓸어 닫기 판정', () => {
  const m = math()
  assert.equal(m.swipeDir(-120, 400, 390, 0, 3), 1) // 화면 22% 넘게 왼쪽 → 다음
  assert.equal(m.swipeDir(120, 400, 390, 1, 3), -1)
  assert.equal(m.swipeDir(-40, 60, 390, 0, 3), 1) // 짧고 빠른 휙
  assert.equal(m.swipeDir(-40, 600, 390, 0, 3), 0) // 짧고 느리면 제자리
  assert.equal(m.swipeDir(200, 300, 390, 0, 3), 0) // 첫 장에서 이전은 없다
  assert.equal(m.swipeDir(-200, 300, 390, 2, 3), 0) // 마지막 장에서 다음은 없다
  assert.equal(m.shouldDismiss(160, 500, 844), true)
  assert.equal(m.shouldDismiss(60, 60, 844), true)
  assert.equal(m.shouldDismiss(60, 600, 844), false)
  assert.equal(m.shouldDismiss(-200, 100, 844), false)
})

test('뷰어: 저장 파일 이름은 형식에 맞는 확장자, 경로·특수문자 제거', () => {
  const m = math()
  assert.equal(m.fileName('사진 1.png', 'image/png'), '사진 1.png')
  assert.equal(m.fileName('IMG_0001.PNG', 'image/jpeg'), 'IMG_0001.jpg')
  assert.equal(m.fileName('photo.jpeg', 'image/jpeg'), 'photo.jpeg')
  assert.equal(m.fileName('../../etc/passwd', 'image/png'), 'passwd.png')
  assert.equal(m.fileName('', 'image/webp'), 'image.webp')
  assert.equal(m.fileName('a<b>"c".gif', ''), 'a_b_c_.gif')
})

test('뷰어: 내려받기 대체 URL은 같은 출처의 이미지 경로만', () => {
  const m = math()
  assert.equal(m.dlUrl('/api/image/c1/abc'), '/api/image/c1/abc?dl=1')
  assert.equal(m.dlUrl('/api/attach/c1/f.png'), '/api/attach/c1/f.png?dl=1')
  assert.equal(m.dlUrl('https://evil.example/x.png'), '')
  assert.equal(m.dlUrl('//evil.example/api/image/x'), '')
  assert.equal(m.dlUrl('/app.js'), '')
})

test('폰 화면이 /viewer.js를 app.js보다 먼저 싣고, 사진을 뷰어에 묶는다', () => {
  const html = String(ASSETS['/index.html'].body)
  assert.ok(ASSETS['/viewer.js'], '/viewer.js 자산')
  assert.ok(html.indexOf('<script src="/viewer.js">') > 0 && html.indexOf('<script src="/viewer.js">') < html.indexOf('<script src="/app.js">'))
  const app = String(ASSETS['/app.js'].body)
  assert.match(app, /RideViewer\.onPop\(\)/, '뒤로 가기는 뷰어가 먼저 처리')
  assert.match(app, /RideViewer\.bind\(im, imgs/, '보낸 첨부 사진')
  assert.match(app, /RideViewer\.bind\(im, run\.list/, '에이전트 이미지')
  const css = String(ASSETS['/app.css'].body)
  assert.ok(css.includes('#pv{'), '뷰어 CSS가 /app.css에 들어간다')
  assert.match(css, /--photo-bg:/)
  for (const n of ['x', 'download', 'chevron-left', 'chevron-right', 'image', 'spinner']) assert.ok(ICONS[n], `아이콘 ${n}`)
})

test('뷰어 코드: CSP·규칙 위반이 없다 (인라인 style 속성·이모지·외부 URL·페이지 viewport 변경 없음)', () => {
  assert.ok(!/setAttribute\('style'|style="/.test(VIEWER_JS))
  assert.ok(!/\p{Extended_Pictographic}/u.test(VIEWER_JS + VIEWER_CSS))
  assert.ok(!/https?:\/\//.test(VIEWER_JS))
  assert.ok(!/viewport/.test(VIEWER_JS), '페이지 viewport meta를 건드리지 않는다')
  // 브라우저 확대 막기는 뷰어 안에서만
  assert.match(VIEWER_CSS, /#pv\{[^}]*touch-action:none/)
  assert.ok(!/document\.addEventListener\('touch|window\.addEventListener\('touch|document\.addEventListener\('gesture/.test(VIEWER_JS), '전역 터치 가로채기 없음')
  // 저장: 공유 시트 + 인증된 같은 출처 fetch, 실패 시 내려받기
  assert.match(VIEWER_JS, /navigator\.share\(data\)/)
  assert.match(VIEWER_JS, /credentials: 'same-origin'/)
})

const TOKEN = 'cd'.repeat(32)
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 3)])
function req(port: number, method: string, path: string, headers: Record<string, string>, body?: Buffer): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path, headers: { ...headers, ...(body ? { 'Content-Length': String(body.length) } : {}) } }, (res) => {
      const b: Buffer[] = []
      res.on('data', (c) => b.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(b) }))
    })
    r.on('error', reject)
    r.end(body)
  })
}

test('첨부 원본 ?dl=1: 인증 필요, 원본 그대로 attachment로 준다', async () => {
  const c = `viewer-test-${process.pid}`
  const store = new AttachStore({ hasChat: (id) => id === c, thumb: () => 'data:image/jpeg;base64,AAAA' })
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call: async () => null, attach: store, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true })
  await openServer(srv)
  try {
    const auth = { Authorization: `Bearer ${TOKEN}` }
    const up = await req(port, 'POST', `/api/attach?chat=${c}&name=p.png`, { ...auth, 'Content-Type': 'image/png', Origin: `http://127.0.0.1:${port}` }, PNG)
    assert.equal(up.status, 200, up.body.toString())
    const a = JSON.parse(up.body.toString()).attachment
    assert.equal((await req(port, 'GET', a.url + '?dl=1', {})).status, 401)
    const inline = await req(port, 'GET', a.url, auth)
    assert.equal(inline.headers['content-disposition'], undefined)
    const dl = await req(port, 'GET', a.url + '?dl=1', auth)
    assert.equal(dl.status, 200)
    assert.equal(dl.headers['content-type'], 'image/png')
    assert.match(String(dl.headers['content-disposition']), /^attachment; filename\*=UTF-8''/)
    assert.equal(dl.headers['x-content-type-options'], 'nosniff')
    assert.deepEqual(dl.body, PNG, '썸네일이 아니라 올린 원본')
  } finally {
    await srv.stop()
  }
})
