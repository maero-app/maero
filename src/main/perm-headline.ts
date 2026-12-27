import { MCP_SERVER } from '@shared/identity'

/** 카드 문구에 쓸 첫 명령의 이름과 인자. 앞의 cd·변수 대입은 건너뛴다 (정확한 파서가 아니다: 원문은 "자세히"에 그대로 있다) */
function mainCommand(cmd: string): { name: string; args: string[]; count: number } | null {
  const parts = cmd.split(/&&|\|\||[;|\n]/).map((s) => (s.match(/"[^"]*"|'[^']*'|[^\s"']+/g) ?? []).map((w) => w.replace(/^(["'])(.*)\1$/s, '$2'))).filter((w) => w.length)
  const skip = (w: string[]) => w.slice(Math.max(0, w.findIndex((x) => !/^\w+=/.test(x) && !/^(env|time|nohup|command|exec)$/.test(x))))
  const main = parts.find((w) => !/^(cd|echo|export|set|:|true)$/.test(w[0])) ?? parts[0]
  if (!main) return null
  const [name, ...args] = skip(main)
  return { name: base(name), args, count: parts.length }
}

/**
 * 승인 카드 맨 위의 쉬운 한 줄. 코드가 실제 도구와 인자로 만든다 (에이전트가 적은 설명은 쓰지 않는다).
 * 명령·경로 전체는 카드의 "자세히"에 그대로 남는다.
 */
const base = (p: string) => p.replace(/\/+$/, '').split('/').pop() || p
const cut = (s: string, n = 40) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
/** 받침에 맞춘 을/를. 한글로 끝나지 않으면 뒤에 '파일'(확장자가 있을 때)이나 '항목'을 붙인다 */
const eul = (s: string) => {
  const c = s.charCodeAt(s.length - 1) - 0xac00
  return s + (c < 0 || c > 11171 ? (/[^.]\.\w+$/.test(s) ? ' 파일을' : ' 항목을') : c % 28 ? '을' : '를')
}
const many = (files: string[]) => (files.length === 1 ? eul(cut(base(files[0]))) : `${cut(base(files[0]))} 등 ${files.length}개를`)

const GIT: Record<string, string> = { push: '코드를 원격 저장소에 올려요', commit: '바뀐 코드를 커밋해요', checkout: '브랜치를 바꾸거나 파일을 되돌려요', switch: '브랜치를 바꿔요', reset: '코드를 이전 상태로 되돌려요', clean: '추적하지 않는 파일을 지워요', restore: '고친 파일을 되돌려요', pull: '원격 코드를 받아 합쳐요', fetch: '원격 코드를 받아요', merge: '브랜치를 합쳐요', add: '커밋할 파일을 골라요', stash: '작업 중인 변경을 따로 보관하거나 버려요', branch: '브랜치를 만들거나 지워요', rebase: '커밋 순서를 다시 쌓아요', clone: '저장소를 내려받아요' }

