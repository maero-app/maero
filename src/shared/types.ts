// 메인 ↔ 렌더러가 공유하는 타입. preload가 노출하는 API의 계약이다.
import type { RestartAnswer, RestartPlan } from './restart'
import type { UpdateRestart, UpdateState } from './update'
import type { FirstRunStep, OptionalState, SetupState, SetupTool } from './first-run'
import type { ApprovalMode, ApprovalModeState, AskToggle } from './approval-mode'
import type { RemoteConfig } from './remote-config'
import type { LanguageSetting } from './i18n/core'
import type { AcpAgentId, AcpAgentSettings, AcpStatus } from './acp-agents'
import type { MoveResult, ProjectPatch, ProjectResult, ProjectsState } from './projects'
import type { Snippet, SnippetInput, SnippetKind, SnippetSaveResult } from './snippets'
import type { DefaultPromptSettings } from './default-prompt'
import type { ChatMode } from './chat-mode'
import type { ChatRenameResult } from './chat-title'
import type { AccountNames, ChatAccount } from './account'
import type { AiChoice, AiState, SwitchAgentResult } from './provider-switch'
import type { ResourceSnapshot, ResourceWatch } from './resource'
import type { RendererShortcut, ShortcutOverrides } from './shortcuts'
import type { SlashList } from './slash-commands'
import type { DictationEngine, DictationEngineView } from './dictation'

export type AgentKind = ChatAgent | 'shell'

export interface Profile {
  agent: Exclude<AgentKind, 'shell'>
  name: string
  /** default 프로필은 env 오버라이드가 없으므로 null */
  dir: string | null
}

/** 에이전트마다 하나씩. ACP 에이전트는 default 하나뿐이다 */
export type ProfilesState = Record<ChatAgent, Profile[]> & { active: Record<ChatAgent, string>; /** Gemini가 계정을 하나만 쓴다 (agy) */ geminiOne?: true }

export interface RulesInfo {
  globalPath: string
  globalText: string
  /** 읽은 글의 버전 (sha256). 저장할 때 돌려보내 그사이 바뀌었는지 본다 */
  globalVersion: string
  projectDir: string
  projectPath: string
  projectText: string
  projectVersion: string
  /** 실제 에이전트에 주입되는 최종 텍스트 (비어 있으면 주입 안 함) */
  combined: string
}

/** ok가 false면 읽은 뒤 다른 쪽에서 바뀌어 저장하지 않았다. info는 지금 저장돼 있는 글 */
export interface RulesSaveResult {
  ok: boolean
  info: RulesInfo
}

export interface SpawnRequest {
  agent: AgentKind
  profile: string
  cwd: string
  injectRules: boolean
  /** 프로필 로그인용 세션: claude auth login / codex login / gemini(첫 실행 때 로그인 안내) */
  loginFlow?: boolean
  /** 채팅에서 쓰던 세션을 터미널로 이어서 열 때 */
  resumeId?: string
}

export interface SpawnResult {
  id: string
  agent: AgentKind
  profile: string
  cwd: string
  /** 사람이 읽을 수 있는 실행 명령 요약 (규칙 본문은 생략) */
  commandLine: string
  rulesInjected: string
}

/** 다른 맥이 함께 보는 터미널. size가 있으면 창 크기를 그 맥이 정하고 있다 */
export interface TermShare {
  id: string
  macs: string[]
  size?: { mac: string; cols: number; rows: number }
}

export type { DictationEngine, DictationEngineView } from './dictation'

/** 에이전트 브라우저 도구의 엔진 */
export type BrowserEngine = 'ego' | 'builtin'

export interface AppSettings {
  /** PC 화면 언어. 예전 설치는 ko로 시작한다 */
  language: LanguageSetting
  /** 언어를 고른 적이 없는 폰의 기본값. 예전 설치는 ko, 새 설치는 system. 화면에서 바꾸지 않는다 (폰마다 쿠키로 고른다) */
  phoneLanguage: LanguageSetting
  prependRules: boolean
  defaultCwd: string
  /** 에이전트(채팅·작업자)가 브라우저를 도구(browser_*)로 조작하도록 허용 */
  agentBrowser: boolean
  /** 에이전트 브라우저 도구의 엔진. ego=ego lite 앱, builtin=내장 브라우저(Electron CDP). 기본은 builtin이고, ego는 사용자가 고를 때만 쓴다 */
  browserEngine: BrowserEngine
  /** 에이전트가 Mac 네이티브 앱을 화면 제어 엔진(computer_* 도구)으로 조작하도록 허용 (기본 꺼짐) */
  agentComputer: boolean
  /** 받아쓰기 엔진 */
  dictationEngine: DictationEngine
  /** 음성 대화를 쓴다 (기본 꺼짐). 꺼져 있으면 맥 버튼은 준비 창을 열고, 폰에는 버튼이 없다 */
  voiceChat: boolean
  /** 음성 대화 앞단 모델 (분류·즉답, claude CLI 모델 이름). 요약 모델은 shared/voice.ts voiceSummaryModel */
  voiceFrontModel: string
  /** 핸즈프리로 맥 앱을 조작하는 모델 */
  voiceExecModel: string
  /** 맡긴 일이 길어지면 세션이 쓴 중간 글을 한 문장씩 읽는다 */
  voiceProgress: boolean
  /** 폰에서 수화기로 들을 때 말로 끊기 (시험 기능) */
  voicePhoneBarge: boolean
  /** 음성 대화 켜고 끄기 전역 단축키 (Electron accelerator) */
  voiceHotkey: string
  /** 기본값에서 바꾼 단축키만 (shared/shortcuts.ts). 음성 대화 키는 voiceHotkey */
  shortcuts: ShortcutOverrides
  /** 어디서나 마에로 창을 불러오는 단축키를 쓴다 (기본 켬) */
  summonOn: boolean
  /** 현재 턴이 끝나면 대기 큐의 첫 메시지를 자동으로 보낸다 */
  autoSendQueue: boolean
  /** 창이 앞에 없을 때 승인 요청·작업 완료를 macOS 알림으로 알린다 (기본 켬). 데스크톱 설정 화면에서만 바꾼다 */
  macNotify: boolean
  /** 맥 알림의 종류별 켜고 끄기 (승인 요청은 macNotify를 켜 두면 항상 온다) */
  macNotifyKinds: MacNotifyKinds
  /** 켤 때와 하루 한 번 새 버전을 확인하고 뒤에서 내려받는다. 설치는 사용자가 다시 시작을 누를 때만 (기본 켬). 데스크톱 설정 화면에서만 바꾼다 */
  autoUpdateCheck: boolean
  /** 화면 확대 배율 (1 = 100%) */
  zoomFactor: number
  /** 폰 원격 접속 서버를 켠다 (앱을 켤 때 이 값대로 시작) */
  remoteEnabled: boolean
  /** 원격 접속 모드·포트·이름 (remote:set-config로만 바꾼다) */
  remote: RemoteConfig
  /** 끝난 작업자를 유예 시간 뒤 자동으로 닫는다 (기록은 세션 이력에 남는다) */
  autoCloseWorkers: boolean
  /** 자동 닫기 유예 시간(초). 끝난 뒤 이만큼 지나야 닫는다 */
  autoCloseGraceSec: number
  /** 오래 쓰지 않은 세션 기록(데이터 폴더의 sessions/*.json)을 시작할 때 지우는 보관 일수. 0이면 지우지 않는다 */
  sessionRetentionDays: number
  /** 세션 그래프 영역 높이: 오케스트레이터 화면 높이에 대한 비율 (전역 하나) */
  graphSplit: number
  /** 채팅 글씨 배율 (1 = 100%). 앱 전체 확대(zoomFactor)와 별개 */
  chatScale: number
  /** 채팅의 도구 호출 표시: group=한 줄 요약으로 접기, lines=도구마다 한 줄, open=전부 펼치기 */
  toolDisplay: 'group' | 'lines' | 'open'
  /** 작업자 완료 자동 전달 메시지의 채팅 표시: hidden=완전히 숨김(기본), collapsed=작은 회색 줄(눌러 원문 보기) */
  autoDeliveryDisplay: 'hidden' | 'collapsed'
  /** 승인 카드의 폰 알림. 데스크톱 설정 화면에서만 바꾼다 */
  settingsApproval: SettingsApprovalSettings
  /** 시작 복원 정책. 데스크톱 설정 화면에서만 바꾼다 */
  restore: RestoreSettings
  /** 작업자·서브에이전트 완료를 지휘자에게 자동 전달하는 정책. 데스크톱 설정 화면에서만 바꾼다 (폰·에이전트 경로는 없음) */
  workerDone: WorkerDoneSettings
  /** 새 세션의 세션 규칙 초기값 (shared/default-prompt.ts). 데스크톱 settings:set과 폰 ui.setDefaultPrompt로 바꾼다 */
  defaultPrompt: DefaultPromptSettings
  /** 새 대화의 AI별 기본 모델·추론 수준 (shared/models.ts newChatSpec). 없는 AI는 내장 기본값. 맥 settings:set과 폰 ui.setModelDefault로 바꾼다 */
  modelDefaults: ModelDefaults
  /** 다른 회사 AI(뮤즈, 그록 등 shared/acp-agents.ts) 켜기. 모두 기본 꺼짐이고 데스크톱 설정 화면에서만 바꾼다 */
  acpAgents: AcpAgentSettings
}

/** 맥 완료 알림의 종류. 폰은 따로 정한다 (remote/push.ts PushPrefs) */
export interface MacNotifyKinds {
  /** 작업이 끝났을 때: 채팅·오케스트레이션의 완료·오류와 답을 기다리는 질문 */
  done: boolean
  /** 작업자가 끝날 때마다 */
  worker: boolean
  /** 지휘자가 처리하지 못한 작업자 실패·완료 */
  failure: boolean
}

/** 작업자 완료 자동 전달 옵션 */
export interface WorkerDoneSettings {
  /** 쉬는 지휘자를 자동으로 깨워 전달한다 (끄면 사용자가 다음에 말을 걸 때 그 메시지에 붙여 전달) */
  autoWake: boolean
  /** 같은 시점에 여러 개가 끝나면 한 메시지로 묶는 대기 시간(초, 0~30) */
  debounceSec: number
  /** 안전장치 점검 간격(초, 10~600): 끝났지만 전달 못 한 것을 다시 찾는다 */
  recheckSec: number
  /** 전달 대기가 이 시간(분, 1~120)을 넘으면 폰에 "미처리" 푸시 */
  staleMinutes: number
  /** 없어진 맥 쪽 스위치에서 꺼 둔 값. 앱을 켤 때 폰 알림 설정(PushPrefs.worker)으로 옮기고 지운다 */
  pushOnError?: false
}

/** 작업자 완료 전달 상태: 대기(아직 지휘자에게 못 감) / 전달됨 */
export type WorkerNotifyState = 'pending' | 'delivered'

/** 전달 상태가 바뀐 오케스트레이션 (main → renderer) */
export interface WorkerNotifyNotice {
  rootId: string
}

/** 시작할 때 복원 정책 */
export interface RestoreSettings {
  /** 시작할 때 가장 최근 오케스트레이션을 자동으로 복원한다 (false면 빈 상태로 시작). 데스크톱 설정 화면에서만 바꾼다 */
  restoreLastOrchestration: boolean
  /** 복원할 때 작업자 탭·노드도 idle·closed로 복원한다 (false면 작업자는 닫힌 노드로만 남는다) */
  restoreWorkers: boolean
}

