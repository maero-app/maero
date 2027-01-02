// 엔진 e2e 공용: 시험 이름, 도구 호출
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserAgent } from '../../src/main/browser-agent'
import { SecretUses } from '../../src/main/secret-use'
import { SecretSites } from '../../src/main/secret-sites'
import type { TabProvider } from '../../src/main/agent-tab'

export const PORT = process.env.E2E_PORT!
export const BASE = `http://127.0.0.1:${PORT}`
export const TMP = process.env.E2E_TMP!
/** 가짜 비밀값 */
const FAKE: Record<string, string> = { TEST_PASSWORD: 's3cret-value', TEST_PHONE: '01055501234', TEST_CARD_PW2: '47' }
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export function ok(v: unknown, why: string): asserts v {
  if (!v) throw new Error(why)
}

export function kit(provider: () => TabProvider) {
  // 시험 페이지는 127.0.0.1, 안쪽 iframe은 localhost다
  const sites = new SecretSites(join(TMP, 'secret-sites.json'))
  const ready = (async () => { for (const n of Object.keys(FAKE)) for (const h of ['127.0.0.1', 'localhost']) await sites.add(n, h) })()
  const ag = new BrowserAgent(provider, () => {}, { allowed: (n) => n in FAKE, read: async (n) => FAKE[n] }, new SecretUses(join(TMP, 'secret-use.jsonl')), sites)
  const call = async (id: string, m: string, p: object = {}, limit = 20000) => {
    await ready
    const t = Date.now()
    const r = await Promise.race([ag.run({ id: 'e2e-' + id, title: 'e2e ' + id }, 'browser_' + m, p as Record<string, unknown>), sleep(limit).then(() => null)])
    if (!r) throw new Error(`${m}: ${limit}ms 안에 응답 없음`)
    return { text: r.content.map((c) => (c.type === 'text' ? c.text : `[image ${c.data.length}]`)).join('\n'), err: !!r.isError, ms: Date.now() - t }
  }
  return { ag, call }
}

export type Kit = ReturnType<typeof kit>

const tests: [string, () => Promise<void>][] = []
export const test = (name: string, fn: () => Promise<void>) => void tests.push([name, fn])
export async function runAll(): Promise<number> {
  let bad = 0
  for (const [name, fn] of tests.filter(([n]) => n.includes(process.env.E2E_ONLY ?? ''))) {
    const t = Date.now()
    let line = ''
    try {
      await Promise.race([fn(), sleep(40000).then(() => Promise.reject(new Error('시험 시간 초과')))])
      line = `ok   ${name} (${Date.now() - t}ms)`
    } catch (e) {
      bad++
      line = `FAIL ${name}: ${String((e as Error).message).slice(0, 700)}`
    }
    console.log(line)
    if (process.env.E2E_LOG) appendFileSync(process.env.E2E_LOG, line + '\n')
  }
  return bad
}
