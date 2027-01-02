// 입력창에서 "/"로 고르는 명령. 맥(SlashMenu.tsx)과 폰(slash-client.ts), 보내는 쪽(chat.ts, claude.ts)이 같은 규칙을 쓴다.
// 목록은 Claude CLI가 스스로 알려 준 것(initialize 응답의 commands)이고, 여기서는 가려낼 것과 앞에 보일 것만 정한다.

/** CLI가 알려 준 명령·스킬 하나 */
export interface SlashCommand {
  name: string
  description: string
  /** 뒤에 붙일 수 있는 말의 모양 (예: "[issue description]") */
  hint?: string
  aliases?: string[]
}

/** 한 대화에서 쓸 수 있는 명령 */
export interface SlashList {
  /** 이 AI의 CLI가 "/명령"을 알아듣는다 (Claude만). 아니면 마에로 화면을 여는 명령만 보인다 */
  cli: boolean
  /** CLI가 알려 준 목록이 있다. 없으면 이 폴더에서 아직 한 번도 말하지 않은 것이다 */
  known: boolean
  commands: SlashCommand[]
}

/** 마에로가 이미 가진 화면을 여는 명령. CLI로 보내지 않으므로 어느 AI에서나 된다 */
export type SlashScreen = 'model' | 'usage' | 'status'

/** 앞에 보이는 명령과 그 설명의 열쇠 (i18n/ui). cli: Claude에게 보낸다 */
export const COMMON = [
  { name: 'compact', text: 'slashCompact', cli: true },
  { name: 'clear', text: 'slashClear', cli: true },
  { name: 'usage', text: 'slashUsage', cli: false },
  { name: 'status', text: 'slashStatus', cli: false },
  { name: 'context', text: 'slashContext', cli: true },
  { name: 'model', text: 'slashModel', cli: false }
] as const

export const ALIAS: Record<string, string> = { reset: 'clear', new: 'clear', cost: 'usage', stats: 'usage' }

/** CLI가 답하는 일 없이 스스로 처리하고 끝내는 명령. 화면에 나온 글은 대화의 답이 아니다 */
export const LOCAL = new Set(['compact', 'clear', 'context', 'usage', 'recap', 'list-agents', 'reload-skills'])

/**
 * 목록에서 빼는 명령 (Claude CLI 2.1.354에서 하나씩 돌려 보고 정했다).
 * 이름이 __로 시작하는 것(내부용)은 hidden()이 따로 뺀다.
 */
export const HIDDEN: Record<string, string> = {
  doctor: '터미널 전용', color: '터미널 전용', focus: '터미널 전용', 'reload-plugins': '터미널 전용', help: '터미널 전용',
  fast: 'SDK에서 쓸 수 없음', agents: 'CLI에서 없어진 명령',
  'workflow-launch-exec': '서버 전용', heapdump: '개발자용',
  // 뒤에 붙는 승인 규칙 한 줄을 인자로 읽는다: /goal은 그 줄을 목표로 삼아 여러 턴을 돈다
  mcp: '승인 규칙을 인자로 읽음', goal: '승인 규칙을 인자로 읽음', autocompact: '승인 규칙을 인자로 읽음',
  config: 'CLI 설정을 바꿈', 'output-style': 'CLI 설정을 바꿈', import: 'CLI 설정을 바꿈', 'auto-mode-setup': 'CLI 설정을 바꿈',
  'usage-credits': '브라우저를 엶', 'extra-usage': '브라우저를 엶', ultrareview: '유료 클라우드 작업',
  effort: '모델 메뉴에 있음', rename: '마에로의 대화 이름은 바뀌지 않음', advisor: '곧 없어질 명령'
}
const hidden = (name: string): boolean => name.startsWith('__') || Object.hasOwn(HIDDEN, name)

const NAME = /^[A-Za-z_][\w:.-]{0,99}$/
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '')