export interface SettingsApprovalSettings {
  /** 승인 푸시 최소 간격(초, 0~300). 에이전트가 부른 승인(request_user_approval)은 제외 */
  pushCoalesceSec: number
}

// ── 원격 접속 (폰 브라우저) ──

export interface RemoteAddress {
  address: string
  /** lan=사설 LAN IP, tailscale=Tailscale IP·MagicDNS, mdns=<이름>.local */
  kind: 'tailscale' | 'lan' | 'mdns'
  /** http(s)://주소:포트 (토큰 없음) */
  url: string
}

export type DeviceKind = 'phone' | 'mac'
/** 짝 맺은 폰이나 다른 맥 (토큰 원문·해시는 없다) */
export interface RemoteDevice {
  id: string
  name: string
  createdAt: number
  lastSeenAt: number
  lastIp: string
  /** 다른 맥의 마에로다. 없으면 폰 */
  kind?: 'mac'
  /** 이 맥의 사용자가 켜 준 것 (맥에만). 없으면 꺼져 있다 */
  files?: true
  terminal?: true
  work?: true
  approve?: true
  /** 지금 연결이 열려 있다 (목록 조회 때만 채운다) */
  connected?: boolean
}
/** 다른 맥에 따로 켜 주는 권한. approve: 위험한 승인도 그 맥에서 허용한다 */
export type MacGrant = 'files' | 'terminal' | 'work' | 'approve'

/** "폰 연결" 1회용 짝 코드 (5분). 데스크톱 화면에만 보인다 */
export interface RemotePairing {
  /** XXXX-XXXX-XXXX (폰에서 직접 칠 수도 있다) */
  code: string
  expiresAt: number
  /** 짝 맺기 링크 (#p=코드, 서버 로그에 남지 않는 조각) */
  link: string
  qrSvg: string
}

/** 자체 HTTPS의 로컬 CA 정보와 폰 설치 안내 */
export interface RemoteCaInfo {
  fingerprint: string
  notAfter: number
  /** CA 개인키 보관 위치 */
  keyStore: 'keychain' | 'file'
  /** CA 받기 페이지 (LAN 전용 HTTP, 공개 인증서만 준다) */
  pages: { url: string; qrSvg: string }[]
}

/** 접속 로그 한 줄 (토큰·쿠키·쿼리 없음) */
export interface RemoteAccessEntry {
  ts: number
  ip: string
  method: string
  path: string
  status: number
  device?: string
  note?: string
}

export interface RemoteStatus {
  enabled: boolean
  running: boolean
  port: number
  addresses: RemoteAddress[]
  /** 지금 연결된 폰 수 */
  devices: number
  /** 지금 연결된 다른 맥 수 */
  macs: number
  error?: string
  /** 폰 승인 알림(Web Push) 상태 */
  push?: RemotePushStatus
  /** 접속 모드와 설정 */
  config: RemoteConfig
  /** 짝 맺은 기기 수 */
  paired: number
  /** Face ID 잠금을 켠 폰 수 (공용 토큰으로 붙은 폰은 합쳐서 하나) */
  phoneLocks: number
  /** 자체 HTTPS를 쓰는 모드인가 */
  tls: boolean
  /** mDNS 광고 이름 (자체 모드에서 광고 중일 때) */
  mdnsHost?: string
  /** CA 받기 페이지 주소 (LAN 전용 HTTP) */
  bootstrap: string[]
  /** 살아 있는 폰 짝 코드의 만료 시각 */
  pairingExpiresAt: number | null
  /** 살아 있는 "다른 맥 연결" 링크의 만료 시각 */
  macLinkExpiresAt: number | null
  /** 실패가 많아 새 로그인·짝 맺기가 잠긴 상태 */
  locked: boolean
}

/** 아이폰 앱 알림 키의 상태와 등록 결과. id=키 ID나 팀 ID의 모양이 틀림, file=키 파일이 아님 */
export interface AppPushKeyResult {
  on: boolean
  error?: 'id' | 'file' | 'keychain'
}

export interface RemotePushStatus {
  /** 등록된 폰(구독) 수 */
  subscriptions: number
  /** 마지막 전송 결과: ok | failed | none(구독 없음) | null(아직 없음) */
  lastResult: 'ok' | 'failed' | 'none' | null
  lastAt: number | null
}

/** 데스크톱 설정 화면에만 보이는 접속 링크 (토큰이 들어 있다) */
export interface RemoteLink extends RemoteAddress {
  link: string
  qrSvg: string
}

/** 에이전트의 브라우저 조작 기록 (브라우저 패널에 실시간 표시) */
export interface BrowserAction {
  id: number
  chatId: string
  actor: string
  action: string
  detail: string
  status: 'running' | 'ok' | 'error'
  message?: string
  ts: number
}

export interface BrowserState {
  url: string
  title: string
  canGoBack: boolean
  canGoForward: boolean
  loading: boolean
  /** 보이는 탭 */
  tabId: string
  /** 에이전트 탭이면 그 대화 제목 */
  owner?: string
  /** 사용자가 넘겨받은 에이전트 탭 */
  held?: boolean
  /** 사용자 탭의 확대 비율 (1 = 100%) */
  zoom: number
  bookmarked: boolean
  /** 열지 못한 주소의 오류 화면이다 */
  failed?: true
  /** 구글이 앱 안 브라우저의 로그인을 막은 화면이다. 값은 대신 열 수 있는 브라우저 */
  loginBlocked?: OutsideBrowser
}
/** 앱 밖 브라우저: ego lite가 있으면 ego, 없으면 맥의 기본 브라우저 */
export type OutsideBrowser = 'ego' | 'default'

/** 방문 기록·북마크 (사용자 탭 전용, 이 맥에만) */
export interface BrowserVisit { id: string; url: string; title: string; ts: number; count: number }
export interface BrowserBookmark { id: string; url: string; title: string; createdAt: number }
export interface BrowserLibrary {
  /** 방문 기록을 남기는가 */
  on: boolean
  /** 보관 기간 (일) */
  days: number
  /** 디스크에 저장하고 있는가 (암호화를 쓸 수 없으면 false: 메모리에만) */
  saved: boolean
  visits: BrowserVisit[]
  bookmarks: BrowserBookmark[]
}
export interface BrowserSuggestion { url: string; title: string; kind: 'bookmark' | 'history' }
/** 페이지 안에서 누른 브라우저 단축키 */
export type BrowserCommand = 'find' | 'address'

export interface Bounds { x: number; y: number; width: number; height: number }

/** 내장 브라우저 탭: 사용자 탭 여러 개 + 에이전트(대화)마다 하나 이상 */
export interface BrowserTab {
  id: string
  title: string
  /** 이 탭을 쓰는 에이전트 대화 제목 (사용자 탭은 없음) */
  owner?: string
  active: boolean
  /** 사용자가 넘겨받아 에이전트가 멈춰 있다 */
  held?: boolean
}

// ── 채팅 ─────────────────────────────────────────────

export type ChatAgent = 'claude' | 'codex' | 'gemini' | AcpAgentId
export type ChatRole = 'chat' | 'orchestrator' | 'worker'
export type ChatStatus = 'idle' | 'running' | 'done' | 'failed' | 'stopped'

export interface ChatOpenRequest {
  agent: ChatAgent
  profile: string
  cwd: string
  injectRules: boolean
  role?: ChatRole
  title?: string
  /** Claude --permission-mode (기본 auto) */
  permissionMode?: string
  /** Codex sandbox_mode (기본 workspace-write). Gemini는 read-only=plan, workspace-write=auto_edit, danger-full-access=yolo로 옮긴다 */
  sandbox?: string
  /** 이어갈 CLI 세션 id. 프로세스는 첫 메시지 때 --resume으로 뜬다 (복원 전용) */
  resumeSessionId?: string
  /** 모델·추론 수준 (`shared/models.ts` 목록의 값. 없으면 CLI 기본값) */
  model?: string
  effort?: string
  /** 이 세션에만 적용할 사용자 규칙 (shared/session-rules.ts 검사를 통과한 값) */
  sessionRules?: string
  /** 새로 만드는 세션: sessionRules가 없으면 설정의 기본 프롬프트(shared/default-prompt.ts)를 세션 규칙 초기값으로 복사한다. 복원 경로는 넣지 않는다 */
  useDefaultPrompt?: boolean
}

/** 명령을 멈추고 지금 계정 바꾸기의 답 */
export type MoveNowResult = { ok: true } | { ok: false; reason: string }

export interface ChatInfo {
  id: string
  agent: ChatAgent
  profile: string
  cwd: string
  title: string
  /** 사용자가 직접 정한 이름이다 (자동 제목이 덮어쓰지 않는다) */
  named?: true
  role: ChatRole
  parentId?: string
  /** 같은 대화를 알아보는 열쇠. id는 앱을 다시 켜거나 다시 열 때마다 바뀌지만 이 값은 그대로다 (지휘자·일반 채팅은 기록 id, 작업자는 첫 chatId) */
  thread?: string
  status: ChatStatus
  /** 실행 중이면 이번 턴이 시작된 시각 (경과 시간 표시용) */
  runningSince?: number
  /** 지금 하는 일 (대화 화면의 진행 줄). 도는 턴이 없으면 칸이 없다. 바뀌면 chat:activity로 따로 알린다 */
  activity?: TurnActivity
  sessionId?: string
  rulesInjected: string
  commandLine: string
  /** IDE 브리지(MCP)가 붙은 세션인지. 세션 그래프 표시 여부에 쓴다 */
  bridge?: boolean
  /** 대화 전체 누적 사용량 (CLI가 턴 끝에 알려 준 값의 합) */
  usage?: ChatUsage
  /** 다음 턴부터 쓸 모델·추론 수준 (없으면 CLI 기본값). 세션 중 바꿀 수 있다 */
  model?: string
  effort?: string
  /** model이 비었을 때 CLI가 실제로 쓰는 모델 (설정 파일의 model 값, 화면 표시용) */
  cliModel?: string
  /** 이 대화가 띄워 지금 도는 서브에이전트·백그라운드 명령 (없으면 칸이 없다). status와 따로다: 답이 끝난 뒤에도 남을 수 있다. 화면은 shared/background.ts로 읽는다 */
  background?: BackgroundItem[]
  /** 이 세션에만 적용되는 사용자 규칙 (없으면 생략). 다음 턴부터 시스템 지시문 뒤에 덧붙는다 */
  sessionRules?: string
  /** 이 대화를 다른 계정으로 옮긴 상태 (Claude만. 옮긴 적이 없으면 칸이 없다). shared/account.ts */
  account?: ChatAccount
  /** 다음 메시지를 보낼 때 옮겨 갈 계정 (옮길 일이 없으면 칸이 없다). 저장하지 않고 고른 계정에서 셈한다 */
  nextAccount?: string
  /** 지금 계정은 한도가 찼고 뒤에서 도는 명령 때문에 아직 못 옮긴다: 보낸 메시지는 대기열에서 기다린다. 저장하지 않는다 (chat.ts holding) */
  accountHold?: true
  /** 사용자가 고른, 아직 바뀌지 않은 AI (하던 턴이나 백그라운드 명령이 끝나면 바뀐다. 없으면 칸이 없다). shared/provider-switch.ts */
  nextAgent?: ChatAgent
  /** AI를 바꾼 뒤 아직 메시지를 보내지 않았다: 화면에 대기로 보인다 (shared/background.ts shownStatus) */
  fresh?: true
  /** 다른 맥의 AI가 맡긴 대화면 그 맥의 이름 (work-in.ts) */
  from?: string
  /** 다른 맥이 연 대화면 그 기기의 id. 그 기기에 위험한 승인을 켜 주지 않았으면 "자동"까지만 돈다. 사용자가 이 맥이나 폰에서 "권한 무시"를 고르면 지운다 */
  via?: string
  /**
   * 지금 하는 일에 말을 보탠 다른 맥들의 기기 id. 위험한 승인을 켜 주지 않은 기기가 하나라도 있으면 "자동"까지만 돈다.
   * 마에로를 조작한 AI가 보낸 글이면 'ai:<보낸 대화의 모드>'가 들어가고, 그 모드보다 높게 돌지 않는다.
   * 이 맥이나 폰의 말로 새 턴이 시작되면 지운다 (chat.ts heard). 폰에는 보내지 않는다
   */
  said?: string[]
  /** 사용자가 정한 소속 (프로젝트 id나 'general'. 없으면 cwd로 계산). 목록에 보이는 자리만 정한다. 폰에는 보내지 않는다 */
  place?: string
  /** 속한 프로젝트. 폰에 보낼 때만 채운다 (폰에는 cwd를 보내지 않는다) */
  projectId?: string
  /** 직접 정한 소속이다. 폰에 보낼 때만 채운다 */
  placed?: true
  /** 오케스트레이션의 즐겨찾기 (이력 기록의 pinned). 기록이 아직 없으면(첫 응답 전) 칸이 없고, 그때는 즐겨찾기할 수 없다 */
  favorite?: boolean
  /** 즐겨찾기한 오케스트레이션의 마지막 활동 시각 (폰 목록 순서) */
  activeAt?: number
}

