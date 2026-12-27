import { appHeader } from './computer-secret'

/**
 * 새 맥 인증창(coreautha, LocalAuthentication)에 맥 암호 넣기. computer-auth.ts의 fillAuth가 부른다.
 *
 * - 번들 이름은 믿지 않는다: 창을 띄운 프로세스의 실행 파일이 맥 시스템의 coreautha이고, 창 구조와 계정 이름이 모두 맞아야 한다.
 * - 승인 카드를 누르느라 마에로가 앞으로 나온 경우에만, 승인을 물을 때 본 그 창(같은 프로세스·창·내용)을 다시 앞으로 가져온다.
 * - 입력 직전에 한 번 더 읽어 처음 본 것과 같은지, 맨 앞인지 확인한다. 키 입력으로 대신하지 않고, 실패해도 다시 시도하지 않는다.
 * - coreautha 프로세스는 창이 닫힌 뒤에도 남는다. 닫혔는지는 창으로 본다.
 */

export const LOCAL_AUTH_BUNDLE = 'com.apple.LocalAuthentication.UIAgent'
/** 시스템 볼륨이라 다른 프로그램이 바꿀 수 없는 경로 */
export const LOCAL_AUTH_PATH = '/System/Library/Frameworks/LocalAuthentication.framework/Support/coreautha.bundle/Contents/MacOS/coreautha'

const SECURE = /^(secure text field|보안 텍스트 필드|AXSecureTextField)(?=\s|$)/i
const TEXT = /^(?:static text|text|텍스트|AXStaticText)\s+(?!(?:field|area|필드|영역)(?:\s|$))/i
const BUTTON = /^(?:button|버튼|AXButton)\s+/i
const CONTAINER = /^(?:container|group|그룹)\s+(?:.*\s)?ID: authentication_ui$/i
/**
 * 계정 이름이 든 안내 문장. 원문은 맥의 LocalAuthenticationCoreUI 번역 파일
 * (LABEL_USER_PASSWORD_AUTH, LABEL_USER_PASSWORD_AUTH_TO_CONTINUE_WITH). 문장 전체가 맞아야 하고 다른 언어는 거부한다.
 */
const PROMPTS = [
  /^(?:.+ 앱으로 계속 진행하려면|허용하려면) ‘([^‘’]+)’ 사용자의 암호를 입력하십시오\.$/,
  /^Enter the password for the user “([^“”]+)” to (?:continue with .+|allow this)\.$/
]

export type LocalAuthCheck = { ok: true; secureIndex: string; confirmIndex: string; filled: boolean; print: string } | { ok: false; error: string }

/** 이 창이 현재 사용자의 암호를 묻는 인증창인가. 하나라도 다르면 거부한다 */
export function checkLocalAuth(tree: string, user: { username: string }): LocalAuthCheck {
  const no = (error: string) => ({ ok: false as const, error })
  if (/^\[Accessibility tree truncated/m.test(tree)) return no('인증창을 끝까지 읽지 못했습니다')
  const lines = tree.split('\n').flatMap((raw) => {
    const m = /^(\s*)(\d+)\s+(.*)$/.exec(raw)
    return m ? [{ depth: m[1].length, index: m[2], body: m[3].normalize('NFC').trim() }] : []
  })
  const boxes = lines.filter((l) => CONTAINER.test(l.body))
  if (boxes.length !== 1) return no('인증 화면(authentication_ui)을 찾지 못했습니다')
  const from = lines.indexOf(boxes[0]) + 1
  const end = lines.findIndex((l, i) => i >= from && l.depth <= boxes[0].depth)
  const inside = new Set(lines.slice(from, end < 0 ? undefined : end))
  /** 창 전체에 하나뿐이고 인증 화면 안에 있는 것 */
  const only = (match: (body: string) => boolean) => {
    const hit = lines.filter((l) => match(l.body))
    return hit.length === 1 && inside.has(hit[0]) ? hit[0] : null
  }
  const plain = (body: string) => body.replace(/\([^)]*\)\s*/, '')
  const secure = only((b) => SECURE.test(b))
  if (!secure) return no('인증창에 비밀번호(보안 텍스트) 필드가 하나 있어야 합니다')
  const named = (name: RegExp) => only((b) => BUTTON.test(b) && name.test(plain(b).replace(BUTTON, '')))
  const confirm = named(/^(확인|OK)$/)
  if (!confirm || !named(/^(취소|Cancel)$/)) return no('인증창에 확인·취소 버튼이 하나씩 있어야 합니다')
  const accountIn = (b: string) => (TEXT.test(b) ? PROMPTS.map((p) => p.exec(b.replace(TEXT, ''))?.[1]).find((x) => x) : undefined)
  const prompt = only((b) => !!accountIn(b))
  if (!prompt || !user.username || accountIn(prompt.body) !== user.username.normalize('NFC')) return no('인증창의 계정 이름이 이 맥의 사용자 계정과 일치하지 않습니다')
  // 창이 활성인지, 버튼을 누를 수 있는지, 칸이 찼는지에 따라 달라지는 표시는 뺀다
  const print = lines.map((l) => [l.depth, l.index, l === secure ? 'secure' : (BUTTON.test(l.body) ? plain(l.body) : l.body).replace(/,? Secondary Actions: .*$/, '')])
  return { ok: true, secureIndex: secure.index, confirmIndex: confirm.index, filled: /Value:\s*[^\s,]/.test(secure.body), print: JSON.stringify(print) }
}

