// 아이폰 앱 안의 알림 화면: 진짜 크롬 393px. 앱의 push 다리는 가짜로 둔다
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ASSETS_BY_LANG } from '../../src/main/remote/mobile-ui'
import { openPhone, sleep } from './helpers/phone-line'
import { chromeBin } from './helpers/cdp-chrome'

/** 앱이 넣어 주는 것 흉내: push(false)는 상태만, push(true)는 허용을 묻는다 */
const APP = `window.__errs=[];addEventListener('error',(e)=>__errs.push(e.message));addEventListener('unhandledrejection',(e)=>__errs.push(String(e.reason)));
window.__asks=0;window.MaeroApp={settings(){},push(ask){if(ask){__asks++;sessionStorage.__push='on'}return Promise.resolve(sessionStorage.__push||'mac')}}`

for (const lang of ['ko', 'en'] as const) {
  test(`아이폰 앱의 알림 화면 (${lang}): 키가 없으면 흔적이 없고, 있으면 켜고 종류를 고른다`, { skip: !chromeBin() }, async (t) => {
    const ph = await openPhone(ASSETS_BY_LANG[lang])
    t.after(() => ph.close())
    await ph.cdp('Page.addScriptToEvaluateOnNewDocument', { source: APP })
    const open = async (state: string) => {
      await ph.js(`sessionStorage.__push='${state}';location.reload()`).catch(() => {})
      await sleep(500)
      await ph.until(`!!window.MaeroApp && !!document.querySelector('#tab-settings')`)
      await ph.until(ph.has('대화 하나'))
      await ph.js(`document.querySelector('#back')&&document.querySelector('#back').offsetParent&&document.querySelector('#back').click()`)
      await ph.js(`document.querySelector('#tab-settings').click()`)
      await ph.until(`!!document.querySelector('#set-app')`)
      await sleep(300)
    }
    const shot = async (name: string) => {
      const dir = process.env.PUSH_SHOT_DIR
      if (!dir) return
      await sleep(400)
      const r = (await ph.cdp('Page.captureScreenshot', { format: 'png' })) as { data: string }
      writeFileSync(join(dir, `${lang}-${name}.png`), Buffer.from(r.data, 'base64'))
    }
    const card = `document.querySelector('#setsheet .pushcard')`

    await open('mac')
    assert.equal(await ph.js(`!document.querySelector('#set-push') && !document.querySelector('.pushbanner') && document.querySelector('#tab-settings .gdot').hidden`), true)
    await shot('mac')

    // 맥에 키를 넣고 앱으로 돌아오면 다시 열지 않아도 나온다
    await ph.js(`sessionStorage.__push='off';document.dispatchEvent(new Event('visibilitychange'))`)
    await ph.until(`!!document.querySelector('#set-push')`)
    await ph.js(`document.querySelector('#set-push').click()`)
    await ph.until(`!!${card} && !!${card}.querySelector('.btn.primary')`)
    assert.equal(await ph.js('__asks'), 0, '열기만 해서는 허용을 묻지 않는다')
    await shot('off')
    await ph.js(`${card}.querySelector('.btn.primary').click()`)
    await ph.until(`!!${card}.querySelector('.push-kinds')`)
    assert.equal(await ph.js('__asks'), 1)
    assert.equal(await ph.js(`${card}.querySelectorAll('.push-opt').length`), 6)
    assert.equal(await ph.js(`document.documentElement.scrollWidth <= 393`), true)
    await shot('on')

    await open('denied')
    await ph.js(`document.querySelector('#set-push').click()`)
    await ph.until(`!!${card} && ${card}.querySelector('.pst.bad')`)
    assert.match(await ph.js(`${card}.innerText`), lang === 'ko' ? /아이폰 설정 앱 > 앱 > 마에로 > 알림/ : /Settings > Apps > Maero > Notifications/)
    await shot('denied')
    assert.deepEqual(await ph.js('__errs'), [])
  })
}
