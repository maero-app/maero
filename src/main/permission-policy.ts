import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { guardRoots, isGuardFile, realPath } from './guard-files'
import { BUNDLE_ID } from '@shared/identity'

/** 읽기 전용 도구 (CLI에 --allowedTools로 넘긴다) */
export const READONLY_TOOLS = ['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'TodoWrite', 'WebSearch', 'WebFetch', 'ToolSearch', 'BashOutput']
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/** 비밀값이 들어 있을 수 있는 경로 (파일 노출·휴지통 검사용) */
export const SECRET_PATH = /(^|\/)(\.env[^/]*|\.ssh|\.aws|\.claude|\.codex|id_rsa[^/]*|credentials[^/]*|secret-use\.jsonl[^/]*|browser-(history|bookmarks)\.json[^/]*)(\/|$)/i

export function summaryOf(tool: string, input: any): string {
  const v = input?.command ?? input?.file_path ?? input?.path ?? input?.url ?? input?.notebook_path ?? input?.pattern ?? input?.query
  const s = typeof v === 'string' ? v : JSON.stringify(input ?? {})
  return s.length > 300 ? s.slice(0, 300) + '…' : s
}

/** 앱 자신의 비밀(원격 토큰, 서명 키, 사용자가 등록한 비밀값)을 키체인에서 꺼내는 명령. 이것이 새면 에이전트가 스스로 승인할 수 있다 */
const OWN_SECRET = new RegExp(`(^|[;&|(\\n\`])\\s*(sudo\\s+)?(/usr/bin/)?security\\s[^\\n;|&]*(${BUNDLE_ID.replaceAll('.', '\\.')}|Safe Storage|dump-keychain)`, 'i')

/**
 * 묻지 않고 거부하는 것: 승인·서명·잠금·원격 접속 파일과 앱 자신의 키. 이유를 돌려주고, 걸릴 것이 없으면 null.
 * 셸이 이 파일을 여는 것은 커널 샌드박스가 막는다 (shell-guard.ts). 그 밖의 일은 막지도 묻지도 않는다.
 */
export function guardCall(tool: string, input: any, cwd: string): string | null {
  const no = (what: string) => `${what}은 에이전트가 읽거나 고칠 수 없습니다. 다른 방법으로 시도하지 말고, 필요하면 사용자에게 마에로 설정 화면에서 바꿔 달라고 하세요`
  if (!tool.startsWith('mcp__') && typeof input?.command === 'string') return OWN_SECRET.test(input.command) ? no('마에로의 비밀 키(키체인)') : null
  const write = WRITE_TOOLS.has(tool)
  if (!write && !/^(Read|NotebookRead|LS|Grep|Glob)$/.test(tool)) return null
  for (const p of [input?.file_path, input?.notebook_path, input?.path, tool === 'Glob' ? input?.pattern : undefined]) {
    if (typeof p !== 'string' || !p) continue
    const at = resolve(cwd, p.replace(/^~(?=\/|$)/, homedir()))
    if (isGuardFile(at, write) || (tool === 'Grep' && guardRoots().includes(realPath(at)))) return no('승인·원격 접속 설정 파일')
  }
  return null
}
