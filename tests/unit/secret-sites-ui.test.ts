// 설정 › 고급 › 비밀값을 넣을 사이트: 화면을 실제 Chrome으로 띄우고 진짜 SecretSites에 잇는다. MAC_SHOTS=<폴더>면 화면을 찍어 둔다.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromeBin } from './helpers/cdp-chrome'
import { cleanUp } from './helpers/fake-mac'
import { openApp, type MacApp } from './helpers/mac-app'
import { SecretSites } from '../../src/main/secret-sites'
import type { SiteProblem } from '../../src/shared/types'

const bin = chromeBin()
const opt = { skip: !bin && 'Chrome 없음', timeout: 40_000 }
const dir = mkdtempSync(join(tmpdir(), 'sites-ui-'))
const file = join(dir, 'sites.json')
const sites = new SecretSites(file, async (d) => d === 'github.io')
const q = (s: string) => JSON.stringify(s)
const btn = (text: string) => `[...document.querySelectorAll('button')].find((x) => ((x.innerText || '') + (x.getAttribute('aria-label') || '')).trim() === ${q(text)})`
const row = (name: string) => `document.querySelector('[data-secret=${name}]')?.innerText ?? ''`
let app: MacApp
let on = true
let pump: Promise<void>

/** 화면의 부름을 index.ts의 perm:secret-site-*와 같은 모양으로 답한다 */
const serve = async (): Promise<void> => {
  for (; on; await new Promise((r) => setTimeout(r, 20))) {
    const calls: [number, string, unknown[]][] = await app.js('window.__sites ? window.__sites.splice(0) : []').catch(() => [])
    for (const [id, k, a] of calls) {
      const problem: SiteProblem | null = k === 'addSecretSite' ? await sites.add(a[0], a[1]) : k === 'removeSecretSite' ? sites.remove(a[0], a[1]) : k === 'trustSecretSites' ? (sites.trust(), null) : null
      await app.js(`window.__siteWait[${id}](${JSON.stringify({ ...sites.state(['USED_PW']), problem })})`)
    }
  }
}
const openSettings = async (): Promise<void> => {
  await app.js(`(() => { let n = 0; window.__sites = []; window.__siteWait = {}; const f = (k) => (...a) => new Promise((r) => { window.__siteWait[++n] = r; window.__sites.push([n, k, a]) })
    const was = window.api.permissions, mine = Object.fromEntries(['secretSites', 'addSecretSite', 'removeSecretSite', 'trustSecretSites'].map((k) => [k, f(k)]))
    window.api.permissions = new Proxy({}, { get: (_, k) => mine[k] ?? was[k] }) })()`)
  await app.js(`${btn('설정')}.click()`)
  await app.until(`[...document.querySelectorAll('[role=tab]')].some((x) => x.innerText.includes('고급'))`)
  await app.js(`[...document.querySelectorAll('[role=tab]')].find((x) => x.innerText.includes('고급')).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))`)
  await app.until(`${row('USED_PW')}`)
}
const fill = async (sel: string, text: string): Promise<void> => {
  await app.js(`(() => { const e = document.querySelector(${q(sel)}); e.focus(); e.select() })()`)
  await app.type(text)
}
const list = (name: string) => sites.state().items.find((i) => i.name === name)?.sites ?? []

before(async () => {
  if (!bin) return
  await sites.add('MAIL_PW', 'login.example.com')
  app = await openApp(bin, { shots: process.env.MAC_SHOTS })
  pump = serve()
}, { timeout: 90_000 })
after(async () => {
  on = false
  await pump
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
  await cleanUp()
})

test('사이트를 보고, 더하고, 지운다. 받지 않는 것은 까닭을 보여 준다', opt, async () => {
  await openSettings()
  assert.match(await app.js(row('MAIL_PW')), /login\.example\.com/)
  assert.match(await app.js(row('USED_PW')), /아직 없음/)
  await fill('#set-site-name', 'MAIL_PW')
  await fill('#set-site-host', '*.github.io')
  await app.key('Enter')
  await app.until(`document.body.innerText.includes('통째로 허용할 수 없습니다')`)
  await app.js(`document.querySelector('#set-site-host').scrollIntoView({ block: 'center' })`)
  await app.shot('비밀값-사이트')
  await fill('#set-site-host', 'https://accounts.example.com/signin?x=1')
  await app.js(`${btn('더하기')}.click()`)
  await app.until(`(${row('MAIL_PW')}).includes('accounts.example.com')`)
  assert.equal(await app.js(`document.querySelector('#set-site-host').value + document.body.innerText.includes('통째로 허용할 수 없습니다')`), 'false')
  assert.deepEqual(list('MAIL_PW'), ['login.example.com', 'accounts.example.com'])
  await app.js(`${btn('login.example.com 지우기')}.click()`)
  await app.until(`!(${row('MAIL_PW')}).includes('login.example.com')`)
  assert.deepEqual(list('MAIL_PW'), ['accounts.example.com'])
  assert.deepEqual(await app.js('window.__errors'), [])
})

test('읽을 수 없는 목록이면 알리고, 확인하기 전에는 더하거나 지우지 못한다', opt, async () => {
  writeFileSync(file, 'garbage')
  await app.reload()
  await openSettings()
  assert.match(await app.js('document.body.innerText'), /지금은 어느 사이트에도 비밀값을 넣지 않습니다/)
  assert.equal(await app.js(`!!document.querySelector('#set-site-host')`), false)
  await app.shot('비밀값-사이트-바뀜')
  await app.js(`${btn('확인했음: 이 목록 쓰기')}.click()`)
  await app.until(`!!document.querySelector('#set-site-host')`)
  assert.equal(sites.state().broken, false)
})
