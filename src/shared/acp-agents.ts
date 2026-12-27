// ACP(Agent Client Protocol)로 붙는 에이전트의 정본 목록. 다음 에이전트는 ACP_AGENTS에 한 항목을 더하면 된다
// (형식·설정·화면·지휘자 지시문이 모두 이 목록을 읽는다). 다른 계층을 import하지 않는 말단 모듈이다.

/**
 * 도구 실행 전에 마에로 승인 규칙을 거치게 하는 방법. 규격의 권한 요청(session/request_permission)은 어느 쪽이든 늘 거친다.
 * - hooks: 세션에 PreToolUse 훅을 걸어 보호 파일을 거부한다 (x.ai 확장). 묻기는 CLI가 한다
 * - mode: 세션을 "규칙에 없으면 묻기" 모드로 바꾼다. 읽기는 묻지 않으므로 커널 샌드박스(private-paths.ts)가 민감 폴더를 막는다
 */
export type AcpGate = { kind: 'hooks' } | { kind: 'mode'; modeId: string }

export interface AcpAgentDef {
  id: string
  /** 화면 이름 */
  name: string
  /** 내용이 가는 회사 */
  company: string
  /** 로고 대신 쓰는 글자 */
  mark: string
  /** 잘하는 일 한 줄: ko는 지휘자 지시문과 설정 화면, en은 영어 화면 */
  good: { ko: string; en: string }
  /** 실행 파일 후보 (~는 홈). MAERO_<ID>_BIN으로 바꿀 수 있다 */
  bin: readonly string[]
  args: readonly string[]
  /** 바깥 샌드박스 안에서만 더하는 인자 (샌드박스는 겹쳐 걸 수 없어 CLI 자신의 것을 끈다) */
  guardedArgs?: readonly string[]
  /** CLI에 더하는 환경변수. 유료 API 키 이름은 넣지 않는다 */
  env: Readonly<Record<string, string>>
  /** 자기 로그인·대화 폴더 (홈 기준). 이 CLI만 읽고 다른 에이전트는 막는다 */
  home: readonly string[]
  gate: AcpGate
  /** 터미널에서 로그인하는 명령 (안내에만 쓴다. 앱이 대신 실행하지 않는다) */
  login: string
  /** 이 CLI를 실제 계정으로 써 보았는가. false면 화면에 "시험 안 됨"으로 적는다 */
  tested: boolean
}

/** 쓰려면 사용자가 먼저 해야 하는 일. 앱은 알려 주기만 하고 설치·로그인·결제를 대신하지 않는다 */
export type AcpIssue = 'not-installed' | 'login-required' | 'payment-required'
/** 화면에 보일 상태 (설정·새로 만들기). 로그인·결제는 마지막으로 써 봤을 때의 결과라 써 보기 전에는 모른다 */
export interface AcpStatus {
  id: AcpAgentId
  issue?: AcpIssue
}

/** CLI의 오류 글에서 사용자가 해야 할 일을 알아낸다. 결제 안내가 로그인 안내보다 먼저다 (뮤즈는 결제 수단이 없으면 로그인도 풀린다) */
export function acpIssueOf(message: string, code?: number): AcpIssue | undefined {
  if (/requires? a (payment method|subscription)|payment (method )?required|no (active )?subscription|subscription (is )?required|\b402\b/i.test(message)) return 'payment-required'
  if (code === -32000 || /\b(log ?in|logged in|sign ?in|authentication|unauthenticated|unauthori[sz]ed)\b/i.test(message)) return 'login-required'
  return undefined
}