/**
 * 도는 턴이 지금 하는 일. CLI의 실제 신호로만 정하고, 모르면 working이다. 시각은 모두 메인이 잰 값이고 초는 화면이 센다.
 * worker·subagent: 끝나기를 기다리는 중, switching: 계정을 옮기느라 메시지를 아직 보내지 않았다,
 * compacting: 대화가 길어져 CLI가 앞 내용을 요약하고 있다 (since부터)
 */
export interface TurnActivity {
  kind: 'working' | 'thinking' | 'writing' | 'tool' | 'worker' | 'subagent' | 'approval' | 'switching' | 'compacting'
  /** 턴이 시작된 시각 */
  startedAt: number
  /** 이 도구(기다리기 포함)나 압축이 시작된 시각 */
  since?: number
  /** 도구의 짧은 이름과 한 줄 요약 (명령 전문은 담지 않는다) */
  tool?: string
  detail?: string
  /** 한동안 아무 신호가 없으면 마지막 신호의 시각 */
  quietSince?: number
}

/** 도는 서브에이전트·백그라운드 명령 하나. 폰에도 가므로 제목과 시각뿐이다 (명령 전문·프롬프트·결과 없음). title이 비면 설명이 없는 명령 */
export interface BackgroundItem {
  id: string
  kind: 'subagent' | 'command'
  title: string
  startedAt: number
}

/** chat.setSessionRules 결과. pending=진행 중인 턴이 있어 다음 턴부터 적용 */
export type SetSessionRulesResult = { ok: true; info: ChatInfo; pending: boolean } | { ok: false; reason: string }

/** chat.setModel 결과. pending=진행 중인 턴이 있어 다음 턴부터 적용 */
export type SetModelResult = { ok: true; info: ChatInfo; pending: boolean } | { ok: false; reason: string }

export interface ChatUsage {
  turns: number
  inputTokens: number
  outputTokens: number
  /** 캐시에서 읽은 입력 토큰 (Claude cache_read_input_tokens, Codex cached_input_tokens) */
  cacheReadTokens: number
  /** 캐시에 쓴 입력 토큰 (Claude만) */
  cacheWriteTokens: number
  /** Claude만 알려 준다 */
  costUsd: number
  /** 모델 왕복 수 (Claude num_turns) */
  modelTurns: number
}

/** 렌더러가 보내는 첨부 (base64 본문 포함) */
export interface AttachmentUpload {
  name: string
  mime: string
  /** base64 */
  data: string
  /** 이미지 미리보기용 작은 data URL (렌더러가 만든다) */
  thumb?: string
}

// ── 도구 권한 ────────────────────────────────────────

export type PermissionDecision = 'once' | 'deny'

// ── 숫자 비밀번호 직접 누르기 (browser_request_pin) ──

/** 어느 화면에서 누르는가: 앱 창이나 연결된 폰 */
export type PinChannel = 'mac' | 'phone'
/** 끝난 이유 코드 */
export type PinWhy = 'done' | 'done-moved' | 'cancelled' | 'timeout' | 'origin' | 'moved' | 'gone' | 'unsteady' | 'rejected' | 'held' | 'closed' | 'busy' | 'error'
export interface PinInfo {
  id: string
  /** pad: 페이지 숫자판 그림을 누른다, input: 마에로 숫자판에서 받아 칸에 넣는다 */
  mode: 'pad' | 'input'
  /** 브라우저가 알려 준 페이지 출처 */
  origin: string
  /** 대상이 다른 출처의 iframe 안이면 그 출처 */
  frameOrigin?: string
  /** 에이전트가 쓴 용도 */
  purpose: string
  digits?: number
  expiresAt: number
}
/** 숫자판 그림 한 장. 누를 때마다 새로 온다 */
export interface PinFrame {
  seq: number
  image: string
  w: number
  h: number
}
export interface PinOpened {
  info: PinInfo
  /** 이 화면만 쓰는 1회용 토큰 */
  token: string
  /** 이 화면의 이름 (pin:claimed에서 누가 맡았는지 견준다) */
  view: string
  frame: PinFrame | null
}
/** changed: 그사이 배열이 바뀌어 누르지 않았다. stale: 옛 그림을 눌러 받지 않았다 */
export interface PinPressResult {
  state: 'pressed' | 'changed' | 'stale' | 'ended'
  frame: PinFrame | null
}

// ── 사용자 화면에만 보이는 카드 (show-card.ts) ──

/** 값의 출처: 새 폰 연결 짝 코드, 키체인에 저장된 값, 명령의 출력 */
export type ShowKind = 'pair' | 'secret' | 'output'
/** 끝난 이유 코드 */
export type ShowWhy = 'connected' | 'closed' | 'timeout' | 'locked' | 'replaced' | 'failed'
/** 카드 겉면. 값은 없다 */
export interface ShowInfo {
  id: string
  kind: ShowKind
  /** output: AI가 쓴 제목 */
  title?: string
  /** secret: 변수명, output: 실행한 명령 (값처럼 보이는 조각은 가림) */
  source?: string
  /** pair: 새 폰이 있어야 하는 곳 */
  via?: 'lan' | 'tailscale'
  /** output: 0이 아닌 종료 코드 */
  exit?: number
  expiresAt: number
}
export interface ShowOpened {
  info: ShowInfo
  /** 이 화면만 쓰는 1회용 토큰 */
  token: string
  /** 이 화면의 이름 (show:seen에서 누가 봤는지 견준다) */
  view: string
}
/** "보기"나 "복사"를 누른 화면에만 가는 값 */
export interface ShowValue {
  expiresAt: number
  text?: { body: string; cut: boolean }
  /** 표준 오류. 카드에서 접어 둔다 */
  err?: { body: string; cut: boolean }
  /** qrSvg는 맥 화면에만 */
  pair?: { base: string; code: string; link: string; qrSvg?: string }
}
export type ShowCopyWhat = 'text' | 'err' | 'link' | 'code'

/** browser_fill_secret 사용 기록 한 건. 값과 글자 수는 남기지 않는다 */
export interface SecretUse {
  ts: string
  chat: string
  name: string
  /** 최상위 페이지 출처 (https://accounts.example.com) */
  site: string
  /** 입력칸이 iframe 안이면 그 iframe의 출처 */
  frame?: string
  /** filled=넣음, blocked=http 등이라 거부, site=허용된 사이트가 아니라 거부, changed=넣기 직전에 주소·칸이 바뀌어 안 넣음, error=오류 */
  result: 'filled' | 'blocked' | 'site' | 'changed' | 'error'
}

/** 비밀값마다 넣어도 되는 사이트 (설정 › 고급). 값은 없다 */
export interface SecretSitesState {
  /** 목록이 앱 밖에서 바뀌었거나 읽을 수 없다: 사용자가 확인할 때까지 어디에도 넣지 않는다 */
  broken: boolean
  /** sites가 비었으면 다음에 처음 넣는 사이트에 묶인다 */
  items: { name: string; sites: string[] }[]
}
/** 더하지 못한 까닭. shared=여러 사람이 하위 주소를 나눠 쓰는 도메인 */
export type SiteProblem = 'name' | 'site' | 'shared' | 'many' | 'broken'
export type SecretSitesResult = SecretSitesState & { problem?: SiteProblem }

/** 승인 요청: CLI가 스스로 물은 것이거나, 에이전트가 request_user_approval로 부른 것(approval) */
export interface PermissionRequest {
  id: string
  chatId: string
  chatTitle: string
  tool: string
  /** 명령, 파일 경로 등 원문 (카드의 "자세히") */
  summary: string
  /** 무엇을 하는지 쉬운 한 줄 (코드가 만든다) */
  headline?: string
  /** 에이전트가 적은 설명. 판정에 쓰지 않고 구분해 보인다 */
  agentNote?: string
  /** 거의 동시에 온 같은 묶음의 CLI 요청끼리 같은 값. 화면이 카드 한 장에 모은다 (approval에는 없다) */
  groupId?: string
  /** 에이전트가 부른 승인의 항목·금액. 카드·계좌 번호처럼 보이는 숫자는 끝 4자리만 남겨 들어온다 */
  approval?: UserApprovalInfo
  /** 시간 초과로 자동 거부되는 시각 (ms epoch) */
  expiresAt?: number
  /** 요청 시점의 폰 승인 경로 상태 (카드에 "폰 미연결" 등을 보이기 위함) */
  phone?: PhoneApprovalState
}

/** 폰 승인 경로 상태: 원격 접속 켜짐 · 연결된 폰 수 · 알림 구독 수 */
export interface PhoneApprovalState {
  remote: boolean
  devices: number
  subscriptions: number
}

/** 승인받을 동작의 종류 (request_user_approval) */
export type UserApprovalKind = 'payment' | 'send' | 'delete' | 'publish' | 'other'

/** request_user_approval 카드 내용 */
export interface UserApprovalInfo {
  kind: UserApprovalKind
  title: string
  items: { label: string; value: string }[]
  amount?: { value: number; currency: string }
  detail?: string
}

/** 승인 처리 결과 (timeout = 시간이 지나 자동 거부) */
export type PermResult = 'allow' | 'deny' | 'timeout'

/**
 * 승인 처리 내역 한 건. 폰 "승인" 탭의 내역으로 보이고 파일에도 남는다.
 * 입력한 텍스트·비밀번호 칸 여부/길이·단계 본문은 여기 들어오지 않는다 (perm-history.ts가 걸러 담는다).
 */