function bash(cmd: string): string {
  const m = mainCommand(cmd)
  if (!m) return '명령을 실행해요'
  const pos = m.args.filter((a) => a && !a.startsWith('-'))
  const more = m.count > 1 ? ` (명령 ${m.count}개)` : ''
  const say = (): string => {
    switch (m.name) {
      case 'rm': case 'unlink': case 'rmdir': case 'trash':
        return pos.length ? `${many(pos)} 지워요` : '파일을 지워요'
      case 'git':
        return GIT[pos[0]] ?? '저장소를 다뤄요'
      case 'npm': case 'pnpm': case 'yarn': case 'bun': {
        const t = pos.filter((x) => x !== 'run')[0] ?? ''
        return /^(i|install|ci|add)$/.test(t) ? '패키지를 설치해요' : /^(test|t)$|test/.test(t) ? '시험을 돌려요' : /build/.test(t) ? '앱을 빌드해요' : t === 'publish' ? '패키지를 공개로 게시해요' : t ? `${cut(t, 24)} 작업을 실행해요` : '패키지 도구를 실행해요'
      }
      case 'curl': case 'wget': case 'http': case 'https': {
        const u = pos.find((x) => /^https?:\/\/|^[\w-]+\.[\w.-]+/.test(x)) ?? ''
        const host = u.replace(/^\w+:\/\//, '').split(/[/:?]/)[0]
        return host ? `${cut(host)} 주소로 연결해요` : '웹 주소로 연결해요'
      }
      case 'mkdir': return pos.length === 1 ? `${cut(base(pos[0]))} 폴더를 만들어요` : '폴더를 만들어요'
      case 'cp': return '파일을 복사해요'
      case 'mv': return '파일을 옮기거나 이름을 바꿔요'
      case 'sudo': return '관리자 권한으로 명령을 실행해요'
      case 'cat': case 'head': case 'tail': case 'less': return pos.length ? `${many(pos)} 읽어요` : '파일을 읽어요'
      case 'security': return '키체인을 열어요'
      case 'open': return '앱이나 파일을 열어요'
      case 'kill': case 'pkill': case 'killall': return '실행 중인 프로그램을 끝내요'
      case 'python': case 'python3': case 'node': case 'bash': case 'sh': case 'zsh':
        return pos.length && !m.args.some((a) => /^-[ce]$/.test(a)) ? `${cut(base(pos[0]))} 스크립트를 실행해요` : '짧은 코드를 실행해요'
      case 'mail': case 'sendmail': return '메일을 보내요'
      case 'make': return '빌드 작업을 실행해요'
      default: return `${cut(m.name.replace(/[\u0000-\u001f]/g, '') || '알 수 없는', 24)} 명령을 실행해요`
    }
  }
  return say() + more
}

const IDE: Record<string, string> = {
  browser_navigate: '웹 페이지를 열어요', browser_click: '웹 페이지에서 버튼을 눌러요', browser_type: '웹 페이지에 글을 넣어요', browser_select: '웹 페이지에서 항목을 골라요', browser_press_key: '웹 페이지에서 키를 눌러요', browser_batch: '웹 페이지에서 여러 동작을 해요', browser_back: '웹에서 이전 페이지로 가요', browser_tabs: '웹 탭을 정리해요',
  computer_click: '맥 앱에서 버튼을 눌러요', computer_type_text: '맥 앱에 글을 넣어요', computer_set_value: '맥 앱의 값을 바꿔요', computer_press_key: '맥 앱에서 키를 눌러요', computer_batch: '맥 앱에서 여러 동작을 해요', computer_open_settings: '시스템 설정을 열어요', computer_scroll: '맥 앱 화면을 넘겨요', computer_drag: '맥 앱에서 끌어 옮겨요',
  spawn_worker: '작업자를 새로 만들어요', send_to_worker: '작업자에게 일을 보내요', close_worker: '작업자를 닫아요'
}

export function headline(tool: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>
  const file = typeof i.file_path === 'string' ? i.file_path : typeof i.notebook_path === 'string' ? i.notebook_path : typeof i.path === 'string' ? i.path : ''
  if (tool === 'Bash') return bash(String(i.command ?? ''))
  if (tool === 'Write') return file ? `${eul(cut(base(file)))} 새로 써요` : '파일을 새로 써요'
  if (/^(Edit|MultiEdit|NotebookEdit)$/.test(tool)) return file ? `${eul(cut(base(file)))} 고쳐요` : '파일을 고쳐요'
  if (/^(Read|NotebookRead)$/.test(tool)) return file ? `${eul(cut(base(file)))} 읽어요` : '파일을 읽어요'
  if (/^(Grep|Glob|LS)$/.test(tool)) return '폴더 안에서 파일을 찾아요'
  if (tool === 'WebFetch') return '웹 페이지를 읽어요'
  const m = /^mcp__(.+?)__(\w[\w-]*)$/.exec(tool)
  if (m?.[1] === MCP_SERVER && IDE[m[2]]) return IDE[m[2]]
  if (m) return `${cut(m[1].replace(/^claude_ai_/, '').replaceAll('_', ' '), 24)}에서 ${cut(m[2].replaceAll('_', ' '), 32)} 기능을 써요`
  return `${cut(tool)} 도구를 써요`
}

/** 에이전트가 도구 호출에 적은 설명 (카드에 "에이전트 설명"으로 구분해 보인다. 판정에는 쓰지 않는다) */
export function agentNote(input: unknown): string | undefined {
  const d = (input as { description?: unknown } | null)?.description
  return typeof d === 'string' && d.trim() ? d.replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 200) : undefined
}
