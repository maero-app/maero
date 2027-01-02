// 비밀값 가림 시험 공용: 헤드리스 Chrome, 로컬 시험 페이지, 가짜 값, 결과·이벤트·로그에 값이 샜는지 보는 도구
import { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserAgent } from '../../../src/main/browser-agent'
import { SecretUses } from '../../../src/main/secret-use'
import { SecretSites } from '../../../src/main/secret-sites'
import { chromeBin, launchChrome, serveSite, type Chrome } from './cdp-chrome'

export const PHONE = '01055501234'
const PHONE_B = '01055509876'
export const PASSWORD = 'Zq81!xT pw/가%'
const FAKE: Record<string, string> = { TEST_PHONE: PHONE, TEST_PHONE_B: PHONE_B, TEST_PASSWORD: PASSWORD, TEST_CARD_PW2: '47' }
const actor = { id: 'filled', title: 'filled test' }
type R = { isError?: boolean; content: { type: string; text?: string; data?: string }[] }
export const all = (r: R) => r.content.map((c) => c.text ?? '').join('\n')
export const leak = (t: string) => /5550|1234|5501/.test(t)

const bin = chromeBin()
export const skip = !bin ? 'Chrome 없음' : false
let chrome: Chrome
let top: { port: number; close: () => void }
export let child: { port: number; close: () => void }
before(async () => {
  if (!bin) return
  top = await serveSite()
  child = await serveSite()
  chrome = await launchChrome(bin)
})
after(async () => {
  await chrome?.close()
  top?.close()
  child?.close()
})
export const page = (q = '') => `http://127.0.0.1:${top.port}/filled-secret.html${q}`

/** 비밀값을 넣을 사이트 목록은 시험마다 새로 시작한다 */
export function open(notes: string[] = [], sites?: SecretSites) {
  const dir = mkdtempSync(join(tmpdir(), 'filled-'))
  sites ??= new SecretSites(join(dir, 'sites.json'))
  const expected: (string | null)[] = []
  const events: { detail?: string; message?: string }[] = []
  const tab = Object.assign(Object.create(chrome.tab), { notes: async () => notes.splice(0), expectDialog: async (m: string | null) => void expected.push(m) })
  const ag = new BrowserAgent(() => ({ name: 'builtin', tab: async () => tab }), (e) => void events.push(e), { allowed: (n) => n in FAKE, read: async (n) => FAKE[n] }, new SecretUses(join(dir, 'u.jsonl')), sites)
  const outs: string[] = []
  const run = async (m: string, p: Record<string, unknown> = {}): Promise<R> => {
    const r = (await ag.run(actor, 'browser_' + m, p)) as R
    outs.push(`${m}: ${all(r)}`)
    return r
  }
  const good = async (m: string, p: Record<string, unknown> = {}) => {
    const r = await run(m, p)
    assert.ok(!r.isError, all(r))
    return all(r)
  }
  const noLeak = () => {
    for (const o of outs) assert.ok(!leak(o), o.slice(0, 1500))
    assert.ok(!leak(JSON.stringify(events.map((e) => [e.detail, e.message]))))
    const log = join(process.env.MAERO_HOME!, 'logs', 'browser.jsonl')
    assert.ok(!existsSync(log) || !/5550-?1234|01055501234/.test(readFileSync(log, 'utf8')))
  }
  return { ag, run, good, noLeak, expected, tab, sites }
}
export const fill = { selector: '[name=number]', name: 'TEST_PHONE' }

