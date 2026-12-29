// 폰 맥 자원 시트: 진짜 크롬 393px. 보는 동안만 묻고, 읽기만 하며, 대화 줄을 누르면 그 대화가 열린다
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ASSETS, ASSETS_BY_LANG } from '../../src/main/remote/mobile-ui'
import { formatCpu, formatDisk, formatMem, type ResourceSnapshot } from '../../src/shared/resource'
import { CHAT, OTHER, openPhone, sleep } from './helpers/phone-line'
import { chromeBin } from './helpers/cdp-chrome'

const GB = 1024 ** 3
const now = 1_800_000_000_000
const SNAP: ResourceSnapshot = {
  at: now, measuring: false, cpu: 37.4, mem: { used: 22.06 * GB, total: 32 * GB, pressure: 'warn' }, swap: { used: 1.2 * GB, total: 2 * GB }, disk: null,
  level: { cpu: 'ok', mem: 'warn', disk: 'ok' },
  points: Array.from({ length: 40 }, (_, i) => ({ at: now - (39 - i) * 7000, cpu: i === 20 ? null : 30 + 20 * Math.sin(i / 3), mem: 60 + i / 5 })),
  detail: {
    measuring: false, maero: { cpu: 21.3, mem: 3.4 * GB },
    chats: [
      { id: OTHER, title: '아주 긴 제목이 들어간 작업자: 시험을 모두 돌리고 결과를 표로 정리해서 보고하기', agent: 'claude', role: 'worker', status: 'running', parentTitle: '대화 하나', cpu: 12.6, mem: 1.4 * GB },
      { id: CHAT, title: '대화 하나', agent: 'claude', role: 'orchestrator', status: 'done', cpu: 0.04, mem: 410 * 1024 ** 2 }
    ],
    parts: [{ kind: 'app', cpu: 3.2, mem: 900 * 1024 ** 2 }, { kind: 'browser', cpu: 5.5, mem: 700 * 1024 ** 2 }, { kind: 'voice', cpu: null, mem: null }],
    others: [{ name: 'Google Chrome', cpu: 8.1, mem: 4.2 * GB }, { name: 'WindowServer', cpu: 4, mem: 1.1 * GB }]
  }
}

test('폰 자원 시트', { skip: !chromeBin() }, async (t) => {
  let fail = false
  const ph = await openPhone(ASSETS, undefined, (m) => { if (m !== 'resource.get') return undefined; if (fail) throw new Error('x'); return SNAP })
  t.after(() => ph.close())
  const asked = () => ph.calls.filter((c) => c[0] === 'resource.get').length
  const shot = async (name: string) => {
    const dir = process.env.RESOURCE_SHOT_DIR
    if (!dir) return
    await sleep(400)
    const r = await ph.cdp('Page.captureScreenshot', { format: 'png' }) as { data: string }
    writeFileSync(join(dir, name + '.png'), Buffer.from(r.data, 'base64'))
  }
  await ph.js(`(document.querySelector('#back')||document.querySelector('[aria-label="뒤로"]')).click()`)
  await ph.js(`document.querySelector('#tab-settings').click()`)
  await ph.until(`!!document.querySelector('#set-resource')`)
  await sleep(300)
  assert.equal(asked(), 0, '시트를 열기 전에는 묻지 않는다')
  await shot('phone-393-settings')
  await ph.js(`document.querySelector('#set-resource').click()`)
  await ph.until(ph.has('Google Chrome'))
  const text: string = await ph.js(`document.querySelector('#setsheet').innerText`)
  for (const w of [formatCpu(37.4), formatMem(22.06 * GB), '압박 주의', formatMem(1.2 * GB), '확인 불가', formatCpu(0.04), formatMem(410 * 1024 ** 2), '대화 하나의 작업자', '브라우저 엔진']) assert.ok(text.includes(w), w)
  assert.equal(await ph.js(`document.documentElement.scrollWidth <= 393 && [...document.querySelectorAll('#setsheet *')].every((e) => e.getBoundingClientRect().right <= 393.5)`), true)
  // 닫기와 대화 줄 말고는 누를 것이 없다
  assert.equal(await ph.js(`document.querySelectorAll('#setsheet button').length`), 3)
  await shot('phone-393-resource')
  await ph.js(`document.querySelector('#setsheet .sheet').scrollTop = 9999`)
  await shot('phone-393-resource-end')
  const a = asked()
  await sleep(6500)
  assert.ok(asked() - a >= 1 && asked() - a <= 3, String(asked() - a))
  await ph.leave()
  const hid = asked()
  await sleep(4000)
  assert.equal(asked(), hid, '폰이 꺼져 있으면 묻지 않는다')
  await ph.js(`__h=false;document.dispatchEvent(new Event('visibilitychange'))`)
  await ph.until(`true`)
  await sleep(500)
  assert.ok(asked() > hid)
  fail = true
  await ph.until(`document.querySelector('#setsheet').innerText.includes('확인 불가') && !document.querySelector('.rs-grid')`)
  fail = false
  await ph.until(ph.has('Google Chrome'))
  await ph.js(`document.querySelector('[data-chat="${CHAT}"]').click()`)
  await ph.until(`document.querySelector('#setsheet').hidden && document.body.innerText.includes('본문입니다 29')`)
  const end = asked()
  await sleep(4000)
  assert.equal(asked(), end, '시트를 닫으면 묻지 않는다')
  assert.deepEqual([...new Set(ph.calls.map((c) => c[0]))].filter((m) => m.startsWith('resource.')), ['resource.get'])
})

test('폰의 글 형식은 맥과 같고, 영어 화면도 있다', () => {
  const js = String(ASSETS['/resource.js'].body)
  const grab = (n: string) => new RegExp(`function ${n}\\(.*`).exec(js)![0]
  const f = new Function('NONE', `${grab('unit')};${grab('mem')};${grab('disk')};${grab('pct')};return {mem:mem,disk:disk,pct:pct}`)('-')
  for (const n of [0, 5e5, 3e8, 1.5e9, 22 * GB, 494e9]) assert.deepEqual([f.mem(n), f.disk(n)], [formatMem(n), formatDisk(n)])
  for (const n of [0, 0.04, 0.1, 3.14, 9.94, 9.97, 50.5, 100]) assert.equal(f.pct(n), formatCpu(n))
  assert.ok(String(ASSETS_BY_LANG.en['/resource.js'].body).includes('Browser engine'))
  assert.ok(!/[가-힣]/.test(String(ASSETS_BY_LANG.en['/resource.js'].body).replace(/\/\/.*/g, '').replace(/\/\*.*?\*\//g, '')))
})
