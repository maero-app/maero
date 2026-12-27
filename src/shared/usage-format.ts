import type { AgentUsage, UsageWindow } from './types'

/** 사용 비율 → 색 단계 (표시 규칙을 한곳에 둔다) */
export type UsageLevel = 'ok' | 'warn' | 'danger' | 'unknown'

export function usageLevel(usedPercent: number | null): UsageLevel {
  if (usedPercent == null) return 'unknown'
  if (usedPercent >= 90) return 'danger'
  if (usedPercent >= 70) return 'warn'
  return 'ok'
}

/** 에이전트 전체의 가장 나쁜 단계 (한도 도달이면 danger) */
export function agentLevel(u: AgentUsage): UsageLevel {
  if (u.limitReached) return 'danger'
  if (u.state !== 'ok') return 'unknown'
  const order: UsageLevel[] = ['unknown', 'ok', 'warn', 'danger']
  return u.windows.filter((w) => !w.aside).reduce<UsageLevel>((worst, w) => {
    const l = usageLevel(w.usedPercent)
    return order.indexOf(l) > order.indexOf(worst) ? l : worst
  }, 'unknown')
}

/** 가장 많이 쓴 창 (상태 표시줄 요약용, aside 창은 뺀다) */
export function worstWindow(u: AgentUsage): UsageWindow | null {
  let best: UsageWindow | null = null
  for (const w of u.windows) if (!w.aside && w.usedPercent != null && (!best || w.usedPercent > (best.usedPercent ?? -1))) best = w
  return best
}

/** 초기화까지 남은 시간: "2시간 5분 후", "3일 4시간 후" */
export function formatReset(resetsAt: number | null, now = Date.now()): string {
  if (!resetsAt) return '초기화 시각 모름'
  const ms = resetsAt - now
  if (ms <= 0) return '곧 초기화'
  const min = Math.round(ms / 60000)
  if (min < 1) return '1분 안에 초기화'
  const d = Math.floor(min / 1440)
  const h = Math.floor((min % 1440) / 60)
  const m = min % 60
  if (d > 0) return `${d}일${h ? ` ${h}시간` : ''} 후 초기화`
  if (h > 0) return `${h}시간${m ? ` ${m}분` : ''} 후 초기화`
  return `${m}분 후 초기화`
}

/** 값을 가져온 뒤 지난 시간: "방금", "5분 전" */
export function formatAge(fetchedAt: number | null, now = Date.now()): string {
  if (!fetchedAt) return '값 없음'
  const min = Math.floor((now - fetchedAt) / 60000)
  if (min < 1) return '방금'
  if (min < 60) return `${min}분 전`
  const h = Math.floor(min / 60)
  return h < 48 ? `${h}시간 전` : `${Math.floor(h / 24)}일 전`
}

/** 확인한 시각: 오늘이면 "09:05", 다른 날이면 "12/24 09:05". 폰(mobile-ui.ts msgTime)과 같은 모양이다 */
export function clockTime(ms: number, now = Date.now()): string {
  const d = new Date(ms)
  const p2 = (n: number) => String(n).padStart(2, '0')
  const day = d.toDateString() === new Date(now).toDateString() ? '' : `${d.getMonth() + 1}/${d.getDate()} `
  return `${day}${p2(d.getHours())}:${p2(d.getMinutes())}`
}

/** 계정 한 줄에 보일 창의 종류: Claude는 5시간·주간, GPT는 모델별 창을 뺀 기본 창, Gemini는 agy 안의 다른 AI 몫을 뺀 것. 폰(mobile-ui.ts acctWindows)도 같다 */
export function accountWindows(agent: string | undefined, l: UsageWindow[]): UsageWindow[] {
  const main = agent === 'codex' ? l.filter((w) => w.id.startsWith('codex:')) : []
  return (main.length ? main : l).filter((w) => !w.aside && (agent !== 'claude' || w.id === 'five_hour' || w.id === 'seven_day'))
}

/** 설정의 계정 한 줄에 보일 값. 이미 있는 값에서 고르기만 한다: 다른 계정을 새로 확인하지 않는다. expired는 초기화되어 지금 값을 모르는 창 */
export function accountUsage(u: AgentUsage | undefined, name: string, active: string): { windows: UsageWindow[]; expired: UsageWindow[]; limitReached: boolean; fetchedAt: number | null; checking: boolean; note?: string } {
  const mine = name === active && (!u?.account || u.account === name)
  const v = mine ? u : u?.others?.find((o) => o.account === name)
  const checking = mine && !!u?.checking
  const past = v?.expired ?? []
  const all = accountWindows(u?.agent, [...(v?.windows ?? []), ...past])
  const windows = all.filter((w) => w.usedPercent != null && !past.includes(w))
  const expired = all.filter((w) => past.includes(w))
  const full = (w: UsageWindow) => (w.usedPercent ?? 100) >= 100
  return {
    windows,
    expired,
    // 막았던 창이 초기화됐으면 옛 거절 상태를 "한도 도달"로 보이지 않는다
    limitReached: !!v?.limitReached && (windows.some(full) || !expired.some(full)),
    fetchedAt: v?.fetchedAt ?? null,
    checking,
    // 확인하지 못한 까닭은 지금 쓰는 계정에만 있다. 조회 중에는 "조회 중"만, 모두 초기화됐으면 "초기화됨"만 보인다
    ...(mine && u?.note && !checking && u.state !== 'pending' && !(u.state === 'unavailable' && expired.length) ? { note: u.note } : {})
  }
}

/** 상태 표시줄 한 줄 요약: "55%", "한도 도달", "확인 불가", "로그인 필요" */
export function summarize(u: AgentUsage): string {
  if (u.limitReached) return '한도 도달'
  if (u.state === 'login-required') return '로그인 필요'
  if (u.state === 'pending') return '조회 중'
  const w = worstWindow(u)
  if (u.state === 'ok' && w) return `${Math.round(w.usedPercent ?? 0)}%`
  if (u.state === 'ok') return '창 정보 없음'
  return '확인 불가'
}
