// 짝 맺기: 링크의 1회용 코드를 상대 맥에 주고 이 맥의 기기 토큰을 받는다
import type { MacPairFail } from '@shared/mac-remote'
import { cleanName, cleanText } from './clean'
import type { PairLink } from './link'
import { issueOf, request, usable, worst, type NetRules } from './transport'
import { isDeviceToken, type MacSecret } from './vault'

export async function pair(link: PairLink, myName: string, rules: NetRules): Promise<{ ok: true; secret: MacSecret } | { ok: false; why: MacPairFail }> {
  const u = usable(link.urls, rules)
  if ('issue' in u) return { ok: false, why: u.issue === 'tailscale-off' ? 'tailscale-off' : 'unsafe-address' }
  const body = Buffer.from(JSON.stringify({ code: link.code, name: myName, kind: 'mac' }))
  const seen: ReturnType<typeof issueOf>[] = []
  for (const url of u.urls) {
    let r
    try {
      r = await request({ url, ca: link.ca }, rules, { method: 'POST', path: '/pair', body, max: 100_000, timeoutMs: 8000 })
    } catch (e) {
      seen.push(issueOf(e))
      continue
    }
    let j: { token?: unknown; name?: unknown; error?: unknown } | null = null
    try {
      j = JSON.parse(r.body.toString('utf8'))
    } catch {
      /* 마에로가 아니다 */
    }
    // 된 주소를 맨 앞에 둔다
    const urls = [url, ...link.urls.filter((x) => x !== url && rules.safe(x))]
    if (r.status === 200 && isDeviceToken(j?.token)) return { ok: true, secret: { name: cleanName(j!.name) || link.name, urls, token: j!.token as string, ...(link.ca ? { ca: link.ca } : {}) } }
    if (r.status === 401) return { ok: false, why: 'expired' }
    if (r.status === 429) return { ok: false, why: 'too-many' }
    if (cleanText(j?.error, 40) === 'same-mac') return { ok: false, why: 'same-mac' }
    seen.push('refused')
  }
  const w = worst(seen)
  return { ok: false, why: w === 'cert' || w === 'app-off' || w === 'mac-off' ? w : 'refused' }
}