export interface PermHistoryEntry {
  id: string
  /** 처리된 시각 (ms epoch) */
  at: number
  /** 요청이 들어온 시각 */
  requestedAt: number
  /** mode = 폰에서 승인 모드나 규칙 한 줄의 항목을 바꿨다, rules = 폰에서 절대 규칙을 고쳤다 (요청이 아니라 바꾼 기록) */
  kind: 'settings' | 'auth' | 'tool' | 'approval' | 'mode' | 'rules'
  /** 대상 한 줄 요약 */
  target: string
  result: PermResult
  /** system = 시간 초과·대화 중지처럼 사람이 누르지 않은 경우 */
  channel: 'phone' | 'desktop' | 'system'
  chatTitle: string
  requester?: string
  reason?: string
  tool?: string
  app?: string
  pane?: string
  action?: string
  element?: string
  targetApp?: string
  danger?: boolean
  /** 카드 없이 한 일. 새 기록은 trash(휴지통으로 옮김)뿐이고 나머지는 예전 기록에만 있다 */
  auto?: 'tier' | 'trash' | 'list' | 'login' | 'mode' | 'time' | 'made'
  /** 예전 기록: 카드 없이 통과할 때의 승인 모드 */
  mode?: ApprovalMode
}

/** 대기 큐 항목: 실행 중에 Enter로 쌓아 둔 메시지 (첨부는 이미 저장되어 경로로 가진다) */
export interface QueueItem {
  id: string
  text: string
  attachments: AttachmentRef[]
  /** 이미지 생성 모드를 켜고 보낸 메시지 */
  mode?: ChatMode
  /** 사용자가 직접 쓰지 않은 메시지의 출처 (음성 대화 전달 등). text는 화면에 보일 글이 아니라 모델에 갈 원문이다 */
  source?: MessageSource
  /** 다른 맥이 보낸 말이면 그 기기의 id (ChatInfo.said). 이 맥과 폰의 말에는 없다 */
  by?: string[]
  /** sending: 실행 중인 턴에 끼워 넣는 중 (CLI에 썼고 모델이 받았다는 확인을 기다린다). 확인되면 큐에서 빠지고, 못 받았으면 지워져 다시 대기한다 */
  state?: 'sending'
}

/**
 * 사용자 말풍선 자리에 오지만 사용자가 직접 쓰지 않은 메시지의 출처.
 * auto-delivery: 작업자·서브에이전트 완료 자동 전달(자동 깨움 포함) — 화면에서는 숨기거나 작은 시스템 줄로 접는다.
 * voice-handoff: 음성 대화 전달 — 화면에는 사용자 원문 문장만 보인다.
 * mac-work: 연결한 다른 맥의 AI가 맡긴 일 — 화면에는 출처 표시와 맡긴 글만 보인다.
 * ai-typed: 마에로를 조작하던 AI가 입력창에 써서 보낸 글 — 화면에는 출처 표시와 보낸 글만 보인다. 사용자의 말로 치지 않는다.
 * 모델 입력은 그대로다 (화면 표시만 바뀐다). 판별은 shared/message-source.ts.
 */
export type MessageSource = 'auto-delivery' | 'voice-handoff' | 'mac-work' | 'ai-typed'

/** 대화 기록에 남는 첨부 정보 (본문 없음) */
export interface AttachmentRef {
  name: string
  mime: string
  size: number
  kind: 'image' | 'file'
  /** 임시 폴더에 저장된 경로 */
  path: string
  thumb?: string
}

/**
 * ChatEvent 규약 (도구 이벤트 'tool')
 * - 같은 toolId로 시작(running) → 완료(done) 또는 실패(failed) 이벤트가 온다. 짝은 toolId로만 맞춘다.
 * - 완료/실패 이벤트는 name·input이 빈 문자열일 수 있다. name으로 거르면 안 된다 (claude의 tool_result가 그렇다).
 * - 에이전트 구현(claude.ts, codex.ts)은 시작한 도구를 반드시 완료/실패로 끝낸다. 끝내지 못한 채 턴이 끝나거나
 *   중지·오류·프로세스 종료가 되면 base.ts의 finalizeTools()가 running 도구를 failed로 마무리해 내보낸다.
 * - 그래프(SessionGraph)는 이와 별개로 TTL·개수 상한 안전장치를 가진다 (lib/toolNodes.ts).
 */
export type ChatEvent =
  /** at: 보낸 시각 (epoch ms, ChatSession.emit이 찍는다. 옛 기록에는 없다) */
  /** source: 사용자가 직접 쓰지 않은 메시지의 출처. auto-delivery면 text는 전달 원문, voice-handoff면 text는 사용자 원문 문장(모델에는 전체 전달 글이 간다) */
  /** sendId: 보낸 쪽이 자기 메시지를 알아보는 id (대기 큐 항목 id와 같다). steered: 돌고 있던 턴에 끼워 넣어 전달됨. command: CLI가 스스로 처리하는 명령(/compact 등)이라 뒤에 오는 글은 답이 아니다 */
  | { type: 'user'; text: string; prepended: boolean; attachments?: AttachmentRef[]; at?: number; source?: MessageSource; sendId?: string; steered?: true; command?: true }
  | { type: 'text-delta'; msgId: string; key: string; text: string }
  /** at: 답이 끝난 시각 (epoch ms) */
  | { type: 'text'; msgId: string; key: string; text: string; at?: number }
  | { type: 'tool'; toolId: string; name: string; input: string; status: 'running' | 'done' | 'failed'; output?: string }
  /** 에이전트가 만든 이미지 파일. path는 맥 안에서만 쓰고, 폰에는 path를 빼고 인증이 필요한 url만 보낸다 */
  | { type: 'image'; id: string; name: string; path: string; prompt?: string; url?: string }
  | { type: 'error'; message: string }
  /** cut: "지금 보내기"가 끊은 턴이다. 쓰다 만 글은 답이 아니다 */
  | { type: 'turn-done'; cut?: true }
  /** mark: 대화를 가르는 자리라 얇은 선으로 그린다. clear=여기서부터 새로 시작(AI는 앞 내용을 모른다), compact=앞 내용을 요약함 */
  | { type: 'notice'; text: string; mark?: ChatMark; at?: number }

export type ChatMark = 'clear' | 'compact'

/** 대화 한 쪽 (오래된 것부터). cursor를 before로 주면 그 앞쪽을 받는다. null이면 대화의 처음이다 */
export interface ChatPage {
  events: ChatEvent[]
  cursor: number | null
  /** 이 쪽을 만든 때까지 나간 이벤트 번호. 실시간 이벤트 가운데 이보다 큰 것만 이어 붙인다 */
  seq: number
}

export interface GraphPulse {
  from: string
  to: string
  label: string
}

// ── 받아쓰기 ─────────────────────────────────────────

export type VoiceErrorCode = 'mic-denied' | 'speech-denied' | 'unsupported' | 'failed' | 'missing-helper' | 'missing-engine'

/** 받아쓰기 사건. partial은 현재 구간 전체(덮어쓰기), final은 확정된 구간 */
export type VoiceEvent =
  | { type: 'ready'; engine: 'whisper' | 'koasr' | 'tinyasr' | 'analyzer' | 'sfspeech' }
  /** 준비 중 안내. download가 있으면 모델 내려받기 진행률(0~1) */
  | { type: 'status'; message: string; download?: number }
  /** 조각으로 인식하는 엔진(Apple 말고 모두): 말하는 중인지, 인식 대기 조각 수 */
  | { type: 'activity'; speaking: boolean; pending: number }
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string }
  | { type: 'error'; code: VoiceErrorCode; message: string }
  | { type: 'stopped' }

export type VoiceStartResult = { ok: true } | { ok: false; code: VoiceErrorCode; message: string }

// ── 음성 대화 ─────────────────

export type ConvPhase = 'off' | 'starting' | 'listening' | 'thinking' | 'speaking' | 'running'

/** 앞단이 나눈 길: chat=바로 답, task=활성 세션에 넘김, act=맥 앱 조작(핸즈프리) */
export type ConvRoute = 'chat' | 'task' | 'act'

/** 대화 모드를 쓰는 곳. 한 번에 한 곳만 쓴다 */
export type ConvSource = 'mac' | 'phone'

export interface ConvChat {
  id: string
  title: string
}

export interface ConvState {
  phase: ConvPhase
  /** 폰에서 켠 대화일 때만 'phone' (맥이면 없음) */
  source?: ConvSource
  /** 핸즈프리(말로 맥 조작). 저장하지 않는다: 앱을 켤 때마다 꺼진 상태로 시작한다 */
  handsFree: boolean
  /** 핸즈프리를 켰지만 앱 조작에 필요한 것이 없다: 무엇이 필요하고 어디서 켜는지 */
  handsFreeNeed?: string
  /** 지금 맡기면 실제로 갈 세션: 고정한 대화 → 켤 때 보던(또는 넘기기로 고른) 대화 → 가장 최근 오케스트레이터. 없으면 null. 폰 대화면 폰이 연 채팅 */
  targetChatId: string | null
  /** 넘길 세션을 고정한 대화 (맥 대화에만 쓴다) */
  pin?: ConvChat
  /** 고정한 대화가 없어져 고정이 풀렸다. 다시 고정하거나 대화를 켜면 지운다 */
  pinLost?: { title: string; at: number }
  /** 맥 대화 중에 다른 대화를 보고 있다: 이 대화로 넘길지 묻는다. 답하기 전에는 넘기지 않는다 */
  switchAsk?: ConvChat
  /** 진행 중인 세션·핸즈프리 일 수 */
  running: number
  /** 준비 중 안내나 오류 */
  message?: string
  /** 마지막으로 꺼진 이유 (phase가 off일 때만). 다시 켜면 지운다 */
  ended?: ConvEnded
}

/** 대화 모드가 꺼진 이유: user=사용자가 끔(정상 종료), audio=오디오 헬퍼·마이크 끊김, timeout=준비 시간 초과, error=그 밖의 오류 */
export type ConvEndReason = 'user' | 'audio' | 'timeout' | 'error'

export interface ConvEnded {
  reason: ConvEndReason
  at: number
  message?: string
  /** 끈 순간 계속 진행 중이던 세션 작업 수 (지금 남은 수는 ConvState.running) */
  continuing: number
}

/** 어디서나 쓰는 단축키의 등록 상태 (main → renderer). summon이 null이면 꺼 두었다 */
export interface GlobalShortcutStatus {
  voice: ConvHotkeyStatus
  summon: ConvHotkeyStatus | null
}

/** 전역 단축키 하나의 등록 상태 (main → renderer) */
export interface ConvHotkeyStatus {
  /** 설정된 accelerator (예: Alt+Space) */
  accelerator: string
  /** globalShortcut 등록 성공. false면 창이 앞에 있을 때만 창 단축키로 동작한다 */
  registered: boolean
  message?: string
}

