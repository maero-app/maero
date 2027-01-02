import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DATA_DIR, ensureDir } from './paths'
import { isUntrusted, readSealed, writeSealed } from './sealed'
import { canWrite } from './write-guard'
import type { SecretSitesState, SiteProblem } from '@shared/types'

/**
 * 비밀값마다 넣어도 되는 사이트 (browser_fill_secret). 묻는 창은 없다:
 * - 비어 있는 값은 처음 넣은 사이트에 저절로 묶이고, 그 뒤 다른 사이트에는 넣지 않는다.
 * - 더하고 지우는 길은 앱 창의 설정(index.ts의 perm:secret-site-* IPC)뿐이다. 에이전트 도구와 폰에는 없다.
 * - 파일은 서명하고(sealed.ts) 에이전트가 읽거나 고치지 못하게 막는다(guard-files.ts). 앱 밖에서 바뀌었거나 읽지 못하면 아무 데도 넣지 않는다.
 * 기준은 정확한 호스트 이름이다. 하위 도메인은 사용자가 `*.example.com`이라고 적은 것만 되고, 여러 사람이 하위 주소를 나눠 쓰는 도메인은 그렇게 적을 수 없다.
 */
export const SECRET_SITES_FILE = join(DATA_DIR, 'secret-sites.json')

const NAME = /^[A-Z0-9_]{1,64}$/
const MAX_SITES = 50
const LABEL = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?$/
const IP = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/

/** 주소의 호스트 이름 (소문자, 한글 도메인은 xn--). 읽지 못하면 '' */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/\.$/, '')
  } catch {
    return ''
  }
}

