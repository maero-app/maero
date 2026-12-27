/**
 * 모델 글자 흐름을 TTS로 보낼 조각으로 자른다.
 * 첫 조각은 빨리 내보낸다: 문장 끝(. ? ! …) 또는 8자 넘은 뒤의 쉼표, 30자 넘으면 띄어쓰기에서. 그 뒤는 문장 단위.
 * first: 'short'(Supertonic처럼 첫 합성이 느린 TTS)면 쉼표는 4자 이후, 12자 넘으면 띄어쓰기에서 자른다(약 10자).
 *   'short'는 둘째 조각부터도 너무 길게 묶지 않는다(쉼표 10자, 40자 넘으면 띄어쓰기): 합성 한 번이 길면 재생과 겹치지 못하고 끊어 말하기도 늦어진다.
 * 여는 말 자르기(interjection): 글이 "네," "음," "아," "좋아요,"처럼 짧은 감탄사+쉼표로 시작하면 그것만 첫 조각으로 낸다.
 *   자주 나오는 여는 말은 미리 합성해 두므로(supertonic.ts 문구 캐시) 첫 토큰이 오자마자 소리가 난다.
 * 숫자 천 단위 쉼표("12,000원")는 문장 쉼표가 아니다: 쉼표 바로 뒤가 숫자면 끊지 않는다.
 * 숫자와 뒤따르는 단위·숫자 사이 띄어쓰기("4103 번", "010 1234 5678", "2026. 12. 24")에서도 끊지 않는다: 따로 읽으면 읽는 법이 달라진다(reading.ts).
 * 마크다운 기호는 지운다(읽히지 않게). 숫자·영어를 한국어로 푸는 일은 여기서 하지 않는다: 조각은 화면·기록에도 쓰인다.
 */
import { splitsNumber } from './reading'

export function speakable(s: string): string {
  return s
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*#`_>|]/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
}

export type FirstChunk = 'normal' | 'short'

const FIRST_RULES: Record<FirstChunk, { comma: number; long: number; space: number }> = {
  normal: { comma: 8, long: 30, space: 11 },
  short: { comma: 4, long: 12, space: 5 }
}
/** 둘째 조각부터: 'short'만 길이를 묶는다 */
const NEXT_RULES: Record<FirstChunk, { comma: number; long: number; space: number } | null> = {
  normal: null,
  short: { comma: 10, long: 40, space: 20 }
}

/** 첫 조각으로 따로 낼 여는 말 (감탄사 + 쉼표/마침표, 3자 이하) */
const INTERJECTION_RE = /^\s*(네|넵|예|음|아|오|어|좋아요|그럼요|물론|맞아요|아니요|글쎄요)[,.!]/

/** from 이후 첫 "문장 쉼표"(뒤가 숫자가 아닌 쉼표) 위치. 없으면 -1. 버퍼 끝 쉼표는 다음 글자를 보고 판단하게 남긴다 */
export function sentenceComma(b: string, from: number): number {
  for (let c = b.indexOf(',', from); c >= 0; c = b.indexOf(',', c + 1)) {
    if (c + 1 >= b.length) return -1
    if (!/\d/.test(b[c + 1])) return c
  }
  return -1
}

/** 문장 끝 다음 위치. 날짜의 점("2026. 12. 24")과 범위의 물결("3 ~ 5분")은 문장 끝이 아니다. 없으면 0 */
function sentenceEnd(b: string): number {
  for (const m of b.matchAll(/[.?!…~。\n](?=\s|$)/g)) {
    // 숫자 소수점(3.5)은 문장 끝이 아니다: 뒤에 공백이 있어야 끊는다. 버퍼 끝이면 다음 글자를 기다린다
    const end = m.index + 1
    if (end >= b.length) return 0
    const inNumber = m[0] === '~' ? /\d[가-힣%]{0,2}\s?~$/ : m[0] === '.' ? /(?:^|\D)(?:19|20)\d{2}\.(?:\s?\d{1,2}\.)?$/ : null
    if (inNumber?.test(b.slice(0, end)) && /^\s*(?:\d|$)/.test(b.slice(end)) && b[end] !== '\n') {
      if (/^\s*$/.test(b.slice(end))) return 0
      continue
    }
    return end
  }
  return 0
}

/** min 이후 마지막 띄어쓰기 중 숫자를 가르지 않는 곳. 없으면 -1 */
function safeSpace(b: string, min: number): number {
  for (let sp = b.lastIndexOf(' '); sp >= min; sp = b.lastIndexOf(' ', sp - 1)) if (!splitsNumber(b.slice(0, sp), b.slice(sp + 1))) return sp
  return -1
}

export class Chunker {
  private buf = ''
  private first = true
  constructor(
    private onChunk: (text: string) => void,
    private firstMode: FirstChunk = 'normal',
    /** 여는 말을 따로 자른다 (기본 켬) */
    private interjection = true
  ) {}

  push(delta: string): void {
    this.buf += delta
    for (;;) {
      const cut = this.findCut()
      if (cut <= 0) break
      this.out(this.buf.slice(0, cut))
      this.buf = this.buf.slice(cut)
    }
  }

  end(): void {
    if (this.buf.trim()) this.out(this.buf)
    this.buf = ''
  }

  private out(s: string): void {
    const t = speakable(s).trim()
    if (t) {
      this.onChunk(t)
      this.first = false
    }
  }

  private findCut(): number {
    const b = this.buf
    if (this.first && this.interjection) {
      const m = INTERJECTION_RE.exec(b)
      // "네." 다음 글자가 와야 숫자 소수점과 헷갈리지 않는다
      if (m && m[0].length < b.length) return m[0].length
    }
    const end = sentenceEnd(b)
    if (end) return end
    const rule = this.first ? FIRST_RULES[this.firstMode] : NEXT_RULES[this.firstMode]
    if (rule) {
      const c = sentenceComma(b, rule.comma)
      if (c > 0) return c + 1
      if (b.length > rule.long) {
        const sp = safeSpace(b, rule.space)
        if (sp > 0) return sp + 1
      }
    }
    return 0
  }
}

/** 여는 말만으로 된 조각인가 ("네,", "음.", "좋아요,") */
export function isInterjection(s: string): boolean {
  const m = INTERJECTION_RE.exec(s)
  return !!m && m[0].trim().length === s.trim().length
}

/** 여는 말 비교용: 공백·끝 문장부호를 뺀 글 ("네," ≈ "네." ≈ "네") */
export function openerKey(s: string): string {
  return s.trim().replace(/[,.!?~…\s]+$/g, '')
}