/** 대화 모드 사건 (main → renderer) */
export type ConvEvent =
  | { type: 'state'; state: ConvState }
  /** 사용자 말 (음성 인식 원문 그대로) */
  | { type: 'user'; id: number; text: string }
  /** 앞단이 소리 내어 읽은 대답 */
  | { type: 'reply'; id: number; text: string; route: ConvRoute | 'stop' | 'simple' | 'blocked' }
  /** 세션·핸즈프리 결과: full은 화면에 보이는 원문 전체, summary는 읽어 준 요약 */
  | { type: 'result'; id: number; source: 'session' | 'hands-free' | 'simple'; ok: boolean; full: string; summary: string }
  /** 오류는 아니지만 알릴 일 (예: 소리로 읽을 수 없어 글로만 답함) */
  | { type: 'notice'; message: string }
  /** 폰 대화에서 말로 핸즈프리를 켜 달라고 했다: 폰 화면에 켜기 확인을 띄운다 */
  | { type: 'hands-free-ask' }
  | { type: 'error'; message: string }

export type ConvStartResult = { ok: true } | { ok: false; message: string }

/** 음성 대화를 쓸 수 있나: macos=macOS가 낮음, device=이 Mac이 음성 인식을 지원하지 않음, helper=헬퍼가 없음(소스 빌드에서 만들지 못함) */
export type VoiceSupport = 'ok' | 'macos' | 'device' | 'helper'

export type VoiceModelErrorCode = 'consent' | 'busy' | 'cancelled' | 'network' | 'http' | 'disk' | 'hash' | 'archive'

/** 음성 모델(내려받아 쓰는 파일)의 상태 */
export interface VoiceModelView {
  state: 'absent' | 'partial' | 'downloading' | 'verifying' | 'extracting' | 'ready'
  received: number
  total: number
  /** 마지막 내려받기가 실패한 이유 (취소는 넣지 않는다) */
  error?: { code: VoiceModelErrorCode; message: string }
}

export interface VoiceChatInfo {
  support: VoiceSupport
  model: VoiceModelView
}

// ── 세션 이력 (오케스트레이션 저장·복원) ─────────────────

/** 탭에서 닫혔지만 세션 그래프에는 남는 작업자 (main → renderer). id는 list_workers와 같은 마지막 chatId */
export interface ClosedWorkerView {
  id: string
  parentId: string
  title: string
  agent: ChatAgent
  /** 닫히기 전 마지막 상태 (interrupted는 stopped로 접는다) */
  status: ChatStatus
  /** 마지막 보고 요약 */
  lastMessage: string
  /** 되살릴 CLI 세션이 있는지 (첫 응답 전에 닫히면 false) */
  resumable: boolean
  /** 완료가 지휘자에게 전달됐는지 */
  notify?: WorkerNotifyState
}

export type ReopenWorkerResult = { ok: true; info: ChatInfo } | { ok: false; reason: string }

/** 닫힌 작업자 알림 (main → renderer) */
/** 세션이 닫혔다 (작업자 닫기뿐 아니라 오케스트레이터·일반 채팅을 어느 쪽에서 닫아도 온다) */
export interface WorkerClosedNotice {
  /** 닫힌 chatId들 */
  ids: string[]
  /** 작업자면 그 오케스트레이터, 아니면 빈 문자열 */
  parentId: string
  /** auto=작업자 유예 뒤 자동, manual=그 밖 */
  by: 'auto' | 'manual'
}

export type SessionRecordStatus = ChatStatus | 'interrupted'

export interface SessionWorkerRecord {
  /** 이 작업자가 지금까지 가졌던 chatId들 (메인 대화에 남은 옛 worker_id를 새 id로 풀 때 쓴다) */
  ids: string[]
  title: string
  agent: ChatAgent
  profile: string
  cwd: string
  sessionId?: string
  model?: string
  effort?: string
  account?: ChatAccount
  ai?: AiState
  status: SessionRecordStatus
  lastMessage: string
  /** 끝나서 탭에서 닫힌 작업자. 이력에는 남고 list_workers에 "closed"로 보이며 send_to_worker로 되살린다 */
  closed?: boolean
  sessionRules?: string
  /** 완료를 지휘자에게 전달한 시각. null이면 아직 전달 전(복원 때 다시 전달), 없으면 이 기능 이전 기록(전달한 것으로 본다) */
  notifiedAt?: number | null
  /** 하던 일에 말을 보탠 다른 맥들 (ChatInfo.said) */
  said?: string[]
}

/** Claude Code 내부 Agent(옛 Task) 도구가 띄운 서브에이전트 하나. */
export type SubagentStatus = 'running' | 'done' | 'failed' | 'stopped'

export interface SubagentInfo {
  /** Agent tool_use id (toolu_...). 부모 대화 안에서 유일하다 */
  id: string
  /** CLI가 붙인 task id (system task_started). 구버전 CLI는 없다 */
  taskId?: string
  /** 이 서브에이전트를 띄운 대화(오케스트레이터 또는 작업자)의 chatId. 닫힌 작업자는 마지막 chatId */
  ownerId: string
  /** 서브에이전트가 또 띄운 경우 그 부모 서브에이전트 id */
  parentSubagentId?: string
  /** description */
  title: string
  /** subagent_type */
  kind: string
  background: boolean
  status: SubagentStatus
  startedAt: number
  endedAt?: number
  /** 프롬프트 앞부분 (비밀값 모양은 가림) */
  prompt: string
  /** 결과 요약 (task_notification.summary 또는 tool_result 앞부분) */
  result: string
  /** 서브에이전트가 부른 도구 수 */
  toolCount: number
  /** 마지막 활동 한 줄 */
  lastActivity: string
}

/** Claude가 백그라운드로 돌리는 셸 명령. 명령 전문은 담지 않는다. 저장하지 않는다 (앱을 끄면 명령도 끝난다) */
export interface BackgroundCommandInfo {
  /** Bash tool_use id */
  id: string
  /** CLI가 붙인 task id */
  taskId: string
  /** 이 명령을 띄운 대화의 chatId */
  ownerId: string
  /** 서브에이전트가 띄웠으면 그 id */
  parentSubagentId?: string
  /** 모델이 붙인 설명 (비밀값 모양은 가림). 없으면 빈 글 */
  title: string
  status: SubagentStatus
  startedAt: number
  endedAt?: number
}

/** 영속 레코드 안의 서브에이전트. owner는 소유자 작업자의 chatId 이력(ids), 빈 배열이면 메인 */
export type SessionSubagentRecord = Omit<SubagentInfo, 'ownerId'> & { owner: string[] }

/** 서브에이전트나 백그라운드 명령이 바뀜 (main → renderer). 렌더러는 chat.subagents·chat.commands로 다시 읽는다 */
export interface SubagentsNotice {
  rootId: string
}

/** 데이터 폴더의 sessions/<id>.json. 비밀값·토큰·도구 출력·대화 본문은 담지 않는다 (본문은 transcripts/<id>/, main/transcript-store.ts) */
export interface SessionRecord {
  version: 1
  kind: 'orchestration'
  id: string
  title: string
  titleAuto: boolean
  createdAt: number
  updatedAt: number
  status: SessionRecordStatus
  /** 즐겨찾기 */
  pinned: boolean
  /** 사용자가 정한 소속 (정한 적이 없으면 칸이 없다) */
  /** 이 지휘자를 연 다른 맥의 기기 id (ChatInfo.via) */
  via?: string
  /** 하던 일에 말을 보탠 다른 맥들 (ChatInfo.said) */
  said?: string[]
  place?: string
  cwd: string
  lastMessage: string
  lastMessageRole: 'assistant' | 'user'
  workerCount: number
  main: { agent: ChatAgent; profile: string; account?: ChatAccount; ai?: AiState; sessionId?: string; injectRules: boolean; permissionMode?: string; model?: string; effort?: string; sessionRules?: string }
  workers: SessionWorkerRecord[]
  /** 서브에이전트 기록 (없으면 생략). 메인 chat이 닫혀도 남는다 */
  subagents?: SessionSubagentRecord[]
}

/** 목록 표시용 요약 */
export interface SessionSummary {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  status: SessionRecordStatus
  /** 즐겨찾기 */
  pinned: boolean
  cwd: string
  /** 속한 프로젝트 (없으면 "일반"). main이 정한 소속과 cwd로 계산한다 */
  projectId?: string
  /** 직접 정한 소속이다 */
  placed?: true
  agent: ChatAgent
  profile: string
  workerCount: number
  /** 복원하면 함께 열리는 작업자 수 (닫힌 작업자 제외). 폰의 열린 세션 상한 계산용 */
  openWorkerCount: number
  lastMessage: string
  lastMessageRole: 'assistant' | 'user'
  restorable: boolean
  /** restorable이 false인 이유 */
  problem?: string
  /** 이미 열려 있으면 그 오케스트레이터 chatId */
  openChatId?: string
}

// ── 일반 채팅 기록 (폰 "채팅" 탭) ─────────────────────

/** 일반 채팅 기록의 메시지 하나 (사용자 글·에이전트 최종 답만. 도구·첨부·이미지는 담지 않는다) */
export interface ChatLogMessage {
  role: 'user' | 'assistant'
  text: string
  at: number
  /** 사용자가 직접 쓰지 않은 사용자 자리 메시지 (목록 제목·미리보기에서 빼고, 화면에서는 숨기거나 접는다) */
  source?: MessageSource
}

/** 데이터 폴더의 chats/<id>.json. 비밀값 모양은 가려서 담는다. cwd·profile·sessionId는 맥 안에서만 쓴다 */
export interface ChatLogRecord {
  version: 1
  id: string
  agent: ChatAgent
  profile: string
  cwd: string
  title: string
  /** 사용자가 직접 정한 이름이다 (자동 제목이 덮어쓰지 않는다) */
  named?: true
  /** 즐겨찾기 (예전 기록에는 칸이 없다) */
  favorite?: true
  /** 사용자가 정한 소속 (정한 적이 없으면 칸이 없다) */
  place?: string
  /** 다른 맥의 AI가 맡긴 대화면 그 맥의 이름 */
  from?: string
  /** 이 대화를 연 다른 맥의 기기 id (ChatInfo.via) */
  via?: string
  /** 하던 일에 말을 보탠 다른 맥들 (ChatInfo.said) */
  said?: string[]
  createdAt: number
  updatedAt: number
  sessionId?: string
  model?: string
  effort?: string
  /** 사용자가 계정을 바꾼 상태 (Claude만. 예전 기록에는 칸이 없다) */
  account?: ChatAccount
  /** AI를 바꾼 상태 (바꾼 적이 없으면 칸이 없다) */
  ai?: AiState
  /** CLI 자체 대화 기록에서 가져온 채팅 (이 기능 이전 기록 백필, chat-import.ts) */
  imported?: boolean
  sessionRules?: string
  /** 새로 시작·요약한 자리 (없으면 칸이 없다) */
  marks?: { kind: ChatMark; text: string; at: number }[]
  messages: ChatLogMessage[]
}

/** 목록 표시용 (폰에 그대로 간다: 경로·세션 id 없음. 프로필은 이름만) */
export interface ChatLogSummary {
  id: string
  agent: ChatAgent
  profile: string
  /** 속한 프로젝트 (없으면 "일반") */
  projectId?: string
  /** 직접 정한 소속이다 */
  placed?: true
  title: string
  /** 이 일을 맡긴 다른 맥의 이름 */
  from?: string
  /** 사용자가 직접 정한 이름이다 (자동 제목이 덮어쓰지 않는다) */
  named?: true
  /** 즐겨찾기 */
  favorite?: true
  createdAt: number
  updatedAt: number
  count: number
  lastText: string
  lastRole: 'assistant' | 'user'
  /** 지금 열려 있으면 그 chatId */
  openChatId?: string
  /** 열린 대화의 상태 (닫혀 있으면 없음) */
  status?: ChatStatus
  /** CLI 맥락까지 이어갈 수 있는지 (첫 응답 전에 끝났으면 false: 글만 보고 새로 시작) */
  resumable: boolean
  /** CLI 기록에서 가져온 채팅이면 true (폰 목록에 "가져옴" 표시) */
  imported?: boolean
}

