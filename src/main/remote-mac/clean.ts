// 상대 맥에서 온 값은 믿지 않는다. 아는 칸만, 맞는 모양과 길이만 남긴다. 실행되는 것은 없지만(화면은 글로만 그린다)
// 이름에 숨긴 제어·방향 문자로 다른 말처럼 보이게 하거나, 큰 값으로 화면을 멈추게 하는 것도 여기서 막는다.
import { isAcpAgent } from '@shared/acp-agents'
import type { MacDir, MacGrants, MacNewOptions, MacPast, MacPerm, MacQueueItem, MacTermInfo, ServerInfo } from '@shared/mac-remote'
import { MAX_WORK_REPORT, type WorkState } from '@shared/mac-work'
import type { PhoneProfiles, PhoneProject } from '@shared/projects'
import { parseCommands, type SlashList } from '@shared/slash-commands'
import type { AttachmentRef, BackgroundItem, ChatAgent, ChatEvent, ChatInfo, TurnActivity, UserApprovalInfo } from '@shared/types'
import { needsProof } from '../remote/lock'

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : [])
const some = <T>(v: unknown, max: number, f: (x: unknown) => T | null): T[] => list(v, max).map(f).filter((x): x is T => x !== null)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const oneOf = <T extends string>(v: unknown, all: readonly T[]): T | undefined => (typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : undefined)

/** 글의 차례를 뒤집는 문자. 이름이나 명령을 다른 것처럼 보이게 한다 */
const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\ufeff]/g

export const cleanText = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max).replace(CONTROL, '').replace(BIDI, '') : '')
/** 한 줄짜리 이름·제목 */
export const cleanName = (v: unknown, max = 80): string => cleanText(typeof v === 'string' ? v.slice(0, max * 4).replace(/\s+/g, ' ') : '', max * 4).trim().slice(0, max)
/** 승인 카드의 명령: 숨은 문자를 지우지 않고 보이게 바꾼다 */
const showHidden = (v: unknown, max: number): string => {
  const s = typeof v === 'string' ? v : ''
  const hex = (c: string) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
  return s.slice(0, max).replace(CONTROL, hex).replace(BIDI, hex) + (s.length > max ? '\n…' : '')
}

const ID = /^[\w:.-]{1,120}$/
export const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v)
const agentOf = (v: unknown): ChatAgent | null => (v === 'claude' || v === 'codex' || v === 'gemini' || isAcpAgent(v) ? v : null)
const profileOf = (v: unknown): string => (typeof v === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(v) ? v : 'default')

/** 상대 맥의 그림·파일 주소. 정해진 세 곳의 두 칸짜리 경로뿐이다 */
export function cleanPath(v: unknown): string {
  if (typeof v !== 'string' || !/^\/api\/(image|attach|file)\/[\w%.~!'()*-]{1,300}\/[\w%.~!'()*-]{1,3000}$/.test(v)) return ''
  try {
    return v.split('/').some((p) => /^\.{1,2}$/.test(decodeURIComponent(p)) || decodeURIComponent(p).includes('/')) ? '' : v
  } catch {
    return ''
  }
}

export function cleanActivity(v: unknown): TurnActivity | undefined {
  const o = obj(v)
  const kind = o && oneOf(o.kind, ['working', 'thinking', 'writing', 'tool', 'worker', 'subagent', 'approval', 'switching', 'compacting'] as const)
  const startedAt = num(o?.startedAt)
  if (!o || !kind || startedAt === undefined) return undefined
  const since = num(o.since)
  const quietSince = num(o.quietSince)
  const tool = cleanName(o.tool, 60)
  const detail = cleanName(o.detail, 200)
  return { kind, startedAt, ...(since !== undefined ? { since } : {}), ...(quietSince !== undefined ? { quietSince } : {}), ...(tool ? { tool } : {}), ...(detail ? { detail } : {}) }
}

