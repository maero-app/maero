/**
 * Mac 화면 제어(computer_*) 도구의 허용 규칙. 순수 함수라 엔진과 상관없이 검사할 수 있다.
 *
 * - 읽기 도구(목록·상태·AX 조회·스크롤)는 아래 차단 앱이 아니면 허용한다.
 * - 쓰기 도구(클릭·입력·키·값 설정 등)는 대상 app이 꼭 있어야 하고, 차단 앱에는 거부한다.
 * - 비밀번호·Touch ID 인증 대화상자(SecurityAgent·coreautha)는 읽기·"암호 사용…" 클릭·computer_fill_auth만 된다.
 *   이 파일은 표시(authDialog)만 하고 범위 검사는 ComputerAgent와 computer-auth.ts가 한다.
 * - 키체인·암호 앱·비밀번호 관리자·에이전트 앱은 묻지 않고 거부한다 (이유는 BLOCKED 주석). 마에로는 이 앱의 프로세스로 확인될 때만 ComputerAgent가 풀고 self-guard.ts가 지킨다. 승인 카드는 어디에도 없다.
 * - 앱 이름은 믿지 않는다: ComputerAgent가 번들 ID로 바꿔(app-identity.ts) 이름과 번들 ID 중 더 엄격한 쪽으로 판정한다 (strictestApp).
 */

/** 화면·상태를 바꾸지 않는 도구 */
export const READ_TOOLS = new Set(['list_apps', 'list_windows', 'get_app_state', 'query', 'scroll'])

/**
 * 손대지 않는 앱:
 * - 키체인·암호 앱·비밀번호 관리자: 화면을 읽는 것만으로 비밀값이 에이전트에게 읽힌다 (비밀값은 browser_fill_secret 경로로만).
 * - 에이전트 앱과 확인되지 않은 마에로: 에이전트가 자기 승인 카드를 대신 누르면 승인 통제가 무너진다.
 * shell인 앱(터미널·자동화)은 화면 제어에서 막지 않는다.
 */
const BLOCKED: { match: RegExp; reason: string; shell?: boolean; self?: boolean }[] = [
  { match: /^(keychain access|키체인 접근|com\.apple\.keychainaccess)$/, reason: '키체인은 비밀값 저장소라 다루지 않습니다 (읽는 것만으로 비밀값이 에이전트에게 노출됨)' },
  { match: /^(passwords|암호|com\.apple\.passwords)$/, reason: '암호 앱은 비밀값 저장소라 다루지 않습니다 (읽는 것만으로 비밀값이 에이전트에게 노출됨)' },
  { match: /^(1password.*|com\.1password\..*|com\.agilebits\..*|bitwarden|com\.bitwarden\..*)$/, reason: '비밀번호 관리자는 다루지 않습니다 (읽는 것만으로 비밀값이 에이전트에게 노출됨)' },
  { match: /^(terminal|터미널|com\.apple\.terminal|iterm2?|com\.googlecode\.iterm2|warp|dev\.warp\..*|ghostty|com\.mitchellh\.ghostty|kitty|net\.kovidgoyal\.kitty|alacritty|(org|io)\.alacritty|wezterm|com\.github\.wez\.wezterm|hyper|co\.zeit\.hyper|tabby|org\.tabby|rio|com\.raphaelamorim\.rio|wave|dev\.commandline\.waveterm|cmux|com\.cmuxterm\.app|termius|com\.termius[\w.-]*|xquartz|org\.xquartz\.x11)$/, reason: '터미널은 셸 권한과 같습니다 (셸 작업은 셸 도구로 합니다)', shell: true },
  { match: /^(script editor|스크립트 편집기|applescript editor|com\.apple\.scripteditor2?|script debugger.*|com\.latenightsw\.scriptdebugger\w*|automator|com\.apple\.automator|shortcuts|단축어|com\.apple\.shortcuts)$/, reason: '스크립트 편집기·자동화 앱은 셸 명령을 실행할 수 있습니다', shell: true },
  { match: /^(claude|com\.anthropic\..*|codex|chatgpt|com\.openai\..*|orca|com\.stablyai\..*)$/, reason: '에이전트 앱은 조작하지 않습니다 (에이전트가 권한 승인 창을 대신 누르면 승인 통제가 무너지기 때문)' },
  // 이 앱의 프로세스로 확인되면 computer-agent.ts가 이 줄을 건너뛰고, 보호된 일은 self-guard.ts가 막는다. 음성 핸즈프리에는 그대로 막힌 앱이다
  { match: /^(마에로|maero|electron|com\.github\.electron|io\.github\.maero-app\.maero)$/, reason: '지금 떠 있는 마에로라고 확인하지 못해 조작하지 않습니다', self: true }
]

