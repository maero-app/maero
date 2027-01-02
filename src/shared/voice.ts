/**
 * 음성 대화 기본값 (main·renderer·폰 공통).
 *
 * 바꿀 수 있는 정책은 VOICE_POLICY 한곳에 모은다: 쓸 수 있는 macOS, 말하기 언어, 목소리 번호.
 */
export const VOICE_POLICY = {
  /** 이 판보다 낮은 macOS에서는 메뉴를 흐리게 두고 이유를 적는다 (Apple SpeechAnalyzer가 26부터 있다) */
  minMacOS: 26,
  /** 듣고 읽는 언어. 앞단 지침·읽는 법(reading.ts)·Apple 인식 언어가 모두 한국어 기준이다 */
  language: 'ko',
  /** Apple 인식기에 넘기는 언어 */
  asrLocale: 'ko-KR',
  /** Supertonic 3 목소리 번호 (5 = 공식 이름 M1) */
  voiceId: 5
} as const

/** 앞단 기본 모델. 설정 voiceFrontModel로 바꾼다 */
export const DEFAULT_VOICE_FRONT_MODEL = 'claude-opus-5-6'

/** 핸즈프리로 맥 앱을 조작하는 모델. 설정 voiceExecModel로 바꾼다 */
export const DEFAULT_VOICE_EXEC_MODEL = 'claude-sonnet-5-5'

/** macOS 판 글("26.1", "27.2.0")로 음성 대화를 쓸 수 있는지 본다 */
export function voiceMacOk(version: string): boolean {
  return Number.parseInt(version, 10) >= VOICE_POLICY.minMacOS
}

/** 세션 답 요약 모델. 앞단이 기본값(Opus 5.6)이면 요약은 Haiku 5.5(사고 끔)로 하고, 사용자가 다른 앞단을 골랐으면 그 모델을 같이 쓴다 */
export function voiceSummaryModel(front: string): string {
  return front === DEFAULT_VOICE_FRONT_MODEL ? 'claude-haiku-5-5' : front
}

/** claude CLI --model 값으로 받을 모양만 허용한다 (영숫자·점·하이픈·밑줄, 2~80자). 실제로 아는 모델인지는 CLI가 판단한다 */
export function isVoiceModelName(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/.test(v)
}

/** 대화 모드 켜고 끄기 전역 단축키 기본값 (Electron accelerator). Option+Space */
export const DEFAULT_VOICE_HOTKEY = 'Alt+Space'

const HOTKEY_MODS: Record<string, 'cmd' | 'alt' | 'shift' | 'ctrl'> = {
  command: 'cmd', cmd: 'cmd', commandorcontrol: 'cmd', cmdorctrl: 'cmd', super: 'cmd', meta: 'cmd',
  alt: 'alt', option: 'alt', altgr: 'alt',
  shift: 'shift',
  control: 'ctrl', ctrl: 'ctrl'
}
/** 단축키 끝 키 → KeyboardEvent.code (Option·한글 입력 상태에서도 바뀌지 않는 물리 키로 맞춘다) */
const HOTKEY_KEYS: Record<string, string> = { space: 'Space', '/': 'Slash', '.': 'Period', ',': 'Comma', ';': 'Semicolon', "'": 'Quote', '`': 'Backquote', '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash' }

export interface ParsedHotkey {
  cmd: boolean
  alt: boolean
  shift: boolean
  ctrl: boolean
  /** KeyboardEvent.code */
  code: string
}