const cleanBackground = (v: unknown): BackgroundItem | null => {
  const o = obj(v)
  const kind = o && oneOf(o.kind, ['subagent', 'command'] as const)
  return o && kind && isId(o.id) ? { id: o.id, kind, title: cleanName(o.title, 200), startedAt: num(o.startedAt) ?? Date.now() } : null
}

export function cleanChat(v: unknown): ChatInfo | null {
  const o = obj(v)
  const agent = agentOf(o?.agent)
  if (!o || !agent || !isId(o.id)) return null
  const background = some(o.background, 50, cleanBackground)
  const activity = cleanActivity(o.activity)
  const runningSince = num(o.runningSince)
  return {
    id: o.id,
    agent,
    profile: profileOf(o.profile),
    cwd: '',
    commandLine: '',
    rulesInjected: '',
    title: cleanName(o.title, 200),
    role: oneOf(o.role, ['chat', 'orchestrator', 'worker'] as const) ?? 'chat',
    status: oneOf(o.status, ['idle', 'running', 'done', 'failed', 'stopped'] as const) ?? 'idle',
    ...(isId(o.parentId) ? { parentId: o.parentId } : {}),
    ...(isId(o.thread) ? { thread: o.thread } : {}),
    ...(isId(o.projectId) ? { projectId: o.projectId } : {}),
    ...(runningSince !== undefined ? { runningSince } : {}),
    ...(activity ? { activity } : {}),
    ...(background.length ? { background } : {}),
    ...(typeof o.model === 'string' ? { model: cleanName(o.model, 80) } : {}),
    ...(typeof o.cliModel === 'string' ? { cliModel: cleanName(o.cliModel, 80) } : {}),
    ...(o.fresh === true ? { fresh: true as const } : {}),
    ...(cleanName(o.from, 40) ? { from: cleanName(o.from, 40) } : {})
  }
}

const MAX_MESSAGE = 1_000_000
const MAX_TOOL = 100_000

const cleanAttachment = (v: unknown): AttachmentRef | null => {
  const o = obj(v)
  return o ? { name: cleanName(o.name, 200), mime: /^[\w.+-]+\/[\w.+-]+$/.test(String(o.mime)) ? String(o.mime) : 'application/octet-stream', size: num(o.size) ?? 0, kind: o.kind === 'image' ? 'image' : 'file', path: cleanPath(o.url) } : null
}

/** 그림과 파일의 path에는 이 맥의 경로가 아니라 상대 맥의 주소가 들어간다 (화면이 macs.image와 saveFile에 넘긴다) */
export function cleanEvent(v: unknown): ChatEvent | null {
  const o = obj(v)
  if (!o) return null
  const at = num(o.at)
  const when = at === undefined ? {} : { at }
  switch (o.type) {
    case 'user': {
      const attachments = some(o.attachments, 40, cleanAttachment)
      const source = oneOf(o.source, ['auto-delivery', 'voice-handoff', 'mac-work', 'ai-typed'] as const)
      return { type: 'user', text: cleanText(o.text, MAX_MESSAGE), prepended: o.prepended === true, ...when, ...(attachments.length ? { attachments } : {}), ...(source ? { source } : {}), ...(isId(o.sendId) ? { sendId: o.sendId } : {}), ...(o.steered === true ? { steered: true as const } : {}), ...(o.command === true ? { command: true as const } : {}) }
    }
    case 'text-delta':
    case 'text':
      return typeof o.msgId === 'string' && typeof o.key === 'string' ? { type: o.type, msgId: o.msgId.slice(0, 200), key: o.key.slice(0, 200), text: cleanText(o.text, MAX_MESSAGE), ...(o.type === 'text' ? when : {}) } : null
    case 'tool':
      return typeof o.toolId === 'string'
        ? { type: 'tool', toolId: o.toolId.slice(0, 200), name: cleanName(o.name, 200), input: cleanText(o.input, MAX_TOOL), status: oneOf(o.status, ['running', 'done', 'failed'] as const) ?? 'done', ...(typeof o.output === 'string' ? { output: cleanText(o.output, MAX_TOOL) } : {}) }
        : null
    case 'image':
      return { type: 'image', id: cleanName(o.id, 300), name: cleanName(o.name, 200), path: cleanPath(o.url) }
    case 'error':
      return { type: 'error', message: cleanText(o.message, 20_000) }
    case 'turn-done':
      return { type: 'turn-done', ...(o.cut === true ? { cut: true as const } : {}) }
    case 'notice': {
      const mark = oneOf(o.mark, ['clear', 'compact'] as const)
      return { type: 'notice', text: cleanText(o.text, 20_000), ...(mark ? { mark } : {}), ...when }
    }
    default:
      return null // 새 판이 더한 이벤트
  }
}

