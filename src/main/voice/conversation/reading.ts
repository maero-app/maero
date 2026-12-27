/**
 * 읽기용 변환 (순수 함수): TTS에 넘기기 직전에만 숫자·기호·영어 약자를 한국어 발음대로 풀어 쓴다.
 * 화면 글, 대화 기록, 모델 입력은 바꾸지 않는다. 부르는 곳은 TtsRouter(supertonic.ts) 한 곳이라 맥과 폰이 같은 글을 읽는다.
 *
 * - 숫자는 자릿수 읽기가 기본이다(4130 → 사천백삼십, 4103번 → 사천백삼 번). 버스 번호는 늘 자릿수로 읽는다.
 * - 하나씩 읽는 것: 전화번호, 앞이 0인 수, 하이픈으로 묶인 번호, 13자리 이상, 그리고 바로 앞(뒤)에 전화·인증번호·코드·끝자리 같은 말이 있는 수.
 * - before: 바로 앞에서 읽은 글(원문). 조각이 "인증번호는" / "4130입니다"로 나뉘어도 문맥을 본다.
 * - 한글이 없는 영어 문장은 그대로 둔다. 사전에 없는 영어 낱말도 그대로 둔다(짧은 대문자 약자만 글자 이름으로 읽는다).
 * - 사용자 발음 사전(loadPronunciations)이 가장 먼저다.
 */
import { readFileSync, statSync } from 'node:fs'

// ── 숫자 → 한글 ──