/** 시스템 설정 (이름·번들 ID) */
const SETTINGS_APP = /^(system settings|system preferences|시스템 설정|시스템 환경설정|com\.apple\.systempreferences|com\.apple\.settings)$/

/** 인증 대화상자("XXX이(가) 변경하려고 합니다"): 암호는 computer_fill_auth로만 넣는다 */
const AUTH_DIALOG = /^(securityagent|com\.apple\.securityagent|coreautha|com\.apple\.localauthentication\.uiagent|coreservicesuiagent|com\.apple\.coreservices\.uiagent|authorizationhost|com\.apple\.authorizationhost|userauthenticationagent)$/
/** 새 맥 인증창(coreautha). 여기서는 클릭도 안 된다 */
export function isLocalAuthApp(app: unknown): boolean {
  return /^(coreautha|com\.apple\.localauthentication\.uiagent)$/.test(norm(app))
}
export function isAuthDialogApp(app: unknown): boolean {
  return AUTH_DIALOG.test(norm(app))
}
/** 도구 결과 텍스트에 이 문구가 보이면 인증 대화상자가 떠 있는 것이다 */
export const AUTH_PROMPT_TEXT = /변경하려고 합니다|is trying to (make )?changes|수정하려고 합니다|wants to modify|Touch ID 또는 암호|Touch ID or enter (your )?password/i

/** 비밀번호처럼 보이는 입력 칸 */
export const SECRET_FIELD = /secure|password|passcode|passphrase|암호|비밀번호|패스워드|인증 ?코드/i

export function isSettingsApp(app: unknown): boolean {
  return SETTINGS_APP.test(norm(app))
}

const blockedApp = (app: unknown) => {
  const n = norm(app)
  return n ? BLOCKED.find((b) => b.match.test(n)) : undefined
}

/** 화면 제어를 막는 앱이면 그 이유. 앱 이름이나 번들 ID */
export function blockedAppReason(app: unknown): string | null {
  return blockedApp(app)?.reason ?? null
}

/** authDialog: 인증창 대상이라 호출 쪽이 범위(읽기·"암호 사용…" 클릭)를 따로 검사한다 */
export type PolicyResult = { ok: true; authDialog?: boolean } | { ok: false; reason: string }

/** 비교용 이름: 경로면 마지막 조각만, 한글 자모 분리형은 합친다. 실제 앱 확인은 app-identity.ts의 번들 ID로 한다 */
function norm(app: unknown): string {
  return (String(app ?? '').normalize('NFC').split('/').filter((x) => x.trim()).pop() ?? '').trim().toLowerCase().replace(/\.app$/, '')
}

/** 마에로의 이름이거나 개발 실행의 번들 ID인가. 이 이름만으로는 풀어 주지 않는다 (computer-agent.ts가 프로세스를 확인한다) */
export const isSelfName = (app: unknown): boolean => !!blockedApp(app)?.self

/** 이 이름이 특별 취급(차단·터미널류·인증창·시스템 설정) 대상인가 */
export function isSpecialApp(app: unknown): boolean {
  return !!blockedAppReason(app) || isAuthDialogApp(app) || isSettingsApp(app)
}

/**
 * 적힌 이름과 실제 번들 ID들 가운데 가장 엄격하게 다뤄야 하는 것. 모두 일반 앱이면 적힌 이름 그대로.
 * 순서: 차단 > 인증창 > 터미널류 > 시스템 설정
 */
export function strictestApp(app: string, bundles: string[]): string {
  const rank = (a: string): number => {
    const b = blockedApp(a)
    return b ? (b.shell ? 2 : 4) : isAuthDialogApp(a) ? 3 : isSettingsApp(a) ? 1 : 0
  }
  return [app, ...bundles].reduce((best, a) => (rank(a) > rank(best) ? a : best), app)
}

export function checkComputerCall(tool: string, args: Record<string, unknown>): PolicyResult {
  const app = norm(args.app)
  if (app && AUTH_DIALOG.test(app)) return { ok: true, authDialog: true }
  const blocked = blockedApp(app)
  if (blocked && !blocked.shell) return { ok: false, reason: `${String(args.app)}: ${blocked.reason}` }
  if (READ_TOOLS.has(tool)) return { ok: true }
  // 고정 목록의 시스템 설정 패널을 여는 이동 전용 도구 (값은 못 바꿈)
  if (tool === 'open_settings') return { ok: true }
  if (!app) return { ok: false, reason: `${tool}은 대상 앱(app)을 지정해야 합니다` }
  return { ok: true }
}

/**
 * computer_fill_secret 허용 목록: 번들 ID와 비밀값 이름의 짝. 여기 없는 짝은 넣을 수 없다. 기본은 비어 있고, 비어 있으면 도구를 내놓지 않는다.
 * aliases는 결과를 가릴 때만 쓰고 허용 판단에는 쓰지 않는다 (앱 이름은 믿지 않는다).
 */