/** 승인을 물을 때 본 창 */
export interface LocalAuthSeen {
  pid: string
  windowId: string
  print: string
}

export interface LocalAuthDeps {
  user(): { username: string } | Promise<{ username: string }>
  /** 마에로 자신의 pid */
  selfPid: string
  frontmostPid(): Promise<string | null>
  /** coreautha가 실행 중인가 (앱을 켜지 않고 본다) */
  running(): Promise<boolean>
  /** pid의 실행 파일 경로. 프로세스가 없으면 null */
  processPath(pid: string): Promise<string | null>
  /** 창과 트리 (IDE 내부용). 창이 하나가 아니거나 읽지 못하면 null */
  read(): Promise<{ windowId: string; tree: string } | null>
  /** 창이 남아 있는가. 확실하지 않으면 unknown */
  windowState(): Promise<'open' | 'closed' | 'unknown'>
  activate(pid: string): Promise<void>
  /** unverified = 엔진이 가려진 칸의 값을 대조하지 못함 */
  setValue(index: string, secret: string): Promise<'ok' | 'unverified' | 'failed'>
  click(index: string): Promise<boolean>
  /** 확인→입력 사이에 다른 세션의 엔진 호출이 끼어들지 않게 막고 실행한다 */
  exclusive<T>(fn: () => Promise<T>): Promise<T>
  wait(ms: number): Promise<void>
}

type Inspected = { ok: true; seen: LocalAuthSeen; check: Extract<LocalAuthCheck, { ok: true }> } | { ok: false; error: string }

async function inspect(deps: LocalAuthDeps): Promise<Inspected> {
  const w = await deps.read().catch(() => null)
  if (!w) return { ok: false, error: '인증창을 읽지 못했습니다' }
  const head = appHeader(w.tree)
  if (head?.bundle.toLowerCase() !== LOCAL_AUTH_BUNDLE.toLowerCase() || (await deps.processPath(head.pid).catch(() => null)) !== LOCAL_AUTH_PATH) return { ok: false, error: '창을 띄운 프로그램이 맥의 인증 프로그램인지 확인하지 못했습니다' }
  const check = checkLocalAuth(w.tree, await deps.user())
  return check.ok ? { ok: true, seen: { pid: head.pid, windowId: w.windowId, print: check.print }, check } : check
}
const same = (a: LocalAuthSeen, b: LocalAuthSeen) => a.pid === b.pid && a.windowId === b.windowId && a.print === b.print

/** 승인을 묻기 직전의 인증창. 없거나 검사에 맞지 않으면 null */
export async function lookLocalAuth(deps: LocalAuthDeps): Promise<LocalAuthSeen | null> {
  if (!(await deps.running())) return null
  const now = await inspect(deps)
  return now.ok ? now.seen : null
}

export type LocalAuthOutcome = { step: 'rejected' | 'no-secret'; error: string } | { step: 'failed' } | { step: 'submitted'; window: 'open' | 'closed' | 'unknown' }

/** 검사하고 넣는다. seen이 있으면 바로 그 창일 때만 */
export function fillLocalAuth(deps: LocalAuthDeps, seen: LocalAuthSeen | null, readSecret: () => Promise<string>): Promise<LocalAuthOutcome> {
  const no = (error: string) => ({ step: 'rejected' as const, error })
  const CHANGED = '인증창이 바뀌어 넣지 않았습니다. 사용자에게 알리세요'
  return deps.exclusive(async () => {
    const first = await inspect(deps)
    if (seen && (!first.ok || !same(first.seen, seen))) return no(`승인을 물을 때 본 인증창과 바뀌었습니다${first.ok ? '' : ` (${first.error})`}`)
    if (!first.ok) return no(first.error)
    const pid = first.seen.pid
    const inFront = async () => (await deps.frontmostPid().catch(() => null)) === pid
    if (!(await inFront())) {
      if (!seen || (await deps.frontmostPid().catch(() => null)) !== deps.selfPid) return no('인증창이 맨 앞에 있지 않습니다')
      await deps.activate(pid).catch(() => {})
      for (let i = 0; i < 10 && !(await inFront()); i++) await deps.wait(200)
      if (!(await inFront())) return no('인증창을 맨 앞으로 가져오지 못했습니다')
    }
    let secret = ''
    let put: 'ok' | 'unverified' | 'failed'
    try {
      // 값을 먼저 읽어 두고, 마지막 확인과 입력 사이의 틈을 가장 짧게 한다
      try {
        secret = await readSecret()
      } catch {
        return { step: 'no-secret', error: '키체인에서 읽지 못했습니다' }
      }
      const now = await inspect(deps)
      if (!now.ok || !same(now.seen, first.seen) || !(await inFront())) return no(CHANGED)
      put = await deps.setValue(now.check.secureIndex, secret).catch(() => 'failed' as const)
    } finally {
      secret = ''
    }
    if (put === 'failed') return { step: 'failed' }
    const after = await inspect(deps)
    if (!after.ok || !same(after.seen, first.seen) || (put === 'unverified' && !after.check.filled)) return { step: 'failed' }
    if (!(await deps.click(after.check.confirmIndex).catch(() => false))) return { step: 'failed' }
    let window: 'open' | 'closed' | 'unknown' = 'unknown'
    for (let i = 0; i < 4 && window !== 'closed'; i++) {
      await deps.wait(800)
      window = await deps.windowState().catch(() => 'unknown' as const)
    }
    return { step: 'submitted', window }
  })
}
