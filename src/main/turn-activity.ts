import { isSubagentTool, shortToolName } from '@shared/toolGroups'
import type { ChatEvent, TurnActivity } from '@shared/types'

type Phase = 'working' | 'thinking' | 'writing'
interface RunningTool {
  kind: 'tool' | 'worker' | 'subagent'
  since: number
  tool: string
  detail: string
}

const toolKind = (name: string): RunningTool['kind'] => (/(?:^|[_.])wait_worker$/.test(name) ? 'worker' : isSubagentTool(name) ? 'subagent' : 'tool')

/** 도구 입력의 한 줄 요약. 대화 정보에 실리므로 명령 전문이나 입력한 글은 담지 않는다 (비밀값이 섞일 수 있다. 전문은 도구 카드에 있다) */
function briefOf(input: string): string {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(input) ?? {}
  } catch {
    return ''
  }
  const v = ['description', 'file_path', 'path', 'pattern', 'query', 'url'].map((k) => (k === 'url' && typeof o[k] === 'string' ? o[k].replace(/[?#].*/s, '') : o[k])).find((x) => typeof x === 'string' && x)
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
  return s.length > 100 ? s.slice(0, 100) + '…' : s
}

/**
 * 도는 턴 하나가 지금 무엇을 하는지 (대화 화면의 진행 줄). CLI가 실제로 보낸 신호만 본다: 모르면 working이다.
 * changed는 보일 것이 바뀌었을 때만 부른다 (글 조각마다 부르지 않는다). 초는 화면이 센다.
 */
export class TurnTracker {
  /** 이만큼 아무 신호가 없으면 "새 소식이 없다"고 알린다. 테스트가 줄인다 */
  static quietMs = 60_000
  private startedAt = 0
  private phase: Phase = 'working'
  private tools = new Map<string, RunningTool>()
  private lastSignal = 0
  private quiet = false
  private compactSince = 0
  private timer: NodeJS.Timeout | null = null
  /** 지금 처리하는 줄은 서브에이전트의 것이다: 이 대화가 하는 일로 보지 않는다 */
  muted = false

  constructor(private changed: () => void) {}

  get active(): boolean {
    return this.startedAt > 0
  }

  begin(at: number): void {
    if (this.startedAt === at) return
    if (!this.active) {
      this.phase = 'working'
      this.tools.clear()
      this.lastSignal = Date.now()
      this.quiet = false
      this.compactSince = 0
      this.watch(TurnTracker.quietMs)
    }
    this.startedAt = at
    this.changed()
  }

  end(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.active) return
    this.startedAt = 0
    this.tools.clear()
    this.changed()
  }

  /** CLI에서 무엇이든 왔다 */
  signal(): void {
    if (!this.active) return
    this.lastSignal = Date.now()
    if (!this.quiet) return
    this.quiet = false
    this.changed()
  }

  setPhase(p: Phase): void {
    if (!this.active || this.muted || this.phase === p) return
    this.phase = p
    this.changed()
  }

  /** 화면으로 나가는 이벤트에서 알 수 있는 것 */
  event(ev: ChatEvent): void {
    if (!this.active) return
    this.signal()
    if (this.muted) return
    if (ev.type === 'text-delta') this.setPhase('writing')
    else if (ev.type === 'text' || ev.type === 'turn-done') this.setPhase('working')
    else if (ev.type === 'tool') {
      const old = this.tools.get(ev.toolId)
      if (ev.status !== 'running') {
        if (!this.tools.delete(ev.toolId)) return
        this.phase = 'working'
        return this.changed()
      }
      const name = ev.name || old?.tool || ''
      const next: RunningTool = { kind: toolKind(name), since: old?.since ?? Date.now(), tool: shortToolName(name), detail: ev.input ? briefOf(ev.input) : old?.detail ?? '' }
      if (old && old.tool === next.tool && old.detail === next.detail) return
      this.tools.set(ev.toolId, next)
      this.changed()
    }
  }

  /** 대화를 압축하기 시작했다·끝났다 */
  compacting(on: boolean): void {
    if (!this.active || !!this.compactSince === on) return
    this.compactSince = on ? Date.now() : 0
    this.changed()
  }

  /** 승인을 받아 이제 실행된다: 승인을 기다린 시간은 도구 시간이 아니다 */
  allowed(toolId: string): void {
    const t = this.tools.get(toolId)
    if (!t) return
    t.since = Date.now()
    this.changed()
  }

  /** 압축 중이면 그것부터 (CLI는 그동안 다른 일을 하지 않는다). 다음은 기다리는 도구(작업자·서브에이전트), 그다음 가장 최근 도구. 도구가 도는 동안 조용한 것은 정상이라 quietSince가 없다 */
  current(): TurnActivity | undefined {
    if (!this.active) return undefined
    const { startedAt } = this
    if (this.compactSince) return { kind: 'compacting', startedAt, since: this.compactSince }
    const running = [...this.tools.values()]
    const t = running.find((x) => x.kind !== 'tool') ?? running.at(-1)
    if (t) return { kind: t.kind, startedAt, since: t.since, ...(t.kind === 'tool' ? { tool: t.tool, ...(t.detail ? { detail: t.detail } : {}) } : {}) }
    return { kind: this.phase, startedAt, ...(this.quiet ? { quietSince: this.lastSignal } : {}) }
  }

  /** 신호마다 타이머를 다시 걸지 않는다: 깨어났을 때 마지막 신호를 보고 남은 만큼 더 잔다 */
  private watch(ms: number): void {
    this.timer = setTimeout(() => {
      const left = this.tools.size || this.compactSince ? TurnTracker.quietMs : this.lastSignal + TurnTracker.quietMs - Date.now()
      if (left <= 0 && !this.quiet) {
        this.quiet = true
        this.changed()
      }
      this.watch(left > 0 ? left : TurnTracker.quietMs)
    }, ms)
    this.timer.unref?.()
  }
}