/** 사용자가 적은 사이트를 저장할 모양으로. 주소를 통째로 붙여 넣어도 된다. 틀리면 null */
export function parseSite(input: unknown): string | null {
  let t = typeof input === 'string' ? input.trim() : ''
  if (!t || t.length > 2000 || /\s/.test(t)) return null
  const wild = t.startsWith('*.')
  if (wild) t = t.slice(2)
  if (t.includes('*')) return null
  let u: URL
  try {
    u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`)
  } catch {
    return null
  }
  const h = u.hostname.replace(/\.$/, '')
  if (u.username || u.password || !h || h.length > 253) return null
  if (wild) return !IP.test(h) && h.includes('.') && h.split('.').every((l) => LABEL.test(l)) ? `*.${h}` : null
  return h === 'localhost' || IP.test(h) || (h.includes('.') && h.split('.').every((l) => LABEL.test(l))) ? h : null
}

/** 여러 사람이 하위 주소를 나눠 쓰는 도메인인가 (github.io, co.kr …). 알 수 없으면 true를 준다 */
export type SharedDomain = (domain: string) => Promise<boolean>

/** 공개 목록(Public Suffix List)에 없지만 가입자마다 하위 주소를 주는 곳 */
const TENANTS = ['tistory.com', 'sharepoint.com', 'atlassian.net', 'zendesk.com', 'slack.com', 'imweb.me', 'modoo.at']

/**
 * Chromium에 든 Public Suffix List로 가린다: 브라우저는 그런 도메인 전체에 쓰이는 쿠키를 받지 않는다. 새 의존성도 따로 둘 목록도 필요 없다.
 * set은 창 없는 임시 세션에 쿠키를 넣어 보고 받아 주면 true. 답이 뻔한 둘을 먼저 물어 이 방법이 통하는지 보고, 통하지 않으면 모두 나눠 쓰는 곳으로 본다
 */
export function sharedByCookie(set: (url: string, domain: string) => Promise<boolean>): SharedDomain {
  const takes = (d: string) => set(`https://maero-probe.${d}/`, d).catch(() => false)
  let works: Promise<boolean> | null = null
  return async (domain) => {
    if (TENANTS.includes(domain)) return true
    works ??= Promise.all([takes('example.com'), takes('github.io'), takes('co.kr')]).then(([a, b, c]) => a && !b && !c)
    if (await works) return !(await takes(domain))
    works = null
    return true
  }
}

type Sites = Record<string, string[]>
export type SiteVerdict = { ok: true; wild?: string } | { ok: false; why: string }

const BROKEN = '비밀값을 넣을 사이트 목록이 마에로 밖에서 바뀌었거나 읽을 수 없어 넣지 않았습니다. 사용자가 설정 › 고급 › 비밀값을 넣을 사이트에서 확인해야 합니다'
/** wild(`*.example.com`) 아래의 호스트인가. example.com 자신은 아니다 */
const under = (host: string, wild: string) => host.endsWith(wild.slice(1)) && host.length > wild.length - 1

export class SecretSites {
  /** 묶어 두었지만 아직 넣은 것이 확인되지 않은 이름 → 사이트와, 그것을 믿고 넣는 중인 수 */
  private trying = new Map<string, { host: string; n: number }>()

  constructor(
    private file = SECRET_SITES_FILE,
    private shared: SharedDomain = async () => true
  ) {}

  /** 믿을 수 있는 목록. 앱 밖에서 바뀌었거나 읽지 못하면 null (아무 데도 넣지 않는다) */
  private read(): Sites | null {
    const j = readSealed(this.file)
    if (isUntrusted(this.file)) return null
    if (!j) return existsSync(this.file) ? null : {}
    return this.parse(j)
  }
  /** 모양이 하나라도 틀리면 null: 일부만 읽으면 묶여 있던 값이 풀린 것으로 보인다 */
  private parse(j: Record<string, unknown>): Sites | null {
    const s = j.sites
    if (!s || typeof s !== 'object' || Array.isArray(s)) return null
    const all = Object.entries(s)
    if (!all.every(([n, l]) => NAME.test(n) && Array.isArray(l) && l.every((x) => typeof x === 'string' && parseSite(x) === x))) return null
    return Object.fromEntries(all) as Sites
  }
  private save(sites: Sites): void {
    if (!canWrite()) throw new Error('이 마에로는 끝나는 중이라 저장하지 않습니다')
    ensureDir(dirname(this.file))
    writeSealed(this.file, { sites: Object.fromEntries(Object.entries(sites).filter(([, l]) => l.length)) })
  }

  /** 지금 이 호스트에 넣어도 되는가. 비어 있으면 된다 (넣을 때 묶는다) */
  private look(name: string, host: string): SiteVerdict {
    const all = this.read()
    if (!all) return { ok: false, why: BROKEN }
    const list = all[name] ?? []
    if (!list.length || list.includes(host)) return { ok: true }
    const wild = list.find((s) => s.startsWith('*.') && under(host, s))
    if (wild) return { ok: true, wild }
    const sites = list.slice(0, 5).join(', ') + (list.length > 5 ? ' …' : '')
    return { ok: false, why: `비밀값 ${name}: 입력칸의 사이트(${host})가 허용된 사이트(${sites})가 아니라서 넣지 않았습니다. 주소가 맞는지 먼저 확인하세요. 꼭 써야 하는 사이트면 사용자가 설정 › 고급 › 비밀값을 넣을 사이트에서 더해야 합니다 (에이전트는 바꿀 수 없음)` }
  }

  /** 키체인을 읽기 전에 본다. 하위 도메인으로 허용된 것이면 그 사이에 나눠 쓰는 도메인이 끼어 있지 않은지도 본다 (`*.example.com` 아래의 x.user.example.com) */
  async check(name: string, host: string): Promise<SiteVerdict> {
    const v = this.look(name, host)
    if (!v.ok || !v.wild) return v
    const base = v.wild.slice(2)
    for (let d = host; ; d = d.slice(d.indexOf('.') + 1)) {
      if (await this.shared(d)) return { ok: false, why: `여러 사람이 하위 주소를 나눠 쓰는 곳(${d})이라 ${v.wild} 허용으로는 비밀값을 넣지 않았습니다. 사용자가 설정 › 고급 › 비밀값을 넣을 사이트에서 ${host}를 따로 더해야 합니다` }
      if (d === base || !d.includes('.')) return v
    }
  }

  /**
   * 넣기 바로 앞에서 한 번 더 보고, 비어 있으면 이 사이트에 묶는다 (기다림 없이 한 번에: 두 대화가 함께 넣어도 먼저 온 쪽만 묶인다).
   * ok를 받았으면 settle이나 undo를 꼭 한 번 부른다. 저장하지 못하면 던진다. 묶지 못한 값을 넣으면 다음에 다른 사이트에도 들어가기 때문이다.
   */
  claim(name: string, host: string): SiteVerdict & { bound?: boolean } {
    const v = this.look(name, host)
    if (!v.ok) return v
    const all = this.read()!
    if (all[name]?.length) {
      const t = this.trying.get(name)
      if (t) t.n++
      return v
    }
    this.save({ ...all, [name]: [host] })
    this.trying.set(name, { host, n: 1 })
    return { ok: true, bound: true }
  }
  /** 넣었다: 묶은 것을 굳힌다 */
  settle(name: string): void {
    this.trying.delete(name)
  }
  /** 넣지 못했다: 방금 묶은 것이면 되돌린다. 그사이 다른 대화가 넣었거나 넣는 중이거나 사용자가 바꿨으면 그대로 둔다 */
  undo(name: string): void {
    const t = this.trying.get(name)
    if (!t || --t.n > 0) return
    this.trying.delete(name)
    const all = this.read()
    if (all && all[name]?.length === 1 && all[name][0] === t.host) this.save({ ...all, [name]: [] })
  }

  // ── 설정 화면 (앱 창만) ──

  /** names: 목록에 없어도 보여 줄 이름 (쓴 적이 있는 값) */
  state(names: string[] = []): SecretSitesState {
    const all = this.read()
    const shown = all ?? this.parse(readSealed(this.file) ?? {}) ?? {}
    return { broken: !all, items: [...new Set([...Object.keys(shown), ...names])].sort().map((name) => ({ name, sites: shown[name] ?? [] })) }
  }
  async add(name: unknown, input: unknown): Promise<SiteProblem | null> {
    if (typeof name !== 'string' || !NAME.test(name)) return 'name'
    const site = parseSite(input)
    if (!site) return 'site'
    if (site.startsWith('*.') && (await this.shared(site.slice(2)))) return 'shared'
    const all = this.read()
    if (!all) return 'broken'
    const list = all[name] ?? []
    if (list.length >= MAX_SITES) return 'many'
    this.trying.delete(name)
    if (!list.includes(site)) this.save({ ...all, [name]: [...list, site] })
    return null
  }
  remove(name: unknown, site: unknown): SiteProblem | null {
    const all = this.read()
    if (!all) return 'broken'
    if (typeof name !== 'string' || !Object.hasOwn(all, name)) return null
    this.trying.delete(name)
    this.save({ ...all, [name]: all[name].filter((s) => s !== site) })
    return null
  }
  /** 사용자가 바뀐 목록을 보고 그대로 쓰기로 했다. 읽을 수 없는 파일이면 빈 목록으로 시작한다 */
  trust(): void {
    if (this.read()) return
    const now = this.parse(readSealed(this.file) ?? {}) ?? {}
    this.save(now) // 새로 서명하면 믿을 수 없는 상태가 풀린다
  }
}