/** 즐겨찾기 켜고 끄기 결과 */
export type FavoriteResult = { ok: true } | { ok: false; reason: string }

export type HistoryRestoreResult =
  | { ok: true; main: ChatInfo; workers: ChatInfo[]; alreadyOpen: boolean; warnings: string[] }
  | { ok: false; reason: string }

// ── 남은 한도 ────────────────────────────────────────

export type UsageAgent = 'claude' | 'codex' | 'gemini'

/** 한도 창 하나 (예: 5시간, 주간) */
export interface UsageWindow {
  id: string
  label: string
  /** 사용한 비율 0~100. 모르면 null */
  usedPercent: number | null
  /** 초기화 시각 (epoch ms). 모르면 null */
  resetsAt: number | null
  /** 자세히 보기에만 보이고 요약(가장 많이 쓴 창·색)에서는 빼는 창 (예: agy 안의 Claude·GPT 모델 한도) */
  aside?: boolean
}

/**
 * 에이전트 하나의 한도 상태.
 * ok=값을 얻음, unavailable=이 CLI에서는 얻을 방법이 없음, login-required=로그인 전, error=조회 실패
 */
export interface AgentUsage {
  agent: UsageAgent
  state: 'ok' | 'unavailable' | 'login-required' | 'error' | 'pending'
  windows: UsageWindow[]
  /** 초기화 시각이 지나 지금 값을 모르는 창 (마지막으로 본 값 그대로). 값으로 보이지 않고 "초기화됨"이라고만 알린다 */
  expired?: UsageWindow[]
  plan?: string
  /** 한도에 도달했거나 CLI가 거절 상태라고 알린 경우 */
  limitReached?: boolean
  /** 사람이 읽는 설명 (확인 불가 이유 등) */
  note?: string
  /** 값을 가져온 시각 (epoch ms). 한 번도 못 가져왔으면 null */
  fetchedAt: number | null
  /** 값의 출처 (표시용) */
  source: string
  /** 이 값이 어느 계정의 것인지 (프로필 이름). Claude만 */
  account?: string
  /** 지금 이 계정의 한도를 확인하는 중 */
  checking?: boolean
  /** 다른 계정의 마지막 값. 새로 조회하지 않는다. Claude만 */
  others?: AccountUsage[]
}

export interface AccountUsage {
  account: string
  windows: UsageWindow[]
  /** AgentUsage.expired와 같다 */
  expired?: UsageWindow[]
  limitReached: boolean
  fetchedAt: number
}

export type UsageSnapshot = Record<UsageAgent, AgentUsage>

// ── 모델 선택지 (목록과 함수는 shared/models.ts) ──
/** 선택지 하나. value가 빈 문자열이면 "CLI 기본값" (플래그를 넘기지 않는다) */
export interface ModelOption {
  value: string
  label: string
}

export interface AgentModels {
  models: ModelOption[]
  /** 목록에는 보이지 않지만 저장된 값으로는 계속 읽히는 옛 값 (Claude 이전 버전 id·별칭 opus 등) */
  legacy?: ModelOption[]
  /** 새 세션이 처음부터 쓰는 모델. 없으면 CLI 기본값 */
  defaultModel?: string
  /** 예전 defaultModel. 이 값으로 저장된 세션은 복원할 때 지금 defaultModel로 올린다 (upgradeDefaultModel) */
  previousDefaults?: string[]
  /** 추론 수준(effort). 빈 배열이면 이 에이전트는 effort를 고를 수 없다 */
  efforts: ModelOption[]
}

export type AgentModelCatalog = Record<ChatAgent, AgentModels>

/** AI별로 고른 새 대화 기본값. 고르지 않은 것은 칸이 없다 */
export type ModelDefaults = Partial<Record<'claude' | 'codex' | 'gemini', { model?: string; effort?: string }>>