const D = ['영', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구']
const BIG = ['', '만', '억', '조', '경']
const N1 = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉']
const N10 = ['', '열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔']
/** 영어 이름 뒤 한 자리 수 (M3 → 엠쓰리) */
const EN = ['제로', '원', '투', '쓰리', '포', '파이브', '식스', '세븐', '에잇', '나인']

/** 하나씩: 0은 공 */
export function digits(s: string): string {
  return s.replace(/\D/g, '').replace(/\d/g, (c) => (c === '0' ? '공' : D[+c]))
}

/** 자릿수 읽기: "12000" → "만 이천" */
export function sino(raw: string): string {
  const s = raw.replace(/,/g, '').replace(/^0+(?=\d)/, '')
  if (s === '0') return '영'
  if (s.length > 20) return digits(s)
  const out: string[] = []
  for (let end = s.length, k = 0; end > 0; end -= 4, k++) {
    const g = s.slice(Math.max(0, end - 4), end).padStart(4, '0')
    let r = ''
    for (let i = 0; i < 4; i++) if (g[i] !== '0') r += (g[i] === '1' && i < 3 ? '' : D[+g[i]]) + ['천', '백', '십', ''][i]
    if (!r) continue
    // 맨 앞의 1만은 "만" (1억·1조는 "일억")
    out.unshift(k === 1 && r === '일' && end <= 4 ? '만' : r + BIG[k])
  }
  return out.join(' ')
}

/** 고유어 (세는 말 앞): 3 → 세, 20 → 스무, 25 → 스물다섯. 99까지 */
function native(n: number): string {
  if (n === 20) return '스무'
  return N10[Math.floor(n / 10)] + N1[n % 10]
}

/** 소수까지: 3.14 → 삼 점 일사. version이면 소수 두 자리도 수로 (3.12 → 삼 점 십이) */
function decimal(s: string, version = false): string {
  const [a, ...rest] = s.split('.')
  return [sino(a), ...rest.map((f) => (version || rest.length > 1 ? sino(f) : f.replace(/\d/g, (c) => D[+c])))].join(' 점 ')
}

// ── 단위 ──

/** 한 글자 단위 뒤에 올 수 있는 것: 끝, 한글이 아닌 글자, 조사·접미사 첫 글자. "3대학", "3개발"을 거른다 */
const J = '(?=$|[^가-힣]|[은는이가을를의에도만로으과와나랑씩쯤부까뿐밖마당보짜예입인였라든반째여간남더중내전후다네요죠야하])'
/** 고유어로 세는 말 */
const NATIVE_RE = new RegExp(
  `^\\s?(?:시간|마리|가지|사람|군데|켤레|송이|그루|그릇|조각|봉지|상자|박스|접시|자루|바퀴|방울|문장|단어|글자|세트|자리|갈래|차례|마디|숟가락|번째|(?:개(?![월년국소사조인발])|살|명|잔|병|권|장|대|달|배|곳|벌|채|척|쌍|통|판|끼|편|곡|팀|칸|건|줄|컵)${J})`
)
/** 한자어로 세고 띄어 읽는 말 (목록에 없으면 붙여 읽는다: 3단계 → 삼단계) */
const SINO_RE = new RegExp(`^(?:분|초|년|원|달러|유로|엔|층|호|동|번|시|회|위|등|도|주|점|세|쪽|평|개월|페이지|킬로|기가|메가|퍼센트|센티|미터|그램|리터)`)
const HOUR_RE = /^\s?시(?=$|[^가-힣]|[에은는이가을를의도로쯤경정반부까전후만인입예였라나와])/

const SYMBOL_UNITS: Record<string, string> = {
  '%p': '퍼센트포인트', '%': '퍼센트', 'km/h': '킬로미터', 'm/s': '미터', 'GB/s': '기가바이트', 'MB/s': '메가바이트', 'KB/s': '킬로바이트', 'km²': '제곱킬로미터', '㎢': '제곱킬로미터', 'm²': '제곱미터', '㎡': '제곱미터',
  km: '킬로미터', cm: '센티미터', mm: '밀리미터', m: '미터', kg: '킬로그램', mg: '밀리그램', g: '그램', mL: '밀리리터', ml: '밀리리터', L: '리터',
  TB: '테라바이트', GB: '기가바이트', MB: '메가바이트', KB: '킬로바이트', kB: '킬로바이트', Gbps: '기가비피에스', Mbps: '메가비피에스',
  GHz: '기가헤르츠', MHz: '메가헤르츠', kHz: '킬로헤르츠', Hz: '헤르츠', kWh: '킬로와트시', kW: '킬로와트', W: '와트', mAh: '밀리암페어시', V: '볼트',
  ms: '밀리초', s: '초', fps: '프레임', px: '픽셀', dB: '데시벨', kcal: '킬로칼로리', '°C': '도', '℃': '도', '°F': '도', '℉': '도', '°': '도', x: '배'
}
const SYMBOL_RE = new RegExp(`^\\s?(${Object.keys(SYMBOL_UNITS).sort((a, b) => b.length - a.length).map((u) => u.replace(/[/]/g, '\\/')).join('|')})(?![A-Za-z\\d])`)
const CURRENCY: Record<string, string> = { '₩': '원', $: '달러', '€': '유로', '¥': '엔', '£': '파운드' }
const SCALE_RE = /^\s?(천만|백만|십만|만|억|조|천|백(?=[만억원명개\s]|$))/

// ── 문맥 ──

/** 바로 앞에 오면 하나씩 읽는 말. 이름이 뚜렷한 것(KEY)은 버스 문맥보다 먼저다 */
const GLUE = '\\s*(?:번호|숫자|[네4]\\s?자리|여섯\\s?자리|6자리)*\\s*(?:은|는|이|가|을|를|도|로|으로)?\\s*[:：]?\\s*["\'(“‘]?(?:\\d{3,}(?:,\\s|\\s|과\\s|와\\s|하고\\s|이고\\s))*$'
const KEY_RE = new RegExp(`(?:전화|휴대폰|핸드폰|연락처|팩스|계좌|인증\\s?번호|인증\\s?코드|코드|비밀\\s?번호|비번|암호|핀\\s?번호|PIN|OTP|카드\\s?번호|끝\\s?(?:[네4]\\s?)?자리|[뒤앞]\\s?자리|[뒷앞]\\s?(?:번호|자리)|일련\\s?번호|운송장|송장|주문\\s?번호|우편\\s?번호|등록\\s?번호|접수\\s?번호|예약\\s?번호|회원\\s?번호|차량\\s?번호|내선)${GLUE}`, 'i')
const NUMBER_KEY_RE = new RegExp(`번호${GLUE}`)
const BUS_BEFORE_RE = /(?:버스|노선|광역|급행|정류장)[^.!?\n]{0,15}$/
const BUS_AFTER_RE = /^\s?(?:번\s?)?(?:버스|노선|정류장)|^\s?번\s?(?:타|탑승|환승)/
/** "N번"이 횟수인 문맥 */
const TIMES_AFTER = '(?:더|시도|반복|실패|성공|확인|호출|실행|정도|이상|이하|말|눌|왔|했|돌|테스트|방문|재시도|걸|연속|연달아|다시)'
const TIMES_AFTER_RE = new RegExp(`^\\s?번(?:만|씩|이나|이상|정도|\\s?${TIMES_AFTER})`)
const TIMES_BEFORE_RE = /(?:하루에?|매일|일주일에|한\s?달에|일\s?년에|총|모두|최대|최소|벌써|지금까지|딱|번갈아|연속)\s*$/

function oneByOne(ctx: string, rest: string, len: number): boolean {
  if (len < 3) return false
  if (/^\s?(?:으로|로)\s?(?:끝|시작)/.test(rest) || /^\s?(?:코드|인증번호)/.test(rest)) return true
  if (KEY_RE.test(ctx)) return true
  return NUMBER_KEY_RE.test(ctx) && !BUS_BEFORE_RE.test(ctx) && !BUS_AFTER_RE.test(rest)
}

/** 띄어쓰기로 조각을 자를 때 숫자와 떨어지면 안 되는 뒷말인가 (chunker.ts). 아직 짧아 모르면 true */
export function splitsNumber(left: string, right: string): boolean {
  if (/\d(?:으로|로)$/.test(left)) return right.length < 1 || /^(?:끝|시작)/.test(right)
  if (/\d번$/.test(left)) return right.length < 2 || new RegExp(`^${TIMES_AFTER}`).test(right)
  if (/(?:^|\D)(?:19|20)\d{2}\.(?:\s?\d{1,2}\.)?$/.test(left)) return !right || /^\d/.test(right)
  if (/(?:^|\s)[-~₩$€¥£]$|\d\s?~$/.test(left)) return true
  if (!/\d$/.test(left)) return false
  if (right.length < 2) return true
  return /^[\d~%℃°A-Za-z(-]/.test(right) || SCALE_RE.test(right) || NATIVE_RE.test(right) || SINO_RE.test(right) || /^(?:월|일|코드|인증번호|버스)/.test(right)
}

// ── 영어 ──

const LETTERS: Record<string, string> = {
  a: '에이', b: '비', c: '씨', d: '디', e: '이', f: '에프', g: '지', h: '에이치', i: '아이', j: '제이', k: '케이', l: '엘', m: '엠',
  n: '엔', o: '오', p: '피', q: '큐', r: '알', s: '에스', t: '티', u: '유', v: '브이', w: '더블유', x: '엑스', y: '와이', z: '지'
}
const spell = (w: string): string => w.toLowerCase().replace(/[a-z]/g, (c) => LETTERS[c])

/** 자주 나오는 영어 (소문자 키). 철자로 읽는 짧은 대문자 약자(AI·VPN·API…)는 여기 없어도 된다 */
const WORDS: Record<string, string> = {
  pc: '피시', ok: '오케이', json: '제이슨', yaml: '야믈', ram: '램', rom: '롬', lan: '랜', sim: '심', pin: '핀', nasa: '나사', readme: '리드미', todo: '투두', gif: '지아이에프', wifi: '와이파이', 'wi-fi': '와이파이',
  bluetooth: '블루투스', email: '이메일', 'e-mail': '이메일', npm: '엔피엠', url: '유알엘', app: '앱', web: '웹', beta: '베타', pro: '프로', max: '맥스', mini: '미니', air: '에어', plus: '플러스', ultra: '울트라', turbo: '터보', flash: '플래시',
  github: '깃허브', git: '깃', gitlab: '깃랩', google: '구글', gmail: '지메일', chrome: '크롬', safari: '사파리', apple: '애플', iphone: '아이폰', ipad: '아이패드', macbook: '맥북', mac: '맥', macos: '맥오에스', ios: '아이오에스', ipados: '아이패드오에스',
  airpods: '에어팟', siri: '시리', android: '안드로이드', windows: '윈도우', linux: '리눅스', microsoft: '마이크로소프트', galaxy: '갤럭시', samsung: '삼성', youtube: '유튜브', netflix: '넷플릭스', instagram: '인스타그램', slack: '슬랙', notion: '노션',
  figma: '피그마', zoom: '줌', excel: '엑셀', word: '워드', openai: '오픈에이아이', chatgpt: '챗지피티', anthropic: '앤트로픽', claude: '클로드', codex: '코덱스', gemini: '제미나이', opus: '오퍼스', sonnet: '소넷', haiku: '하이쿠', maero: '마에로',
  supertonic: '수퍼토닉', whisper: '위스퍼', python: '파이썬', javascript: '자바스크립트', typescript: '타입스크립트', swift: '스위프트', rust: '러스트', java: '자바', react: '리액트', node: '노드', electron: '일렉트론', docker: '도커',
  research: '리서치', code: '코드', server: '서버', cloud: '클라우드', cloudflare: '클라우드플레어', terminal: '터미널', com: '컴', net: '넷', org: '오알지', dev: '데브', md: '엠디', js: '제이에스', ts: '티에스', tsx: '티에스엑스', py: '파이',
  html: '에이치티엠엘', css: '씨에스에스', csv: '씨에스브이', pdf: '피디에프', png: '피엔지', jpg: '제이피지', txt: '티엑스티', kr: '케이알', co: '씨오', io: '아이오', ai: '에이아이', mp: '엠피', usb: '유에스비', gpt: '지피티'
}

/** 영어 낱말 하나. 모르면 null */
function word(w: string): string | null {
  const known = Object.hasOwn(WORDS, w.toLowerCase()) ? WORDS[w.toLowerCase()] : null
  if (known) return known
  return /^[A-Z]{1,5}$/.test(w) ? spell(w) : null
}
const wordOr = (w: string): string => word(w) ?? w

/** 이름 뒤 숫자: 한 자리는 영어로(M3 → 엠쓰리, GPT-5 → 지피티 파이브), 나머지는 자릿수로 */
function nameNumber(name: string, num: string, tail: string, spelled: boolean): string {
  const n = spelled ? digits(num) : /^\d$/.test(num) ? EN[+num] : decimal(num, true)
  return `${wordOr(name)}${name.length <= 2 && /^\d$/.test(num) ? '' : ' '}${n}${tail ? spell(tail) : ''}`
}

const FILE_EXT = 'tsx?|jsx?|mjs|cjs|json|md|py|swift|html?|css|csv|txt|pdf|png|jpe?g|gif|wav|mp3|mp4|m4a|ya?ml|toml|sh|log|zip|docx?|xlsx?|pptx?'
const FILE_RE = new RegExp(`([A-Za-z0-9가-힣-]+(?:\\.[A-Za-z0-9-]+)*)\\.(${FILE_EXT})(?![A-Za-z0-9])`, 'g')
const PATH_RE = new RegExp(`(?<![A-Za-z0-9가-힣:/.~])(?:(?:~|\\.{1,2})?(?:/[A-Za-z0-9가-힣._@-]+)+/?|(?:[A-Za-z0-9._@-]+/)+[A-Za-z0-9._@-]+\\.(?:${FILE_EXT})(?![A-Za-z0-9]))`, 'g')

/** 주소·경로·파일 이름: 주소는 도메인만, 경로는 마지막 이름만 읽는다 */
function addresses(s: string): string {
  const host = (h: string): string => h.replace(/^www\./i, '').replace(/\./g, ' 점 ')
  return s
    .replace(/https?:\/\/(?:[^\s/@]+@)?([A-Za-z0-9.-]+[A-Za-z0-9])(?::\d+)?(?:[/?#][A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]*[A-Za-z0-9/=])?/gi, (_, h: string) => host(h))
    .replace(/([A-Za-z0-9._+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g, (_, a: string, h: string) => `${a.replace(/\./g, ' 점 ')} 골뱅이 ${host(h)}`)
    .replace(PATH_RE, (p) => p.replace(/\/+$/, '').split('/').pop() || p)
    .replace(FILE_RE, (_, n: string, e: string) => `${n} 점 ${e.toLowerCase()}`)
    .replace(/(?<![A-Za-z0-9.])((?:[A-Za-z][A-Za-z0-9-]*\.)+(?:com|net|org|io|dev|ai|app|kr))(?![A-Za-z0-9])/g, (_, h: string) => host(h))
}

// ── 날짜·시각·번호 (모양으로 아는 것) ──

const valid = (n: string, lo: number, hi: number): boolean => +n >= lo && +n <= hi
const month = (m: string): string => (+m === 6 ? '유월' : +m === 10 ? '시월' : `${sino(m)}월`)
const hour = (h: string): string => `${+h >= 1 && +h <= 12 ? native(+h) : sino(h)} 시`

function shapes(s: string, before: string): string {
  const ctx = (off: number, all: string): string => before + all.slice(0, off)
  return s
    // 이어지는 때: "09:00~18:00", "3시~5시", "12월 24일~26일"
    .replace(/(\d:\d{2}|\d{1,2}[-./]\d{1,2}|\d[가-힣%]{1,3})\s?~\s?(?=\d)/g, '$1에서 ')
    .replace(/(?<![\d.-])((?:19|20)\d{2})(?:-|\/|\.\s?)(\d{1,2})(?:-|\/|\.\s?)(\d{1,2})(?![\d-])(?:T(?=\d{2}:))?/g, (m, y: string, mo: string, d: string) => (valid(mo, 1, 12) && valid(d, 1, 31) ? `${sino(y)}년 ${month(mo)} ${sino(d)}일${m.endsWith('T') ? ' ' : ''}` : m))
    .replace(/(?<![\d.-])((?:19|20)\d{2})-(0[1-9]|1[0-2])(?![\d-])/g, (_, y: string, mo: string) => `${sino(y)}년 ${month(mo)}`)
    .replace(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/g, (m, a: string, b: string, off: number, all: string) => {
      const date = /^\s?\([월화수목금토일]\)/.test(all.slice(off + m.length)) || /(?:날짜|일정|마감|오늘|내일|어제)[은는이가]?\s*[:：]?\s*$/.test(ctx(off, all))
      return date && valid(a, 1, 12) && valid(b, 1, 31) ? `${month(a)} ${sino(b)}일` : m
    })
    .replace(/(?<![\d/.])(\d+)\/(\d+)(?![\d/])/g, (_, a: string, b: string) => (a === '24' && b === '7' ? '이십사 칠' : `${sino(b)}분의 ${sino(a)}`))
    .replace(/(?<![\d:.])(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?![\d:])/g, (m, h: string, mi: string, sec: string | undefined, off: number, all: string) => {
      if (+h > 24 || /^\s?(?:비율|화면비|화면)/.test(all.slice(off + m.length)) || /(?:비율|화면비|스코어|점수)[은는이가]?\s*$/.test(ctx(off, all))) return m
      return hour(h) + (+mi || sec ? ` ${sino(mi)} 분` : '') + (sec ? ` ${sino(sec)} 초` : '')
    })
    .replace(/(?<![\d:])(\d+):(\d+)(?![\d:])/g, (_, a: string, b: string) => `${sino(a)} 대 ${sino(b)}`)
    // 전화번호
    .replace(/(?<![\d.,-])(?:\+(\d{1,3})[- ])?\(?(\d{2,3})\)?[- ](\d{3,4})[- ](\d{4})(?![\d-])/g, (m, cc: string | undefined, a: string, b: string, c: string) => (cc || a[0] === '0' ? `${cc ? `플러스 ${digits(cc)} ` : ''}${digits(a)} ${digits(b)} ${digits(c)}` : m))
    // 버스 "10-1번" → 십 다시 일 번
    .replace(/(?<![\d-])(\d{1,4})-(\d{1,2})(?=\s?번(?!호))/g, (_, a: string, b: string) => `${sino(a)} 다시 ${sino(b)} `)
    // 하이픈 범위: 뒤에 단위가 있고 앞이 작을 때만 ("3-5분", "2024-2025년")
    .replace(/(?<![\d.-])([1-9]\d*(?:\.\d+)?)-([1-9]\d*(?:\.\d+)?)(?![\d-])/g, (m, a: string, b: string, off: number, all: string) => {
      const rest = all.slice(off + m.length)
      const year = /^(?:19|20)\d{2}$/
      return +a < +b && ((year.test(a) && year.test(b)) || /^\s?[월일]/.test(rest) || SYMBOL_RE.test(rest) || NATIVE_RE.test(rest) || (SINO_RE.test(rest) && !/^\s?(?:호|동)/.test(rest))) ? `${a}~${b}` : m
    })
    .replace(/(?<![\dA-Za-z.-])\d+(?:-\d+)+(?![\d.])/g, (m) => m.split('-').map(digits).join(' '))
    .replace(/(?<!\d)\d{4}(?: \d{4}){2,3}(?!\d)/g, (m) => m.split(' ').map(digits).join(' '))
    // 앞이 0인 수 ("05분"처럼 때를 나타내면 아래에서 수로 읽는다)
    .replace(/(?<![\d.,A-Za-z-])0\d+(?![\d]*[.,]?\d)/g, (m, off: number, all: string) => (m.length === 2 && /^\s?(?:시|분|초|월|일|년)/.test(all.slice(off + m.length)) ? m : digits(m)))
}

/** 영어와 숫자가 섞인 이름. 뒤에 수 읽기가 남은 숫자를 처리한다 */
function names(s: string, before: string): string {
  return s
    .replace(/(?<![A-Za-z0-9])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}(?![A-Za-z0-9])/g, (m) => (m.length > 8 ? m.slice(0, 7) : m).replace(/./g, (c) => (/\d/.test(c) ? digits(c) : spell(c))))
    .replace(/(?<![A-Za-z0-9])B(\d)\s?(?=층)/g, (_, n: string) => `지하 ${sino(n)} `)
    .replace(/(?<![A-Za-z0-9-])D-(\d+)(?![\d.A-Za-z])/g, (_, n: string) => `디 마이너스 ${sino(n)}`)
    .replace(/(?<![A-Za-z0-9])[vV](?:er\.?\s?)?(?=\d)/g, '버전 ')
    .replace(/(?<![A-Za-z0-9])([A-Za-z]+)-?(\d+(?:\.\d+)*)([A-Za-z]?)(?![A-Za-z0-9])/g, (_, n: string, num: string, tail: string, off: number, all: string) => nameNumber(n, num, tail, KEY_RE.test(before + all.slice(0, off)) && num.length > 2) + (/^번/.test(all.slice(off + _.length)) ? ' ' : ''))
    .replace(/(?<![A-Za-z0-9.,])(\d)([A-Z]{1,3})(?![A-Za-z0-9])/g, (m, n: string, l: string) => (Object.hasOwn(SYMBOL_UNITS, l) ? m : EN[+n] + spell(l)))
}

const NUM = '\\d{1,3}(?:,\\d{3})+(?!\\d)(?:\\.\\d+)?|\\d+(?:\\.\\d+)*'
const NUM_RE = new RegExp(`(?:(?<![\\dA-Za-z가-힣)])(-)\\s?)?([₩$€¥£])?\\s?(${NUM})(?:\\s?~\\s?(-)?(${NUM}))?`, 'g')

/** 남은 수: 단위와 문맥을 보고 고유어·한자어·하나씩 중에서 고른다 */
function numbers(s: string, before: string): string {
  let out = ''
  let at = 0
  NUM_RE.lastIndex = 0
  for (let m = NUM_RE.exec(s); m; m = NUM_RE.exec(s)) {
    const [all, minus, cur, a, minus2, b] = m
    // 앞 공백은 통화 기호와 숫자 사이만 삼킨다
    const lead = !cur && !minus ? /^\s*/.exec(all)![0] : ''
    out += s.slice(at, m.index) + lead
    const ctx = before + s.slice(0, m.index) + lead
    const money = (x: string): string => decimal(x.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''))
    let end = m.index + all.length
    const rest = s.slice(end)
    const last = b ?? a
    const whole = !/[.]/.test(a + (b ?? ''))
    let read = (x: string): string => decimal(x)
    let sep = ''
    let each = '' // 범위에서 앞 수에도 붙일 단위
    const temp = /^\s?(?:도|℃|°C?)/.test(rest)
    const sym = SYMBOL_RE.exec(rest)
    const scale = SCALE_RE.exec(rest)
    const unit = NATIVE_RE.exec(rest)
    if (cur) {
      sep = ''
      out += (minus ? '마이너스 ' : '') + (b ? `${money(a)}에서 ` : '')
      if (scale) {
        out += `${money(last)}${scale[1]} ${CURRENCY[cur]}`
        end += scale[0].length
      } else out += `${money(last)} ${CURRENCY[cur]}`
      at = NUM_RE.lastIndex = end
      continue
    }
    const attach = (t: string): void => {
      out += t
      at = NUM_RE.lastIndex = end
    }
    const sign = (neg: string | undefined): string => (neg ? (temp ? '영하 ' : '마이너스 ') : '')
    if (sym) {
      end += sym[0].length
      const kmh = sym[1] === 'km/h' ? '시속 ' : sym[1] === 'm/s' ? '초속 ' : /B\/s$/.test(sym[1]) ? '초당 ' : ''
      const times = sym[1] === 'x' && whole && +last < 20 && +last > 0
      const n = times ? native(+last) : decimal(last)
      attach(`${kmh}${sign(minus)}${b ? `${decimal(a)}에서 ` : ''}${sign(minus2)}${n} ${SYMBOL_UNITS[sym[1]]}`)
      continue
    }
    if (scale && whole) {
      end += scale[0].length
      const one = last === '1' && !/^[억조]/.test(scale[1])
      const more = /^(?:원|명|개|달러|건|장|권|대|엔|유로)/.test(s.slice(end)) ? ' ' : ''
      attach(`${sign(minus)}${b ? `${sino(a)}에서 ` : ''}${one ? '' : sino(last)}${scale[1]}${more}`)
      continue
    }
    const bus = BUS_AFTER_RE.test(rest) || (/^\s?번/.test(rest) && BUS_BEFORE_RE.test(ctx))
    const ordinal = /^\s?번째/.test(rest)
    const times = !bus && /^\s?번(?!째|호)/.test(rest) && +last < 20 && (TIMES_AFTER_RE.test(rest) || TIMES_BEFORE_RE.test(ctx))
    const isHour = HOUR_RE.test(rest)
    const age = /^대/.test(rest) && +last % 10 === 0 && +last < 100
    const isNative = whole && !/제\s?$/.test(ctx) && !age && (unit || times || (isHour && +last <= 12 && +last > 0))
    if (isNative) {
      const lim = /^\s?(?:살|번째)/.test(rest) ? 99 : /^\s?(?:시간|배)/.test(rest) ? 19 : 49
      read = (x) => {
        const v = x.replace(/,/g, '')
        const n = +v
        if (ordinal && n === 1) return '첫'
        if (n === 0 || (isHour && n > 12)) return sino(v)
        if (n <= lim) return native(n)
        // 103개 → 백세 개
        const r = n % 100
        return n > 100 && r > 0 && r < 20 ? sino(String(n - r)) + native(r) : sino(v)
      }
      each = isHour ? ' 시' : ` ${times ? '번' : unit![0].trim()}`
      sep = /^\s/.test(rest) ? '' : ' '
    } else if (/^\s?월(?![가-힣])|^\s?월[은는이가을를의에도부까말초중]/.test(rest) && whole && valid(last, 1, 12)) {
      const mo = (x: string): string => month(x).slice(0, -1)
      read = mo
      each = b ? '월' : ''
    } else if (/^분의\s?\d/.test(rest)) {
      read = sino
    } else if (!SINO_RE.test(rest) && !/^\s?일/.test(rest) && !b && !minus && /^\d+$/.test(a) && !bus && (a.length >= 13 || oneByOne(ctx, rest, a.length))) {
      read = digits
    } else {
      const version = (a.match(/\./g)?.length ?? 0) > 1 || /(?:[A-Za-z]|버전)\s?$/.test(ctx)
      read = (x) => decimal(x, version)
      sep = (SINO_RE.test(rest) || (unit && !age && !/^\s/.test(rest) && !/제\s?$/.test(ctx))) && !(/^년/.test(rest) && /^\d{4}$/.test(last)) ? ' ' : ''
    }
    attach(`${sign(minus)}${b ? `${read(a)}${each}에서 ` : ''}${sign(minus2)}${read(last)}${sep}`)
  }
  return out + s.slice(at)
}

function words(s: string): string {
  return s
    .replace(/(?<![A-Za-z])C\+\+/g, '씨플플')
    .replace(/([A-Za-z])&(?=[A-Za-z])/g, '$1앤')
    .replace(/[A-Za-z]+(?:-[A-Za-z]+)*/g, (w) => word(w) ?? (w.includes('-') ? w.split('-').map(wordOr).join(' ') : w))
}

// ── 사용자 발음 사전 ──

export interface Pronunciations {
  apply(text: string): string
  size: number
  /** 형식이 틀려 건너뛴 줄 수 */
  ignored: number
}

/**
 * 한 줄에 하나 "쓴 글 = 읽을 글". #으로 시작하는 줄과 빈 줄은 넘어간다. 틀린 줄은 그 줄만 무시한다.
 * 영어·숫자로 시작하거나 끝나는 말은 낱말 전체가 맞을 때만(대소문자 무시), 한글 말은 앞에 한글이 붙지 않았을 때만 바꾼다(뒤에 조사는 붙어도 된다).
 */
export function parsePronunciations(src: string): Pronunciations {
  const map = new Map<string, string>()
  let ignored = 0
  for (const raw of src.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^([^=]{1,40})=([^=]{1,80})$/.exec(line)
    const key = m?.[1].trim()
    const val = m?.[2].trim()
    if (!key || !val || !/[가-힣A-Za-z0-9]/.test(key) || !/[가-힣A-Za-z0-9]/.test(val) || /[\u0000-\u001f\u007f\uFFFD]/.test(line) || map.size >= 500) ignored++
    else map.set(key.toLowerCase(), val)
  }
  if (!map.size) return { apply: (t) => t, size: 0, ignored }
  const alt = [...map.keys()]
    .sort((a, b) => b.length - a.length)
    .map((k) => `${/^[a-z0-9]/.test(k) ? '(?<![A-Za-z0-9])' : /^[가-힣]/.test(k) ? '(?<![가-힣])' : ''}${k.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')}${/[a-z0-9]$/.test(k) ? '(?![A-Za-z0-9])' : ''}`)
  const re = new RegExp(alt.join('|'), 'gi')
  return { apply: (t) => t.replace(re, (w) => map.get(w.toLowerCase()) ?? w), size: map.size, ignored }
}

/** 사전 파일을 읽는다. 없거나 너무 크거나(64KB) 읽을 수 없으면 빈 사전 */
export function loadPronunciations(path: string): Pronunciations {
  try {
    const st = statSync(path)
    if (st.isFile() && st.size <= 64 * 1024) return parsePronunciations(readFileSync(path, 'utf8'))
  } catch {
    // 없으면 빈 사전
  }
  return parsePronunciations('')
}

// ── 합치기 ──

export function toReading(text: string, o: { before?: string; dict?: Pronunciations } = {}): string {
  let s = o.dict ? o.dict.apply(text) : text
  // 조각은 길어야 수백 자다. 비정상으로 긴 글은 정규식이 오래 걸릴 수 있어 그대로 둔다
  if (s.length > 2000 || !/[0-9０-９A-Za-z]/.test(s)) return s
  const before = (o.before ?? '').slice(-60)
  // 영어 문장은 건드리지 않는다
  if (!/[가-힣]/.test(before + s) && (s.match(/(?<!\S)["'(]?[A-Za-z']*[a-z][A-Za-z']*["'),.!?:;]*(?!\S)/g)?.length ?? 0) >= 3) return s
  s = s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/(\d)\s?[～〜∼–]\s?(?=[-\d])/g, '$1~').replace(/−(?=\d)/g, '-')
  s = numbers(names(shapes(addresses(s), before), before), before)
  s = s.replace(/([영일이삼사오육칠팔구십백천만억])\s?[+]\s?(?=[영일이삼사오육칠팔구십백천만억])/g, '$1 더하기 ').replace(/([영일이삼사오육칠팔구십백천만억])\s?×\s?(?=[영일이삼사오육칠팔구십백천만억])/g, '$1 곱하기 ')
  return words(s).replace(/ {2,}/g, ' ')
}
