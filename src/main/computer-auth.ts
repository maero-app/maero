import { SECRET_FIELD, isLocalAuthApp } from './computer-policy'
import { registerHint } from './secrets'
import { fillLocalAuth, type LocalAuthDeps, type LocalAuthSeen } from './computer-local-auth'

/**
 * macOS 인증창(SecurityAgent: Touch ID·비밀번호). 에이전트가 할 수 있는 일은 읽기, "암호 사용…" 버튼 클릭, computer_fill_auth뿐이다.
 * 승인 카드는 띄우지 않는다. 맥 암호 입력을 물을지는 규칙 한 줄(shared/approval-mode.ts)에 적는다.
 *
 * - computer_fill_auth는 값을 받지 않는다(name은 MAC_LOGIN_PASSWORD 고정). 값은 이 프로세스가 키체인에서 읽어 엔진에 바로 넣고 지운다.
 *   엔진 응답·오류 텍스트는 값이 섞일 수 있어 에이전트에 돌려주지 않고 로그에도 남기지 않는다. 값·길이는 어디에도 쓰지 않는다.
 * - 입력 직전에 (1) 맨 앞 앱이 인증창이고 (2) 보안 텍스트 필드와 이 맥 사용자 계정 이름이 보이는지 검사한다.
 * - 새 인증창(coreautha)은 따로 검사하고 넣는다 (computer-local-auth.ts). 거기서는 클릭도 안 된다.
 * - 의존성은 모두 주입한다(AuthDeps): 단위 테스트는 목으로 돌리고 실제 인증창·키체인은 건드리지 않는다.
 */

export const AUTH_SECRET_NAME = 'MAC_LOGIN_PASSWORD'
const AUTH_BUNDLE = 'com.apple.securityagent'
/** 시스템 설정이 직접 띄우는 인증 시트: 비밀번호 입력(fill)에서만, 트리 검사를 통과할 때만 받는다 */
const SETTINGS_SHEET_BUNDLE = 'com.apple.systempreferences'
/** `lsappinfo info -only bundleid` 출력에서 번들 ID (형식: `bundleID="com.apple.x"`) */
export function parseBundleId(out: string): string | null {
  return /"?(?:bundleID|CFBundleIdentifier)"?\s*=\s*"([^"]+)"/i.exec(out)?.[1] ?? null
}

/** 트리 텍스트에서 element_index 줄을 찾는다. 엔진의 줄 형식을 몰라도 "번호로 시작하는 줄"이면 읽는다 */
export function lookupElement(tree: string | undefined, index: unknown): { name: string; role: string; line: string } | null {
  if (!tree || index === undefined || index === null || index === '') return null
  const n = String(index).trim()
  if (!/^\d+$/.test(n)) return null
  const re = new RegExp(`^\\s*[\\[(#]?${n}[\\])]?(?:[\\s:.\\-]+)(.*)$`)
  for (const raw of tree.split('\n')) {
    const m = re.exec(raw)
    if (!m) continue
    const rest = m[1].trim()
    const q = /"([^"]*)"|'([^']*)'|“([^”]*)”/.exec(rest)
    const name = (q ? q[1] ?? q[2] ?? q[3] : '') || ''
    const before = q ? rest.slice(0, q.index) : rest
    const role = before.replace(/^AX/, '').trim().split(/\s{2,}|[:(,]/)[0].slice(0, 40).trim()
    const fallbackName = q ? '' : rest.slice(role.length).replace(/^[\s:,-]+/, '').slice(0, 80)
    return { name: (name || fallbackName).slice(0, 80), role, line: rest.slice(0, 160) }
  }
  return null
}

/** 시스템 설정 인증 시트의 확인 버튼 (다국어) */
export const CONFIRM_BUTTON = /^(설정 수정|잠금 해제|확인|허용|modify settings|unlock|ok|allow)$/i
const SHEET_ROLE = /(^|\s)(시트|sheet|AXSheet)(\s|$)/i
const SHEET_PROMPT = /수정하려고 합니다|변경하려고 합니다|wants to (modify|make changes)|is trying to (modify|make changes)|암호를 입력|enter your password|Touch ID/i

