// 실제 엔진(ego lite·Electron 내장 브라우저)에서 다른 출처 iframe 조작을 확인하는 시나리오 (scripts/iframe-e2e.mjs가 실행).
// 로컬 테스트 페이지만 쓴다. 키체인은 가짜 저장소.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserAgent } from '../../src/main/browser-agent'
import { SecretUses } from '../../src/main/secret-use'
import { SecretSites } from '../../src/main/secret-sites'
import type { TabProvider } from '../../src/main/agent-tab'

const actor = { id: 'e2e-iframe', title: 'iframe e2e' }
const all = (r: { content: { type: string; text?: string }[] }) => r.content.map((c) => c.text ?? '').join('\n')
const refOf = (t: string, name: string) => {
  const l = t.split('\n').find((x) => /^\[[^\]]+\] /.test(x.trim()) && x.includes(`"${name}"`))
  const m = l && /^\[([^\]]+)\]/.exec(l.trim())
  if (!m) throw new Error(`요소 없음: ${name}\n${t}`)
  return m[1]
}

export async function runScenario(provider: TabProvider, url: string, log: (s: string) => void): Promise<boolean> {
  const dir = mkdtempSync(join(tmpdir(), 'iframe-e2e-'))
  const uses = new SecretUses(join(dir, 'secret-use.jsonl'))
  const ag = new BrowserAgent(() => provider, () => {}, { allowed: (n) => n === 'TEST_CARD_CVC', read: async () => '9z7' }, uses, new SecretSites(join(dir, 'secret-sites.json')))
  let ok = true
  const step = async (name: string, fn: () => Promise<void>) => {
    const t = Date.now()
    try {
      await fn()
      log(`PASS ${name} (${Date.now() - t}ms)`)
    } catch (e) {
      ok = false
      log(`FAIL ${name}: ${(e as Error).message.slice(0, 1500)}`)
    }
  }
  let snap = ''
  const must = (r: { isError?: boolean; content: { type: string; text?: string }[] }) => {
    if (r.isError) throw new Error(all(r))
    return all(r)
  }
  await step('navigate + iframe 묶음', async () => {
    snap = must(await ag.run(actor, 'browser_navigate', { url }))
    if (!/### \[frame f\d+\] 다른 출처 iframe/.test(snap)) throw new Error(snap)
    log(snap.split('\n').filter((l) => /^\[f\d+:|### \[frame/.test(l.trim())).join('\n'))
  })
  await step('일반 칸 입력 (cardholder)', async () => void must(await ag.run(actor, 'browser_type', { ref: refOf(snap, 'cardholder'), text: '홍길동' })))
  await step('민감 칸 입력 (cardnumber)', async () => void must(await ag.run(actor, 'browser_type', { ref: refOf(snap, 'cardnumber'), text: '4111111111111111' })))
  await step('fill_secret (cvc)', async () => void must(await ag.run(actor, 'browser_fill_secret', { ref: refOf(snap, 'cvc'), name: 'TEST_CARD_CVC' })))
  await step('select (bank)', async () => void must(await ag.run(actor, 'browser_select', { ref: refOf(snap, '선택 국민은행 신한은행'), value: '신한은행' })))
  await step('입력 확인 → 페이지가 본 값', async () => {
    must(await ag.run(actor, 'browser_click', { ref: refOf(snap, '입력 확인') }))
    const f = must(await ag.run(actor, 'browser_find', { text: '입력 결과' }))
    if (!/holder=홍길동 rrnLen=0 ccLen=16 cvcLen=3 bank=sh/.test(f)) throw new Error(f)
  })
  await step('iframe 안 버튼 클릭', async () => {
    must(await ag.run(actor, 'browser_click', { ref: refOf(snap, '구매 확정') }))
    must(await ag.run(actor, 'browser_wait', { text: '상위 결과: PAID' }))
  })
  await step('스크린샷 (iframe 요소)', async () => {
    const r = await ag.run(actor, 'browser_screenshot', { ref: refOf(snap, 'cardnumber') })
    if (r.isError || !r.content.some((c) => c.type === 'image')) throw new Error(all(r))
  })
  return ok
}
