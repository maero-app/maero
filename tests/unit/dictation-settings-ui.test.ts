// 설정 › 음성의 받아쓰기 엔진 목록을 실제 Chrome으로 확인한다: 네 엔진의 크기·특징·상태, 고르기, 받기·취소·지우기, 좁은 창, 영어.
// 메인은 가짜라 상태를 직접 보낸다. MAC_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { chromeBin } from './helpers/cdp-chrome'
import { cleanUp } from './helpers/fake-mac'
import { openApp, type MacApp } from './helpers/mac-app'
import type { DictationEngineView } from '../../src/shared/dictation'

const bin = chromeBin()
const opt = { skip: !bin && 'Chrome 없음', timeout: 60_000 }
let app: MacApp
const q = (s: string) => JSON.stringify(s)
const views = (over: Partial<Record<string, Partial<DictationEngineView>>> = {}): DictationEngineView[] =>
  ([
    { engine: 'whisper', state: 'ready', received: 1_624_555_275, total: 1_624_555_275 },
    { engine: 'koasr', state: 'absent', received: 0, total: 527_797_280 },
    { engine: 'tinyasr', state: 'absent', received: 0, total: 39_708_507 },
    { engine: 'apple', state: 'ready', received: 0, total: 0 }
  ] as DictationEngineView[]).map((v) => ({ ...v, ...over[v.engine] }))
const push = (over?: Parameters<typeof views>[0]) => app.js(`void window.__on['voice.onEngines'](${JSON.stringify(views(over))})`)
const row = (e: string) => `document.querySelector('[data-engine=${e}]')`
const text = (e: string): Promise<string> => app.js(`${row(e)}.innerText.replace(/\\s+/g, ' ')`)
const button = (e: string, label: string) => `[...${row(e)}.querySelectorAll('button:not([role=radio])')].find((b) => b.innerText.includes(${q(label)}))`
const calls = (k: string): Promise<unknown[][]> => app.js(`window.__local.filter((c) => c[0] + '.' + c[1] === ${q(k)}).map((c) => c[2])`)
const open = async () => {
  await app.until(`!!document.querySelector('header')`)
  await app.js(`[...document.querySelectorAll('header button')].at(-1).click()`)
  await app.until(`!!document.querySelector('[data-settings]')`)
  await app.js(`[...document.querySelectorAll('[data-settings] [role=tab]')].find((t) => /음성|Voice/.test(t.innerText)).focus()`)
  await app.until(`!!${row('apple')} && ${row('apple')}.innerText.length > 20`)
}

before(async () => {
  if (!bin) return
  app = await openApp(bin, { shots: process.env.MAC_SHOTS, data: { 'voice.engines': views() } })
}, { timeout: 120_000 })
after(async () => {
  await app?.close()
  await cleanUp()
})

test('네 엔진의 크기, 특징, 상태가 보이고 지금 쓰는 것이 골라져 있다', opt, async () => {
  await open()
  assert.match(await text('whisper'), /로컬 Whisper 기본 · 1\.6GB .+ 모델 지우기 준비됨/)
  assert.match(await text('koasr'), /KoASR-Nano 528MB .+ 내려받기 모델을 받아야 합니다/)
  assert.match(await text('tinyasr'), /TinyASR 40MB .+ 내려받기 모델을 받아야 합니다/)
  assert.match(await text('apple'), /Apple 온디바이스 내려받지 않음 .+ 준비됨/)
  assert.equal(await app.js(`document.querySelector('[data-setting=dictationEngine] [role=radio][data-state=checked]').value`), 'whisper')
  await app.shot('받아쓰기-엔진')
})

test('누르면 바로 저장하고, 모델을 받고 취소하고 지운다', opt, async () => {
  await app.js(`${row('koasr')}.querySelector('[role=radio]').click()`)
  await app.until(`window.__local.some((c) => c[0] === 'settings' && JSON.stringify(c[2]).includes('"dictationEngine":"koasr"'))`)
  await app.js(`${button('koasr', '내려받기')}.click()`)
  assert.deepEqual(await calls('voice.installModel'), [['koasr']])
  await push({ koasr: { state: 'downloading', received: 131_949_320 } })
  await app.until(`${row('koasr')}.innerText.includes('받는 중 25%')`)
  assert.equal(await app.js(`${row('koasr')}.querySelector('[role=progressbar]').getAttribute('aria-valuenow')`), '25')
  await app.shot('받아쓰기-받는중')
  await app.js(`${button('koasr', '취소')}.click()`)
  assert.deepEqual(await calls('voice.cancelModel'), [['koasr']])
  await push({ koasr: { error: '모델을 받지 못했습니다 (HTTP 503)' } })
  await app.until(`${row('koasr')}.innerText.includes('HTTP 503')`)
  await push({ koasr: { state: 'ready', received: 527_797_280 } })
  await app.until(`!!${button('koasr', '모델 지우기')}`)
  await app.js(`${button('koasr', '모델 지우기')}.click()`)
  await app.until(`${row('koasr')}.innerText.includes('528MB')  && !!document.querySelector('[data-inline-confirm]')`)
  assert.deepEqual(await calls('voice.removeModel'), [], '묻기 전에는 지우지 않는다')
  await app.shot('받아쓰기-지우기')
  await app.js(`document.querySelector('[data-inline-confirm]').click()`)
  await app.until(`window.__local.some((c) => c[1] === 'removeModel')`)
  assert.deepEqual(await calls('voice.removeModel'), [['koasr']])
})

test('Whisper 프로그램이 없으면 설치 방법을 알리고, 좁은 창에서도 넘치지 않는다', opt, async () => {
  await push({ whisper: { state: 'missing', received: 0 } })
  await app.until(`${row('whisper')}.innerText.includes('brew install whisper-cpp')`)
  assert.ok(!(await app.js(`!!${button('whisper', '내려받기')}`)))
  await app.size(420, 800)
  await app.shot('받아쓰기-좁은창')
  for (const e of ['whisper', 'koasr', 'tinyasr', 'apple']) assert.ok(await app.js(`(() => { const r = ${row(e)}.getBoundingClientRect(); return r.right <= innerWidth && [...${row(e)}.querySelectorAll('*')].every((x) => x.getBoundingClientRect().right <= r.right + 1) })()`), e)
  await app.size(1200, 800)
})

test('영어 화면에는 한글이 없다', opt, async () => {
  await app.reload('en')
  await open()
  await push({ koasr: { error: '모델을 받지 못했습니다 (HTTP 503)' }, tinyasr: { state: 'downloading', received: 20_000_000 } })
  await app.until(`${row('koasr')}.innerText.includes('HTTP 503')`)
  await app.shot('받아쓰기-영어')
  for (const e of ['whisper', 'koasr', 'tinyasr', 'apple']) assert.doesNotMatch(await text(e), /[가-힣]/, e)
  assert.deepEqual(await app.js('window.__errors'), [])
})
