// 폰 화면 언어. 폰마다 쿠키(maero_lang)로 고르고, 맥은 그 연결에 보내는 글만 그 언어로 옮긴다 (알림 문구를 읽는 요청에도 쿠키가 온다).
// 옮기는 곳은 보내기 직전 한 곳이다. 판정·잠금·기록은 그 앞에서 원문(한국어)으로 끝난다.
import { isOwnSay } from '@shared/voice'
import type { IncomingHttpHeaders } from 'node:http'
import type { AgentUsage, ChatEvent, ChatPage, PermHistoryEntry, PermissionRequest, WidgetSummary } from '@shared/types'
import { isLanguageSetting, resolveLang } from '@shared/i18n/core'
import type { Lang, LanguageSetting } from '@shared/i18n/core'
import { approvalLine, localizeEvent, localizeHistory, localizeLabels, localizeRequest, localizeTitles, localizeUsage } from '@shared/i18n/view'
import { wire } from '@shared/i18n/wire'
import { profileLabel } from '@shared/projects'
import type { RestartPlan } from '@shared/restart'

const LANG_COOKIE = 'maero_lang'

export interface PhoneLang {
  /** 폰이 고른 값 (고른 적이 없으면 기본값) */
  setting: LanguageSetting
  lang: Lang
  /** 직접 고른 값이 쿠키에 있다 */
  chosen: boolean
}

/** 요청의 쿠키와 Accept-Language로 언어를 정한다 */
export function phoneLang(h: IncomingHttpHeaders, fallback: LanguageSetting = 'ko'): PhoneLang {
  const v = new RegExp(`(?:^|;\\s*)${LANG_COOKIE}=(\\w+)`).exec(h.cookie ?? '')?.[1]
  const chosen = isLanguageSetting(v)
  const setting = chosen ? v : fallback
  return { setting, chosen, lang: resolveLang(setting, h['accept-language']) }
}

/** 스크립트가 만든 쿠키는 사파리가 7일 뒤 지우므로 서버가 만든다 */
export const langCookie = (v: LanguageSetting, secure: boolean): string => `${LANG_COOKIE}=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${60 * 60 * 24 * 400}${secure ? '; Secure' : ''}`

type Obj = Record<string, unknown>
/** 정해진 이름의 칸만 옮긴다 */
function fields(lang: Lang, v: unknown, names: readonly string[]): unknown {
  if (Array.isArray(v)) return v.map((x) => fields(lang, x, names))
  if (!v || typeof v !== 'object') return v
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, !names.includes(k) ? fields(lang, x, names) : typeof x === 'string' ? wire(lang, x) : Array.isArray(x) ? x.map((s) => (typeof s === 'string' ? wire(lang, s) : s)) : x]))
}

const usage = (lang: Lang, v: unknown) => (v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, AgentUsage>).map(([k, u]) => [k, u && localizeUsage(lang, u)])) : v)
const DEFAULT_ACCOUNT = profileLabel('default')
/** 이름을 보일 수 없는 작업자의 제목 (widget.ts) */
const NO_NAME = '작업자'
/** 코드가 만든 말만 들어오는 칸 */
const SAID = ['message', 'reason', 'warnings'] as const

/** RPC 응답. 여기 없는 응답은 그대로 간다 (대화 제목·본문, 규칙, 보관함처럼 사용자가 쓴 글이 든 것) */
export function localizeResult(lang: Lang, method: string, r: unknown, masked = false): unknown {
  if (lang === 'ko' || r == null) return r
  switch (method) {
    case 'perm.pending': return (r as PermissionRequest[]).map((p) => localizeRequest(lang, p, masked))
    case 'chat.history': return (r as ChatEvent[]).map((e) => localizeEvent(lang, e))
    case 'chat.page': return { ...(r as ChatPage), events: (r as ChatPage).events.map((e) => localizeEvent(lang, e)) }
    case 'chat.list':
    case 'chat.create':
    case 'chat.new':
    case 'chat.setModel':
    case 'chat.setSessionRules':
    case 'chats.list':
    case 'chats.open':
    case 'history.list': return localizeTitles(lang, r)
    case 'account.switch':
    case 'profiles.list': return Object.fromEntries(Object.entries(r as Record<string, { items: { name: string }[] }>).map(([k, v]) => [k, { ...v, items: v.items.map((p) => ({ ...p, name: p.name === DEFAULT_ACCOUNT ? wire(lang, p.name) : p.name })) }]))
    case 'app.restartPlan': return { ...(r as RestartPlan), items: localizeTitles(lang, (r as RestartPlan).items) }
    case 'usage.refresh':
    case 'usage.get': return usage(lang, r)
    case 'models.list': return localizeLabels(lang, r)
    case 'conv.start': return localizeTitles(lang, r)
    case 'history.open':
    case 'chats.deleteMany':
      return fields(lang, r, SAID)
  }
  return r
}

/** 음성 대화가 폰에 보내는 것: 앱이 만든 안내·끝난 이유·실패와 앱이 정한 말만 옮긴다. 사용자의 말과 AI의 답은 그대로다 */
function convMessage(lang: Lang, m: Obj): Obj {
  if (m.k === 'state') return localizeTitles(lang, m)
  const ours = m.k === 'notice' || m.k === 'end' || (m.k === 'reply' && m.route === 'simple') || (m.k === 'result' && m.ok === false) || ((m.k === 'result' || m.k === 'reply') && typeof m.text === 'string' && isOwnSay(m.text))
  return ours && typeof m.text === 'string' ? { ...m, text: wire(lang, m.text) } : m
}

/** 이벤트 */
export function localizeArgs(lang: Lang, channel: string, args: unknown[], masked = false): unknown[] {
  if (lang === 'ko') return args
  switch (channel) {
    case 'perm:request': return [localizeRequest(lang, args[0] as PermissionRequest, masked), ...args.slice(1)]
    case 'chat:info': return localizeTitles(lang, args)
    case 'chat:event': return [args[0], localizeEvent(lang, args[1] as ChatEvent), ...args.slice(2)]
    case 'usage:update': return [usage(lang, args[0]), ...args.slice(1)]
    case 'models:changed': return localizeLabels(lang, args)
    case 'conv': return args.map((a) => convMessage(lang, a as Obj))
  }
  return args
}

/** HTTP 응답. 오류 글(message·error)은 어디서나, 내용은 정해진 경로만 */
export function localizeHttp(lang: Lang, path: string, o: unknown): unknown {
  if (lang === 'ko' || !o || typeof o !== 'object' || Array.isArray(o)) return o
  const v = { ...(o as Obj) }
  for (const k of ['message', 'error']) if (typeof v[k] === 'string') v[k] = wire(lang, v[k] as string)
  if (path === '/api/perms/history' && Array.isArray(v.items)) v.items = (v.items as PermHistoryEntry[]).map((e) => localizeHistory(lang, e))
  if (path === '/api/push/pending') {
    if (typeof v.approval === 'string') v.approval = approvalLine(lang, v.approval)
    if (v.life) v.life = fields(lang, v.life, SAID)
  }
  // 위젯 요약: 코드가 붙인 기본 제목만 옮긴다 (작업자는 이름이 없거나 잠겼을 때 '작업자')
  if (path === '/api/widget/summary' && Array.isArray(v.peers)) {
    const s = v as unknown as WidgetSummary
    return { ...s, peers: localizeTitles(lang, s.peers), orchestrator: localizeTitles(lang, s.orchestrator), workers: { ...s.workers, items: s.workers.items.map((i) => (i.title === NO_NAME ? { ...i, title: wire(lang, i.title) } : i)) } }
  }
  return v
}
