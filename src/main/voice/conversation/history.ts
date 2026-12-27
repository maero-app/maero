/**
 * 음성 대화 기록: 턴마다 ASR 원문·길·앞단이 한 말·결과 요약을 남긴다.
 * 모델이 도구로 읽지 않는다: 코드가 최근 몇 턴을 짧은 줄로 만들어 앞단 메시지와 넘기는 글 앞에 붙인다(왕복 지연 없음).
 */
export interface VoiceTurn {
  id: number
  at: number
  asr: string
  route: string
  said: string
  result?: string
  /** 끊긴 말: 다음 말이 이 말을 가리킬 수 있으니 길게 보인다 */
  cut?: boolean
}

function clip(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) + '…' : t
}

function hhmmss(ms: number): string {
  const d = new Date(ms)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((v) => String(v).padStart(2, '0')).join(':')
}

export class VoiceHistory {
  private turns: VoiceTurn[] = []
  constructor(private max = 20) {}

  add(t: VoiceTurn): VoiceTurn {
    this.turns.push(t)
    if (this.turns.length > this.max) this.turns.shift()
    return t
  }

  has(id: number): boolean {
    return this.turns.some((t) => t.id === id)
  }

  /** 다른 턴에 합쳐진 말을 뺀다 (같은 말이 두 번 보이지 않게) */
  remove(ids: number[]): void {
    this.turns = this.turns.filter((t) => !ids.includes(t.id))
  }

  setResult(id: number, result: string): void {
    const t = this.turns.find((x) => x.id === id)
    if (t) t.result = result
  }

  /** 최근 n턴을 오래된 것부터 짧은 줄로. except 턴(지금 처리 중이거나 이번 말에 합쳐진 턴)은 뺀다 */
  lines(n = 3, except: number | number[] = []): string[] {
    const skip = [except].flat()
    return this.turns
      .filter((t) => !skip.includes(t.id))
      .slice(-n)
      .map((t) => {
        let line = `[${hhmmss(t.at)}] 사용자: "${clip(t.asr, t.cut ? 400 : 80)}" → ${t.route}`
        if (t.said) line += `, 앞단 답: "${clip(t.said, 80)}"`
        if (t.result) line += ` → 결과: ${clip(t.result, 120)}`
        return line
      })
  }

  clear(): void {
    this.turns = []
  }
}
