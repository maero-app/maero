import { DISPLAY_NAME, LOCALE, SLOT, lookup } from '@shared/i18n/core'
import type { Lang } from '@shared/i18n/core'
import { phoneKo } from '@shared/i18n/phone.ko'
import { phoneEn } from '@shared/i18n/phone.en'
import { uiKo } from '@shared/i18n/ui.ko'
import { uiEn } from '@shared/i18n/ui.en'

/**
 * 폰 화면 코드의 문구를 언어별로 미리 풀어 놓는다. 폰에는 사전이 내려가지 않는다.
 * - 스크립트: T('열쇠', { 이름: 식 }) → 글자와 식을 이은 식
 * - HTML: {{열쇠}} → 글자
 * - T('ui.열쇠'): 맥 화면의 문구를 그대로 쓴다 (맥과 같은 화면을 보일 때)
 * - __APP_NAME__, __LOCALE__, __LANG__도 여기서 채운다
 */
const q = (s: string) => "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r') + "'"

/** i에서 시작하는 식의 끝(쉼표·닫는 괄호 자리). 문자열과 정규식 안의 괄호는 세지 않는다 */
function exprEnd(s: string, i: number): number {
  let depth = 0
  for (; i < s.length; i++) {
    const c = s[i]
    if (c === "'" || c === '"') {
      for (i++; s[i] !== c; i++) if (s[i] === '\\') i++
    } else if (c === '/' && /[(,=:[!&|?{};+]\s*$/.test(s.slice(Math.max(0, i - 8), i))) {
      let cls = false
      for (i++; cls || s[i] !== '/'; i++) {
        if (s[i] === '\\') i++
        else if (s[i] === '[') cls = true
        else if (s[i] === ']') cls = false
      }
    } else if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) {
      if (!depth) return i
      depth--
    } else if (c === ',' && !depth) return i
  }
  throw new Error('T(): 식이 닫히지 않았습니다')
}

const SIMPLE = /^[\w$.]+(\([\w$.,' ]*\)(\.\w+)*)*$/

/** 문구와 식으로 문자열 식을 만든다. 첫 조각이 식이면 숫자 덧셈이 되지 않게 빈 문자열을 앞에 둔다 */
function concat(text: string, params: Record<string, string>): string {
  const out: string[] = []
  let at = 0
  for (const m of text.matchAll(SLOT)) {
    if (m.index > at) out.push(q(text.slice(at, m.index)))
    at = m.index + m[0].length
    const e = params[m[1]]
    if (e === undefined) throw new Error(`T(): ${m[1]} 값이 없습니다: ${text}`)
    out.push(m[2] !== undefined ? `(+(${e}) === 1 ? ${q(m[2])} : ${q(m[3])})` : SIMPLE.test(e) ? e : `(${e})`)
  }
  if (at < text.length || !out.length) out.push(q(text.slice(at)))
  if (out.length === 1 && at === 0) return out[0]
  if (!out[0].startsWith("'") && !out[1]?.startsWith("'")) out.unshift("''")
  return `(${out.join(' + ')})`
}

export function compilePhone(src: string, lang: Lang): string {
  const word = (key: string) => {
    if (key.startsWith('ui.')) {
      const k = key.slice(3)
      if (!Object.hasOwn(uiKo, k)) throw new Error('맥 문구가 없습니다: ' + k)
      return lookup(uiKo, uiEn, lang, k)
    }
    if (!Object.hasOwn(phoneKo, key)) throw new Error('폰 문구가 없습니다: ' + key)
    return lookup(phoneKo, phoneEn, lang, key)
  }
  const run = (s: string): string => {
    let out = ''
    let at = 0
    const re = /\bT\('((?:ui\.)?\w+)'/g
    // 폰에는 T가 없다: 열쇠를 바로 적지 않은 T(식)은 그대로 나가 누를 때 오류가 난다
    const loose = /(?<![\w$.])T\((?!')/.exec(s)
    if (loose) throw new Error('T(): 열쇠를 바로 적어야 합니다: ' + s.slice(loose.index, loose.index + 60))
    for (let m; (m = re.exec(s)); ) {
      out += s.slice(at, m.index)
      const params: Record<string, string> = {}
      let i = re.lastIndex
      if (s[i] === ',') {
        i = s.indexOf('{', i) + 1
        while (s[i] !== '}') {
          const k = /^\s*(\w+)\s*:\s*/.exec(s.slice(i, i + 80))
          if (!k) throw new Error('T(): 값 이름을 읽지 못했습니다: ' + m[1])
          const from = i + k[0].length
          i = exprEnd(s, from)
          params[k[1]] = run(s.slice(from, i).trim())
          if (s[i] === ',') i++
        }
        i++
      }
      if (s[i] !== ')') throw new Error('T(): 형식이 잘못됐습니다: ' + m[1])
      at = re.lastIndex = i + 1
      const e = concat(word(m[1]), params)
      // 혼자 서 있는 자리면 괄호를 벗긴다
      const alone = e[0] === '(' && (/(?:[(,:=?[{]|return|&&|\|\|) ?$/.test(out) && !/[=!]== ?$/.test(out)) && /^ ?(?:[,);}\]:?\n]|$)/.test(s.slice(at))
      out += alone ? e.slice(1, -1) : e
    }
    return out + s.slice(at)
  }
  return run(src)
    .replace(/\{\{(\w+)\}\}/g, (_, k: string) => word(k))
    .replaceAll('__APP_NAME__', DISPLAY_NAME[lang])
    .replaceAll('__LOCALE__', LOCALE[lang])
    .replaceAll('__LANG__', lang)
}

/** 한국어로 푼 코드 → 다른 언어로 푸는 법. 화면 모듈은 한국어를 내보내고, 언어별 파일은 mobile-ui.ts가 만든다 */
const SOURCES = new Map<string, (lang: Lang) => string>()

/** 폰 화면 코드 하나. vars는 문구를 푼 뒤 채우는 값이다 (__MAX__ 등) */
export function phoneText(src: string, vars: Record<string, string> = {}): string {
  const make = (lang: Lang) => Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`__${k}__`, () => v), compilePhone(src, lang))
  const ko = make('ko')
  SOURCES.set(ko, make)
  return ko
}
export const inLang = (ko: string, lang: Lang): string => (lang === 'ko' ? ko : (SOURCES.get(ko)?.(lang) ?? ko))
