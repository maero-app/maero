import { createHash, randomBytes } from 'node:crypto'
import { registerHint } from './secrets'
import { SECRET_FIELD, checkComputerCall, isFillApp, secretFillRule, secretFillRules, type SecretFillRule } from './computer-policy'

/**
 * computer_fill_secret: 키체인의 비밀값을 허용된 맥 네이티브 앱의 보안 텍스트 칸(AXSecureTextField)에 넣는다.
 *
 * - 앱(번들 ID)과 변수명의 짝은 computer-policy.ts의 SECRET_FILL_ALLOW에 있는 것만. 앱은 엔진이 돌려준 `App=<번들 ID> (pid N)`으로 확인한다.
 * - 넣기 직전에 번들 ID·pid·창 id·창 제목·칸·시트 문구(연결 대상 포함)를 다시 읽어 처음 확인한 것과 다르면 넣지 않는다. 실패 뒤 다시 시도하지 않는다.
 * - 값은 엔진 stdin으로만 간다. 엔진 응답·예외 문구는 값이 섞일 수 있어 버린다. 일반 칸으로 새지 않게 키 입력(type_text) 대체 경로는 두지 않는다.
 * - 입력 뒤 누가 "Show password"를 켜도 값이 새지 않게, 이후 도구 결과는 maskFillApp(구조)과 SecretPrints(지문)로 가린다.
 */

export const MASK = '[가림]'

const SECURE_ROLE = /^(secure text field|보안 텍스트 필드|AXSecureTextField)(?=\s|$)/i
const PLAIN_FIELD_ROLE = /^(text field|text area|search text field|combo box|텍스트 필드|텍스트 영역|검색 텍스트 필드|콤보 상자|AXTextField|AXTextArea|AXComboBox)(?=\s|$)/i
const STATIC_ROLE = /^(static text|text|텍스트|AXStaticText)\s+(?!field|area|필드|영역)/i
const BUTTON_ROLE = /^(button|버튼|AXButton)(?=\s|$)/i
const REVEAL_ROLE = /^(checkbox|check box|체크상자|체크 상자|switch|스위치|toggle|토글|AXCheckBox|AXSwitch)(?=\s|$)/i
const REVEAL_OFF = /Value:\s*(off|0|false|끔)(?=[\s,]|$)/i
const FOCUS_PREFIX = /^The focused UI element is\s+/

interface Line {
  index: string
  body: string
}
function parseLine(raw: string): Line | null {
  const m = /^\s*(\d+)\s+(.*)$/.exec(raw.replace(FOCUS_PREFIX, ''))
  return m ? { index: m[1], body: m[2].trim() } : null
}
/** 상태 묶음(settable 등)과 값을 뺀 칸 설명 */
const stableBody = (body: string): string => body.replace(/\([^)]*\)/, '').replace(/,?\s*Value:.*$/, '').replace(/\s+/g, ' ').trim()

/** "Show password"가 켜져 있는가 (상태를 읽을 수 없으면 켜진 것으로 본다) */
export function passwordRevealed(tree: string): boolean {
  return tree.split('\n').some((raw) => {
    const l = parseLine(raw)
    return !!l && REVEAL_ROLE.test(l.body) && SECRET_FIELD.test(l.body) && !REVEAL_OFF.test(l.body)
  })
}

export interface FillTarget {
  submit?: { index: string; name: string; enabled: boolean }
  /** 보안 칸에 뭔가 들어 있는가 */
  filled: boolean
  /** 처음 확인한 것과 같은 대상인지 비교하는 값 */
  print: string
}
type Checked<T> = ({ ok: true } & T) | { ok: false; error: string }

/** 엔진 트리의 첫 줄에서 번들 ID와 pid */
export function appHeader(tree: string): { bundle: string; pid: string } | null {
  const m = /^App=(\S+) \(pid (\d+)\)\s*(?:\n|$)/.exec(tree)
  return m ? { bundle: m[1], pid: m[2] } : null
}

