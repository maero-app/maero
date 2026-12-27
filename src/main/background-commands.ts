import type { BackgroundCommandInfo } from '@shared/types'
import { clipMessage } from './session-store'

/** 끝난 것까지 포함해 대화 하나에 남겨 두는 수 */
const MAX_PER_OWNER = 40
/** 아직 백그라운드로 넘어가지 않은 셸 호출을 기억하는 수 */
const MAX_CALLS = 200

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object'
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** 대화 하나의 백그라운드 셸 명령 */
export interface CommandState {
  list: BackgroundCommandInfo[]
  /** Bash tool_use id → 설명. 백그라운드로 도는지는 task_started가 알려 줄 때까지 모른다 */
  calls: Map<string, { title: string; parent?: string }>
  /** 앞에서 도는 셸 작업 task_id → tool_use id (나중에 백그라운드로 넘어갈 수 있다) */
  foreground: Map<string, string>
  /** background_tasks_changed에 한 번이라도 나온 task_id. 여기 있던 것이 빠졌을 때만 끝난 것으로 본다 */
  listed: Set<string>
}

export const newCommandState = (): CommandState => ({ list: [], calls: new Map(), foreground: new Map(), listed: new Set() })

function trim(m: Map<string, unknown>): void {
  while (m.size > MAX_CALLS) m.delete(m.keys().next().value!)
}

/** CLI가 알려 준 끝 상태. 끝이 아니면 null, 모르는 값은 성공이라고 하지 않고 중지로 본다 */
function endStatus(v: unknown): 'done' | 'failed' | 'stopped' | null {
  const s = str(v)
  if (!s || s === 'running' || s === 'pending') return null
  return s === 'completed' ? 'done' : s === 'failed' ? 'failed' : 'stopped'
}

/**
 * stream-json 메시지 하나를 백그라운드 명령 목록에 반영한다. 바뀐 것이 있으면 true.
 * 명령 전문은 담지 않는다: 제목은 모델이 붙인 설명(비밀값 모양은 가림)뿐이고, 없으면 비워 두어 화면이 일반 문구를 쓴다.
 * task_started의 description은 설명이 없을 때 명령 전문일 수 있어 쓰지 않는다.
 */
export function applyCommandMessage(st: CommandState, ownerId: string, m: any, now: number): boolean {
  if (!isObj(m)) return false
  const start = (id: string, taskId: string): boolean => {
    if (!id || st.list.some((c) => c.id === id)) return false
    const call = st.calls.get(id)
    st.calls.delete(id)
    st.list.push({ id, taskId, ownerId, ...(call?.parent ? { parentSubagentId: call.parent } : {}), title: call?.title ?? '', status: 'running', startedAt: now })
    while (st.list.length > MAX_PER_OWNER) {
      const old = st.list.findIndex((c) => c.status !== 'running')
      st.list.splice(Math.max(0, old), 1)
    }
    return true
  }

  if (m.type === 'assistant') {
    for (const b of Array.isArray(m.message?.content) ? m.message.content : []) {
      if (isObj(b) && b.type === 'tool_use' && b.name === 'Bash' && typeof b.id === 'string') {
        st.calls.set(b.id, { title: clipMessage(str(b.input?.description), 80), ...(str(m.parent_tool_use_id) ? { parent: m.parent_tool_use_id } : {}) })
        trim(st.calls)
      }
    }
    return false
  }
  if (m.type !== 'system') return false

  if (m.subtype === 'task_started') {
    if (m.task_type !== 'local_bash') return false
    if (m.is_backgrounded === true) return start(str(m.tool_use_id), str(m.task_id))
    st.foreground.set(str(m.task_id), str(m.tool_use_id))
    trim(st.foreground)
    return false
  }
  if (m.subtype === 'task_updated' || m.subtype === 'task_notification') {
    st.foreground.delete(str(m.task_id))
    const c = st.list.find((x) => x.taskId === m.task_id)
    const status = endStatus(m.subtype === 'task_updated' ? m.patch?.status : m.status)
    if (!c || !status || c.status === status) return false
    // 목록에서 먼저 빠져 중지로 적어 둔 것도 뒤늦게 온 진짜 결과로 고친다
    c.status = status
    c.endedAt ??= now
    return true
  }
  if (m.subtype === 'background_tasks_changed' && Array.isArray(m.tasks)) {
    // 지금 백그라운드에 있는 것 전부. 있다가 빠졌으면 끝난 것이다 (알림을 놓쳐도 "실행 중"이 남지 않게)
    const ids = new Set<string>(m.tasks.map((t: unknown) => (isObj(t) ? str(t.task_id) : '')))
    let changed = false
    for (const id of ids) {
      const call = st.foreground.get(id)
      if (call && start(call, id)) changed = true
      st.foreground.delete(id)
    }
    for (const c of st.list) if (c.status === 'running' && !ids.has(c.taskId) && st.listed.has(c.taskId)) ((c.status = 'stopped'), (c.endedAt = now), (changed = true))
    st.listed = ids
    return changed
  }
  return false
}