export const cleanEvents = (v: unknown): ChatEvent[] => some(v, 20_000, cleanEvent)

export const cleanQueue = (v: unknown): MacQueueItem[] =>
  some(v, 100, (x) => {
    const o = obj(x)
    return o && isId(o.id) ? { id: o.id, text: cleanText(o.text, 20_000), ...(o.state === 'sending' ? { sending: true as const } : {}) } : null
  })

function cleanApproval(v: unknown): UserApprovalInfo | undefined {
  const o = obj(v)
  if (!o) return undefined
  const amt = obj(o.amount)
  const value = num(amt?.value)
  return {
    kind: oneOf(o.kind, ['payment', 'send', 'delete', 'publish', 'other'] as const) ?? 'other',
    title: showHidden(o.title, 500),
    items: some(o.items, 50, (x) => {
      const i = obj(x)
      return i ? { label: showHidden(i.label, 200), value: showHidden(i.value, 2000) } : null
    }),
    ...(value !== undefined ? { amount: { value, currency: /^[A-Za-z]{3}$/.test(String(amt!.currency)) ? String(amt!.currency) : '' } } : {}),
    ...(typeof o.detail === 'string' ? { detail: showHidden(o.detail, 5000) } : {})
  }
}

const MAX_SUMMARY = 20_000
export function cleanPerm(v: unknown): MacPerm | null {
  const o = obj(v)
  if (!o || !isId(o.id) || !isId(o.chatId)) return null
  const raw = typeof o.summary === 'string' ? o.summary : ''
  const approval = cleanApproval(o.approval)
  const expiresAt = num(o.expiresAt)
  const p = {
    id: o.id,
    chatId: o.chatId,
    chatTitle: cleanName(o.chatTitle, 200),
    tool: cleanName(o.tool, 200),
    summary: showHidden(raw, MAX_SUMMARY),
    ...(typeof o.headline === 'string' ? { headline: cleanName(o.headline, 500) } : {}),
    ...(typeof o.agentNote === 'string' ? { agentNote: cleanName(o.agentNote, 1000) } : {}),
    ...(approval ? { approval } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {})
  }
  // 다 보여 주지 못하는 명령은 위험한 것으로 본다
  return { ...p, risky: o.risk === true || needsProof({ ...p, summary: raw }) || raw.length > MAX_SUMMARY, ...(o.risk === true ? { held: true as const } : {}) }
}
export const cleanPerms = (v: unknown): MacPerm[] => some(v, 100, cleanPerm)

export const cleanProjects = (v: unknown): PhoneProject[] =>
  some(obj(v)?.projects, 300, (x) => {
    const o = obj(x)
    return o && isId(o.id) ? { id: o.id, name: cleanName(o.name), pinned: o.pinned === true, missing: o.missing === true, lastUsedAt: num(o.lastUsedAt) ?? 0 } : null
  })

export function cleanPast(kind: MacPast['kind'], v: unknown): MacPast[] {
  return some(v, 500, (x) => {
    const o = obj(x)
    const agent = agentOf(o?.agent)
    // 열려 있는 대화는 위의 목록에 있다
    if (!o || !agent || !isId(o.id) || o.openChatId || o.restorable === false) return null
    return { kind, id: o.id, title: cleanName(o.title, 200), agent, updatedAt: num(o.updatedAt) ?? 0, ...(isId(o.projectId) ? { projectId: o.projectId } : {}) }
  })
}