export interface IdeApi {
  models: {
    /** 지금 쓰는 모델 선택지 (Gemini는 백엔드별: agy면 `agy models` 목록) */
    list(): Promise<AgentModelCatalog>
    /** 뒤에서 `agy models`를 다시 읽어 목록이 바뀌면 */
    onChanged(cb: (c: AgentModelCatalog) => void): () => void
  }
  usage: {
    get(): Promise<UsageSnapshot>
    /** 지금 다시 조회한다 (Claude는 아주 짧은 요청 한 번을 보낸다) */
    refresh(): Promise<UsageSnapshot>
    /** Gemini 로그인 상태만 다시 본다 (로그인 터미널을 연 뒤 확인용). Claude 프로브는 보내지 않는다 */
    geminiRecheck(): Promise<AgentUsage>
    onUpdate(cb: (s: UsageSnapshot) => void): () => void
  }
  /** 맥 자원 보기 (읽기만) */
  resource: {
    /** 마지막으로 잰 값. 아직 없으면 null */
    get(): Promise<ResourceSnapshot | null>
    /** 이 창이 보는 정도를 알린다. 재는 간격이 여기에 달렸다 */
    watch(w: ResourceWatch): void
    onUpdate(cb: (s: ResourceSnapshot) => void): () => void
  }
  remote: {
    status(): Promise<RemoteStatus>
    setEnabled(on: boolean): Promise<RemoteStatus>
    links(): Promise<RemoteLink[]>
    /** 토큰을 새로 만들고 이전 토큰·기기를 모두 폐기한다 */
    regenerate(): Promise<RemoteStatus>
    /** 등록된 폰에 테스트 알림을 보낸다 (내용 없는 알림) */
    pushTest(): Promise<RemoteStatus>
    /** 아이폰 앱 알림 키(애플 푸시)가 키체인에 있는가. 키 내용은 화면으로 오지 않는다 */
    appPushKey(): Promise<AppPushKeyResult>
    /** .p8 파일을 고르게 해서 등록한다. 고르지 않으면 null. keyId를 비우면 파일 이름에서 읽는다 */
    setAppPushKey(keyId: string, team: string): Promise<AppPushKeyResult | null>
    removeAppPushKey(): Promise<AppPushKeyResult>
    /** 접속 모드·포트·이름 변경 (main이 형식을 검사하고, 켜져 있으면 다시 띄운다) */
    setConfig(patch: Partial<RemoteConfig>): Promise<RemoteStatus>
    /** "폰 연결": 1회용 짝 코드(5분)와 QR */
    pairStart(): Promise<RemotePairing>
    pairCancel(): Promise<RemoteStatus>
    /** "다른 맥 연결" 링크를 만들어 클립보드에 넣는다. 링크는 돌려주지 않는다 */
    macLinkCopy(): Promise<{ expiresAt: number }>
    macLinkCancel(): Promise<RemoteStatus>
    devices(): Promise<RemoteDevice[]>
    /** 기기 해지 (그 기기 연결도 바로 끊는다) */
    revokeDevice(id: string): Promise<RemoteDevice[]>
    /** 연결된 맥의 파일 보기·터미널을 켜고 끈다. 터미널을 켤 때는 메인이 Touch ID나 맥 암호를 받는다. 확인하지 못하면 ok가 false다 */
    grantDevice(id: string, what: MacGrant, on: boolean): Promise<{ ok: boolean; devices: RemoteDevice[] }>
    /** 폰의 Face ID 잠금(채팅 목록)을 모두 해제한다 */
    clearPhoneLock(): Promise<RemoteStatus>
    /** 로컬 CA 지문과 CA 받기 페이지 QR */
    caInfo(): Promise<RemoteCaInfo>
    /** 접속 로그 최신순 */
    accessLog(): Promise<RemoteAccessEntry[]>
    onStatus(cb: (s: RemoteStatus) => void): () => void
  }
  /** 시작 복원 안내 한 줄. 한 번만 돌려준다 (없으면 null) */
  startNotice(): Promise<string | null>
  pty: {
    spawn(req: SpawnRequest): Promise<SpawnResult>
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    kill(id: string): void
    /** 셸 터미널에서 지금 앞에 도는 프로그램 이름. 셸이 쉬고 있거나 셸이 아니거나 알 수 없으면 null */
    foreground(id: string): Promise<string | null>
    /** 살아 있는 터미널 (화면을 새로고침했을 때 다시 붙인다) */
    list(): Promise<SpawnResult[]>
    /** 최근 출력. seq까지의 onData 조각은 이미 들어 있다. 끝난 터미널이면 null */
    screen(id: string): Promise<{ tail: string; seq: number } | null>
    onData(cb: (id: string, data: string, seq: number) => void): () => void
    onExit(cb: (id: string, code: number) => void): () => void
    /** 연결된 다른 맥이 이 맥에 새 터미널을 열었다 */
    onOpened(cb: (s: SpawnResult) => void): () => void
    /** 다른 맥이 함께 보는 터미널들 */
    shared(): Promise<TermShare[]>
    onShared(cb: (l: TermShare[]) => void): () => void
    /** 창 크기를 다시 이 맥 화면이 정한다 */
    takeSize(id: string): void
  }
  rules: {
    get(projectDir: string): Promise<RulesInfo>
    /** base는 읽은 글의 버전. 그사이 다른 쪽에서 바뀌었으면 저장하지 않고 ok: false와 지금 글을 준다 */
    save(scope: 'global' | 'project', projectDir: string, text: string, base: string): Promise<RulesSaveResult>
    /** 이 창이나 폰에서 규칙이 저장됐다. 다시 읽으면 된다 */
    onChanged(cb: () => void): () => void
  }
  profiles: {
    list(): Promise<ProfilesState>
    add(agent: ChatAgent, name: string): Promise<ProfilesState>
    /** 쓸 계정을 고른다. 앱 전체가 바뀐다 (이미 있는 대화는 다음 메시지부터) */
    setActive(agent: ChatAgent, name: string): Promise<ProfilesState>
    /** 계정마다 로그인한 사람 (각 CLI의 공식 명령으로 확인한다. 모델은 부르지 않는다) */
    names(): Promise<AccountNames>
    /** 프로필이 추가됐거나 쓰는 계정이 바뀌었다 (폰에서 바꾼 것도) */
    onChanged(cb: () => void): () => void
  }
  /** 프로젝트 목록 (shared/projects.ts). 폴더·파일·대화는 지우지 않는다 */
  projects: {
    list(): Promise<ProjectsState>
    /** 폴더 고르기 창을 띄워 추가한다. 취소하면 null */
    pick(): Promise<ProjectResult | null>
    /** 이름만 받아 기본 작업 폴더 아래에 새 폴더로 만든다 */
    create(name: string): Promise<ProjectResult>
    update(id: string, patch: ProjectPatch): Promise<ProjectResult>
    /** 목록에서만 뺀다 */
    remove(id: string): Promise<ProjectResult>
    /** 폴더 고르기 창을 띄워 이 프로젝트가 신뢰하는 폴더에 넣는다. 취소하면 null */
    trustPick(id: string): Promise<ProjectResult | null>
    /** 신뢰하는 폴더에서 뺀다 */
    untrust(id: string, path: string): Promise<ProjectResult>
    onChanged(cb: () => void): () => void
  }
  /** 다른 회사 AI의 설치·로그인·결제 상태 (켜고 끄기는 settings의 acpAgents) */
  acp: { status(): Promise<AcpStatus[]> }
  settings: {
    get(): Promise<AppSettings>
    set(patch: Partial<AppSettings>): Promise<AppSettings>
    /** 앱 메뉴의 "설정…"(⌘,)을 눌렀다 */
    onOpen(cb: () => void): () => void
  }
  /** 첫 실행 화면과 준비 상태 확인. 앱 창에서만 된다 */
  firstRun: {
    /** 띄울 단계. 끝났거나 이미 쓰던 사용자면 null */
    get(): Promise<FirstRunStep | null>
    setStep(step: FirstRunStep): Promise<void>
    /** 끝까지 봤거나 건너뛰었다. 다시 보기를 닫을 때도 부른다 */
    done(): Promise<void>
    check(tool: SetupTool): Promise<SetupState>
    optional(): Promise<OptionalState>
    /** CLI의 로그인을 시작하고, 끝나면 다시 확인한 상태를 돌려준다 */
    login(tool: SetupTool): Promise<SetupState>
    cancelLogin(tool: SetupTool): Promise<void>
    /** 도움말 메뉴의 "사용법 보기" */
    onGuide(cb: () => void): () => void
  }
  /** 마에로 다시 시작 (명령 팔레트) */
  restart: {
    plan(): Promise<RestartPlan>
    run(): Promise<RestartAnswer>
  }
  /** 앱 업데이트. 앱 창에서만 된다 (폰·에이전트 경로는 없음) */
  update: {
    get(): Promise<UpdateState>
    check(): Promise<void>
    download(): Promise<void>
    restart(confirmed: boolean): Promise<UpdateRestart>
    onState(cb: (s: UpdateState) => void): () => void
  }
  shortcuts: {
    status(): Promise<GlobalShortcutStatus>
    onStatus(cb: (s: GlobalShortcutStatus) => void): () => void
    /** 앱 메뉴나 내장 브라우저에서 눌렀다: 화면이 맡는 동작을 한다 */
    onRun(cb: (id: RendererShortcut) => void): () => void
    /** 설정에서 새 키를 받는 동안 전역 단축키와 메뉴 단축키를 멈춘다 */
    recording(on: boolean): void
  }
  /** AI가 computer_*로 마에로를 조작하는 동안의 잠금 (main/self-guard.ts) */
  guard: {
    /** 보호된 부품을 잠그고 비밀값을 가린 뒤 ack로 답한다. drawn: 가린 화면이 그려졌다 */
    onLock(cb: (id: number) => void): () => void
    /** 밀린 입력을 다 처리했으면 ack로 답한다 */
    onSettle(cb: (id: number) => void): () => void
    onUnlock(cb: () => void): () => void
    /** 막힌 일. text가 있으면 사용자에게 알린다 */
    onRefused(cb: (what: string, text: string) => void): () => void
    /** 막힌 것이 있었고 이제 다 풀렸다 */
    onFree(cb: () => void): () => void
    ack(id: number, drawn: boolean): void
  }
  chat: {
    open(req: ChatOpenRequest): Promise<ChatInfo>
    /** ai: AI가 마에로를 조작하며 쓴 글이 들어 있다 (출처를 더 엄하게 적을 때만 쓴다) */
    send(id: string, text: string, attachments?: AttachmentUpload[], mode?: ChatMode, ai?: boolean): Promise<void>
    /** 대기 큐에 쌓는다 (실행 중일 때) */
    enqueue(id: string, text: string, attachments?: AttachmentUpload[], mode?: ChatMode, ai?: boolean): Promise<void>
    queue(id: string): Promise<QueueItem[]>
    queueRemove(id: string, itemId: string): void
    /** 에이전트가 만든 이미지를 data URL로 읽는다 (허용 폴더 밖이면 null) */
    imageData(path: string): Promise<string | null>
    /** 채팅에 보인 이미지·파일을 저장 대화상자로 내보낸다 (허용 폴더 안 파일만). 저장했으면 true */
    saveFile(path: string): Promise<boolean>
    /** 채팅에 보인 이미지를 클립보드에 복사한다 (허용 폴더 안 이미지만) */
    copyImage(path: string): Promise<boolean>
    queueMove(id: string, itemId: string, delta: -1 | 1): void
    /** 실행 중인 턴을 중단하고 그 항목을 바로 보낸다 */
    queueSendNow(id: string, itemId: string): Promise<void>
    onQueue(cb: (id: string, items: QueueItem[]) => void): () => void
    stop(id: string): void
    close(id: string): void
    list(): Promise<ChatInfo[]>
    history(id: string): Promise<ChatEvent[]>
    /** 재시작 전 대화까지 포함한 한 쪽 (최근 것부터 거꾸로). 없는 대화면 null */
    page(id: string, before?: number): Promise<ChatPage | null>
    /** seq: 이벤트 번호 (page의 seq와 견준다) */
    onEvent(cb: (id: string, ev: ChatEvent, seq: number) => void): () => void
    onInfo(cb: (info: ChatInfo) => void): () => void
    /** 지금 하는 일이 바뀌었다 (null이면 도는 턴이 없다). 대화 정보의 activity와 같은 값 */
    onActivity(cb: (id: string, activity: TurnActivity | null) => void): () => void
    onPulse(cb: (p: GraphPulse) => void): () => void
    /** 작업자가 자동·수동으로 닫혔을 때 (탭 제거와 알림용) */
    onWorkerClosed(cb: (n: WorkerClosedNotice) => void): () => void
    /** 이 대화를 보고 있는지·입력창에 쓰던 글이 있는지 알린다 (자동 닫기가 사용 중인 탭을 닫지 않게) */
    /** 작업자 탭을 닫는다 (실행 중이면 중지하고 닫는다. 기록은 이력에 남는다) */
    closeWorker(id: string): Promise<boolean>
    /** 끝난 작업자를 모두 닫는다 (rootId를 주면 그 오케스트레이터 것만). 닫은 개수 */
    closeFinished(rootId?: string): Promise<number>
    /** 탭은 닫혔지만 세션 그래프에 남길 작업자 목록 (한 오케스트레이터 것) */
    closedWorkers(rootId: string): Promise<ClosedWorkerView[]>
    /** 닫힌 작업자를 같은 CLI 세션으로 다시 연다 (send_to_worker 되살림과 같은 경로, 메시지는 보내지 않는다) */
    reopenWorker(rootId: string, id: string): Promise<ReopenWorkerResult>
    /** 이 오케스트레이션(메인과 모든 작업자)의 서브에이전트 목록 */
    subagents(rootId: string): Promise<SubagentInfo[]>
    /** 이 오케스트레이션(또는 채팅)의 백그라운드 셸 명령 (메인·작업자) */
    commands(rootId: string): Promise<BackgroundCommandInfo[]>
    onSubagents(cb: (n: SubagentsNotice) => void): () => void
    /** 이 오케스트레이션 작업자(살아 있는 것·닫힌 것)의 완료 전달 상태: worker id → 상태 (끝나지 않은 작업자는 없다) */
    workerNotify(rootId: string): Promise<Record<string, WorkerNotifyState>>
    onWorkerNotify(cb: (n: WorkerNotifyNotice) => void): () => void
    presence(id: string, p: { viewing?: boolean; draft?: boolean; visible?: boolean }): void
    /** 맥 알림을 눌렀다: 이 대화를 화면에 연다 */
    onReveal(cb: (id: string) => void): () => void
    /** 이 대화의 입력창에서 "/"로 고를 수 있는 명령 (shared/slash-commands.ts) */
    slash(id: string): Promise<SlashList>
    /** 세션의 모델·추론 수준을 바꾼다 (다음 턴부터. 빈 값=기본) */
    setModel(id: string, model: string, effort: string): Promise<SetModelResult>
    /** 이 대화를 다른 AI로 이어 간다. pending=하던 턴이나 백그라운드 명령이 끝난 뒤 바뀐다 */
    switchAgent(id: string, agent: string, model: string, effort: string): Promise<SwitchAgentResult>
    /** 뒤에서 도는 명령을 멈추고 고른 계정으로 지금 바꾼다. shown: 사용자에게 멈춘다고 보여 준 것의 id (그 밖의 것이 돌면 거절한다) */
    moveNow(id: string, shown: string[]): Promise<MoveNowResult>
    /** 바꿔 갈 수 있는 AI와, 지금 고를 수 없는 까닭 */
    aiChoices(): Promise<AiChoice[]>
    /** 이 세션에만 적용되는 규칙을 바꾼다 (다음 턴부터. 빈 글=해제, 10000자 상한) */
    setSessionRules(id: string, rules: string): Promise<SetSessionRulesResult>
    /** 열린 채팅·지휘자·작업자의 이름을 바꾼다 (shared/chat-title.ts 규칙) */
    rename(id: string, title: string): Promise<ChatRenameResult>
    /** 목록에서 보이는 프로젝트를 정한다 (프로젝트 id나 'general', null이면 작업 폴더로 계산). 작업 폴더와 권한은 그대로다 */
    move(id: string, place: string | null): Promise<MoveResult>
  }
  /** 일반 채팅 목록 (폰 "채팅" 탭과 같은 기록) */
  chatLogs: {
    list(): Promise<ChatLogSummary[]>
    /** 저장된 채팅의 이름을 바꾼다 (열려 있으면 열린 대화도 함께) */
    rename(id: string, title: string): Promise<ChatRenameResult>
    /** 저장된 채팅을 다른 프로젝트에 보이게 한다 (열려 있으면 열린 대화도 함께) */
    move(id: string, place: string | null): Promise<MoveResult>
    /** 즐겨찾기 켜고 끄기. 마지막 활동 시각은 그대로다 */
    favorite(id: string, on: boolean): Promise<FavoriteResult>
    /** 열려 있으면 그 대화, 아니면 이어 갈 수 있게 연다 (프로세스는 첫 메시지 때 뜬다) */
    open(id: string): Promise<{ ok: true; info: ChatInfo; alreadyOpen: boolean } | { ok: false; reason: string }>
    /** 채팅을 지운다 (열려 있으면 끝내고 휴지통으로). 실행 중이면 거부한다 */
    remove(id: string): Promise<{ ok: true } | { ok: false; reason: string }>
    /** 방금 지운 채팅을 되살린다 */
    undelete(id: string): Promise<{ ok: true } | { ok: false; reason: string }>
    onChanged(cb: () => void): () => void
  }
  /** 글 조각 저장소(규칙·프롬프트). 입력 검사는 main이 한다 (shared/snippets.ts) */
  snippets: {
    /** 최근 사용순. kind를 주면 그 종류만 */
    list(kind?: SnippetKind): Promise<Snippet[]>
    /** id가 없으면 새로 만들고, 있으면 이름·내용을 고친다 */
    save(input: SnippetInput): Promise<SnippetSaveResult>
    remove(id: string): Promise<boolean>
    /** 가져오기·복사·입력창 넣기를 했다고 알린다 (최근 사용순) */
    touch(id: string): Promise<boolean>
    /** 데스크톱이나 폰에서 바뀌면 */
    onChanged(cb: () => void): () => void
  }
  history: {
    list(): Promise<SessionSummary[]>
    /** 클릭했을 때만 부른다. 프로세스 없이 휴면 세션을 만들고 첫 메시지 때 --resume으로 이어 간다 */
    restore(id: string): Promise<HistoryRestoreResult>
    /** 휴지통으로 옮긴다 (요약과 본문). undelete로 되살린다 */
    remove(id: string): Promise<void>
    undelete(id: string): Promise<boolean>
    /** pinned는 즐겨찾기다 */
    patch(id: string, p: { title?: string; pinned?: boolean }): Promise<void>
    /** 저장된 오케스트레이션을 다른 프로젝트에 보이게 한다 (열려 있으면 열린 대화도 함께) */
    move(id: string, place: string | null): Promise<MoveResult>
    /** 이력이 바뀌면 (새 기록·삭제·이름 변경, 오케스트레이션을 열거나 닫음) */
    onChanged(cb: () => void): () => void
  }
  permissions: {
    respond(requestId: string, decision: PermissionDecision): void
    /** 승인 모드와 규칙 한 줄의 항목. 이 창과 연결된 폰에서 바꾼다 (chatId가 null이면 기본 모드) */
    modes(): Promise<ApprovalModeState>
    setMode(mode: ApprovalMode, chatId: string | null): Promise<ApprovalModeState>
    setAsk(what: AskToggle, on: boolean): Promise<ApprovalModeState>
    onModes(cb: (s: ApprovalModeState) => void): () => void
    /** 비밀값 최근 사용 기록 */
    secretUses(limit?: number): Promise<SecretUse[]>
    /** 비밀값마다 넣어도 되는 사이트. 바꾸는 것은 이 창에서만 된다 */
    secretSites(): Promise<SecretSitesResult>
    addSecretSite(name: string, site: string): Promise<SecretSitesResult>
    removeSecretSite(name: string, site: string): Promise<SecretSitesResult>
    /** 앱 밖에서 바뀐 목록을 보고 그대로 쓰기로 했다 */
    trustSecretSites(): Promise<SecretSitesResult>
    /** 처리 안 된 요청 목록 (창을 새로 고친 뒤 복원) */
    pending(): Promise<PermissionRequest[]>
    onRequest(cb: (req: PermissionRequest) => void): () => void
    /** 요청이 끝났거나(다른 곳에서 처리·중지) 취소됨 */
    onResolved(cb: (requestId: string) => void): () => void
    /** 맥 알림을 눌렀다: 이 요청들의 카드를 맨 앞에 펼친다 */
    onReveal(cb: (requestIds: string[]) => void): () => void
  }
  /** 사용자 화면에만 보이는 카드 */
  show: {
    pending(): Promise<ShowInfo[]>
    open(id: string): Promise<ShowOpened>
    reveal(id: string, token: string): Promise<ShowValue>
    /** 맥이 클립보드에 넣는다 (값은 돌려주지 않는다) */
    copy(id: string, token: string, what: ShowCopyWhat): Promise<{ ok: boolean }>
    close(id: string, token: string): Promise<{ ok: true }>
    onRequest(cb: (info: ShowInfo) => void): () => void
    onSeen(cb: (id: string, view: string) => void): () => void
    onResolved(cb: (id: string, why: ShowWhy) => void): () => void
  }
  /** 숫자 비밀번호 직접 누르기 */
  pin: {
    pending(): Promise<PinInfo[]>
    open(id: string): Promise<PinOpened>
    press(id: string, token: string, seq: number, x: number, y: number): Promise<PinPressResult>
    digits(id: string, token: string, value: string): Promise<{ ok: boolean }>
    done(id: string, token: string): Promise<{ ok: true }>
    cancel(id: string, token: string): Promise<{ ok: true }>
    onRequest(cb: (info: PinInfo) => void): () => void
    /** 한 화면이 먼저 눌러 맡았다. view가 내 것이 아니면 닫는다 */
    onClaimed(cb: (id: string, view: string) => void): () => void
    onResolved(cb: (id: string, why: PinWhy) => void): () => void
  }
  dialog: {
    pickFolder(start?: string): Promise<string | null>
    /** 첨부할 파일을 여러 개 고른다 (본문 base64) */
    pickFiles(): Promise<{ name: string; size: number; data: string | null }[]>
  }
  voice: {
    start(): Promise<VoiceStartResult>
    /** 받아쓰기를 멈춘다. discard면 아직 인식 중인 조각을 버리고 더 넣지 않는다 (채팅을 보낼 때) */
    stop(opts?: { discard?: boolean }): void
    onEvent(cb: (ev: VoiceEvent) => void): () => void
    /** 받아쓰기 용어 파일(Whisper initial prompt)을 기본 편집기로 연다 */
    openWords(): void
    /** 엔진마다 쓸 수 있는지와 모델 내려받기 상태 */
    engines(): Promise<DictationEngineView[]>
    installModel(engine: DictationEngine): void
    cancelModel(engine: DictationEngine): void
    /** 내려받은 모델을 지운다. 못 지우면 까닭이 상태의 error로 온다 */
    removeModel(engine: DictationEngine): void
    onEngines(cb: (v: DictationEngineView[]) => void): () => void
  }
  conversation: {
    /** targetChatId: 일을 넘길 세션(포커스된 채팅). 없으면 main이 가장 최근 오케스트레이터를 고른다 */
    start(targetChatId: string | null): Promise<ConvStartResult>
    stop(): void
    state(): Promise<ConvState>
    /** 지금 보고 있는 창의 대화 (터미널이거나 없으면 null). 대화 모드가 켜져 있으면 넘길 세션은 그대로 두고 묻는다 */
    setView(chatId: string | null): void
    /** switchAsk에 답한다: true면 그 대화로 넘기고, false면 이번 대화 동안 그 대화는 다시 묻지 않는다 */
    answerSwitch(chatId: string, move: boolean): Promise<ConvState>
    /** 넘길 세션을 이 대화에 고정한다. null이면 푼다. 열린 최상위 대화만 된다 */
    setPin(chatId: string | null): Promise<ConvState>
    setHandsFree(on: boolean): Promise<ConvState>
    onEvent(cb: (ev: ConvEvent) => void): () => void
    /** 전역 단축키(기본 Option+Space)가 눌렸다 → 렌더러가 포커스된 채팅을 대상으로 켜고 끈다 */
    onHotkey(cb: () => void): () => void
    hotkeyStatus(): Promise<ConvHotkeyStatus>
    onHotkeyStatus(cb: (s: ConvHotkeyStatus) => void): () => void
  }
  /** 음성 대화 준비: 쓸 수 있는지, 음성 모델 내려받기 */
  voiceChat: {
    info(): Promise<VoiceChatInfo>
    /** 모델 사용 조건 전문 (OpenRAIL-M) */
    license(): Promise<string>
    /** 사용 조건에 동의하고 내려받는다. fresh면 있던 것을 지우고 처음부터. 끝까지 기다리지 않는다: 진행은 onModel로 온다 */
    install(fresh?: boolean): void
    cancel(): void
    /** 내려받은 모델을 지운다 */
    remove(): Promise<VoiceModelView>
    onModel(cb: (m: VoiceModelView) => void): () => void
  }
  /** 시스템 설정의 개인정보 보호 화면을 연다 */
  openPrivacySettings(pane: 'microphone' | 'speech'): void
  browser: {
    setBounds(b: Bounds | null): void
    navigate(url: string): void
    back(): void
    forward(): void
    reload(): void
    /** 구글이 로그인을 막은 화면에서, 원래 가려던 사이트를 앱 밖 브라우저로 연다 (주소는 메인이 정한다) */
    openOutside(): void
    onState(cb: (s: BrowserState) => void): () => void
    onAgent(cb: (a: BrowserAction) => void): () => void
    onTabs(cb: (tabs: BrowserTab[]) => void): () => void
    selectTab(id: string): void
    closeTab(id: string): void
    newTab(): void
    stop(): void
    /** 확대: 0.1, -0.1, 0(100%) */
    zoom(step: number): void
    find(text: string, forward: boolean): void
    stopFind(): void
    onFound(cb: (r: { active: number; total: number }) => void): () => void
    onCommand(cb: (c: BrowserCommand) => void): () => void
    /** 에이전트 탭 넘겨받기(true)·돌려주기(false) */
    hold(tabId: string, on: boolean): void
    /** 지금 화면의 정지 그림 (메뉴가 페이지 위에 뜨는 동안 대신 보인다) */
    freeze(): Promise<string | null>
    openDownloads(): void
    /** 방문 기록·북마크 (사용자 탭 전용) */
    library(query: string): Promise<BrowserLibrary>
    suggest(query: string): Promise<BrowserSuggestion[]>
    toggleBookmark(): void
    removeBookmark(id: string): void
    removeVisit(id: string): void
    clearVisits(): void
    configureHistory(p: { on?: boolean; days?: number }): void
    onLibrary(cb: () => void): () => void
  }
}

