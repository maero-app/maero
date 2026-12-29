import { execFile } from 'node:child_process'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { DOWNLOAD_DIR } from '../../src/main/browser-files'
import { EgoBrowser } from '../../src/main/ego-browser'
import { egoBin } from '../../src/main/ego-bin'
import { filledTests } from './filled-scenario'
import { pinTests } from './pin-scenario'
import { pinSpeed } from './pin-speed'
import { BASE, TMP, kit, ok, runAll, sleep, test } from './browser-kit'

const ego = new EgoBrowser()
const k = kit(() => ego)
const { call } = k
const run = promisify(execFile)
/** 시험용 공간만 다른 스크립트에서 넘겨주고 되돌린다 (사용자가 ego lite 창에서 하는 일) */
const space = (id: string, code: string) => run(egoBin()!, ['nodejs', '-e', `const name = ${JSON.stringify(`e2e ${id} · Maero e2e-`)}; ${code}`], { timeout: 20000 })

test('1 스스로 닫히는 팝업 뒤 원래 탭으로 돌아온다', async () => {
  await call('a', 'navigate', { url: BASE + '/popup' })
  const c = await call('a', 'click', { selector: '#self' })
  ok(!c.err, c.text.slice(0, 300))
  await sleep(1200)
  const s = await call('a', 'snapshot')
  ok(!s.err && /MSG-self/.test(s.text), '돌아오지 않음: ' + s.text.slice(0, 400))
})
test('5 alert·confirm: 멈추지 않고 취소하며, 글이 같을 때만 확인', async () => {
  await call('d', 'navigate', { url: BASE + '/dialog' })
  const a = await call('d', 'click', { selector: '#al' })
  ok(/AFTER-ALERT/.test(a.text) && /알림창: "안녕"/.test(a.text), 'alert: ' + a.text.slice(0, 400))
  const c = await call('d', 'click', { selector: '#go' })
  ok(/C-false/.test(c.text) && /취소함/.test(c.text), 'confirm: ' + c.text.slice(0, 400))
  ok(/C-true/.test((await call('d', 'click', { selector: '#go', accept_dialog: '계속할까요?' })).text), '확인이 안 눌림')
  ok(/D-true/.test((await call('d', 'click', { selector: '#del', accept_dialog: '파일을 삭제할까요?' })).text), '확인이 안 눌림')
})
// ego lite는 beforeunload를 스스로 넘긴다 (Page.navigate로도 창이 뜨지 않음). 멈추지 않는지만 본다
test('5 나가기를 막는 페이지에서 멈추지 않는다', async () => {
  await call('u', 'navigate', { url: BASE + '/draft' })
  await call('u', 'click', { selector: '#b' })
  ok(/WHO-1/.test((await call('u', 'navigate', { url: BASE + '/page?i=1', leave: true })).text), '나가지 못함')
})
test('6 팝업: opener·POST, 탭 목록, 뒤로', async () => {
  await call('p', 'navigate', { url: BASE + '/popup' })
  ok(/OPENER-YES/.test((await call('p', 'click', { selector: '#blank' })).text), 'opener 없음')
  const l = await call('p', 'tabs')
  ok(/지금 탭/.test(l.text) && /부모/.test(l.text), l.text.slice(-300))
  const k = await call('p', 'back')
  ok(/\/popup"/.test(k.text) && /MSG-blank/.test(k.text), '뒤로: ' + k.text.slice(-400))
  ok(/ECHO-POST-v=POSTED/.test((await call('p', 'click', { selector: '#post' })).text), 'POST 아님')
})
test('9 내려받기: IDE 폴더로 옮기고 격리 속성', async () => {
  await call('g', 'navigate', { url: BASE + '/files' })
  const r = await call('g', 'click', { selector: '#dl' })
  const t = r.text + (/내려받음/.test(r.text) ? '' : (await sleep(1500), await call('g', 'snapshot')).text)
  ok(/내려받음: .*evil\.command/.test(t), t.slice(0, 400))
  const f = readdirSync(DOWNLOAD_DIR)
  ok(f.length === 1, f.join(','))
  ok(/0081;/.test((await run('/usr/bin/xattr', ['-p', 'com.apple.quarantine', join(DOWNLOAD_DIR, f[0])])).stdout), '격리 속성 없음')
})
test('10 올리기: 묻지 않고 전달', async () => {
  const f = join(TMP, 'a.txt')
  mkdirSync(TMP, { recursive: true })
  writeFileSync(f, 'hello')
  await call('q', 'navigate', { url: BASE + '/files' })
  const r = await call('q', 'upload', { selector: '#pick', paths: [f] })
  ok(/UP-a\.txt:hello/.test(r.text), r.text.slice(0, 400))
})
test('11 넘겨받은 동안 기다리고, 돌려주면 이어 간다', async () => {
  await call('t', 'navigate', { url: BASE + '/page?i=8' })
  await space('t', 'const t = await useTaskSpace(name); await t.handOff()')
  let ended = false
  const job = call('t', 'click', { selector: '#btn' }, 25000).then((r) => ((ended = true), r))
  await sleep(2500)
  const early = ended
  await space('t', 'await takeOverTaskSpace(name)')
  const r = await job
  ok(!early, '넘겨받은 동안 동작함: ' + r.text.slice(0, 300))
  ok(!r.err && /돌려주었습니다/.test(r.text), r.text.slice(0, 400))
  ok(/HIT-8/.test((await call('t', 'click', { selector: '#btn' })).text), '돌려준 뒤 조작 실패')
})

filledTests(call, () => {})
const inPage = async (id: string, expr: string) => (await (await ego.tab({ id: 'e2e-' + id, title: 'e2e ' + id })).cdp<{ result: { value: unknown } }>('Runtime.evaluate', { expression: expr, returnByValue: true })).result.value
pinTests(k, inPage, () => {})
pinSpeed(() => ego, inPage, () => {})

const bad = await runAll()
await ego.dispose()
process.exit(bad ? 1 : 0)