/** 트리에서 이 element_index가 넣어도 되는 보안 칸인지 보고 대상 정보를 모은다 */
export function inspectTarget(tree: string, windowId: string | null, index: string, rule: SecretFillRule): Checked<{ target: FillTarget }> {
  const no = (error: string) => ({ ok: false as const, error })
  const head = appHeader(tree)
  if (!head || head.bundle !== rule.bundle) return no('앱의 번들 ID를 확인하지 못했거나 허용된 앱이 아닙니다')
  if (!windowId) return no('앱의 창을 확인하지 못했습니다')
  const lines = tree
    .split('\n')
    .filter((l) => !FOCUS_PREFIX.test(l))
    .map(parseLine)
    .filter((l): l is Line => !!l)
  const hit = lines.filter((l) => l.index === index)
  if (hit.length !== 1) return no('그 element_index의 칸을 찾지 못했습니다. computer_get_app_state로 다시 읽은 번호를 쓰세요 (computer_query의 번호는 쓸 수 없음)')
  if (!SECURE_ROLE.test(hit[0].body)) return no('그 요소는 보안 텍스트 칸(AXSecureTextField)이 아닙니다. 비밀번호 칸에만 넣을 수 있습니다')
  if (passwordRevealed(tree)) return no('"Show password"(비밀번호 표시)가 켜져 있어 넣지 않습니다. 먼저 끄세요')
  const texts = lines.filter((l) => STATIC_ROLE.test(l.body)).map((l) => l.body.replace(STATIC_ROLE, '').trim())
  const window = /^Window: "(.*)", App: /m.exec(tree)?.[1] ?? ''
  const secure = stableBody(hit[0].body)
  const btn = rule.submitId && lines.find((l) => BUTTON_ROLE.test(l.body) && new RegExp(`\\bID: ${rule.submitId}(?=[\\s,]|$)`).test(l.body))
  return {
    ok: true,
    target: {
      submit: !btn ? undefined : {
        index: btn.index,
        name: stableBody(btn.body).replace(BUTTON_ROLE, '').replace(/\s*\b(ID|Description):.*$/, '').trim().slice(0, 40) || '확인',
        enabled: !/^\S+\s+\([^)]*disabled/i.test(btn.body)
      },
      filled: /Value:\s*\S/.test(hit[0].body),
      print: JSON.stringify([head.bundle, head.pid, windowId, window, index, secure, lines[0]?.body ?? '', texts])
    }
  }
}