/** "Alt+Space" 같은 accelerator를 해석한다. 수식키 하나 이상 + 끝 키 하나(영문자·숫자·F1~F12·Space·기호). 모르는 모양이면 null */
export function parseHotkey(v: unknown): ParsedHotkey | null {
  if (typeof v !== 'string' || v.length > 40) return null
  const parts = v.split('+').map((p) => p.trim())
  // "Alt++"처럼 끝 키가 '+'인 모양은 받지 않는다
  if (parts.length < 2 || parts.some((p) => !p)) return null
  const out: ParsedHotkey = { cmd: false, alt: false, shift: false, ctrl: false, code: '' }
  for (const p of parts.slice(0, -1)) {
    const m = HOTKEY_MODS[p.toLowerCase()]
    if (!m || out[m]) return null
    out[m] = true
  }
  const k = parts[parts.length - 1]
  const low = k.toLowerCase()
  if (/^[a-z]$/.test(low)) out.code = 'Key' + low.toUpperCase()
  else if (/^[0-9]$/.test(low)) out.code = 'Digit' + low
  else if (/^f([1-9]|1[0-2])$/.test(low)) out.code = low.toUpperCase()
  else if (HOTKEY_KEYS[low]) out.code = HOTKEY_KEYS[low]
  else return null
  // Shift만 있는 단축키는 글자 입력과 겹치니 받지 않는다
  if (!out.cmd && !out.alt && !out.ctrl) return null
  return out
}

export function isHotkeyAccelerator(v: unknown): v is string {
  return parseHotkey(v) !== null
}

/** 화면 표시용 이름: "Alt+Space" → "Option+Space" */
export function hotkeyLabel(v: string): string {
  const h = parseHotkey(v)
  if (!h) return v
  const raw = v.split('+').pop()!.trim()
  const key = raw.length === 1 ? raw.toUpperCase() : raw[0].toUpperCase() + raw.slice(1).toLowerCase()
  return [h.ctrl && 'Control', h.alt && 'Option', h.shift && 'Shift', h.cmd && 'Cmd', key].filter(Boolean).join('+')
}

/** 키 입력이 이 단축키와 같은가 (창 안 대체 경로용) */
export function matchesHotkey(h: ParsedHotkey, e: { metaKey: boolean; altKey: boolean; shiftKey: boolean; ctrlKey: boolean; code: string }): boolean {
  return e.metaKey === h.cmd && e.altKey === h.alt && e.shiftKey === h.shift && e.ctrlKey === h.ctrl && e.code === h.code
}

/** 앞 요청을 다음 요청과 한 턴에 합쳐 답했을 때 화면 기록에 남기는 말 (세션이 쓴 글과 구분해 옮긴다) */
export const MERGED_SAY = '다음 요청과 한 번에 답했어요.'
/** 모델을 거치지 않고 코드가 정한 말. 소리는 한국어 그대로 읽고, 화면에서만 고른 언어로 옮긴다 (isOwnSay) */
export const STOP_SAY = '네, 멈출게요.'
export const MIC_CHECK_SAY = '네, 잘 들려요.'
export const TASK_SAY = '네, 세션에 물어볼게요.'
/** 세션이 일하는 중이거나 답을 기다릴 때 한 말을 코드가 세션으로 돌릴 때 */
export const PASS_SAY = '네, 세션에 전할게요.'
export const RETRY_SAY = '잠깐 문제가 생겼어요. 다시 말해 주세요.'
/** 세션이 글 없이 끝났을 때. 요약 모델에 빈 글을 주면 없는 내용을 지어내므로 고정 문장만 읽는다 */
export const EMPTY_SAY = '세션이 답 글 없이 끝났어요. 화면에서 확인해 주세요.'
/** 그때 답 칸에 보이는 글 */
export const EMPTY_REPLY = '(빈 답)'
/** 답은 왔는데 요약을 만들지 못했을 때 */
export const ARRIVED_SAY = '답이 왔어요. 화면에서 확인해 주세요.'

