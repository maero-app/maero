/**
 * 화면 언어의 바탕: 언어 고르기, 자리표시자 채우기, 날짜·숫자 표기.
 * 문구는 ui(PC 화면)·phone(폰 화면)·wire(메인이 만든 글) 사전에 있다. 정본은 한국어(*.ko.ts)이고 영어(*.en.ts)가 같은 열쇠를 갖는다.
 */
export type Lang = 'ko' | 'en'
/** system = 기기 언어를 따른다 */
export type LanguageSetting = 'system' | Lang
export const LANGUAGE_SETTINGS: readonly LanguageSetting[] = ['system', 'ko', 'en']
export const isLanguageSetting = (v: unknown): v is LanguageSetting => LANGUAGE_SETTINGS.includes(v as LanguageSetting)

/** 기기 언어 목록의 첫 언어가 한국어면 한국어, 아니면 영어. 알 수 없으면 한국어 */
export function resolveLang(setting: unknown, system: string | readonly string[] | undefined): Lang {
  if (setting === 'ko' || setting === 'en') return setting
  if (setting !== 'system') return 'ko'
  const first = typeof system === 'string' ? system : system?.[0]
  return !first || /^ko\b/i.test(first) ? 'ko' : 'en'
}

export const LOCALE: Record<Lang, string> = { ko: 'ko-KR', en: 'en-US' }
/** 화면에 보이는 앱 이름 */
export const DISPLAY_NAME: Record<Lang, string> = { ko: '마에로', en: 'maero' }

/** 문구 속 {이름} 목록 (타입) */
export type ParamNames<S extends string> = S extends `${string}{${infer P}}${infer R}` ? P | ParamNames<R> : never
export type ParamValue = string | number | boolean | null | undefined
export type ParamArgs<S extends string> = [ParamNames<S>] extends [never] ? [] : [params: Record<ParamNames<S>, ParamValue>]

/** {이름} 또는 {이름|한 개일 때|여럿일 때} */
export const SLOT = /\{(\w+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g
const one = (v: ParamValue) => Number(typeof v === 'string' ? v.replaceAll(',', '') : v) === 1

/** 자리표시자를 채운다. JSX처럼 null·undefined·참거짓은 아무것도 쓰지 않는다. 값 안의 {…}는 다시 채우지 않는다 */
export function fill(text: string, params?: Record<string, ParamValue>): string {
  if (!params) return text
  return text.replace(SLOT, (all, name: string, single?: string, plural?: string) => {
    if (!Object.hasOwn(params, name)) return all
    const v = params[name]
    if (single !== undefined) return one(v) ? single : plural!
    return v === null || v === undefined || typeof v === 'boolean' ? '' : String(v)
  })
}

/** 고른 언어에 없으면 한국어, 그것도 없으면 열쇠를 보여 준다 */
export const lookup = (ko: Record<string, string>, en: Partial<Record<string, string>>, lang: Lang, key: string): string =>
  (lang === 'en' && Object.hasOwn(en, key) ? en[key] : undefined) ?? (Object.hasOwn(ko, key) ? ko[key] : key)