/** 허용 앱의 도구 결과에서 비밀번호 칸 값(가림점 개수 포함)을 가린다. dropImages면 화면에 값이 보일 수 있어 스크린샷도 빼야 한다 */
export function maskFillApp(app: unknown, text: string): { text: string; dropImages: boolean } {
  if (!isFillApp(app) && !isFillApp(appHeader(text)?.bundle)) return { text, dropImages: false }
  if (/^\s*[{[]/.test(text)) return { text: maskJson(text), dropImages: false }
  const revealed = passwordRevealed(text)
  let exposed = revealed
  const out = text.split('\n').map((raw) => {
    const l = parseLine(raw)
    if (!l) return raw
    const secure = SECURE_ROLE.test(l.body)
    const plain = PLAIN_FIELD_ROLE.test(l.body)
    if (!secure && !(plain && (revealed || SECRET_FIELD.test(stableBody(l.body))))) return raw
    if (plain) exposed = true
    return raw.replace(/Value:.*$/, `Value: ${MASK}`)
  })
  return { text: out.join('\n'), dropImages: exposed }
}

/** computer_query 결과(JSON)용. 어떤 칸인지 애매하면 가린다 */
function maskJson(text: string): string {
  let root: unknown
  try {
    root = JSON.parse(text)
  } catch {
    return text.replace(/("value"\s*:\s*)"(?:[^"\\]|\\.)*"/g, `$1"${MASK}"`)
  }
  const nodes: Record<string, unknown>[] = []
  const walk = (v: unknown): void => {
    if (!v || typeof v !== 'object') return
    if (!Array.isArray(v)) nodes.push(v as Record<string, unknown>)
    Object.values(v).forEach(walk)
  }
  walk(root)
  const label = (n: Record<string, unknown>) => JSON.stringify({ ...n, value: undefined })
  const isField = (n: Record<string, unknown>) => /text ?field|text ?area|combo/i.test(`${String(n.role ?? '')} ${String(n.subrole ?? '')}`)
  const revealed = nodes.some((n) => /checkbox|switch/i.test(String(n.role ?? '')) && SECRET_FIELD.test(label(n)) && !/^(0|off|false)$/i.test(String(n.value ?? '')))
  for (const n of nodes) if ('value' in n && isField(n) && (revealed || SECRET_FIELD.test(label(n)))) n.value = MASK
  return JSON.stringify(root)
}

/** 넣은 값의 지문(길이·글자 합·솔트 해시). 값을 들고 있지 않고도 이후 텍스트에서 그 값을 찾아 가린다. 메모리에만 있다 */
export class SecretPrints {
  private salt = randomBytes(16)
  private prints = new Map<string, { len: number; sum: number }>()

  private hash(s: string): string {
    return createHash('sha256').update(this.salt).update(s).digest('hex')
  }

  add(secret: string): void {
    if (!secret) return
    // 엔진 응답은 JSON일 수 있어 이스케이프된 모양도 함께 찾는다
    const json = JSON.stringify(secret).slice(1, -1)
    for (const v of new Set([secret, json, json.replaceAll('/', '\\/')])) {
      let sum = 0
      for (let i = 0; i < v.length; i++) sum += v.charCodeAt(i)
      this.prints.set(this.hash(v), { len: v.length, sum })
    }
  }

  scrub(text: string): string {
    for (const [hash, p] of this.prints) {
      let out = ''
      let from = 0
      let sum = 0
      for (let i = 0; i < text.length; i++) {
        sum += text.charCodeAt(i)
        if (i - from >= p.len) sum -= text.charCodeAt(i - p.len)
        const start = i - p.len + 1
        if (start < from || sum !== p.sum || this.hash(text.slice(start, i + 1)) !== hash) continue
        out += text.slice(from, start) + MASK
        from = i + 1
        sum = 0
      }
      text = out + text.slice(from)
    }
    return text
  }
}

export interface SecretFillDeps {
  allowed(name: string): boolean
  /** 키체인에 항목이 있는지 (값은 읽지 않는다) */
  hasSecret(name: string): Promise<boolean>
  read(name: string): Promise<string>
  /** 접근성 트리 원문과 현재 창 id (IDE 내부용) */
  readApp(app: string): Promise<{ tree: string; windowId: string | null }>
  /** 보안 칸에 값 설정. unverified = 엔진이 넣은 값을 대조하지 못함 (가려진 칸이라 정상일 수 있다) */
  setValue(bundle: string, index: string, secret: string): Promise<'ok' | 'unverified' | 'failed'>
  click(bundle: string, index: string): Promise<boolean>
  /** 확인→입력 사이에 다른 세션의 호출이 끼어들지 않게 막고 실행한다 */
  exclusive<T>(fn: () => Promise<T>): Promise<T>
  /** 넣기 직전에 값의 지문을 등록한다 */
  remember(secret: string): void
  /** 등록된 값이 들어 있으면 가린다 */
  scrub(text: string): string
  log(rec: Record<string, unknown>): void
}

/** tree는 이미 가린 트리 (호출 쪽이 app-data로 감싸 돌려준다) */
export interface SecretFillResult {
  ok: boolean
  text: string
  tree?: string
}

const ARGS = new Set(['app', 'name', 'element_index', 'submit'])

export async function fillSecret(deps: SecretFillDeps, caller: { id: string; title: string }, args: Record<string, unknown>): Promise<SecretFillResult> {
  const base = { ts: new Date().toISOString(), chat: caller.id, actor: caller.title, event: 'secret-fill', tool: 'fill_secret' }
  let ctx: Record<string, unknown> = {}
  const reject = (why: string, result: string): SecretFillResult => {
    deps.log({ ...base, ...ctx, ok: false, result })
    return { ok: false, text: `거부됨: ${why}` }
  }
  if (Object.keys(args).some((k) => !ARGS.has(k))) return reject('computer_fill_secret은 값을 받지 않습니다 (인자는 app, name, element_index, submit뿐)', 'bad-args')
  const app = typeof args.app === 'string' ? args.app.trim() : ''
  const name = typeof args.name === 'string' ? args.name : ''
  const index = String(args.element_index ?? '').trim()
  if (!app || !name || !/^\d+$/.test(index)) return reject('app, name, element_index(숫자)가 필요합니다', 'bad-args')
  if (args.submit !== undefined && typeof args.submit !== 'boolean') return reject('submit은 true/false여야 합니다', 'bad-args')
  const submit = args.submit === true

  // 금지 앱(키체인·암호 앱·에이전트 앱·IDE·인증창)은 화면을 읽기 전에 거부한다. 나머지 앱은 아래 허용 목록이 거른다
  const policy = checkComputerCall('fill_secret', { app })
  if (!policy.ok) return reject(policy.reason, 'blocked-app')
  if (policy.authDialog) return reject('이 앱에는 비밀값을 넣을 수 없습니다', 'blocked-app')
  if (!secretFillRules().some((r) => r.secrets.includes(name))) return reject('이 변수명은 네이티브 앱 입력 허용 목록에 없습니다', 'not-allowed')
  ctx = { secretName: name, submit }

  let first: { tree: string; windowId: string | null }
  try {
    first = await deps.readApp(app)
  } catch {
    return reject('앱 화면을 읽지 못했습니다', 'read-app-failed')
  }
  const bundle = appHeader(first.tree)?.bundle
  const rule = bundle ? secretFillRule(bundle, name) : null
  if (!rule) return reject('이 앱(번들 ID)과 변수명의 짝은 허용 목록에 없습니다', 'not-allowed')
  ctx = { ...ctx, app: rule.bundle }
  const before = inspectTarget(first.tree, first.windowId, index, rule)
  if (!before.ok) return reject(before.error, 'target-rejected')
  const t = before.target
  if (submit && !rule.submitId) return reject(`${rule.label}은 submit을 지원하지 않습니다. submit 없이 비밀번호만 넣고 버튼은 따로 누르세요`, 'target-rejected')
  if (submit && !t.submit) return reject('확인 버튼을 찾지 못해 submit을 쓸 수 없습니다', 'target-rejected')
  if (!deps.allowed(name) || !(await deps.hasSecret(name))) return reject(`${name}이 키체인에 등록되어 있지 않습니다. ${registerHint(name)}`, 'no-secret')

  return deps.exclusive(async () => {
    const inspect = async () => {
      const r = await deps.readApp(rule.bundle)
      return { raw: r.tree, check: inspectTarget(r.tree, r.windowId, index, rule) }
    }
    let secret = ''
    let outcome: 'ok' | 'unverified' | 'failed'
    try {
      // 값을 먼저 읽어 두고, 대상 확인과 입력 사이의 틈을 가장 짧게 한다
      try {
        secret = await deps.read(name)
      } catch {
        return reject(`키체인에서 ${name}을 읽지 못했습니다`, 'read-failed')
      }
      const now = await inspect().catch(() => null)
      if (!now) return reject('앱 화면을 다시 확인하지 못해 넣지 않았습니다', 'target-changed')
      if (!now.check.ok) return reject(`화면이 바뀌어 넣지 않았습니다: ${now.check.error}`, 'target-changed')
      if (now.check.target.print !== t.print) return reject('앱·창·칸 또는 연결 대상이 바뀌어 넣지 않았습니다', 'target-changed')
      deps.remember(secret)
      outcome = await deps.setValue(rule.bundle, index, secret).catch(() => 'failed' as const)
    } finally {
      secret = ''
    }
    if (outcome === 'failed') {
      deps.log({ ...base, ...ctx, ok: false, result: 'fill-failed' })
      return { ok: false, text: '비밀값을 넣지 못했거나 결과를 확인하지 못했습니다. 다시 시도하지 말고 사용자에게 알리세요' }
    }

    const after = await inspect().catch(() => null)
    const same = !!after?.check.ok && after.check.target.print === t.print
    const confirmed = outcome === 'ok' || (same && after!.check.ok && after!.check.target.filled)
    const exposed = !!after && (deps.scrub(after.raw) !== after.raw || passwordRevealed(after.raw))
    const masked = after && !exposed && appHeader(after.raw)?.bundle === rule.bundle ? maskFillApp(rule.bundle, after.raw).text : undefined
    const done = (result: string, ok: boolean, text: string, withTree = true): SecretFillResult => {
      deps.log({ ...base, ...ctx, ok, result })
      return { ok, text, tree: withTree ? masked : undefined }
    }
    if (exposed) return done('exposed', false, '값을 넣었지만 화면에 비밀번호가 보이는 상태입니다. 화면 내용은 돌려주지 않습니다. 멈추고 사용자에게 알리세요', false)
    if (!confirmed) return done('unverified', false, `${name} 입력을 보냈지만 칸에 들어갔는지 확인하지 못했습니다.${submit ? ' 확인 버튼은 누르지 않았습니다.' : ''} 다시 시도하지 말고 사용자에게 확인을 요청하세요`)
    if (!submit) return done('filled', true, `${name} 값을 비밀번호 칸에 넣었습니다 (값은 표시하지 않음). 확인 버튼은 누르지 않았습니다`)
    const btn = same && after!.check.ok ? after!.check.target.submit : undefined
    if (!btn?.enabled) return done('filled-not-submitted', true, `${name} 값을 넣었지만 화면이 바뀌었거나 확인 버튼이 비활성이라 누르지 않았습니다`)
    if (!(await deps.click(rule.bundle, btn.index).catch(() => false))) return done('submit-failed', false, `${name} 값은 넣었지만 확인 버튼을 누르지 못했습니다`)
    return done('submitted', true, `${name} 값을 넣고 "${btn.name}" 버튼을 눌렀습니다. computer_get_app_state로 결과를 확인하세요. 실패해도 자동으로 다시 시도하지 마세요`, false)
  })
}
