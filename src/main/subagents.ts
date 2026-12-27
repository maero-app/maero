import type { BackgroundCommandInfo, BackgroundItem, SessionSubagentRecord, SubagentInfo, SubagentStatus } from '@shared/types'
import { ACTIVITY_CAP, PROMPT_CAP, RESULT_CAP } from './subagent-record'
import { applyCommandMessage, newCommandState, type CommandState } from './background-commands'
import { clipMessage } from './session-store'
import type { SubagentSink } from './agents/base'

/** 서브에이전트를 부르는 도구 이름 (현재 Agent, 옛 이름 Task) */
const AGENT_TOOLS = new Set(['Agent', 'Task'])
const MAX_PER_OWNER = 100

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object'
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d)

/** task_notification.status → 우리 상태. 알 수 없는 값은 완료로 본다(추정) */
export function mapTaskStatus(s: unknown): SubagentStatus {
  const v = str(s).toLowerCase()
  if (v === 'failed' || v === 'error') return 'failed'
  if (v === 'killed' || v === 'stopped' || v === 'cancelled' || v === 'canceled' || v === 'aborted') return 'stopped'
  if (v === 'running' || v === 'pending') return 'running'
  return 'done'
}

function toolText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((c) => (isObj(c) ? str(c.text) : '')).join('\n')
  return ''
}

/**
 * stream-json 메시지 하나를 서브에이전트 목록에 반영한다 (순수 함수: 목록을 직접 고친다).
 * 바뀐 것이 있으면 true.
 */
export function applySubagentMessage(list: SubagentInfo[], ownerId: string, m: any, now: number): boolean {
  if (!isObj(m)) return false
  const find = (toolUseId: unknown): SubagentInfo | undefined => (typeof toolUseId === 'string' ? list.find((s) => s.id === toolUseId) : undefined)
  const parentSub = (): SubagentInfo | undefined => find(m.parent_tool_use_id)

  if (m.type === 'assistant') {
    let changed = false
    const parent = parentSub()
    for (const b of m.message?.content || []) {
      if (!isObj(b)) continue
      if (b.type === 'tool_use' && AGENT_TOOLS.has(b.name) && typeof b.id === 'string') {
        if (find(b.id)) continue
        const inp = isObj(b.input) ? b.input : {}
        list.push({
          id: b.id,
          ownerId,
          parentSubagentId: parent?.id,
          title: clipMessage(str(inp.description) || str(inp.prompt) || '서브에이전트', 80),
          kind: str(inp.subagent_type, 'general-purpose'),
          background: inp.run_in_background === true,
          status: 'running',
          startedAt: now,
          prompt: clipMessage(str(inp.prompt), PROMPT_CAP),
          result: '',
          toolCount: 0,
          lastActivity: ''
        })
        while (list.length > MAX_PER_OWNER) list.shift()
        changed = true
      } else if (parent && parent.status === 'running') {
        // 서브에이전트 내부 메시지: 도구 호출 수와 마지막 활동
        if (b.type === 'tool_use') {
          parent.toolCount++
          const d = isObj(b.input) ? str(b.input.description) || str(b.input.command) || str(b.input.file_path) || str(b.input.pattern) : ''
          parent.lastActivity = clipMessage(`${str(b.name)}${d ? ': ' + d : ''}`, ACTIVITY_CAP)
          changed = true
        } else if (b.type === 'text' && b.text) {
          parent.lastActivity = clipMessage(str(b.text), ACTIVITY_CAP)
          changed = true
        }
      }
    }
    return changed
  }

  if (m.type === 'user') {
    let changed = false
    for (const b of m.message?.content || []) {
      if (!isObj(b) || b.type !== 'tool_result') continue
      const sa = find(b.tool_use_id)
      if (!sa) continue
      const text = toolText(b.content)
      if (/^Async agent launched/i.test(text)) {
        // 백그라운드 실행 접수 알림: 끝은 task_notification이 알려 준다
        sa.background = true
        changed = true
      } else if (sa.status === 'running') {
        // 동기 실행(또는 구버전 CLI)의 최종 결과
        sa.status = b.is_error ? 'failed' : 'done'
        sa.endedAt = now
        sa.result = clipMessage(text, RESULT_CAP)
        changed = true
      }
    }
    return changed
  }

  if (m.type === 'system') {
    if (m.subtype === 'background_tasks_changed' && Array.isArray(m.tasks)) {
      // 지금 백그라운드에 있는 것 전부 (서브에이전트가 또 띄운 것도 나오는지는 확인하지 못해 뺀다). 끝 알림 없이 빠졌으면 결과를 모르므로 중지로 본다 (알림은 이 메시지보다 먼저 온다)
      const ids = new Set(m.tasks.map((t: unknown) => (isObj(t) ? t.task_id : null)))
      let changed = false
      for (const s of list) if (s.status === 'running' && s.background && s.taskId && !s.parentSubagentId && !ids.has(s.taskId)) ((s.status = 'stopped'), (s.endedAt = now), (changed = true))
      return changed
    }
    // 여기서는 서브에이전트(local_agent)만 본다. 셸 명령(local_bash)은 background-commands.ts가 맡는다
    const sa = find(m.tool_use_id)
    if (!sa || (m.task_type && m.task_type !== 'local_agent')) return false
    if (m.subtype === 'task_started') {
      sa.taskId = str(m.task_id) || sa.taskId
      sa.background = m.is_backgrounded === true || sa.background
      if (str(m.subagent_type)) sa.kind = str(m.subagent_type)
      if (str(m.description)) sa.title = clipMessage(str(m.description), 80)
      return true
    }
    if (m.subtype === 'task_progress') {
      if (isObj(m.usage) && typeof m.usage.tool_uses === 'number') sa.toolCount = Math.max(sa.toolCount, m.usage.tool_uses)
      if (str(m.description)) sa.lastActivity = clipMessage(str(m.description), ACTIVITY_CAP)
      return true
    }
    if (m.subtype === 'task_notification') {
      sa.status = mapTaskStatus(m.status)
      if (sa.status !== 'running') sa.endedAt = now
      if (str(m.summary)) sa.result = clipMessage(str(m.summary), RESULT_CAP)
      if (isObj(m.usage) && typeof m.usage.tool_uses === 'number') sa.toolCount = Math.max(sa.toolCount, m.usage.tool_uses)
      return true
    }
  }
  return false
}