/** 핸즈프리. 켜는 방법은 되울림이 명령으로 들리지 않게 "켜 줘"를 그대로 읽지 않는다 */
export const HANDS_FREE_OFF_SAY = '핸즈프리가 꺼져 있어요. 켜 달라고 말하거나 화면의 핸즈프리 스위치를 켠 뒤 다시 말해 주세요.'
export const HANDS_FREE_TURNED_ON_SAY = '네, 핸즈프리를 켰어요. 말로 맥을 조작할 수 있어요.'
export const HANDS_FREE_TURNED_OFF_SAY = '네, 핸즈프리를 껐어요.'
export const HANDS_FREE_ALREADY_ON_SAY = '핸즈프리는 이미 켜져 있어요.'
export const HANDS_FREE_ALREADY_OFF_SAY = '핸즈프리는 이미 꺼져 있어요.'
export const HANDS_FREE_PHONE_SAY = '핸즈프리를 켜려면 폰 화면에서 켜기를 눌러 주세요.'
export const APP_BLOCKED_SAY = '그 앱은 음성으로 조작하지 않아요.'
export const SIMPLE_FAILED_SAY = '하지 못했어요. 다시 말해 주세요.'
export const HANDS_FREE_DONE_SAY = '끝났어요.'
export const HANDS_FREE_FAILED_SAY = '하지 못했어요.'
export const HANDS_FREE_START_FAIL_SAY = '실행 담당을 띄우지 못했어요. 잠시 뒤 다시 말해 주세요.'
/** 핸즈프리에 필요한 것이 없을 때: 무엇이 필요하고 어디서 켜는지 */
export const NEED_MAC_CONTROL_SAY = '핸즈프리로 앱을 조작하려면 마에로의 Mac 앱 제어를 켜야 해요. 설정의 고급에서 "에이전트가 Mac 앱을 조작하도록 허용"을 켠 뒤 다시 말해 주세요.'
export const NEED_ENGINE_SAY = '화면 제어 엔진 Open Computer Use를 실행하지 못했어요. 터미널에서 npm i -g open-computer-use 명령으로 설치한 뒤 다시 말해 주세요.'
export const NEED_PERMISSION_SAY = 'macOS 권한이 필요해요. 시스템 설정의 개인정보 보호 및 보안에서 Open Computer Use 앱에 손쉬운 사용과 화면 및 시스템 오디오 기록을 켠 뒤 다시 말해 주세요.'
export const NEED_CLAUDE_SAY = 'Claude CLI가 없어요. 마에로 설정의 계정·AI에서 설치한 뒤 다시 켜 주세요.'
export const NEED_CLAUDE_LOGIN_SAY = 'Claude에 로그인되어 있지 않아요. 마에로 설정의 계정·AI에서 로그인한 뒤 다시 켜 주세요.'

/** 핸즈프리의 고정 말 전부 */
export const HANDS_FREE_SAYS = [
  HANDS_FREE_OFF_SAY, HANDS_FREE_TURNED_ON_SAY, HANDS_FREE_TURNED_OFF_SAY, HANDS_FREE_ALREADY_ON_SAY, HANDS_FREE_ALREADY_OFF_SAY, HANDS_FREE_PHONE_SAY, APP_BLOCKED_SAY,
  SIMPLE_FAILED_SAY, HANDS_FREE_DONE_SAY, HANDS_FREE_FAILED_SAY, HANDS_FREE_START_FAIL_SAY,
  NEED_MAC_CONTROL_SAY, NEED_ENGINE_SAY, NEED_PERMISSION_SAY, NEED_CLAUDE_SAY, NEED_CLAUDE_LOGIN_SAY
] as const

const OWN_SAYS = new Set<string>([...HANDS_FREE_SAYS, MERGED_SAY, STOP_SAY, MIC_CHECK_SAY, TASK_SAY, PASS_SAY, RETRY_SAY, EMPTY_SAY, EMPTY_REPLY, ARRIVED_SAY])
/** 앱이 정한 말인가. 사용자의 말과 AI가 쓴 글은 옮기지 않으려고 글 전체를 비교한다 */
export const isOwnSay = (text: string): boolean => OWN_SAYS.has(text)
