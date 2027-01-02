/**
 * 핸즈프리 모드(음성으로 맥 앱 조작)의 규칙 (순수 함수, 테스트 대상).
 *
 * - 단순 명령(앱·URL·폴더 열기, 볼륨, 스크롤, 뒤로·탭, 재생, "○○ 눌러")은 문장 전체가 아래 모양일 때만 모델 없이 바로 실행한다.
 *   "계산기 열어서 128 곱하기 46 계산해줘"처럼 뒤에 일이 더 붙으면 단순 명령이 아니다.
 *   화면을 쓰는 것(UiCommand)은 hands-free-quick.ts가 한다. 창 닫기·앱 종료와 되돌리기 어려운 이름(isRiskyName)은 즉시 명령이 아니다.
 * - 조작 금지 앱: 키체인·암호 앱·비밀번호 관리자·터미널·에이전트 앱·마에로 자신. 묻지 않고 거부한다.
 * - 꼭 승인받을 일은 실행 담당에게 가는 글의 승인 규칙 한 줄(shared/approval-mode.ts)이 정한다.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { APP_BLOCKED_SAY } from '@shared/voice'
import { BUNDLE_ID } from '@shared/identity'
import { blockedAppReason, isAuthDialogApp } from '../../computer-policy'

export type SimpleCommand =
  | { kind: 'open-app'; app: string; label: string }
  | { kind: 'open-url'; url: string; app: string | null; label: string }
  | { kind: 'open-folder'; path: string; label: string }
  | { kind: 'volume'; level: number | null; delta: number; mute: boolean | null }
  | { kind: 'blocked-app'; label: string }
  | UiCommand

/** 화면 제어 엔진으로 하는 즉시 명령. app은 말한 앱 이름, null이면 맨 앞 앱 */
export type UiCommand =
  | { kind: 'scroll'; dir: 'up' | 'down'; pages: number; to?: 'top' | 'bottom'; app: string | null }
  | { kind: 'nav'; go: 'back' | 'forward' | 'new-tab' | 'next-tab' | 'prev-tab'; app: string | null }
  | { kind: 'media'; play: boolean; app: string | null }
  | { kind: 'press'; name: string; app: string | null }
const UI_KINDS = new Set(['scroll', 'nav', 'media', 'press'])
export const isUiCommand = (c: SimpleCommand): c is UiCommand => UI_KINDS.has(c.kind)

/** 음성 이름 → 앱 이름 (open -a에 넘긴다) */
const APPS: [RegExp, string, string][] = [
  [/^(계산기|calculator)$/, 'Calculator', '계산기'],
  [/^(메모|메모장|notes)$/, 'Notes', '메모'],
  [/^(캘린더|달력|calendar)$/, 'Calendar', '캘린더'],
  [/^(미리\s*알림|reminders)$/, 'Reminders', '미리 알림'],
  [/^(사파리|safari)$/, 'Safari', '사파리'],
  [/^(크롬|구글\s*크롬|chrome|google\s*chrome)$/, 'Google Chrome', '크롬'],
  [/^(파인더|finder)$/, 'Finder', '파인더'],
  [/^(시스템\s*설정|시스템\s*환경\s*설정|설정|system\s*settings)$/, 'System Settings', '시스템 설정'],
  [/^(미리\s*보기|preview)$/, 'Preview', '미리보기'],
  [/^(음악|뮤직|music)$/, 'Music', '음악'],
  [/^(사진|photos)$/, 'Photos', '사진'],
  [/^(지도|maps)$/, 'Maps', '지도'],
  [/^(날씨|weather)$/, 'Weather', '날씨'],
  [/^(시계|clock)$/, 'Clock', '시계'],
  [/^(텍스트\s*편집기|textedit)$/, 'TextEdit', '텍스트 편집기'],
  [/^(활동\s*상태\s*보기|activity\s*monitor)$/, 'Activity Monitor', '활동 상태 보기'],
  [/^(메일|mail)$/, 'Mail', '메일'],
  [/^(메시지|messages)$/, 'Messages', '메시지'],
  [/^(카카오톡|카톡|kakaotalk)$/, 'KakaoTalk', '카카오톡'],
  [/^(슬랙|slack)$/, 'Slack', '슬랙'],
  [/^(노션|notion)$/, 'Notion', '노션'],
  [/^(vs\s*code|브이에스\s*코드|비주얼\s*스튜디오\s*코드|visual\s*studio\s*code)$/, 'Visual Studio Code', 'VS Code'],
  [/^(페이스타임|facetime)$/, 'FaceTime', '페이스타임'],
  [/^(앱\s*스토어|app\s*store)$/, 'App Store', '앱 스토어']
]

