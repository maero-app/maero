import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { UserApprovals, approvalHeadline, maskDigits, parseApprovalArgs } from '../../src/main/user-approval'
import { toEntry } from '../../src/main/perm-history'
import { ASSETS } from '../../src/main/remote/mobile-ui'

const caller = { id: 'w1', title: '작업자 · 쇼핑' }
const PAY = { kind: 'payment', title: '쿠팡 주문 - 무선 마우스', items: [{ label: '상품', value: '무선 마우스 1개' }], amount: { value: 12000, currency: 'KRW' } }

function ledger(answer: { allow: boolean; timedOut?: boolean; message?: string } = { allow: true }) {
  const logs: Record<string, unknown>[] = []
  const asked: { summary: string; approval: any; timeoutMs: number }[] = []
  const u = new UserApprovals({
    now: () => 1_000_000,
    ask: async (_c, req, timeoutMs) => (asked.push({ ...req, timeoutMs }), { ...answer, channel: 'phone' as const }),
    log: (r) => logs.push(r)
  })
  return { u, logs, asked }
}

test('인자 검사: 잠금화면 문구에 종류·제목·금액, 카드 번호는 끝 4자리만, 비밀 항목은 가림', () => {
  const a = parseApprovalArgs({ ...PAY, items: [{ label: '카드', value: '1234-5678-9012-3456' }, { label: 'CVC', value: '123' }, { label: '수량', value: '2' }] })
  assert.equal(approvalHeadline(a), '결제 승인 요청: 쿠팡 주문 - 무선 마우스 12,000원')
  assert.deepEqual(a.items, [{ label: '카드', value: '****3456' }, { label: 'CVC', value: '[숨김]' }, { label: '수량', value: '2' }])
  assert.equal(maskDigits('금액 1,234,567원'), '금액 1,234,567원')
  assert.throws(() => parseApprovalArgs({ ...PAY, kind: 'buy' }), /kind/)
  assert.throws(() => parseApprovalArgs({ ...PAY, title: ' ' }), /title/)
  assert.throws(() => parseApprovalArgs({ ...PAY, amount: { value: 'abc', currency: 'KRW' } }), /amount/)
})

test('답: 승인·거부·시간 초과를 그대로 돌려주고, 기록에는 항목 값이 없다', async () => {
  const ok = ledger()
  assert.equal((await ok.u.request(caller, { ...PAY, items: [{ label: '받는 사람', value: '홍길동' }] })).approved, true)
  assert.deepEqual([ok.asked[0].timeoutMs, ok.asked[0].summary, ok.asked[0].approval.kind], [5 * 60_000, '결제 승인 요청: 쿠팡 주문 - 무선 마우스 12,000원', 'payment'])
  const no = ledger({ allow: false, message: '사용자가 거부했습니다' })
  const r = await no.u.request(caller, PAY)
  assert.equal(r.approved, false)
  assert.match(r.message, /거부.*하지 말고/)
  const late = ledger({ allow: false, timedOut: true, message: '승인 시간이 지나 자동 거부' })
  assert.equal((await late.u.request(caller, PAY)).approved, false)
  assert.deepEqual([ok, no, late].map((l) => l.logs.map((x) => x.event)), [['request', 'approve'], ['request', 'deny'], ['request', 'timeout']])
  assert.ok(!JSON.stringify(ok.logs).includes('홍길동'))
})

test('승인 내역에는 요약만 (항목 값 없음)', () => {
  const a = parseApprovalArgs({ ...PAY, items: [{ label: '받는 사람', value: '홍길동' }] })
  const e = toEntry({ id: 'r1', chatId: 'w1', chatTitle: '쇼핑', tool: 'request_user_approval', summary: approvalHeadline(a), approval: a } as any, 'allow', 'phone', 0)
  assert.equal(e.kind, 'approval')
  assert.match(e.target, /결제 승인 요청: 쿠팡 주문/)
  assert.ok(!JSON.stringify(e).includes('홍길동'))
})

// ── 폰 화면 (ASSETS 문자열) ──

/** push.js의 RidePerm.detail을 최소 가짜 DOM에서 실행해 카드 내용을 글자로 확인한다 */
function renderDetail(p: unknown): string {
  const mk = (): any => {
    const n: any = { text: '', kids: [], appendChild: (c: any) => (n.kids.push(c), c), setAttribute: () => {}, style: { setProperty: () => {} }, classList: { add: () => {}, toggle: () => {} } }
    Object.defineProperty(n, 'textContent', { set: (v) => ((n.text = String(v)), (n.kids = [])), get: () => n.text + n.kids.map((k: any) => k.textContent).join(' ') })
    return n
  }
  const document = { createElement: mk, createElementNS: mk, addEventListener: () => {}, documentElement: mk(), body: mk(), querySelector: () => null, getElementById: () => null }
  const window: any = { addEventListener: () => {}, matchMedia: () => ({ matches: false }), navigator: {} }
  const ctx = vm.createContext({ window, document, matchMedia: window.matchMedia, navigator: { serviceWorker: undefined }, location: { origin: 'https://x' }, setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, Notification: undefined, console })
  vm.runInContext(String(ASSETS['/push.js'].body), ctx)
  return window.RidePerm.detail(p, () => {}, 'tab').textContent
}

test('폰 승인 카드: 결제 승인은 제목·금액을 크게, 항목·요청한 대화를 보인다', () => {
  const a = parseApprovalArgs({ ...PAY, items: [{ label: '카드', value: '1234 5678 9012 3456' }] })
  const t = renderDetail({ id: 'r1', chatTitle: '작업자 · 쇼핑', tool: 'request_user_approval', summary: approvalHeadline(a), approval: a, expiresAt: Date.now() + 60_000 })
  assert.match(t, /쿠팡 주문 - 무선 마우스/)
  assert.match(t, /12,000원/)
  assert.match(t, /\*\*\*\*3456/)
  assert.ok(!t.includes('1234 5678'))
  assert.match(t, /작업자 · 쇼핑/)
  const css = String(ASSETS['/app.css'].body)
  assert.match(css, /\.apamt\{[^}]*font-size:var\(--fs-title1\)/)
  const app = String(ASSETS['/app.js'].body)
  assert.match(app, /결제를 승인할까요\?/)
  assert.match(app, /길게 눌러 이번만 허용/)
  // 진행률(--hold)과 채움 색(--hold-fill)은 이름이 달라야 한다: 같으면 누르는 동안 색이 지워진다
  assert.match(css, /--hold-fill:rgba/)
  assert.match(app, /permFoot\(dt, row, ' sticky'\)/)
  // 잠금화면 알림: pending.approval 문구를 그대로 쓴다
  assert.match(String(ASSETS['/sw.js'].body), /p\.approval\) body = \(?String\(p\.approval\)/)
})
