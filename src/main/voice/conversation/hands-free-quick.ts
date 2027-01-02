/**
 * 핸즈프리 즉시 명령 가운데 화면을 쓰는 것(스크롤·뒤로·탭·재생·"○○ 눌러")을 모델 없이 한다.
 *
 * - 도구는 실행 담당과 같은 길(Orchestrator.handsFreeCall)로 부른다: 조작 금지 앱 검사·정책·기록이 똑같다.
 * - 대상은 말한 앱, 없으면 맨 앞 앱이다. 금지 앱이면 하지 않는다.
 * - 이름으로 누르기는 그 이름이 정확히 같은 누를 것이 화면에 하나일 때만 한다. 없거나 여럿이거나 다 보지 못했으면 누르지 않고 실행 담당에게 넘긴다(fallback).
 * - 키의 뜻을 아는 앱에서만 키를 보낸다 (뒤로·탭 단축키는 앱마다 뜻이 다르다).
 */
import { isAuthDialogApp } from '../../computer-policy'
import { isNeverApp, isRiskyName, type UiCommand } from './hands-free'
import { resultText, type Front, type PeekUse, type ToolCall } from './hands-free-peek'

export interface QuickDeps {
  front(): Promise<Front | null>
  /** 앱 이름 → 번들 ID */
  resolve(app: string): Promise<string[]>
  call: ToolCall
}
export interface QuickResult {
  ok: boolean
  /** 아무것도 하지 않았다: 실행 담당이 화면을 보고 한다 */
  fallback?: boolean
  /** 조작 금지 앱이다 */
  blocked?: boolean
}

/** 일 하나의 시각(ms, epoch)과 횟수. 말이나 화면 글은 담지 않는다 */
export interface HandsFreeTiming {
  /** 화면을 붙이고 모델에 보낸 시각 */
  sent?: number
  firstToken?: number
  firstTool?: number
  /** 화면을 바꾸는 첫 도구를 부른 시각과 그 결과가 온 시각 */
  firstAct?: number
  firstActDone?: number
  end?: number
  reads: number
  acts: number
  peek: PeekUse
  peekChars: number
  /** 세션이 떠 있지 않아 기다린 시간 */
  waitMs: number
  tokens?: { input: number; cached: number; output: number }
}

const BROWSER = /^(com\.apple\.safari|com\.google\.chrome|com\.microsoft\.edgemac|org\.mozilla\.firefox|com\.brave\.browser|company\.thebrowser\.browser|com\.naver\.whale|com\.vivaldi\.vivaldi)$/i
const FINDER = /^com\.apple\.finder$/i

const BACK = ['뒤로', 'Back']
const FORWARD = ['앞으로', 'Forward']
const PLAY = ['재생', '재생(k)', 'Play', 'Play (k)']
const PAUSE = ['일시 정지', '일시정지', '일시중지', '일시중지(k)', 'Pause', 'Pause (k)']

interface Found {
  index: string
  role: string
  names: string[]
}
const fold = (s: unknown) => String(s ?? '').normalize('NFC').replace(/\s+/g, '').toLowerCase()
/** 누르는 것만 센다: 같은 글자의 설명 글은 버튼 안에 함께 있기 쉽다 */
const PRESSABLE = /^(ax)?(button|link|checkbox|radiobutton|tab|tabbutton|menuitem|menubaritem|menubutton|popupbutton)$/i

/** computer_query 결과에서 요소를 꺼낸다. 모양이 다르거나 다 보지 못했으면(truncated) null */
export function parseFound(text: string): Found[] | null {
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  if (a < 0 || b < a) return null
  try {
    const r = JSON.parse(text.slice(a, b + 1)) as { elements?: unknown; truncated?: unknown }
    if (!Array.isArray(r.elements) || r.truncated) return null
    const out: Found[] = []
    for (const e of r.elements as Record<string, unknown>[]) {
      if (e?.index === undefined || typeof e.role !== 'string') return null
      if (e.enabled === false) continue
      out.push({ index: String(e.index), role: e.role, names: [e.title, e.description, e.value, e.identifier].filter((x) => typeof x === 'string' && x).map(String) })
    }
    return out
  } catch {
    return null
  }
}

/** 이 이름들과 정확히 같은 누를 것이 딱 하나면 그 번호 */
async function onlyOne(names: string[], app: string, call: ToolCall): Promise<string | null> {
  const hits = new Map<string, Found>()
  for (const text of names) {
    const raw = resultText(await call('computer_query', { app, text, exact: true, limit: 50, max_nodes: 5000 }))
    const found = raw === null ? null : parseFound(raw)
    if (!found) return null
    for (const f of found) if (PRESSABLE.test(f.role.replace(/\s/g, '')) && f.names.some((n) => fold(n) === fold(text))) hits.set(f.index, f)
  }
  if (hits.size !== 1) return null
  const [hit] = hits.values()
  // 글자는 "다음"인데 설명이 "주문 보내기"인 버튼도 누르지 않는다
  return hit.names.some(isRiskyName) ? null : hit.index
}

/** alive: 그사이 "멈춰"라고 했으면 false */
export async function runQuick(c: UiCommand, d: QuickDeps, alive: () => boolean = () => true): Promise<QuickResult> {
  const front = c.app ? null : await d.front()
  const app = c.app ? (await d.resolve(c.app).catch(() => []))[0] : front?.bundle
  const pass: QuickResult = { ok: false, fallback: true }
  if (!app) return pass
  if (isNeverApp(app) || isAuthDialogApp(app)) return { ok: false, blocked: true }
  /** 찾는 사이 다른 앱이 앞으로 왔으면 하지 않는다 */
  const act = async (method: string, args: Record<string, unknown>): Promise<QuickResult> => {
    if (front && (await d.front())?.pid !== front.pid) return pass
    if (!alive()) return { ok: false }
    return { ok: resultText(await d.call(method, { app, ...args })) !== null }
  }
  const key = (k: string) => act('computer_press_key', { key: k })
  const press = async (names: string[]): Promise<QuickResult> => {
    const index = await onlyOne(names, app, d.call)
    return index === null ? pass : act('computer_click', { element_index: index })
  }
  const web = BROWSER.test(app)
  const tabs = web || FINDER.test(app)
  switch (c.kind) {
    case 'scroll':
      if (c.to) return tabs ? key(c.to === 'top' ? 'Home' : 'End') : pass
      return act('computer_scroll', { direction: c.dir, pages: c.pages })
    case 'nav':
      if (c.go === 'back') return web ? key('cmd+Left') : press(BACK)
      if (c.go === 'forward') return web ? key('cmd+Right') : press(FORWARD)
      if (!tabs) return pass
      return key(c.go === 'new-tab' ? 'cmd+t' : c.go === 'next-tab' ? 'ctrl+Tab' : 'ctrl+shift+Tab')
    case 'media':
      return press(c.play ? PLAY : PAUSE)
    case 'press':
      return press([c.name])
  }
}