export interface SecretFillRule {
  bundle: string
  label: string
  secrets: readonly string[]
  aliases: readonly string[]
  /** submit이 누르는 버튼의 접근성 ID. 없으면 submit을 지원하지 않는다 */
  submitId?: string
}
export const SECRET_FILL_ALLOW: SecretFillRule[] = []
export const secretFillRules = (): readonly SecretFillRule[] => SECRET_FILL_ALLOW
export function secretFillRule(bundle: string, secret: string): SecretFillRule | null {
  return SECRET_FILL_ALLOW.find((r) => r.bundle === bundle && r.secrets.includes(secret)) ?? null
}
/** 비밀값을 넣을 수 있는 앱인가 (이름·번들 ID). 결과 가림용 */
export function isFillApp(app: unknown): boolean {
  const n = norm(app)
  return !!n && SECRET_FILL_ALLOW.some((r) => norm(r.bundle) === n || r.aliases.includes(n))
}

/**
 * press_key의 키 이름을 엔진이 받는 이름으로 바꾼다. 엔진은 영숫자·Return·Tab·방향키·KP_* 등만 알고 '/'·'slash' 같은 기호는 모른다.
 * - 키패드 이름이 있는 기호(/ . + - * =)는 KP_*로 보낸다 (텍스트 칸·"폴더로 이동" 시트에서 같은 문자가 들어간다).
 * - 나머지 기호는 수식키 없이 단독이면 type_text로 대신 보내고, 수식키와 함께면 엔진이 못 보내므로 오류 안내를 준다.
 * 수식키 별칭: cmd/meta/⌘/win → super, opt → option, ctl → control.
 */
const SYMBOL_KP: Record<string, string> = {
  '/': 'KP_Divide', slash: 'KP_Divide', divide: 'KP_Divide',
  '.': 'KP_Decimal', period: 'KP_Decimal', dot: 'KP_Decimal',
  '+': 'KP_Add', plus: 'KP_Add',
  '-': 'KP_Subtract', minus: 'KP_Subtract', hyphen: 'KP_Subtract',
  '*': 'KP_Multiply', asterisk: 'KP_Multiply', star: 'KP_Multiply',
  '=': 'KP_Equal', equal: 'KP_Equal', equals: 'KP_Equal'
}
const SYMBOL_CHAR: Record<string, string> = { comma: ',', semicolon: ';', colon: ':', quote: "'", apostrophe: "'", backslash: '\\', grave: '`', tilde: '~', underscore: '_', question: '?', exclam: '!', at: '@', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', parenleft: '(', parenright: ')', bracketleft: '[', bracketright: ']', braceleft: '{', braceright: '}', less: '<', greater: '>', bar: '|' }
const MOD_ALIAS: Record<string, string> = { cmd: 'super', command: 'super', meta: 'super', '⌘': 'super', win: 'super', opt: 'option', '⌥': 'option', ctl: 'control', ctrl: 'control', '⌃': 'control', '⇧': 'shift' }
const KEY_ALIAS: Record<string, string> = { enter: 'Return', esc: 'Escape', del: 'Delete', pgup: 'Page_Up', pgdn: 'Page_Down' }
export type KeyPlan = { key: string } | { typeText: string } | { error: string }
export function planKey(raw: unknown): KeyPlan {
  const full = String(raw ?? '').trim()
  if (!full) return { error: 'key가 비어 있습니다' }
  // 마지막 '+'가 키 자체('+', 'cmd++')일 수 있어 끝의 '+'를 먼저 떼어 둔다
  const lastIsPlus = full.endsWith('+') && (full === '+' || full.endsWith('++'))
  const parts = lastIsPlus ? [...(full === '+' ? [] : full.slice(0, -2).split('+')), '+'] : full.split('+')
  const last = parts[parts.length - 1]
  const mods = parts.slice(0, -1).map((x) => MOD_ALIAS[x.toLowerCase()] ?? x)
  const k = last.toLowerCase()
  const kp = SYMBOL_KP[k] ?? SYMBOL_KP[last]
  if (kp) return { key: [...mods, kp].join('+') }
  const ch = SYMBOL_CHAR[k] ?? (last.length === 1 && !/[a-z0-9]/i.test(last) ? last : undefined)
  if (ch) {
    if (!mods.length) return { typeText: ch }
    return { error: `수식키와 함께 누르는 기호 키(${full})는 엔진이 보내지 못합니다. 같은 일을 메뉴·버튼이나 type_text로 하세요` }
  }
  return { key: [...mods, KEY_ALIAS[k] ?? last].join('+') }
}