/** 버튼 줄의 element_index와 이름 */
function buttonLines(tree: string): { index: string; name: string }[] {
  const out: { index: string; name: string }[] = []
  for (const l of tree.split('\n')) {
    const m = /^\s*[\[(#]?(\d+)[\])]?[\s:.\-]+(?:button|버튼)\s+(.*)$/i.exec(l)
    if (!m) continue
    out.push({ index: m[1], name: m[2].replace(/^["“'‘]|["”'’]$/g, '').replace(/\s*\(.*$/, '').trim() })
  }
  return out
}

export interface DialogCheck {
  ok: boolean
  error?: string
  secureIndex?: string
  /** 시스템 설정 시트의 확인 버튼 */
  confirmIndex?: string
}

/**
 * 시스템 설정이 직접 띄운 인증 시트인가: 시트 역할 + 인증 문구 + 보안 텍스트 필드 + 확인 버튼 +
 * 사용자 이름 필드 값이 현재 사용자(whoami)와 정확히 같을 때만 인정한다.
 */
export function checkSettingsSheet(tree: string, user: { username: string }): DialogCheck {
  const lines = tree.split('\n')
  if (!lines.some((l) => SHEET_ROLE.test(l.replace(/^\s*[\[(#]?\d+[\])]?[\s:.\-]+/, '').split(/[(":]/)[0] ?? ''))) return { ok: false, error: '시스템 설정 창에 인증 시트가 없습니다' }
  if (!SHEET_PROMPT.test(tree)) return { ok: false, error: '시트에 인증 문구가 없습니다' }
  const secureIndex = findSecureFieldIndex(tree)
  if (!secureIndex) return { ok: false, error: '인증 시트에서 비밀번호(보안 텍스트) 필드를 찾지 못했습니다' }
  const confirm = buttonLines(tree).find((b) => CONFIRM_BUTTON.test(b.name))
  if (!confirm) return { ok: false, error: '인증 시트에서 확인 버튼을 찾지 못했습니다' }
  const nameOk = lines.some((l) => {
    if (!/text ?field|텍스트 ?필드/i.test(l) || /secure|보안 텍스트/i.test(l)) return false
    const v = /(?:value|값)\s*[:=]\s*([^,\n]+?)\s*(?:,|$)/i.exec(l)?.[1]?.replace(/^["“']|["”']$/g, '').trim()
    return !!v && v.toLowerCase() === user.username.toLowerCase()
  })
  if (!nameOk) return { ok: false, error: '인증 시트의 사용자 이름이 이 맥의 사용자 계정과 일치하지 않습니다' }
  return { ok: true, secureIndex, confirmIndex: confirm.index }
}

/** Touch ID 창의 "암호 사용…" 버튼 */
const USE_PASSWORD_BUTTON = /암호 사용|use password|enter password|비밀번호 사용/i

export interface AuthDeps {
  /** 등록 여부와 키체인 값 읽기 (secrets.ts keychainStore) */
  secrets: { allowed(name: string): boolean; read(name: string): Promise<string> }
  /** 키체인에 항목이 있는지 (값은 읽지 않는다) */
  hasSecret(name: string): Promise<boolean>
  /** 지금 맨 앞 앱의 번들 ID */
  frontmostBundle(): Promise<string | null>
  /** 인증창의 접근성 트리 텍스트 (IDE 내부용, 에이전트에 그대로 주지 않는다) */
  readDialog(bundle: string): Promise<string>
  /** 보안 필드에 값을 넣고 확인까지(confirmIndex가 있으면 그 버튼 클릭, 없으면 Return). 값이 든 텍스트는 돌려주지 않는다 */
  fill(bundle: string, secureIndex: string, secret: string, confirmIndex?: string): Promise<{ ok: boolean }>
  /** 확인 뒤 인증창이 아직 떠 있는지 */
  stillOpen(bundle: string): Promise<boolean>
  /** 새 인증창(coreautha) */
  localAuth: LocalAuthDeps
  /** 이 세션이 승인을 물을 때 본 coreautha 창을 꺼내고 잊는다 */
  takeSeen(chatId: string): LocalAuthSeen | null
  user(): { username: string; realName?: string } | Promise<{ username: string; realName?: string }>
  log(rec: Record<string, unknown>): void
  /** 사용자가 맥에서 직접 입력해야 할 때 (폰 알림) */
  attention(msg: string): void
}

export interface AuthResult {
  ok: boolean
  text: string
}

const fail = (text: string): AuthResult => ({ ok: false, text })

/** 인증창 트리에서 보안 텍스트 필드의 element_index를 찾는다 ("암호 사용…" 같은 버튼은 제외) */
export function findSecureFieldIndex(tree: string): string | null {
  const lines = tree.split('\n')
  const idx = (l: string) => /^\s*[\[(#]?(\d+)[\])]?[\s:.\-]/.exec(l)?.[1] ?? null
  for (const l of lines) if ((/secure|보안 텍스트/i.test(l) && /text ?field|텍스트 ?필드|field|필드/i.test(l) || /^\s*\W*\d+\W+secure/i.test(l)) && idx(l)) return idx(l)
  for (const l of lines) if (idx(l) && SECRET_FIELD.test(l) && /text ?field|textfield|입력란|텍스트 ?필드|edit/i.test(l) && !/button|버튼/i.test(l)) return idx(l)
  return null
}

/** 인증창이 맞는지: 보안 필드가 있고, 이 맥 사용자 계정(계정명 또는 전체 이름)이 보여야 한다 */
export function checkAuthDialog(tree: string, user: { username: string; realName?: string }): DialogCheck {
  const secureIndex = findSecureFieldIndex(tree)
  if (!secureIndex) return { ok: false, error: '인증창에서 비밀번호(보안 텍스트) 필드를 찾지 못했습니다' }
  const low = tree.toLowerCase()
  const names = [user.username, user.realName].filter((n): n is string => !!n && n.length >= 2).map((n) => n.toLowerCase())
  if (!names.some((n) => low.includes(n))) return { ok: false, error: '인증창의 사용자 이름이 이 맥의 사용자 계정과 일치하지 않습니다' }
  return { ok: true, secureIndex }
}

/** 이 element_index가 인증창의 "암호 사용…" 버튼인가 (트리에서 찾아 이름·역할로 판정) */
export function isUsePasswordButton(tree: string, index: unknown): boolean {
  const el = lookupElement(tree, index)
  return !!el && USE_PASSWORD_BUTTON.test(el.name) && /button|버튼/i.test(`${el.role} ${el.line}`)
}

type Caller = { id: string; title: string }
const base = (caller: Caller, action: string) => ({ ts: new Date().toISOString(), chat: caller.id, actor: caller.title, event: 'auth', tool: 'auth_dialog', action })

/** 맨 앞 인증창과 그 트리. sheet면 시스템 설정이 직접 띄운 시트도 받는다 */
async function dialogNow(deps: AuthDeps, sheet: boolean): Promise<{ ok: true; bundle: string; tree: string; sheet?: DialogCheck } | { ok: false; error: string }> {
  const front = (await deps.frontmostBundle().catch(() => null))?.toLowerCase() ?? null
  if (front !== AUTH_BUNDLE && !(sheet && front === SETTINGS_SHEET_BUNDLE)) return { ok: false, error: `맨 앞 창이 macOS 인증창이 아닙니다 (${front ?? '알 수 없음'})` }
  let tree = ''
  try {
    tree = await deps.readDialog(front)
  } catch {
    return { ok: false, error: '인증창을 읽지 못했습니다' }
  }
  // 시스템 설정 시트는 시트 구조(보안 필드·확인 버튼·현재 사용자 이름)가 맞을 때만 인증창으로 인정한다
  if (front === SETTINGS_SHEET_BUNDLE) {
    const check = checkSettingsSheet(tree, await deps.user())
    if (!check.ok) return { ok: false, error: `맨 앞 시스템 설정 창이 인증 시트가 아닙니다: ${check.error}` }
    return { ok: true, bundle: front, tree, sheet: check }
  }
  return { ok: true, bundle: front, tree }
}

/** 인증창 클릭 검사: 맨 앞이 인증창이고 이 번호가 "암호 사용…" 버튼일 때만. null이면 눌러도 된다 */
export async function checkAuthClick(deps: AuthDeps, caller: Caller, args: Record<string, unknown>): Promise<string | null> {
  const why = async (): Promise<string | null> => {
    if (isLocalAuthApp(args.app)) return '이 인증창에서는 버튼을 누를 수 없습니다. 읽기와 computer_fill_auth만 됩니다'
    if (args.x !== undefined || args.y !== undefined || args.element_index === undefined) return '인증창에서는 element_index로 "암호 사용…" 버튼만 누를 수 있습니다 (좌표 클릭 불가)'
    const d = await dialogNow(deps, false)
    if (!d.ok) return d.error
    return isUsePasswordButton(d.tree, args.element_index) ? null : '그 요소는 "암호 사용…" 버튼이 아닙니다. 인증창에서는 이 버튼만 누를 수 있습니다 (화면을 다시 읽어 element_index를 확인하세요)'
  }
  const no = await why()
  deps.log({ ...base(caller, 'click-use-password'), ok: !no, result: no ? 'target-rejected' : 'clicked' })
  return no
}

/** computer_fill_auth */
export async function fillAuth(deps: AuthDeps, caller: Caller, args: Record<string, unknown>): Promise<AuthResult> {
  const rec = base(caller, 'fill-password')
  const reject = (why: string, result = 'bad-args'): AuthResult => {
    deps.log({ ...rec, ok: false, blocked: why, result })
    return fail(`거부됨: ${why}`)
  }
  const fillFailed = (): AuthResult => {
    deps.log({ ...rec, ok: false, result: 'fill-failed' })
    return fail('입력하지 못했습니다. 인증창 상태가 바뀌었을 수 있습니다. 다시 시도하지 말고 사용자에게 알리세요')
  }
  const submitted = (window: 'open' | 'closed' | 'unknown'): AuthResult => {
    deps.log({ ...rec, ok: true, result: window === 'closed' ? 'submitted' : `submitted-${window === 'open' ? 'still-open' : 'unknown'}` })
    if (window === 'closed') return { ok: true, text: '비밀번호를 입력하고 확인했습니다. computer_get_app_state로 시스템 설정 상태를 확인하세요' }
    if (window === 'open') return { ok: true, text: '비밀번호를 입력하고 확인을 눌렀지만 인증창이 아직 열려 있습니다 (처리 중이거나 인증 실패). 다시 시도하지 말고 사용자에게 알리세요' }
    return { ok: true, text: '비밀번호를 입력하고 확인을 눌렀지만 인증창이 닫혔는지 확인하지 못했습니다. 다시 시도하지 말고 computer_get_app_state로 상태를 확인하세요' }
  }
  // 에이전트는 값을 넘길 수 없다. 허용 인자는 name(고정값)뿐
  for (const k of Object.keys(args)) if (k !== 'name') return reject('computer_fill_auth는 값을 받지 않습니다 (인자 없이 부르세요)')
  if (args.name !== undefined && args.name !== AUTH_SECRET_NAME) return reject(`name은 ${AUTH_SECRET_NAME}만 쓸 수 있습니다`)
  if (!deps.secrets.allowed(AUTH_SECRET_NAME) || !(await deps.hasSecret(AUTH_SECRET_NAME))) {
    deps.attention('맥 로그인 비밀번호가 등록되지 않았어요. 맥에서 직접 입력해 주세요')
    return reject(`비밀번호가 등록되지 않음 · ${registerHint(AUTH_SECRET_NAME)}. 등록 전에는 사용자에게 맥에서 직접 입력하도록 요청하세요`, 'no-secret')
  }
  const front = await deps.frontmostBundle().catch(() => null)
  // 승인 카드를 누르면 마에로가 앞으로 나온다. 승인을 물을 때 본 coreautha 창이 있으면 그 창으로 이어 간다
  const covered = !isLocalAuthApp(front) && (await deps.localAuth.frontmostPid().catch(() => null)) === deps.localAuth.selfPid
  const seen = isLocalAuthApp(front) || covered ? deps.takeSeen(caller.id) : null
  if (isLocalAuthApp(front) || seen) {
    const r = await fillLocalAuth(deps.localAuth, seen, () => deps.secrets.read(AUTH_SECRET_NAME))
    if (r.step === 'rejected') return reject(r.error, 'target-rejected')
    if (r.step === 'no-secret') {
      deps.attention('맥 로그인 비밀번호를 읽지 못했어요. 맥에서 직접 입력해 주세요')
      return reject(`키체인에서 ${AUTH_SECRET_NAME}을 읽지 못했습니다`, 'read-failed')
    }
    return r.step === 'submitted' ? submitted(r.window) : fillFailed()
  }
  // 입력 직전 검사: 맨 앞이 인증창이고 이 맥 사용자 계정이 보이는 보안 필드가 있어야 한다
  const d = await dialogNow(deps, true)
  if (!d.ok) return reject(d.error, 'target-rejected')
  const check = d.sheet ?? checkAuthDialog(d.tree, await deps.user())
  if (!check.ok) return reject(check.error!, 'target-rejected')

  let secret = ''
  try {
    secret = await deps.secrets.read(AUTH_SECRET_NAME)
  } catch {
    deps.attention('맥 로그인 비밀번호를 읽지 못했어요. 맥에서 직접 입력해 주세요')
    return reject(`키체인에서 ${AUTH_SECRET_NAME}을 읽지 못했습니다`, 'read-failed')
  }
  // 예외 메시지에는 값이 섞일 수 있어 내용을 버린다
  const filled = await deps.fill(d.bundle, check.secureIndex!, secret, check.confirmIndex).catch(() => ({ ok: false }))
  secret = ''
  if (!filled.ok) return fillFailed()
  return submitted((await deps.stillOpen(d.bundle).catch(() => false)) ? 'open' : 'closed')
}