export function cleanSlash(v: unknown): SlashList | null {
  const o = obj(v)
  const commands = parseCommands(o?.items)
  return o && commands ? { cli: o.cli === true, known: o.known === true, commands: commands.map((c) => ({ ...c, description: cleanName(c.description, 200), ...(c.hint ? { hint: cleanName(c.hint, 200) } : {}) })) } : null
}

export function cleanGrants(v: unknown): MacGrants | undefined {
  const o = obj(v)
  return o ? { files: o.files === true, terminal: o.terminal === true, ...(typeof o.work === 'boolean' ? { work: o.work } : {}), ...(typeof o.approve === 'boolean' ? { approve: o.approve } : {}) } : undefined
}

export function cleanWork(v: unknown): WorkState | null {
  const o = obj(v)
  const status = oneOf(o?.status, ['done', 'error', 'interrupted'] as const)
  if (!o || !status || !isId(o.id) || !isId(o.thread) || !Number.isInteger(o.turn)) return null
  return { id: o.id, thread: o.thread, keys: some(o.keys, 50, (k) => (isId(k) ? k : null)), running: o.running === true, turn: o.turn as number, status, report: cleanText(o.report, MAX_WORK_REPORT), endedAt: num(o.endedAt) ?? 0 }
}
export const cleanWorks = (v: unknown): WorkState[] => some(v, 200, cleanWork)

/** 숨은 문자가 든 이름은 다른 이름처럼 보일 수 있어 뺀다 */
export function cleanDir(v: unknown): MacDir {
  const o = obj(v)
  const entries = some(o?.entries, 2000, (x) => {
    const e = obj(x)
    const name = e && typeof e.name === 'string' ? e.name : ''
    if (!name || name.length > 255 || name === '.' || name === '..' || name.includes('/') || /[\n\r\t]/.test(name) || cleanText(name, 255) !== name || (e!.kind !== 'dir' && e!.kind !== 'file')) return null
    return { name, kind: e!.kind as 'dir' | 'file', size: Math.max(0, num(e!.size) ?? 0), mtime: num(e!.mtime) ?? 0 }
  })
  return { entries, hidden: Math.max(0, num(o?.hidden) ?? 0), more: Math.max(0, num(o?.more) ?? 0) }
}

export const cleanTerms = (v: unknown): MacTermInfo[] =>
  some(v, 100, (x) => {
    const o = obj(x)
    return o && isId(o.id) ? { id: o.id, agent: agentOf(o.agent) ?? 'shell', folder: cleanName(o.folder, 200), ...(isId(o.projectId) ? { projectId: o.projectId } : {}) } : null
  })

export function cleanInfo(v: unknown): ServerInfo | null {
  const o = obj(v)
  if (!o || num(o.proto) === undefined) return null
  return { app: cleanName(o.app, 40), version: cleanName(o.version, 40), name: cleanName(o.name), proto: num(o.proto)!, min: num(o.min) ?? 1, features: list(o.features, 100).filter((f): f is string => typeof f === 'string' && /^[a-z-]{1,40}$/.test(f)), ...(o.grants === undefined ? {} : { grants: cleanGrants(o.grants) }) }
}

export function cleanOptions(projects: unknown, profiles: unknown, agents: unknown): MacNewOptions {
  const out = {} as PhoneProfiles
  for (const [k, v] of Object.entries(obj(profiles) ?? {})) {
    const agent = agentOf(k)
    const o = obj(v)
    if (!agent || !o) continue
    const items = some(o.items, 50, (x) => {
      const i = obj(x)
      return i && typeof i.id === 'string' && profileOf(i.id) === i.id ? { id: i.id, name: cleanName(i.name) || i.id } : null
    })
    out[agent] = { active: profileOf(o.active), items }
  }
  return {
    projects: cleanProjects(projects),
    profiles: out,
    agents: some(agents, 50, (x) => {
      const o = obj(x)
      const agent = agentOf(o?.agent)
      return o && agent ? { agent, label: cleanName(o.label), ready: o.installed !== false && o.login !== 'login-required' && o.login !== 'payment-required' } : null
    })
  }
}