/** 음성으로 조작하지 않는 앱의 말로 부르는 이름 (단순 명령으로도 열지 않는다). 앱 이름과 번들 ID는 computer-policy의 목록도 함께 본다 */
const NEVER_APPS = /^(터미널|terminal|아이텀|iterm2?|워프|warp|고스티|ghostty|키체인(\s*접근)?|keychain(\s*access)?|암호|비밀번호|passwords?|1password|원패스워드|bitwarden|비트워든|마에로|마에|maero|electron|일렉트론|클로드|claude|코덱스|codex|chatgpt|챗\s*gpt)$/

const SITES: [RegExp, string, string][] = [
  [/^(네이버\s*(지도|맵)|naver\s*map)$/, 'https://map.naver.com', '네이버 지도'],
  [/^(네이버|naver)$/, 'https://www.naver.com', '네이버'],
  [/^(유튜브|youtube)$/, 'https://www.youtube.com', '유튜브'],
  [/^(구글|google)$/, 'https://www.google.com', '구글'],
  [/^(다음|daum)$/, 'https://www.daum.net', '다음'],
  [/^(깃허브|기트허브|github)$/, 'https://github.com', '깃허브'],
  [/^(지메일|gmail)$/, 'https://mail.google.com', '지메일']
]
const BROWSERS: [RegExp, string, string][] = [
  [/^(사파리|safari)$/, 'Safari', '사파리'],
  [/^(크롬|구글\s*크롬|chrome)$/, 'Google Chrome', '크롬']
]
const FOLDERS: [RegExp, string, string][] = [
  [/^(다운로드|downloads?)$/, 'Downloads', '다운로드'],
  [/^(문서|도큐먼트|documents?)$/, 'Documents', '문서'],
  [/^(데스크탑|데스크톱|바탕\s*화면|desktop)$/, 'Desktop', '바탕화면'],
  [/^(사진|pictures?)$/, 'Pictures', '사진'],
  [/^(음악|music)$/, 'Music', '음악'],
  [/^(동영상|영상|movies?)$/, 'Movies', '동영상'],
  [/^(홈|home)$/, '', '홈'],
  [/^(응용\s*프로그램|애플리케이션|applications?)$/, '/Applications', '응용 프로그램']
]

/** 시키는 말끝: 없음("열어"), "줘", "주세요", "줄래", "줄 수 있어", "봐" 등 */
const ASK = '(?:\\s*(?:줘|줘요|줘라|주세요|주십시오|주라|주실래요|주시겠어요|줄래|줄래요|줄\\s*수\\s*있어요?|줄\\s*수\\s*있나요?|줄\\s*수\\s*있을까요?|봐|봐요|봐\\s*줘|볼래|라|요))?'
const OPEN = `(?:(?:열어|켜|실행해|실행시켜|띄워)${ASK}|열기|켜기|띄우기|실행)`
const OBJ = '(?:을|를)?'
const VOL = '(?:소리|볼륨|음량|사운드)\\s*(?:을|를)?'
/** "네이버 지도 들어가 봐", "크롬으로 접속해 줘" */
const ENTER = `(?:에|으로|로)?\\s*(?:들어가|접속해)${ASK}`
const TAIL = `(?:${OBJ}\\s*${OPEN}|${ENTER})`
/** 말머리 군말. 앱 이름은 부를 때만 뗀다("마에로 열어 줘"는 앱 이름이다) */
const HEAD_RE = /^(?:(?:아|어|음|자|야|저기|저기요|그럼|그러면|이제|지금|일단|혹시|잠깐만?|마에로야|마에야|마에스트로야|마에로,|마에,)[\s,.]+|(?:마에로|마에|마에스트로)\s*,\s*)+/
/** 뜻을 바꾸지 않는 끼움말. 이름을 누르는 말에는 쓰지 않는다 */
const ADVERB_RE = /(^|\s)(?:좀|한번|한\s번|빨리|얼른|그냥|한(?=\s\d))(?=\s|$)/g
/** 부탁하는 물음("열어 줄래?")은 명령이다. 그 밖에 물음표로 끝난 말("계산기 열어?")은 아니다 */
const REQUEST_RE = /(?:줘|줘요|주세요|줄래|줄래요|주실래요|주시겠어요|수\s*있어요?|수\s*있나요?|수\s*있을까요?|볼래)$/