/** 대화 id별 서브에이전트 목록. 영속 레코드와의 변환도 맡는다 */
export class SubagentStore {
  private lists = new Map<string, SubagentInfo[]>()
  /** ownerId → 그 오케스트레이션의 루트 chatId */
  private roots = new Map<string, string>()
  /** 대화 id별 백그라운드 셸 명령. 저장하지 않고, 끝나도 지휘자에게 따로 알리지 않는다 (CLI가 스스로 알린다) */
  private cmds = new Map<string, CommandState>()
  /** 백그라운드 명령이 바뀔 때 */
  onCommands: ((rootId: string, ownerId: string) => void) | null = null
  /** 목록이 바뀔 때 (ownerId, rootId). chat.ts가 저장 예약과 렌더러 알림에 쓴다 */
  onChange: ((ownerId: string, rootId: string) => void) | null = null
  /** 서브에이전트가 스스로 끝났을 때 (실행 중 → 완료·실패·중지). 대화를 닫아 마무리한 것은 부르지 않는다 */
  onEnded: ((s: SubagentInfo, ownerId: string, rootId: string) => void) | null = null

  sink(ownerId: string, rootId: string): SubagentSink {
    this.roots.set(ownerId, rootId)
    return {
      feed: (m) => {
        const cmds = this.cmds.get(ownerId) ?? newCommandState()
        this.cmds.set(ownerId, cmds)
        if (applyCommandMessage(cmds, ownerId, m, Date.now())) this.onCommands?.(rootId, ownerId)
        const list = this.lists.get(ownerId) ?? []
        const running = new Set(list.filter((s) => s.status === 'running').map((s) => s.id))
        if (applySubagentMessage(list, ownerId, m, Date.now())) {
          this.lists.set(ownerId, list)
          this.onChange?.(ownerId, rootId)
          for (const s of list) if (running.has(s.id) && s.status !== 'running') this.onEnded?.({ ...s }, ownerId, rootId)
        }
      },
      endAll: () => {
        const list = this.lists.get(ownerId)
        let changed = false
        for (const s of list ?? []) if (s.status === 'running') ((s.status = 'stopped'), (s.endedAt = Date.now()), (changed = true))
        if (changed) this.onChange?.(ownerId, rootId)
        // 프로세스가 끝나면 그 아래 명령도 끝난다. 새 프로세스의 task id와 섞이지 않게 통째로 비운다
        const had = this.cmds.get(ownerId)?.list.some((c) => c.status === 'running')
        this.cmds.delete(ownerId)
        if (had) this.onCommands?.(rootId, ownerId)
      }
    }
  }

