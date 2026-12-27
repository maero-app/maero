import { SLOT, fill } from './core'
import type { Lang } from './core'
import { wireKo } from './wire.ko'
import { wireEn } from './wire.en'

/**
 * 메인이 만든 글(승인 카드 문장, 알림, 오류, 메뉴)을 보여 줄 때 고른 언어로 옮긴다.
 *
 * 메인의 판정·기록·저장 값·에이전트가 받는 결과는 한국어 원문 그대로다. 그래서 언어를 바꿔도 승인 결과가 바뀌지 않고 예전 기록도 읽힌다.
 * 글 전체가 사전의 문구와 맞을 때만 옮기고, 모르는 글은 원문을 보여 준다. 에이전트나 사용자가 쓴 글에는 부르지 않는다.
 *
 * 문구 안의 이름: `_`로 끝나면 그 값도 코드가 만든 글이라 한 번 더 옮긴다. `obj`는 "a.ts 파일을"처럼 조사가 붙은 대상이다. 나머지 값은 손대지 않는다.
 */
interface Rule { key: string; re: RegExp; names: string[]; weight: number; need: string }

const HANGUL = /[가-힣]/g
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const exact = new Map<string, string>()
const rules: Rule[] = []
for (const [key, ko] of Object.entries(wireKo) as [string, string][]) {
  const names = [...ko.matchAll(SLOT)].map((m) => m[1])
  if (!names.length) {
    exact.set(ko, key)
    continue
  }
  const lits = ko.split(/\{\w+\}/)
  const weight = (lits.join('').match(HANGUL) ?? []).length
  // 고정된 글이 짧으면("{n}분") 숫자만 받는다. 아니면 사용자가 쓴 글까지 걸린다
  const slot = (n: string) => (weight < 3 && !n.endsWith('_') ? '([\\d.,:]*)' : '([\\s\\S]*?)')
  const parts = lits.map(esc)
  let re = parts[0]
  names.forEach((n, i) => (re += slot(n) + parts[i + 1]))
  rules.push({ key, re: new RegExp(`^${re}$`), names, weight: lits.join('').length, need: lits.reduce((a, b) => (b.length > a.length ? b : a), '') })
}
rules.sort((a, b) => b.weight - a.weight)

/** "a.ts 파일을", "이름을", "a 등 3개를" → 영어 목적어 */
function object(s: string): string {
  const many = /^([\s\S]*) 등 (\d+)개를$/.exec(s)
  if (many) return `${many[2]} items, including ${many[1]}`
  return s.replace(/ (파일|항목)을$/, '').replace(/[을를]$/, '')
}

const cache = new Map<string, string>()
const CACHE_MAX = 2000

function english(text: string, depth: number): string {
  const hit = exact.get(text)
  if (hit) return wireEn[hit as keyof typeof wireEn] ?? text
  for (const r of rules) {
    if (!text.includes(r.need)) continue
    const m = r.re.exec(text)
    if (!m) continue
    const params: Record<string, string> = {}
    r.names.forEach((n, i) => {
      const v = m[i + 1]
      params[n] = n === 'obj' ? object(v) : n.endsWith('_') && depth < 5 ? sub(v, depth + 1) : v
    })
    return fill(wireEn[r.key as keyof typeof wireEn] ?? text, params)
  }
  return text
}

/** 코드가 이어 붙인 조각: 통째로 모르면 구분자로 나눠 옮긴다 */
function sub(text: string, depth: number): string {
  if (!text || !/[가-힣]/.test(text)) return text
  const whole = english(text, depth)
  if (whole !== text) return whole
  for (const sep of ['\n', ' · ', ', ', ' + ']) if (text.includes(sep)) return text.split(sep).map((p) => sub(p, depth)).join(sep)
  return text
}

export function wire(lang: Lang, text: string): string {
  if (lang === 'ko' || !text || text.length > 4000 || !/[가-힣]/.test(text)) return text
  const old = cache.get(text)
  if (old !== undefined) return old
  const out = english(text, 0)
  if (cache.size >= CACHE_MAX) cache.clear()
  cache.set(text, out)
  return out
}

/** 이 글을 사전이 아는가 (검사 스크립트와 시험용) */
export const wireKnows = (text: string): boolean => english(text, 0) !== text
