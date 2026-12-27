import { resolve } from 'node:path'
import { stringify } from './base'

/**
 * ACP 도구 호출을 보호 파일 검사(permission-policy.ts)와 승인 카드가 아는 Claude 도구 이름으로 옮긴다.
 * 원칙: 명령이 들어 있으면 이름과 상관없이 셸, 뜻을 모르면 그 도구 이름 그대로 둔다.
 */
export interface AcpTool {
  /** 도구 이름 (에이전트마다 다르다) */
  name?: string
  title?: string
  /** 규격의 분류: read edit delete move search execute think fetch switch_mode other */
  kind?: string
  rawInput?: unknown
  content?: unknown
  locations?: unknown
}

export interface GuardCall {
  tool: string
  input: Record<string, unknown>
}

const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const list = (v: unknown): any[] => (Array.isArray(v) ? v : [])

/** 파일도 명령도 바깥 연결도 건드리지 않는, 에이전트 자기 상태만 다루는 도구 */
const INERT = new Set(['todo_write', 'write_todos', 'get_goal', 'report_progress', 'snooze_reminder', 'nothing_to_do', 'enter_plan_mode', 'exit_plan_mode', 'scheduler_list', 'cron_list', 'work_list', 'search_tool', 'get_command_or_subagent_output', 'kill_command_or_subagent'])
const EDIT = new Set(['search_replace', 'write', 'write_file', 'edit', 'edit_file', 'multi_edit', 'apply_patch', 'delete_file'])
const READ = new Set(['read_file', 'read'])
const LIST = new Set(['list_dir', 'ls', 'glob'])
const SEARCH = new Set(['grep', 'search'])

const PATH_KEYS = ['file_path', 'target_file', 'path', 'filePath', 'notebook_path', 'target_directory', 'directory', 'old_path', 'new_path', 'source', 'destination']

/** 이 호출이 건드리는 경로 모두 (입력, 위치, diff) */
function pathsOf(t: AcpTool, cwd: string): string[] {
  const i = obj(t.rawInput)
  const out = [...PATH_KEYS.map((k) => str(i[k])), ...list(i.paths).map(str), ...list(t.locations).map((l) => str(obj(l).path)), ...list(t.content).filter((c) => obj(c).type === 'diff').map((c) => str(c.path))]
  return [...new Map(out.filter(Boolean).map((p) => [resolve(cwd, p), p])).values()]
}

const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

export function toGuardCalls(agent: string, t: AcpTool, cwd: string): GuardCall[] {
  const i = obj(t.rawInput)
  const name = str(t.name)
  const kind = str(t.kind)
  // MCP: 서버 이름 앞에 에이전트를 붙여 IDE 브리지(MCP_PREFIX)나 조회 도구 목록과 같은 이름이 될 수 없게 한다
  if (typeof i.tool_name === 'string' && 'tool_input' in i) {
    const [server, ...rest] = i.tool_name.split('__')
    return [{ tool: `mcp__${agent}-${rest.length ? server : 'mcp'}__${rest.length ? rest.join('__') : server}`.replace(/[^\w-]/g, '_'), input: obj(i.tool_input) }]
  }
  const command = Array.isArray(i.command) ? i.command.map((x: unknown) => quote(String(x))).join(' ') : str(i.command) || str(i.cmd)
  if (command) {
    const dir = str(i.workdir) || str(i.cwd) || str(i.working_directory)
    const moved = dir && resolve(cwd, dir) !== resolve(cwd)
    return [{ tool: 'Bash', input: { command: moved ? `cd ${quote(dir)} && ${command}` : command, ...(str(i.description) ? { description: i.description } : {}) } }]
  }
  if (INERT.has(name)) return [{ tool: 'TodoWrite', input: {} }]
  const paths = pathsOf(t, cwd)
  const unknown: GuardCall[] = [{ tool: `${agent}:${name || kind || 'tool'}`, input: Object.keys(i).length ? i : { path: str(t.title) } }]
  const each = (tool: string): GuardCall[] => (paths.length ? paths.map((p) => ({ tool, input: { file_path: p } })) : unknown)
  if (EDIT.has(name) || kind === 'edit' || kind === 'delete' || kind === 'move') return each('Edit')
  if (kind === 'execute') return unknown
  const url = str(i.url)
  if (url) return [{ tool: 'WebFetch', input: { url, ...(str(i.prompt) ? { prompt: i.prompt } : {}) } }]
  if (name === 'web_search') return [{ tool: 'WebSearch', input: { query: str(i.query) } }]
  if (READ.has(name) || (kind === 'read' && !LIST.has(name))) return each('Read')
  if (LIST.has(name)) return (paths.length ? paths : [cwd]).map((path) => ({ tool: 'LS', input: { path } }))
  if (SEARCH.has(name)) return (paths.length ? paths : [cwd]).map((path) => ({ tool: 'Grep', input: { path, pattern: str(i.pattern) } }))
  return unknown
}

/** 대화에 보일 도구 이름과 입력 */
export function toolView(t: AcpTool, calls: GuardCall[]): { name: string; input: string } {
  const c = calls[0]
  if (c?.tool === 'Bash') return { name: 'Bash', input: stringify(c.input.command) }
  if (c && /^(Edit|Read)$/.test(c.tool)) return { name: c.tool, input: calls.map((x) => x.input.file_path).join('\n') }
  const raw = obj(t.rawInput)
  return { name: c?.tool.startsWith('mcp__') ? c.tool : str(t.name) || str(t.title) || str(t.kind) || 'tool', input: Object.keys(raw).length ? stringify(raw) : str(t.title) }
}

/** 도구 결과 content를 글로 */
export function toolOutput(content: unknown, rawOutput: unknown): string {
  const text = list(content)
    .map((c) => (obj(c).type === 'content' ? (c.content?.type === 'text' ? str(c.content.text) : `[${str(c.content?.type)}]`) : obj(c).type === 'diff' ? `${str(c.path)}\n+${str(c.newText).split('\n').slice(0, 40).join('\n+')}` : ''))
    .filter(Boolean)
    .join('\n')
  return (text || (typeof rawOutput === 'string' ? rawOutput : '')).slice(0, 20_000)
}