  /** 한 오케스트레이션의 백그라운드 명령 */
  commands(rootId: string): BackgroundCommandInfo[] {
    return [...this.cmds].filter(([owner]) => this.roots.get(owner) === rootId).flatMap(([, st]) => st.list.map((c) => ({ ...c })))
  }

  /** 이 대화가 띄워 지금 도는 것 (ChatInfo.background) */
  runningOf(ownerId: string): BackgroundItem[] {
    const pick = (kind: BackgroundItem['kind'], l: { id: string; title: string; status: string; startedAt: number }[] = []) =>
      l.filter((x) => x.status === 'running').map(({ id, title, startedAt }): BackgroundItem => ({ id, kind, title, startedAt }))
    return [...pick('subagent', this.lists.get(ownerId)), ...pick('command', this.cmds.get(ownerId)?.list)]
  }

  /** 한 오케스트레이션의 모든 서브에이전트 */
  list(rootId: string): SubagentInfo[] {
    const out: SubagentInfo[] = []
    for (const [owner, l] of this.lists) if (this.roots.get(owner) === rootId) out.push(...l.map((s) => ({ ...s })))
    return out
  }

  ownersOf(rootId: string): string[] {
    return [...this.lists.keys()].filter((o) => this.roots.get(o) === rootId && this.lists.get(o)!.length > 0)
  }

  /** 소유자 chatId가 바뀔 때 (닫힌 작업자를 다시 열었을 때) 목록을 옮긴다 */
  rekey(oldId: string, newId: string, rootId: string): void {
    const l = this.lists.get(oldId)
    this.lists.delete(oldId)
    this.roots.delete(oldId)
    this.roots.set(newId, rootId)
    if (l) this.lists.set(newId, l.map((s) => ({ ...s, ownerId: newId })))
  }

  /** 대화가 닫힐 때: 실행 중이던 서브에이전트를 중지로 마무리한다 (ownerId 하나) */
  endOwner(ownerId: string): void {
    const root = this.roots.get(ownerId)
    if (root) this.sink(ownerId, root).endAll()
  }

  /** 오케스트레이션을 메모리에서 내린다 (이력 파일에는 이미 저장됨) */
  dropRoot(rootId: string): void {
    for (const [owner, r] of this.roots) {
      if (r !== rootId) continue
      this.roots.delete(owner)
      this.lists.delete(owner)
      this.cmds.delete(owner)
    }
  }

  /** 저장된 기록을 불러온다. 앱이 끝날 때 실행 중이던 것은 중지로 본다 */
  load(ownerId: string, rootId: string, recs: Omit<SessionSubagentRecord, 'owner'>[]): void {
    this.roots.set(ownerId, rootId)
    this.lists.set(
      ownerId,
      recs.map((r) => ({ ...r, ownerId, status: r.status === 'running' ? 'stopped' : r.status, endedAt: r.status === 'running' ? r.endedAt ?? r.startedAt : r.endedAt }))
    )
  }

  /** 영속 레코드로. ownerKey가 null을 주면(소유자를 알 수 없음) 건너뛴다 */
  records(rootId: string, ownerKey: (ownerId: string) => string[] | null): SessionSubagentRecord[] {
    const out: SessionSubagentRecord[] = []
    for (const owner of this.ownersOf(rootId)) {
      const key = ownerKey(owner)
      if (!key) continue
      for (const { ownerId: _o, ...rest } of this.lists.get(owner)!) out.push({ ...rest, owner: key })
    }
    return out
  }
}