/** CLI나 저장 파일에서 온 목록을 알려진 칸만 남긴다. 목록이 아니면 null */
export function parseCommands(raw: unknown): SlashCommand[] | null {
  if (!Array.isArray(raw)) return null
  const out = new Map<string, SlashCommand>()
  for (const c of raw.slice(0, 500)) {
    const name = c?.name
    if (typeof name !== 'string' || !NAME.test(name) || hidden(name) || out.has(name)) continue
    const hint = clip(c.argumentHint ?? c.hint, 200)
    const aliases = (Array.isArray(c.aliases) ? c.aliases : []).filter((a: unknown): a is string => typeof a === 'string' && NAME.test(a)).slice(0, 10)
    out.set(name, { name, description: clip(c.description, 200), ...(hint ? { hint } : {}), ...(aliases.length ? { aliases } : {}) })
  }
  return [...out.values()]
}

/** 글이 "/이름"으로 시작하면 그 이름 (별칭은 본이름으로). 파일 경로(/Users/…)는 아니다 */
export function slashName(text: string): string | null {
  const name = /^\/([A-Za-z_][\w:.-]*)(?=\s|$)/.exec(text)?.[1]
  return name ? (ALIAS[name] ?? name) : null
}

/** CLI가 스스로 처리하고 끝내는 명령인가 */
export const isLocalCommand = (text: string): boolean => LOCAL.has(slashName(text) ?? '')

/** 이 글을 보내는 대신 열 마에로 화면. /model은 뒤에 이름을 적어도 고르는 메뉴를 연다 */
export function slashScreen(text: string): SlashScreen | null {
  const name = slashName(text)
  if (name === 'model') return text.includes('\n') ? null : name
  return (name === 'usage' || name === 'status') && /^\/\S+\s*$/.test(text) ? name : null
}

/** 이 줄의 이름(별칭)을 끝까지 적었다: Enter면 채우지 않고 바로 보낸다 */
export const isExact = (c: SlashItem, query: string): boolean => c.name === query || !!c.aliases?.includes(query)

/** 목록을 띄울 글이면 "/" 뒤의 글자, 아니면 null. 띄어쓰기·줄바꿈·두 번째 "/"(파일 경로)가 나오면 목록을 닫는다 */
export const slashQuery = (text: string): string | null => /^\/([^\s/]*)$/.exec(text)?.[1] ?? null

/** 목록의 한 줄 */
export interface SlashItem extends SlashCommand {
  /** 앞에 보이는 명령이면 설명의 열쇠 */
  text?: (typeof COMMON)[number]['text']
  /** 고르면 바로 한다. 아니면 입력창에 적어 두고 덧붙일 말을 기다린다 */
  now: boolean
}

/** 지금 글자로 거른 목록. 이름이 그 글자로 시작하는 것이 먼저다. label: 앞에 보이는 명령의 설명 ("/압축"으로도 찾게). 폰의 slash-client.ts가 같은 차례로 거른다 (tests/unit/phone-slash-ui.test.ts가 비교한다) */
export function slashItems(list: SlashList, query: string, label: (key: (typeof COMMON)[number]['text']) => string): SlashItem[] {
  const q = query.toLowerCase()
  const top = COMMON.filter((c) => !c.cli || list.cli).map((c): SlashItem => {
    const own = list.commands.find((x) => x.name === c.name)
    return { name: c.name, description: label(c.text), text: c.text, aliases: Object.keys(ALIAS).filter((a) => ALIAS[a] === c.name), ...(c.name === 'compact' && own?.hint ? { hint: own.hint } : {}), now: true }
  })
  const rest = list.cli ? list.commands.filter((c) => !COMMON.some((x) => x.name === c.name)).map((c): SlashItem => ({ ...c, now: LOCAL.has(c.name) })) : []
  const rank = (c: SlashItem): number => {
    const names = [c.name, ...(c.aliases ?? [])].map((n) => n.toLowerCase())
    if (q && names.includes(q)) return 0
    if (names[0].startsWith(q)) return 1
    if (names.some((n) => n.startsWith(q) || n.split(':').some((p) => p.startsWith(q)))) return 2
    if (names.some((n) => n.includes(q)) || (c.text && c.description.toLowerCase().includes(q))) return 3
    return 9
  }
  return [...top, ...rest].map((c) => ({ c, r: rank(c) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r).map((x) => x.c)
}