// ── 폰 위젯 (아이폰 앱, 읽기 전용) ──
/** 위젯 토큰 목록 항목 (해시·원문 없음) */
export interface WidgetTokenInfo {
  id: string
  name: string
  createdAt: number
  /** 마지막으로 요약을 읽은 시각 (없으면 null) */
  lastUsedAt: number | null
}

/** 위젯 토큰 발급 결과: 원문은 이 한 번만 보인다 */
export interface WidgetTokenIssued {
  info: WidgetTokenInfo
  token: string
  /** 위젯에 넣을 서버 주소 후보 (Tailscale·자체 원격 모드 주소) */
  urls: string[]
}

/** 위젯에서 고르는 대화 상대. id는 기록 id(ChatInfo.thread)라서 맥을 다시 켜도 그대로다 */
export interface WidgetPeer {
  id: string
  kind: 'chat' | 'orchestrator'
  agent: ChatAgent
  /** 앱 잠금이 켜져 있으면 없다 */
  title?: string
  favorite: boolean
  status: ChatStatus
  /** 지금 도는 수: 오케스트레이션이면 작업자까지 */
  running: number
  /** 대기 중인 승인 수: 오케스트레이션이면 작업자까지 */
  approvals: number
  /** 마지막 답 한 줄. 앱 잠금이 켜져 있거나 답이 없으면 없다 */
  last?: string
  /** 마지막 활동 시각 */
  at: number
}

/** GET /api/widget/summary 응답. 경로·명령·규칙·토큰은 없다 */
export interface WidgetSummary {
  v: 1
  /** 이 위젯의 폰이 앱 잠금을 켰다: 제목과 답을 빼고 보낸다 */
  locked: boolean
  /** 열린 대화 가운데 도는 수 (지휘자·작업자·채팅 모두) */
  running: number
  /** 대화 상대: 즐겨찾기 먼저, 그다음 최근 것 */
  peers: WidgetPeer[]
  ide: { up: true; startedAt: number }
  orchestrator: { status: ChatStatus; title: string } | null
  workers: { running: number; waiting: number; items: { title: string; status: ChatStatus; waiting: boolean }[] }
  approvals: { pending: number }
  /** 남은 % (0~100). 값이 없으면 null */
  usage: Record<UsageAgent, { left: number | null; limitReached: boolean; state: AgentUsage['state'] } | null>
  updatedAt: number
}
