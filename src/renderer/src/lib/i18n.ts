import { useSyncExternalStore } from 'react'
import { LOCALE, DISPLAY_NAME, fill, lookup, resolveLang } from '@shared/i18n/core'
import type { Lang, LanguageSetting, ParamArgs, ParamValue } from '@shared/i18n/core'
import { uiKo } from '@shared/i18n/ui.ko'
import { uiEn } from '@shared/i18n/ui.en'
import { wire } from '@shared/i18n/wire'

export type UiKey = keyof typeof uiKo
/** 채울 값이 없는 문구의 열쇠 (이름표를 표로 둘 때) */
export type PlainKey = { [K in UiKey]: ParamArgs<(typeof uiKo)[K]> extends [] ? K : never }[UiKey]

let lang: Lang = 'ko'
const subs = new Set<() => void>()

/** 설정 값으로 화면 언어를 정한다. 바뀌면 App이 전체를 다시 그린다 (재시작 없음) */
export function setLanguage(setting: LanguageSetting | undefined): void {
  const next = resolveLang(setting, navigator.languages)
  document.documentElement.lang = next
  document.title = DISPLAY_NAME[next]
  if (next === lang) return
  lang = next
  subs.forEach((f) => f())
}
export const getLang = (): Lang => lang
export const useLang = (): Lang => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), getLang)

/** PC 화면 문구. 그릴 때마다 부른다: 모듈 상수에 결과를 담아 두면 언어를 바꿔도 그대로 남는다 */
export function tr<K extends UiKey>(key: K, ...args: ParamArgs<(typeof uiKo)[K]>): string {
  return fill(lookup(uiKo, uiEn, lang, key), args[0] as Record<string, ParamValue> | undefined)
}
/** 메인이 만든 글(카드 문장·알림·오류)을 지금 언어로. 에이전트나 사용자가 쓴 글에는 쓰지 않는다 */
export function tw(text: string): string
export function tw(text: string | undefined): string | undefined
export function tw(text: string | undefined): string | undefined {
  return text === undefined ? undefined : wire(lang, text)
}
export const locale = (): string => LOCALE[lang]
export const appName = (): string => DISPLAY_NAME[lang]