function find<T extends [RegExp, ...unknown[]]>(table: T[], name: string): T | undefined {
  const n = name.trim().toLowerCase()
  return table.find(([re]) => re.test(n))
}

function norm(s: string): string {
  return s.trim().replace(/[.!?,~…。]+$/g, '').replace(/['"‘’“”]/g, '').replace(/\s+/g, ' ').trim()
}

/** 문장 전체가 단순 명령 모양이면 그 명령. 아니면 null (앞단·실행 담당이 맡는다) */
export function parseSimpleCommand(asr: string): SimpleCommand | null {
  const said = norm(asr.replace(HEAD_RE, ''))
  if (/[?？]\s*$/.test(asr) && !REQUEST_RE.test(said)) return null
  const low = said.replace(ADVERB_RE, '$1').replace(/\s+/g, ' ').trim().toLowerCase()
  let m: RegExpExecArray | null

  // 볼륨: "볼륨 30으로 맞춰줘", "소리 50퍼센트로", "볼륨 올려줘", "음소거 해줘"
  if ((m = new RegExp(`^${VOL}\\s*(\\d{1,3})\\s*(?:%|퍼센트|프로)?\\s*(?:정도|쯤)?\\s*(?:으로|로)?\\s*(?:(?:맞춰|해|설정해|바꿔|조절해|줄여|낮춰|내려|키워|높여|올려)${ASK})?$`).exec(low)))
    return { kind: 'volume', level: Math.max(0, Math.min(100, Number(m[1]))), delta: 0, mute: null }
  if ((m = new RegExp(`^${VOL}\\s*(?:(?:조금|살짝|약간|더)\\s*)*(올려|키워|높여|내려|줄여|낮춰)${ASK}$`).exec(low)))
    return { kind: 'volume', level: null, delta: /올려|키워|높여/.test(m[1]) ? 10 : -10, mute: null }
  if (new RegExp(`^(?:(?:소리\\s*)?음소거\\s*(?:(?:해|켜)${ASK})?|${VOL}\\s*꺼${ASK})$`).test(low)) return { kind: 'volume', level: null, delta: 0, mute: true }
  if (new RegExp(`^(?:(?:소리\\s*)?음소거\\s*(?:(?:풀어|해제해|꺼)${ASK}|해제)|${VOL}\\s*켜${ASK})$`).test(low)) return { kind: 'volume', level: null, delta: 0, mute: false }

  const ui = parseUiCommand(said, low)
  if (ui) return ui

  // 폴더: "Finder에서 다운로드 폴더 열어줘", "다운로드 폴더 열어"
  if ((m = new RegExp(`^(?:(?:finder|파인더)\\s*(?:에서|로)\\s*)?(.+?)\\s*폴더\\s*${TAIL}$`).exec(low))) {
    const f = find(FOLDERS, m[1])
    if (f) return { kind: 'open-folder', path: f[1].startsWith('/') ? f[1] : join(homedir(), f[1]), label: f[2] }
    return null
  }

  // 웹: "사파리에서 네이버 열어줘", "유튜브 열어줘", "example.com 열어줘"
  if ((m = new RegExp(`^(?:(.+?)\\s*(?:에서|로)\\s+)?(.+?)\\s*(?:사이트|홈페이지)?\\s*${TAIL}$`).exec(low))) {
    const browser = m[1] ? find(BROWSERS, m[1]) : undefined
    if (m[1] && !browser) return null
    const site = find(SITES, m[2])
    const domain = /^(?:https?:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(\/\S*)?$/.exec(m[2].replace(/\s*(?:닷|점)\s*/g, '.').replace(/\s+/g, ''))
    if (site) return { kind: 'open-url', url: site[1], app: browser?.[1] ?? null, label: (browser ? `${browser[2]}에서 ` : '') + site[2] }
    if (domain && /\.[a-z]{2,}$/.test(domain[1])) return { kind: 'open-url', url: `https://${domain[1]}${domain[2] ?? ''}`, app: browser?.[1] ?? null, label: (browser ? `${browser[2]}에서 ` : '') + domain[1] }
    if (browser) return null
  }

  // 앱: "계산기 열어줘", "메모 앱 켜줘"
  if ((m = new RegExp(`^(.+?)\\s*(?:앱|어플|애플리케이션|프로그램)?\\s*${TAIL}$`).exec(low))) {
    const name = m[1].trim()
    if (isNeverApp(name)) return { kind: 'blocked-app', label: name }
    const a = find(APPS, name)
    if (a) return { kind: 'open-app', app: a[1], label: a[2] }
  }

  // 앱 전환: "크롬으로 전환해 줘", "메모 앱으로 가 줘", "사파리 앞으로 가져와 줘"
  if ((m = SWITCH_RE.exec(low))) {
    const name = m[1].trim()
    if (isNeverApp(name)) return { kind: 'blocked-app', label: name }
    const a = m[2] || !PLAIN_WORD.test(name) ? find(APPS, name) : undefined
    if (a) return { kind: 'open-app', app: a[1], label: a[2] }
  }
  return null
}

const SWITCH_RE = new RegExp(`^(.+?)\\s*(앱)?\\s*(?:창|화면)?\\s*(?:(?:으로|로)\\s*(?:(?:전환해|전환|넘어가|이동해|돌아가|가)${ASK}|가자)|${OBJ}\\s*앞으로\\s*(?:가져와|꺼내)${ASK})$`)
/** 앱 이름이지만 앱 안의 자리를 가리키기 쉬운 말: "앱"을 붙여 말할 때만 앱 전환으로 본다 */
const PLAIN_WORD = /^(?:설정|사진|음악|뮤직|지도|날씨|시계|메일|메시지|메모|메모장|달력)$/

const MORE = '(?:(?:조금|살짝|약간|많이|쭉|한참|계속|더|한\\s*페이지)\\s*)*'
const PAGE = '(?:(?:화면|페이지|스크롤)\\s*(?:을|를)?\\s*)'
const DOWN = '(?:아래|밑|아래쪽|밑쪽)(?:으로|로)'
const UP = '(?:위|위쪽)(?:으로|로)'
const scrollRe = (way: string, move: string, go: string) =>
  new RegExp(`^(?:${PAGE}${MORE}(?:${way}\\s*)?${MORE}(?:${move})${ASK}|${PAGE}?${MORE}${way}\\s*${MORE}(?:스크롤(?:\\s*해${ASK})?|(?:${move}|${go}|가)${ASK}))$`)
const SCROLL_DOWN_RE = scrollRe(DOWN, '내려|내리기|다운', '내려가')
const SCROLL_UP_RE = scrollRe(UP, '올려|올리기|업', '올라가')
const SCROLL_RE = new RegExp(`^${MORE}스크롤\\s*${MORE}(?:해${ASK})?$`)
const EDGE_RE = new RegExp(`^${PAGE}?(?:맨|제일|가장)\\s*(위|처음|아래|밑|끝|마지막)(?:쪽)?(?:으로|로|까지)\\s*(?:(?:가|올라가|내려가|올려|내려|이동해|스크롤\\s*해)${ASK})?$`)
const BACK_RE = new RegExp(`^(?:뒤로\\s*(?:(?:가|돌아가|이동해)${ASK}|가기)?|이전\\s*(?:페이지|화면)(?:으로|로)\\s*(?:돌아)?가${ASK})$`)
const FORWARD_RE = new RegExp(`^앞으로\\s*(?:(?:가|이동해)${ASK}|가기)$`)
const NEW_TAB_RE = new RegExp(`^(?:새|새로운)\\s*탭\\s*(?:하나\\s*)?(?:${OBJ}\\s*(?:(?:열어|띄워|만들어|켜|추가해)${ASK}|열기))?$`)
const MOVE_TAB = `탭\\s*(?:(?:으로|로)\\s*(?:(?:가|이동해|넘어가|넘겨|전환해|바꿔)${ASK})?|${OBJ}\\s*(?:열어|보여|눌러)${ASK})?$`
const NEXT_TAB_RE = new RegExp(`^(?:다음|오른쪽|옆)\\s*${MOVE_TAB}`)
const PREV_TAB_RE = new RegExp(`^(?:이전|왼쪽|앞)\\s*${MOVE_TAB}`)
const MEDIA = '(?:음악|노래|영상|동영상|비디오|유튜브)'
const PLAY_RE = new RegExp(`^(?:${MEDIA}\\s*${OBJ}\\s*)?(?:(?:다시|이어서|계속)\\s*)?재생(?:\\s*(?:해|시켜)${ASK}|하기)?$`)
const HALT = '(?:정지|중지|멈춰|멈추기)'
const PAUSE_RE = new RegExp(`^(?:(?:${MEDIA}|재생)\\s*${OBJ}\\s*(?:(?:잠깐|잠시)\\s*)?${HALT}|(?:${MEDIA}\\s*${OBJ}\\s*)?(?:(?:잠깐|잠시)\\s*)?일시\\s*(?:정지|중지))(?:\\s*(?:해|시켜))?${ASK}$`)
const PRESS_RE = new RegExp(`^(.{1,24}?)\\s*(?:버튼|링크|탭|메뉴|아이콘)?\\s*${OBJ}\\s*(?:좀\\s*|한번\\s*)?(?:(?:눌러|클릭해|클릭|탭해)${ASK})$`)
/** 이름이 아니라 가리키는 말이거나 일이 더 붙은 말 */
const NOT_NAME = /^(?:이|그|저|요)(?:\s|$)|^(?:이거|그거|저거|이것|그것|저것|이걸|그걸|저걸|여기|거기|저기|아무거나|버튼|링크|탭|메뉴|아이콘)(?:\s|$)|(?:번째|쪽|위|아래|밑|옆)(?:의|에|에\s*있는)?(?:\s|$)|(?:에서|에\s*있는|라고|하고|[고서면])\s|(?:\s|^)(?:번|길게|꾹|계속|다시|안)$|번$/

/** 화면을 쓰는 즉시 명령. said는 말한 그대로(누를 이름), low는 끼움말을 뺀 글 */
function parseUiCommand(said: string, low: string): SimpleCommand | null {
  // "사파리에서 새 탭 열어 줘", "크롬 스크롤 내려 줘"
  const at = /^(.+?)(?:\s*앱)?\s*에서\s+(.+)$/.exec(low) ?? /^(사파리|크롬|구글\s*크롬|파인더)\s+(.+)$/.exec(low)
  let app: string | null = null
  if (at && !/^(?:여기|이\s*화면|지금\s*화면|화면|이\s*앱)$/.test(at[1])) {
    const name = at[1].trim()
    const c = bareUi(at[2], at[2])
    if (!c) return null
    if (isNeverApp(name)) return { kind: 'blocked-app', label: name }
    app = find(APPS, name)?.[1] ?? null
    return app ? { ...c, app } : null
  }
  return at ? bareUi(at[2], at[2]) : bareUi(low, said)
}

function bareUi(low: string, said: string): UiCommand | null {
  const pages = /많이|쭉|한참|계속/.test(low) ? 3 : /조금|살짝|약간/.test(low) ? 0.4 : 0.8
  const edge = EDGE_RE.exec(low)
  if (edge) return /위|처음/.test(edge[1]) ? { kind: 'scroll', dir: 'up', pages: 1, to: 'top', app: null } : { kind: 'scroll', dir: 'down', pages: 1, to: 'bottom', app: null }
  if (SCROLL_UP_RE.test(low)) return { kind: 'scroll', dir: 'up', pages, app: null }
  if (SCROLL_DOWN_RE.test(low) || SCROLL_RE.test(low)) return { kind: 'scroll', dir: 'down', pages, app: null }
  const go = BACK_RE.test(low) ? 'back' : FORWARD_RE.test(low) ? 'forward' : NEW_TAB_RE.test(low) ? 'new-tab' : NEXT_TAB_RE.test(low) ? 'next-tab' : PREV_TAB_RE.test(low) ? 'prev-tab' : null
  if (go) return { kind: 'nav', go, app: null }
  if (PAUSE_RE.test(low)) return { kind: 'media', play: false, app: null }
  if (PLAY_RE.test(low)) return { kind: 'media', play: true, app: null }
  const name = PRESS_RE.exec(said)?.[1].trim()
  return name && !NOT_NAME.test(name) && !isRiskyName(name) ? { kind: 'press', name, app: null } : null
}

/**
 * 즉시 명령으로 누르지 않는 이름: 보내기·게시·삭제·결제·확인·동의·로그인·저장·닫기·종료·설치·통화처럼 되돌리기 어렵거나 무엇에 답하는지 봐야 하는 것.
 * 실행 담당이 화면을 보고 승인 규칙대로 한다. 못 걸러도 안전하지 않은 쪽보다, 너무 걸러 느린 쪽이 낫다.
 */
const RISKY_KO = /보내|전송|발송|답장|회신|게시|올리기|업로드|발행|공개|제출|등록|신청|예약|삭제|지우|제거|비우|휴지통|버리|초기화|포기|덮어|교체|결제|구매|구입|주문|송금|이체|입금|출금|충전|환불|후원|구독|가입|탈퇴|해지|확인|승인|허용|거부|거절|동의|수락|로그인|로그아웃|인증|예$|^네$|취소|완료|적용|계속|진행|저장|닫기|종료|끄기|끝내|나가기|설치|업데이트|재시동|재시작|시스템종료|잠자기|통화|전화|초대|차단|신고|연결해제|실행/
const RISKY_EN = /send|reply|forwardmail|post|publish|share|upload|submit|register|delete|remove|erase|empty|trash|clear|reset|discard|overwrite|replace|pay|buy|purchase|order|checkout|transfer|donate|subscribe|unsubscribe|signup|signin|signout|login|logout|logoff|^ok$|okay|^yes$|^no$|confirm|approve|allow|deny|decline|agree|accept|cancel|^done$|apply|continue|proceed|^save|close|quit|exit|install|update|upgrade|restart|shutdown|^call|invite|block|report|disconnect|^run$/
export function isRiskyName(name: string): boolean {
  const n = name.normalize('NFC').replace(/[\s_-]+/g, '').toLowerCase()
  return RISKY_KO.test(n) || RISKY_EN.test(n)
}

/** 단순 명령을 실행하기 전에 읽을 말 */
export function simpleSay(c: SimpleCommand): string {
  switch (c.kind) {
    case 'open-app':
    case 'open-url':
      return `네, ${c.label} 열게요.`
    case 'open-folder':
      return `네, ${c.label} 폴더를 열게요.`
    case 'volume':
      if (c.mute === true) return '네, 음소거할게요.'
      if (c.mute === false) return '네, 음소거를 풀게요.'
      if (c.level !== null) return `네, 볼륨을 ${c.level}퍼센트로 맞출게요.`
      return c.delta > 0 ? '네, 볼륨을 올릴게요.' : '네, 볼륨을 내릴게요.'
    case 'scroll':
      return c.to ? (c.to === 'top' ? '네, 맨 위로 갈게요.' : '네, 맨 아래로 갈게요.') : c.dir === 'up' ? '네, 위로 올릴게요.' : '네, 아래로 내릴게요.'
    case 'nav':
      return { back: '네, 뒤로 갈게요.', forward: '네, 앞으로 갈게요.', 'new-tab': '네, 새 탭을 열게요.', 'next-tab': '네, 다음 탭으로 갈게요.', 'prev-tab': '네, 이전 탭으로 갈게요.' }[c.go]
    case 'media':
      return c.play ? '네, 재생할게요.' : '네, 일시 정지할게요.'
    case 'press':
      return `네, ${c.name} 누를게요.`
    case 'blocked-app':
      return APP_BLOCKED_SAY
  }
}

/** 핸즈프리가 손대지 않는 앱인가: 말로 부르는 이름, 앱 이름·경로, 번들 ID */
export function isNeverApp(app: string): boolean {
  const name = (app.normalize('NFC').split('/').filter((x) => x.trim()).pop() ?? '').trim().toLowerCase().replace(/\.app$/, '')
  return name === BUNDLE_ID || NEVER_APPS.test(name) || blockedAppReason(app) !== null
}

export const NEVER_REASON = '음성 핸즈프리는 키체인·암호·비밀번호 관리자·터미널·에이전트 앱·마에로를 조작하지 않습니다'
const AUTH_REASON = '음성 핸즈프리는 인증창·비밀번호를 다루지 않습니다'

/** 이 호출이 건드리는 앱 이름들. batch는 엔진이 바깥 app을 쓰지만 단계에 적힌 app도 함께 본다 */
export function callApps(args: Record<string, unknown>): string[] {
  const steps = Array.isArray(args.steps) ? (args.steps as { args?: { app?: unknown } }[]) : []
  return [args.app, ...steps.map((s) => s?.args?.app)].map((a) => String(a ?? '').trim()).filter(Boolean)
}

/** 실행 담당의 computer_* 호출이 조작 금지 앱을 건드리면 그 이유. 아니면 null. 묻지는 않는다. bundles는 앱 이름을 실제 번들 ID로 푼 것 */
export function checkHandsFreeCall(tool: string, args: Record<string, unknown>, bundles: string[] = []): string | null {
  const tools = [tool, ...(Array.isArray(args.steps) ? (args.steps as { tool?: unknown }[]).map((s) => String(s?.tool ?? '')) : [])].map((t) => t.replace(/^computer_/, ''))
  if (tools.some((t) => t === 'fill_auth' || t === 'fill_secret')) return AUTH_REASON
  const apps = [...callApps(args), ...bundles]
  if (apps.some(isAuthDialogApp)) return AUTH_REASON
  const never = apps.find(isNeverApp)
  return never ? `${never}: ${NEVER_REASON}` : null
}
