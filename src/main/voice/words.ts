/**
 * 받아쓰기 용어: 용어 파일 읽기와 표기 교정.
 *
 * - 용어 파일은 한 줄에 말 하나다. Whisper에는 그 말들을 힌트로 준다.
 * - KoASR-Nano와 TinyASR은 힌트를 받지 않으므로, 받아쓴 뒤 한글로 적힌 용어를 정해 둔 표기로 바꾼다("피알" → "PR").
 * - 사용자가 `PR = 피알, 피아르`처럼 적은 줄도 같은 방식으로 쓴다. `=`이 있어도 오른쪽에 한글이 없으면 예전처럼 줄 전체가 용어다.
 */

/** 표기 = 소리 나는 대로 적은 말. 일반 낱말이나 다른 뜻과 겹치는 것(깃, 노드, 슬랙, 크롬, 유아이)과 한글로 적어도 되는 말(커밋, 브랜치)은 넣지 않는다 */
const BUILT_IN = `
API = 에이피아이
AWS = 에이더블유에스
CLI = 씨엘아이, 시엘아이
CSS = 씨에스에스, 시에스에스
CSV = 씨에스브이, 시에스브이
DNS = 디엔에스
GPT = 지피티
GPU = 지피유
HTML = 에이치티엠엘
HTTP = 에이치티티피
IDE = 아이디이
JSON = 제이슨
LLM = 엘엘엠
MCP = 엠씨피, 엠시피
npm = 엔피엠
PDF = 피디에프
PR = 피알, 피아르
QA = 큐에이
README = 리드미
SDK = 에스디케이
SQL = 에스큐엘
SSH = 에스에스에이치
URL = 유알엘
USB = 유에스비
XML = 엑스엠엘
ChatGPT = 챗지피티, 챗 지피티
Claude = 클로드
Claude Code = 클로드 코드
Codex = 코덱스
Docker = 도커
Electron = 일렉트론
GitHub = 깃허브, 깃헙
GitLab = 깃랩
JavaScript = 자바스크립트, 자바 스크립트
Kubernetes = 쿠버네티스
Linux = 리눅스
Python = 파이썬
TypeScript = 타입스크립트, 타입 스크립트
VS Code = 브이에스 코드
Xcode = 엑스코드
`

export interface Words {
  terms: string[]
  /** [소리 나는 대로 적은 말, 표기] */
  aliases: [string, string][]
}

export function parseWords(file: string): Words {
  const words: Words = { terms: [], aliases: [] }
  for (const raw of file.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(.+?)\s+=\s+(.*[가-힣].*)$/.exec(line)
    words.terms.push(m ? m[1] : line)
    // 한 글자 별칭은 다른 말을 너무 많이 건드린다
    for (const a of m ? m[2].split(',') : []) if (a.replace(/\s/g, '').length > 1) words.aliases.push([a.trim(), m![1]])
  }
  return words
}

const builtIn = parseWords(BUILT_IN).aliases

/** 바꿀 말 뒤에 붙어 있어도 되는 조사. 이 밖의 글자가 이어지면 다른 낱말로 보고 그대로 둔다 */
const JOSA = '이에요|예요|이야|야|입니다|이다|이고|이나|이랑|이|가|은|는|을|를|의|에서는|에서도|에서|에는|에도|에게|에|으로|로는|로도|로|와|과|랑|나|도|만|까지|부터|보다|처럼|마다|하고|한테|용|요'
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 정해 둔 말과 똑같은 것만 바꾼다. 비슷한 말은 추측하지 않는다. 사용자가 적은 것이 먼저다 */
export function fixTerms(text: string, mine: [string, string][] = []): string {
  const table = new Map<string, string>()
  for (const [alias, term] of [...builtIn, ...mine]) table.set(alias.replace(/\s+/g, ' ').toLowerCase(), term)
  const keys = [...table.keys()].sort((a, b) => b.length - a.length)
  // 사이 띄어쓰기는 엔진마다 달라 있어도 없어도 같은 말로 본다
  const any = keys.map((k) => escape(k).replace(/ /g, '\\s*')).join('|')
  const squeezed = new Map([...table].map(([k, v]) => [k.replace(/\s/g, ''), v]))
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])(${any})(?=(?:${JOSA})?(?![\\p{L}\\p{N}]))`, 'giu'), (hit) => squeezed.get(hit.replace(/\s/g, '').toLowerCase()) ?? hit)
}
