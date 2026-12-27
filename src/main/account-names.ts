import { execFile } from 'node:child_process'
import { isMail, type AccountNames, type AccountWho } from '@shared/account'
import { PROVIDERS, type Provider } from '@shared/provider-switch'

// 계정마다 로그인한 사람. 각 CLI가 공식으로 알려 주는 명령으로만 얻는다: 인증 파일·토큰·키체인은 열지 않고, 모델도 부르지 않는다.
// - Claude: `claude auth status --json`
// - GPT: codex app-server의 account/read (usage/codex.ts)
// - Gemini: agy는 `agy login --status`가 적는 글. 옛 gemini CLI는 대화형 /about뿐이라 알 수 없다
// 얻지 못하면 unknown이다: 짐작하지 않는다. 메일 주소는 메모리에만 두고 저장하거나 기록에 남기지 않는다.

const TIMEOUT_MS = 10_000
/** 확인한 이름을 다시 묻지 않는 시간. 로그인하지 않은 것은 늘 다시 본다 (방금 로그인했을 수 있다) */
const KEEP_MS = 60_000
const UNKNOWN: AccountWho = { state: 'unknown' }

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const plan = (v: unknown): { plan?: string } => (typeof v === 'string' && /^[\w .+-]{1,40}$/.test(v) && v !== 'unknown' ? { plan: v } : {})
const login = (v: unknown): { login?: string } => (isMail(v) ? { login: v } : {})

/** `claude auth status --json`: { loggedIn, email?, subscriptionType?, ... }. 로그인하지 않았으면 종료 코드 1과 함께 loggedIn: false */
export function parseClaudeAuth(out: string): AccountWho {
  try {
    const o = obj(JSON.parse(out))
    if (o?.loggedIn === false) return { state: 'login-required' }
    return o?.loggedIn === true ? { state: 'ok', ...login(o.email), ...plan(o.subscriptionType) } : UNKNOWN
  } catch {
    return UNKNOWN
  }
}

/** account/read: { account: { type: 'chatgpt', email, planType } | { type: 'apiKey' } | null, requiresOpenaiAuth } */
export function parseCodexAccount(result: unknown): AccountWho {
  const r = obj(result)
  if (!r || !('account' in r)) return UNKNOWN
  const a = obj(r.account)
  if (!a) return r.requiresOpenaiAuth === false ? UNKNOWN : { state: 'login-required' }
  return { state: 'ok', ...login(a.email), ...(a.type === 'apiKey' ? { plan: 'API key' } : plan(a.planType)) }
}

/** `agy login --status`: 종료 코드 0이면 로그인됨. 이름은 "Signed in as <메일>" 모양일 때만 쓴다 */
export function parseAgyStatus(code: number | null, out: string): AccountWho {
  if (code === null) return UNKNOWN
  if (code) return { state: 'login-required' }
  const m = /\b(?:signed|logged) in as:?\s+([^\s@]+@[^\s()]+)/i.exec(out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''))
  return { state: 'ok', ...login(m?.[1].replace(/[.,;]+$/, '')) }
}

/** 명령을 돌려 글과 종료 코드를 받는다. 띄우지 못했거나 시간이 지났으면 code가 null */
export function run(bin: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    execFile(bin, args, { env, cwd: env.HOME, timeout: TIMEOUT_MS, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      const code = !err ? 0 : typeof err.code === 'number' ? err.code : null
      resolve({ code, out: `${stdout}${stderr && !stdout ? stderr : ''}` })
    }).stdin?.end()
  })
}

export interface NamesDeps {
  /** 등록된 계정 이름 (계정을 하나만 쓰는 AI면 하나) */
  names(agent: Provider): string[]
  read(agent: Provider, name: string): Promise<AccountWho>
  now?: () => number
}

/** 계정 화면을 열 때마다 묻는다. 겹친 물음은 하나로 합치고, 한 계정이 실패해도 나머지는 보인다 */
export class AccountNamer {
  private known = new Map<string, { who: AccountWho; at: number }>()
  private asking = new Map<string, Promise<AccountWho>>()
  constructor(private d: NamesDeps) {}

  async all(): Promise<AccountNames> {
    const of = async (agent: Provider) => Object.fromEntries(await Promise.all(this.d.names(agent).map(async (n) => [n, await this.one(agent, n)] as const)))
    const [claude, codex, gemini] = await Promise.all(PROVIDERS.map(of))
    return { claude, codex, gemini }
  }

  private one(agent: Provider, name: string): Promise<AccountWho> {
    const key = `${agent}/${name}`
    const now = this.d.now ?? Date.now
    const k = this.known.get(key)
    if (k?.who.state === 'ok' && now() - k.at < KEEP_MS) return Promise.resolve(k.who)
    const running = this.asking.get(key)
    if (running) return running
    const p = this.d.read(agent, name)
      .catch((): AccountWho => UNKNOWN)
      .then((who) => (this.known.set(key, { who, at: now() }), who))
      .finally(() => this.asking.delete(key))
    this.asking.set(key, p)
    return p
  }
}