export const ACP_AGENTS = [
  {
    id: 'muse',
    name: 'Muse',
    company: 'Meta',
    mark: 'M',
    good: {
      ko: '메타 서비스(인스타그램, 스레드, 페이스북) 관련 일. 인스타그램·스레드 글을 실제로 읽을 수 있는지는 아직 확인하지 못했습니다.',
      en: 'Work about Meta services (Instagram, Threads, Facebook). Not yet confirmed whether it can actually read Instagram or Threads posts.'
    },
    bin: ['~/.local/bin/muse', '/opt/homebrew/bin/muse'],
    // 쓰기 도구는 승인을 묻지 않고 실행되므로 끈다: 파일은 셸로만 고치고 셸은 매번 묻는다
    args: ['acp', '--contributor-mode', 'off', '--disable-write'],
    guardedArgs: ['--disable-sandbox'],
    // 승인 심판(approval judge)은 사용자 대신 LLM이 명령을 승인하므로 반드시 끈다
    env: { MUSE_CONTRIBUTOR_MODE: '0', MUSE_DISABLE_APPROVAL_JUDGE: '1' },
    home: ['.config/muse', '.local/share/muse', '.local/state/muse', '.cache/muse'],
    gate: { kind: 'mode', modeId: 'promptUnmatched' },
    login: 'muse login',
    tested: false
  },
  {
    id: 'grok',
    name: 'Grok',
    company: 'xAI',
    mark: 'G',
    good: {
      ko: 'X(트위터)에서 도는 화제와 여론을 보는 관점, 웹 페이지 읽기. 단 계정에 따라 X 검색 도구가 없을 수 있고, 그때는 X 글을 직접 찾아 읽지 못합니다.',
      en: 'A view on topics and opinion around X (Twitter), and reading web pages. Some accounts have no X search tool. Without it, Grok can’t look up X posts directly.'
    },
    bin: ['/opt/homebrew/bin/grok', '~/.local/bin/grok', '~/.grok/bin/grok'],
    args: ['agent', '--no-leader', 'stdio'],
    env: {
      GROK_DISABLE_API_KEY_AUTH: '1',
      GROK_DISABLE_AUTOUPDATER: '1',
      GROK_TELEMETRY_ENABLED: '0',
      GROK_MEMORY: '0',
      GROK_AUTO_PERMISSION_MODE: '0',
      GROK_REMEMBER_TOOL_APPROVALS: '0',
      GROK_SANDBOX_AUTO_ALLOW_BASH: '0',
      GROK_ASK_LOCAL_READS: '0',
      // 다른 도구의 스킬·지시·MCP·훅·대화를 읽지 않는다 (~/.agents는 끄는 옵션이 없어 샌드박스가 막는다)
      ...Object.fromEntries(['CLAUDE', 'CURSOR', 'CODEX'].flatMap((t) => ['SKILLS', 'RULES', 'AGENTS', 'MCPS', 'HOOKS', 'SESSIONS'].map((k) => [`GROK_${t}_${k}_ENABLED`, '0'])))
    },
    home: ['.grok'],
    gate: { kind: 'hooks' },
    login: 'grok login',
    tested: true
  }
] as const satisfies readonly AcpAgentDef[]

export type AcpAgentId = (typeof ACP_AGENTS)[number]['id']
/** 사용자가 켠 것. 모두 기본 꺼짐 */
export type AcpAgentSettings = Record<AcpAgentId, boolean>

export const ACP_IDS: readonly AcpAgentId[] = ACP_AGENTS.map((a) => a.id)
export const isAcpAgent = (v: unknown): v is AcpAgentId => typeof v === 'string' && (ACP_IDS as readonly string[]).includes(v)
export const acpAgent = (id: AcpAgentId): AcpAgentDef => ACP_AGENTS.find((a) => a.id === id)!
/** 에이전트마다 값 하나씩 */
export const acpMap = <T>(f: (a: AcpAgentDef) => T): Record<AcpAgentId, T> => Object.fromEntries(ACP_AGENTS.map((a) => [a.id, f(a)])) as Record<AcpAgentId, T>
export const enabledAcp = (s: Partial<AcpAgentSettings> | undefined): AcpAgentId[] => ACP_IDS.filter((id) => s?.[id] === true)

/** 저장 값·IPC 입력: 아는 이름의 true만 켜짐이고 나머지는 모두 꺼짐. prev를 주면 빠진 이름은 그 값을 지킨다 */
export function normalizeAcpAgents(v: unknown, prev?: AcpAgentSettings): AcpAgentSettings {
  const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>
  return acpMap((a) => (typeof o[a.id] === 'boolean' ? o[a.id] === true : (prev?.[a.id as AcpAgentId] ?? false)))
}
