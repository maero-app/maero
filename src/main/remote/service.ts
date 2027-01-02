import QRCode from 'qrcode'
import { basename, dirname, join } from 'node:path'
import { GlobalLimiter, keychainItem, newToken, keychainTokenStore } from './auth'
import type { TokenStore } from './auth'
import { isApprovalMode, isAskToggle, type ApprovalMode, type ApprovalModeState, type AskToggle } from '@shared/approval-mode'
import { RemoteServer } from './server'
import type { Lang } from '@shared/i18n/core'
import { parseChatMode, type ChatMode } from '@shared/chat-mode'
import { slashItems, type SlashList } from '@shared/slash-commands'
import type { HostName } from './server'
import { modePolicy } from './modes'
import { TlsManager, fileCaKeyStore, keychainCaKeyStore, mobileConfig } from './tls'
import { DeviceStore, PairingCodes, formatPairCode } from './devices'
import { WidgetTokenStore } from './widget'
import { MacScopeError, serverInfo } from './mac-scope'
import { riskyForMac } from './mac-approval'
import { MacFiles, type MacFilesDeps } from './mac-files'
import { MacTerminals, type TerminalsDeps } from './mac-terminals'
import { isSafeUrl, makeLink, viaTailscale } from '../remote-mac/link'
import { MdnsAdvertiser, localHostName } from './mdns'
import { AccessLog } from './access-log'
import { parsePhoneMetrics, type PhoneMetrics } from './phone-metrics'
import { caPageHtml } from './ca-page'
import { detectAddresses } from './net'
import { DATA_DIR } from '../paths'
import type { ResourceSnapshot } from '@shared/resource'
import { DEFAULT_REMOTE_CONFIG } from '@shared/remote-config'
import type { RemoteConfig } from '@shared/remote-config'
import type { RestartAnswer, RestartPlan } from '@shared/restart'
import { LockGate, PhoneLock } from './lock'
import { AttachStore, toPhone } from './attach'
import { LockReportLog } from './lock-report'
import { LinkLog } from './link-log'
import { SendOnce } from './send-once'
import { VoiceTranscriber } from './voice'
import type { PushService } from './push'
import { isPhoneAgent } from './agents'
import type { PhoneAgent } from './agents'
import type { VoiceDeps } from './voice'
import type { RemoteServerOptions } from './server'
import { phoneImageEvent } from './genimage'
import { artifacts, MAX_SCAN_TEXT } from './artifacts'
import type { ArtifactStore } from './artifacts'
import { agentModels } from '@shared/models'
import { hidePaths, pastOpened, pastSessions } from './past-sessions'
import { parseSessionRules } from '@shared/session-rules'
import { isProvider, type Provider, type SwitchAgentResult } from '@shared/provider-switch'
import { maskNames, type AccountNames } from '@shared/account'
import { isPlaced, isProjectId, parseNewChat, parsePlace } from '@shared/projects'
import { RULES_MAX, isRulesVersion, parseRulesText, type RulesDoc, type RulesSaved, type RulesTarget } from '@shared/rules'
import type { MoveResult, NewChatRequest, PhoneProfiles, PhoneProjects } from '@shared/projects'
import type { ChatRenameResult } from '@shared/chat-title'
import { DEFAULT_PROMPT_MAX, mergeDefaultPrompt, parseDefaultPrompt } from '@shared/default-prompt'
import type { DefaultPromptParse, DefaultPromptSettings } from '@shared/default-prompt'
import type { Snippet, SnippetSaveResult } from '@shared/snippets'
import type { AttachmentRef, ChatAgent, ChatEvent, ChatInfo, ChatLogSummary, ChatPage, DeviceKind, MacGrant, PermHistoryEntry, PermissionDecision, PermissionRequest, PinInfo, PinOpened, PinPressResult, ShowInfo, ShowOpened, ShowValue, QueueItem, RemoteAccessEntry, RemoteCaInfo, RemoteDevice, RemoteLink, RemotePairing, RemoteStatus, FavoriteResult, HistoryRestoreResult, ModelDefaults, MoveNowResult, SessionSummary, SetModelResult, SetSessionRulesResult, UsageSnapshot, WidgetSummary, WidgetTokenIssued } from '@shared/types'

/** 환경 변수로 포트를 고정하면 설정값보다 우선한다 (테스트·개발용) */
export const REMOTE_PORT = Number(process.env.MAERO_REMOTE_PORT) || 0

/** 자체 접속(lan)에 쓰는 저장소들. 테스트는 임시 폴더·파일 키 저장소를 넣는다 */
export interface SelfHostDeps {
  /** 설정의 원격 접속 모드·포트·이름 (호출할 때마다 최신값) */
  config?: () => RemoteConfig
  dataDir?: string
  tls?: TlsManager
  devices?: DeviceStore
  widgets?: WidgetTokenStore
  log?: AccessLog
  mdns?: Pick<MdnsAdvertiser, 'host' | 'start' | 'stop'>
  /** 이 맥의 프로그램이 폰인 척하는지 보는 검사 (index.ts가 넣는다) */
  selfPeer?: RemoteServerOptions['selfPeer']
  approvalBlock?: RemoteServerOptions['approvalBlock']
  /** 짝 맺기가 끝났다 (짝 코드 카드를 닫는다) */
  onPaired?: () => void
  /** 언어를 고른 적이 없는 폰의 기본값 */
  language?: RemoteServerOptions['language']
  /** 붙은 쪽에 알리는 마에로의 판과 이 맥의 이름 */
  about?: () => { version: string; name: string }
  /** 연결한 다른 맥에 파일과 터미널을 보여 줄 때 쓰는 것. 없으면 그 기능이 없다 */
  mac?: { projects: MacFilesDeps['projects']; terminals: Omit<TerminalsDeps, 'projects' | 'log'>; work?: () => WorkCalls }
  /** 연결한 맥에 켜 준 것이 바뀌었거나 기기를 해제했다 (승인 방식의 상한을 다시 맞춘다) */
  grantsChanged?: () => void
  /** 이 맥의 사용자인지 Touch ID나 맥 암호로 확인한다. 파일 보기 말고는 켤 때 꼭 거친다 */
  verifyUser?: (device: string, what: MacGrant) => Promise<boolean>
}

const qr = (text: string) => QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })

/** 폰이 쓸 수 있는 데스크톱 기능. 이 인터페이스 밖의 것은 폰에서 부를 수 없다 */
export interface RemoteBackend {
  chatList(): ChatInfo[]
  chatHistory(id: string): ChatEvent[]
  /** 재시작 전 대화까지 포함한 한 쪽. 없는 대화면 null. 구현이 없으면 chatHistory 전체를 한 쪽으로 준다 */
  chatPage?(id: string, before?: number): Promise<ChatPage | null>
  /** 이 대화에서 쓸 수 있는 "/" 명령. 없으면 chat.slash를 받지 않는다 */
  chatSlash?(id: string): SlashList
  /** mac: 다른 맥이 보낸 말이면 그 기기 id (ChatInfo.said) */
  chatSend(id: string, text: string, refs?: AttachmentRef[], mode?: ChatMode, mac?: string): void
  chatEnqueue(id: string, text: string, refs?: AttachmentRef[], mode?: ChatMode, mac?: string): void
  /** 모델·추론 수준 변경 (값 검사는 구현이 한다). 없으면 chat.setModel을 받지 않는다 */
  chatSetModel?(id: string, model: string, effort: string): SetModelResult
  /** 하던 대화의 AI 바꾸기 (값 검사는 구현도 한다). 없으면 chat.switchAgent를 받지 않는다 */
  chatSwitchAgent?(id: string, agent: Provider, model: string, effort: string): SwitchAgentResult
  /** 뒤에서 도는 명령을 멈추고 고른 계정으로 지금 바꾸기. 없으면 chat.moveNow를 받지 않는다 */
  chatMoveNow?(id: string, shown: string[]): MoveNowResult
  /** 맥의 마에로 다시 시작 (restart.ts). 없으면 app.restart를 받지 않는다 */
  restart?: { readonly boot: string; plan(): Promise<RestartPlan>; run(): RestartAnswer }
  /** 그 AI의 계정을 앱 전체에서 바꾸기 (이름은 구현도 검사한다). 없으면 account.switch를 받지 않는다 */
  accountSwitch?(agent: Provider, name: string): void
  /** 계정마다 로그인한 사람. 폰에는 메일을 가려 보낸다. 없으면 account.names를 받지 않는다 */
  accountNames?(): Promise<AccountNames>
  /** 세션 규칙 변경 (길이·형식 검사는 구현이 한다). 없으면 chat.setSessionRules를 받지 않는다 */
  chatSetSessionRules?(id: string, rules: string): SetSessionRulesResult
  /** 글 조각 저장소(규칙·프롬프트). 입력 검사는 구현(SnippetStore)이 한다. 없으면 snippets.*를 받지 않는다 */
  snippets?: { list(kind?: unknown): Snippet[]; save(input: unknown): SnippetSaveResult; remove(id: unknown): boolean; touch(id: unknown): boolean }
  chatStop(id: string): void
  chatClose(id: string): void
  chatQueue(id: string): QueueItem[]
  /** 대기열 항목 하나 취소 (폰 대기열 시트). 없으면 chat.queueRemove를 받지 않는다 */
  chatQueueRemove?(id: string, itemId: string): void
  /** 대기열 항목 하나를 지금 보내기 (맥의 "지금 보내기"와 같은 길). 하던 일이 비킬 때까지 기다린다. 없으면 chat.queueSendNow를 받지 않는다 */
  chatQueueSendNow?(id: string, itemId: string): Promise<void>
  /** 폰 세션 탭 "지난 오케스트레이션": 이력 요약 전부 (폰에 보낼 값은 past-sessions.ts가 고른다). 없으면 history.*를 받지 않는다 */
  pastSessions?(): SessionSummary[]
  /** 지난 오케스트레이션 다시 열기 (PC history:restore와 같은 경로, 프로세스는 첫 메시지 때) */
  /** mac: 다른 맥이 열면 그 기기 id (ChatInfo.via) */
  pastSessionOpen?(id: string, mac?: string): HistoryRestoreResult
  /** 이름 바꾸기: 열린 대화(chatId)·저장된 채팅(기록 id)·지난 지휘자 작업(기록 id). 이름 검사는 구현이 한다. 없으면 *.rename을 받지 않는다 */
  chatRename?(id: string, title: string): ChatRenameResult
  chatLogRename?(id: string, title: string): ChatRenameResult
  pastSessionRename?(id: string, title: string): ChatRenameResult
  /** 즐겨찾기 켜고 끄기: 일반 채팅·오케스트레이션 (둘 다 기록 id). 없으면 *.favorite를 받지 않는다 */
  chatLogFavorite?(id: string, on: boolean): FavoriteResult
  pastSessionFavorite?(id: string, on: boolean): FavoriteResult
  /** 오케스트레이션 삭제(휴지통 폴더로 옮김, 지휘자나 작업자가 실행 중이면 거부, 열려 있으면 닫음)·되살리기. 없으면 history.delete/history.restore를 받지 않는다 */
  pastSessionDelete?(id: string): { ok: true; restorable: boolean } | { ok: false; reason: string; running?: boolean }
  pastSessionRestore?(id: string): { ok: true } | { ok: false; reason: string }
  /** 폰 "채팅" 탭: 일반 채팅 기록 목록 (경로·세션 id 없음). 없으면 chats.*를 받지 않는다 */
  chatLogs?(): ChatLogSummary[]
  /** 저장된 일반 채팅을 열기 (열려 있으면 그 대화, 아니면 idle로 복원) */
  chatLogOpen?(id: string, mac?: string): { ok: true; info: ChatInfo; alreadyOpen: boolean } | { ok: false; reason: string }
  /** 폰 채팅 탭: 기록 삭제(.trash로 옮김, 실행 중이면 거부)·되살리기. 없으면 chats.delete/chats.restore를 받지 않는다 */
  chatLogDelete?(id: string): { ok: true } | { ok: false; reason: string; running?: boolean }
  chatLogRestore?(id: string): { ok: true } | { ok: false; reason: string }
  /** 폰 채팅 탭 선택 삭제: 여러 기록을 한 번에(개별 삭제와 같은 규칙, 알림은 한 번). 결과는 ids와 같은 순서. 없으면 chats.deleteMany를 받지 않는다 */
  chatLogDeleteMany?(ids: string[]): ({ ok: true } | { ok: false; reason: string; running?: boolean })[]
  /** 폰에서 새 일반 채팅 시작. 에이전트 종류만 받고 폴더·프로필·권한 모드·샌드박스는 데스크톱이 정한 기본값으로 서버가 채운다. 없으면 chat.create를 받지 않는다 */
  chatCreate?(agent: ChatAgent, useDefaultPrompt: boolean): ChatInfo
  /** 폰 "새로 만들기": 프로젝트·채팅/오케스트레이션·AI·계정. 폴더는 서버가 프로젝트 id로 찾는다. 없으면 chat.new를 받지 않는다 */
  chatNew?(q: NewChatRequest, mac?: string): ChatInfo
  /** 프로젝트 목록과 새로 만들기 (경로 없음). 없으면 projects.*를 받지 않는다 */
  projects?: { list(): PhoneProjects; create(name: string): { ok: true; id: string } | { ok: false; reason: string } }
  /** 대화가 목록에서 보이는 프로젝트 id (정한 소속 먼저, 작업자는 오케스트레이터를 따른다) */
  projectOf?(i: ChatInfo): string | undefined
  /** 프로젝트로 옮기기 (목록에서 보이는 자리만). place는 프로젝트 id나 'general', null이면 작업 폴더에 맞게. 없으면 해당 *.move를 받지 않는다 */
  chatMove?(id: string, place: string | null): MoveResult
  chatLogMove?(id: string, place: string | null): MoveResult
  pastSessionMove?(id: string, place: string | null): MoveResult
  /** 계정 프로필 이름 (고르기용). 없으면 profiles.list를 받지 않는다 */
  profiles?(): PhoneProfiles
  /** 기본 프롬프트(새 세션의 세션 규칙 초기값) 읽기·저장. 입력 검사는 shared/default-prompt.ts. 없으면 ui.defaultPrompt*를 받지 않는다 */
  defaultPrompt?(): DefaultPromptSettings
  setDefaultPrompt?(input: unknown): DefaultPromptParse
  /** 새 대화의 AI별 기본 모델·추론. 저장은 바꾼 AI만 받고, 목록에 없는 값이면 null */
  modelDefaults?(): ModelDefaults
  setModelDefault?(patch: unknown): ModelDefaults | null
  /** 새 대화 선택지: 설치·로그인 상태 */
  agents?(): PhoneAgent[]
  permPending(): PermissionRequest[]
  /** 기존 PermissionBroker.respond 그대로 */
  permRespond(id: string, d: PermissionDecision): void
  /** 승인 모드. 바꾸기는 알려진 값만 받고, 출발지와 앱 잠금은 server.ts가 먼저 본다 (self-peer.ts isApproval, lock.ts guard) */
  permModes?(): ApprovalModeState
  setPermMode?(mode: ApprovalMode, chatId: string | null): ApprovalModeState
  setPermAsk?(what: AskToggle, on: boolean): ApprovalModeState
  /** 절대 규칙 보기·저장. target은 null(글로벌)이나 등록된 프로젝트 id. 없으면 rules.*를 받지 않는다 */
  rules?: { get(target: RulesTarget): RulesDoc; save(target: RulesTarget, base: string, text: string): RulesSaved<RulesDoc>; preview(project: RulesTarget): string; setEvery(on: boolean): boolean }
  /** 최근 승인 처리 내역 (최신순, 최대 50건). 없으면 /api/perms/history는 404 */
  permHistory?(): PermHistoryEntry[]
  /** 폰 위젯 요약 (읽기 전용). 없으면 /api/widget/*를 받지 않는다 */
  widgetSummary?(locked: boolean): WidgetSummary
  /**
   * 비밀값 입력 요청 (SecretInputHub). 폰은 대기 목록 읽기와 1회용 토큰으로 저장·취소만 한다.
   * 새 요청을 만드는 RPC는 없다. 없으면 secret.*를 받지 않는다
   */
  secret?: {
    pending(): { id: string; token: string; name: string; desc: string; expiresAt: number }[]
    submit(id: unknown, token: unknown, value: unknown): Promise<{ ok: true; len: number }>
    cancel(id: unknown, token: unknown): { ok: true }
  }
  /**
   * 숫자 비밀번호 직접 누르기 (pin-input.ts). 요청은 맥의 에이전트 도구만 열고, 폰은 연 요청에 답만 한다.
   * 토큰과 그림은 이벤트로 뿌리지 않고 pin.open을 부른 폰에만 준다. 좌표와 숫자는 기록하지 않는다
   */
  pin?: {
    pending(): PinInfo[]
    open(id: unknown): PinOpened
    press(id: unknown, token: unknown, seq: unknown, x: unknown, y: unknown): Promise<PinPressResult>
    digits(id: unknown, token: unknown, value: unknown): Promise<{ ok: boolean }>
    done(id: unknown, token: unknown): Promise<{ ok: true }>
    cancel(id: unknown, token: unknown): { ok: true }
  }
  /**
   * 사용자 화면에만 보이는 카드 (show-card.ts). 폰은 맥이 띄운 카드에만 답하고 새로 띄우거나 코드를 직접 만들 수 없다.
   * 값은 show.reveal을 부른 폰의 응답으로만 간다. open은 그 폰의 잠금이 풀려 있는지다
   */
  show?: {
    pending(): ShowInfo[]
    open(id: unknown): ShowOpened
    reveal(id: unknown, token: unknown, open?: () => boolean): Promise<ShowValue>
    close(id: unknown, token: unknown): { ok: true }
  }
  /** 남은 한도 요약 (선택) */
  usage?(): UsageSnapshot
  /** 맥 자원 (읽기만). 부르는 동안만 자세히 잰다. 없으면 resource.get을 받지 않는다 */
  resource?(): Promise<ResourceSnapshot>
  /** 남은 한도를 지금 다시 확인한다 (겹치면 하나로 합친다). 없으면 usage.refresh를 받지 않는다 */
  usageRefresh?(): Promise<UsageSnapshot>
  /** 채팅 화면 표시 설정 (읽기 전용, 폰은 바꿀 수 없다). 없으면 기본값(자동 전달 숨김) */
  viewPrefs?(): { autoDeliveryDisplay: 'hidden' | 'collapsed' }
  /** 폰이 지금 보고 있는 대화 (ui.visible, session-push.ts의 PhoneViews). 그 대화의 완료는 알리지 않는다 */
  phoneViews?: RemoteServerOptions['views']
  /** 끝났는데 폰에서 아직 열지 않은 세션 id (목록의 안 읽음 표시) */
  unreadSessions?(): string[]
  /** 폰 화면 치수(숫자·iOS 버전만)를 맥 로컬 로그에 남긴다. 없으면 ui.metrics는 무시 */
  phoneMetrics?(m: PhoneMetrics): void
  /** 폰 음성 입력 변환기 (데스크톱 받아쓰기와 같은 엔진). 없으면 음성 업로드를 받지 않는다 */
  voice?: Pick<VoiceDeps, 'transcribe' | 'busy' | 'log'>
  /** 폰 음성 대화 (conversation.ts ConversationHub). 없으면 conv.*를 받지 않는다 */
  conversation?: RemoteServerOptions['conv']
  /** 이미지 미리보기 만들기 (선택, 데스크톱 채팅 화면용) */
  attachThumb?(buf: Buffer): string | undefined
  /** 폰 승인 알림(Web Push). 없으면 /api/push/*를 받지 않는다 */
  push?: PushService
}

const MAX_TEXT = 20_000
/** chats.deleteMany 한 번에 받는 최대 개수 */
export const MAX_BULK_DELETE = 200
const CHAT_LOG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** 폰이 만든 세션이 쌓여 맥이 느려지지 않게 열린 대화 수 상한 */
export const MAX_OPEN_CHATS = 30
export const openCount = (l: ChatInfo[]): number => l.length

/** 폰으로 보내기 전에 로컬 경로·명령줄·규칙 본문을 뺀다 */
export function sanitizeInfo(i: ChatInfo, projectOf?: RemoteBackend['projectOf']): ChatInfo {
  const projectId = projectOf?.(i)
  return { ...i, projectId, place: undefined, ...(isPlaced(i.place, projectId) ? { placed: true as const } : {}), cwd: '', commandLine: '', rulesInjected: '', sessionId: undefined, account: undefined, via: undefined, said: undefined }
}

/** user 이벤트의 첨부는 이름·종류·크기·인증 필요한 URL만, image 이벤트는 경로 대신 인증 필요한 URL만 남긴다 (서버 경로·썸네일 본문 제거) */
export function sanitizeEvent(ev: ChatEvent, chatId?: string): ChatEvent {
  if (ev.type === 'image') return chatId ? phoneImageEvent(ev, chatId) : { ...ev, path: '' }
  if (ev.type !== 'user') return ev
  const atts = chatId && ev.attachments?.length ? (ev.attachments.map((a) => toPhone(a, chatId)) as unknown as AttachmentRef[]) : undefined
  return { ...ev, attachments: atts }
}

const PHONE_TOOL_TEXT = 2000
/** 지난 대화의 이벤트: 도구 글은 짧게 자르고, 재시작 전에 붙인 첨부는 그때의 첨부 폴더(옛 chatId) 주소로 준다 */
export function phonePageEvent(ev: ChatEvent, chatId: string): ChatEvent {
  if (ev.type === 'tool') return { ...ev, input: ev.input.slice(0, PHONE_TOOL_TEXT), ...(ev.output ? { output: ev.output.slice(0, PHONE_TOOL_TEXT) } : {}) }
  if (ev.type === 'user' && ev.attachments?.length) return { ...ev, attachments: ev.attachments.map((a) => toPhone(a, basename(dirname(a.path)))) as unknown as AttachmentRef[] }
  return sanitizeEvent(ev, chatId)
}

/** 폰에 보내는 대기열 항목: 첨부·출처·모드는 빼고, 끼워 넣는 중인지만 더한다 */
const phoneQueueItem = (q: QueueItem): QueueItem => ({ id: q.id, text: q.text, attachments: [], ...(q.state ? { state: q.state } : {}) })

const str = (v: unknown): string => {
  if (typeof v !== 'string') throw new Error('bad argument')
  return v
}

/** 메서드 이름별 처리. 허용 목록(화이트리스트) 방식이며 인자는 모두 여기서 검사한다 */
export function makeCall(b: RemoteBackend, attach?: AttachStore, art: ArtifactStore = artifacts): RemoteServerOptions['call'] {
  const hasIds = (v: unknown) => Array.isArray(v) && v.length > 0
  /** 첨부 id → 참조. 이 대화에 올린 id만 통과하고, 첨부 기능이 꺼져 있으면 첨부가 있는 요청을 거부한다 */
  const takeRefs = (chatId: string, ids: unknown): AttachmentRef[] | undefined => {
    if (ids === undefined || ids === null || (Array.isArray(ids) && !ids.length)) return undefined
    if (!attach) throw new Error('첨부를 받지 않습니다')
    return attach.take(chatId, ids)
  }
  /** 사진을 줄이는 동안 뒤에 온 메시지가 앞지르지 않게 대화별로 줄을 세운다 (줄일 것이 없고 앞선 것도 없으면 바로 실행) */
  const tail = new Map<string, Promise<unknown>>()
  /** 연결이 끊겨 폰이 다시 보낸 글을 두 번 받지 않는다 */
  const once = new SendOnce()
  const inOrder = <T>(chatId: string, ids: unknown, run: (waited: boolean) => T): T | Promise<T> => {
    const prev = tail.get(chatId)
    if (!prev && !attach?.needsFit(chatId, ids)) return run(false)
    const p = (prev ?? Promise.resolve())
      .catch(() => {})
      .then(() => attach?.fit(chatId, ids))
      .then(() => run(!!prev))
    tail.set(chatId, p)
    const clear = () => void (tail.get(chatId) === p && tail.delete(chatId))
    p.then(clear, clear)
    return p
  }
  const info = (i: ChatInfo) => sanitizeInfo(i, b.projectOf)
  return async (method, args, open, mac) => {
    switch (method) {
      case 'chat.list':
        return b.chatList().map(info)
      case 'chat.history':
        return b.chatHistory(str(args[0])).map((e) => sanitizeEvent(e, str(args[0])))
      case 'chat.page': {
        // 인자는 대화 id와 앞서 받은 cursor뿐
        const id = str(args[0])
        const before = args[1] ?? undefined
        if (args.length > 2 || (before !== undefined && !(Number.isInteger(before) && (before as number) > 0))) throw new Error('bad argument')
        if (!b.chatPage) return { events: b.chatHistory(id).map((e) => phonePageEvent(e, id)), cursor: null }
        const p = await b.chatPage(id, before as number | undefined)
        return p && { events: p.events.map((e) => phonePageEvent(e, id)), cursor: p.cursor }
      }
      case 'chat.slash': {
        // 인자는 대화 id 하나뿐. 설명 문구는 폰이 자기 언어로 채운다
        if (!b.chatSlash || args.length !== 1) throw new Error('bad argument')
        const l = b.chatSlash(str(args[0]))
        return { cli: l.cli, known: l.known, items: slashItems(l, '', () => '') }
      }
      case 'chat.send': {
        const t = str(args[1])
        if ((!t.trim() && !hasIds(args[2])) || t.length > MAX_TEXT) throw new Error('bad text')
        const id = str(args[0])
        return once.run(args[4], args[5], () => inOrder(id, args[2], (waited) => {
          const refs = takeRefs(id, args[2])
          // 앞 메시지를 기다린 사이 실행이 시작됐으면 대기열로 보낸다
          const busy = waited && b.chatList().find((c) => c.id === id)?.status === 'running'
          return busy ? b.chatEnqueue(id, t, refs, parseChatMode(args[3]), mac) : b.chatSend(id, t, refs, parseChatMode(args[3]), mac)
        }))
      }
      case 'chat.enqueue': {
        const t = str(args[1])
        if ((!t.trim() && !hasIds(args[2])) || t.length > MAX_TEXT) throw new Error('bad text')
        const id = str(args[0])
        return once.run(args[4], args[5], () => inOrder(id, args[2], () => b.chatEnqueue(id, t, takeRefs(id, args[2]), parseChatMode(args[3]), mac)))
      }
      case 'chat.create': {
        // 인자는 에이전트 이름과 선택 인자 "기본 프롬프트 적용"(참/거짓, 없으면 참)뿐: 폴더·권한 모드·샌드박스·프로필·플래그는 폰이 줄 수 없다 (그 밖의 인자는 거부)
        if (!b.chatCreate) throw new Error('not allowed from remote')
        if (args.length < 1 || args.length > 2 || !isPhoneAgent(args[0]) || (args.length === 2 && typeof args[1] !== 'boolean')) throw new Error('bad agent')
        if (b.chatList().length >= MAX_OPEN_CHATS) throw new Error('열린 채팅이 너무 많아요. 하나를 닫고 다시 시도해 주세요')
        return info(b.chatCreate(args[0], args[1] !== false))
      }
      case 'projects.list':
        // 이름·id·고정·폴더 없음 표시·최근 시각뿐: 경로와 지시문은 보내지 않는다
        if (!b.projects) throw new Error('not allowed from remote')
        if (args.length) throw new Error('bad argument')
        return b.projects.list()
      case 'projects.create': {
        // 이름만 받는다. 기본 작업 폴더 바로 아래에만 만들고, 다른 폴더를 추가하는 길은 폰에 없다 (projects.ts create)
        if (!b.projects) throw new Error('not allowed from remote')
        if (args.length !== 1 || typeof args[0] !== 'string') throw new Error('bad argument')
        const r = b.projects.create(args[0])
        if (!r.ok) throw new Error(hidePaths(r.reason))
        return { id: r.id, ...b.projects.list() }
      }
      case 'profiles.list':
        // 고르기만 된다: 이름과 id뿐이고 폴더·로그인 정보는 보내지 않는다. 추가와 로그인은 PC에서만
        if (!b.profiles) throw new Error('not allowed from remote')
        if (args.length) throw new Error('bad argument')
        return b.profiles()
      case 'account.names':
        // 보기만 한다. 메일 주소는 여기서 가린다
        if (!b.accountNames) throw new Error('not allowed from remote')
        if (args.length) throw new Error('bad argument')
        return b.accountNames().then(maskNames)
      case 'account.switch': {
        // 앱 전체에서 그 AI의 계정을 바꾼다. 인자는 AI와 등록된 계정 이름 둘뿐이다: 폴더 경로는 줄 수 없다 (잠금을 켠 폰은 lock.ts guard가 먼저 증명을 본다)
        if (!b.accountSwitch || !b.profiles) throw new Error('not allowed from remote')
        const [agent, account] = args
        if (args.length !== 2 || !isProvider(agent)) throw new Error('bad argument')
        const name = str(account)
        if (!b.profiles()[agent].items.some((p) => p.id === name)) throw new Error('없는 계정이에요. 다시 골라 주세요')
        try {
          b.accountSwitch(agent, name)
        } catch (e) {
          throw new Error(hidePaths((e as Error).message))
        }
        return b.profiles()
      }
      case 'chat.new': {
        // 프로젝트 id·종류·에이전트·프로필 이름뿐. 폴더 경로·권한 모드·샌드박스 같은 다른 칸이 있으면 거부한다 (shared/projects.ts parseNewChat)
        if (!b.chatNew || !b.profiles) throw new Error('not allowed from remote')
        if (args.length !== 1) throw new Error('bad argument')
        const q = parseNewChat(args[0])
        if (!b.profiles()[q.agent].items.some((p) => p.id === q.profile)) throw new Error('없는 계정이에요. 다시 골라 주세요')
        if (b.chatList().length >= MAX_OPEN_CHATS) throw new Error('열린 채팅이 너무 많아요. 하나를 닫고 다시 시도해 주세요')
        try {
          return info(b.chatNew(q, mac))
        } catch (e) {
          throw new Error(hidePaths((e as Error).message))
        }
      }
      case 'chat.switchAgent': {
        // 지난 대화를 다른 회사로 보내는 일이라 account.switch와 같은 수준으로 막는다: 자기 맥 거부(self-peer.ts), 잠금 폰은 대화와 AI에 묶인 증명(lock.ts)
        if (!b.chatSwitchAgent) throw new Error('not allowed from remote')
        const [id, agent, model, effort] = args
        if (args.length !== 4 || !isProvider(agent)) throw new Error('bad argument')
        const r = b.chatSwitchAgent(str(id), agent, str(model), str(effort))
        if (!r.ok) throw new Error(hidePaths(r.reason))
        return { pending: r.pending }
      }
      case 'chat.moveNow': {
        // 인자는 대화 id와, 멈춘다고 보여 준 것의 id 배열뿐이다. 사용자만 누르게 chat.switchAgent와 같은 수준으로 막는다 (self-peer.ts, lock.ts)
        if (!b.chatMoveNow) throw new Error('not allowed from remote')
        const [id, shown] = args
        if (args.length !== 2 || !Array.isArray(shown) || shown.length > 200 || !shown.every((x) => typeof x === 'string')) throw new Error('bad argument')
        const r = b.chatMoveNow(str(id), shown as string[])
        if (!r.ok) throw new Error(hidePaths(r.reason))
        return { ok: true }
      }
      case 'chat.setModel': {
        // 인자는 id·모델·effort 문자열뿐이고, 값은 shared/models.ts 목록에 있어야 통과한다 (다른 플래그는 줄 수 없다)
        if (!b.chatSetModel) throw new Error('not allowed from remote')
        if (args.length !== 3) throw new Error('bad argument')
        const r = b.chatSetModel(str(args[0]), str(args[1]), str(args[2]))
        if (!r.ok) throw new Error(r.reason)
        return { info: info(r.info), pending: r.pending }
      }
      case 'chat.setSessionRules': {
        // 인자는 id와 규칙 글 둘뿐이고, 상한을 넘거나 글이 아니면 거부한다 (규칙 본문은 로그에 남기지 않는다)
        if (!b.chatSetSessionRules) throw new Error('not allowed from remote')
        if (args.length !== 2) throw new Error('bad argument')
        const p = parseSessionRules(args[1])
        if (!p.ok) throw new Error(p.reason)
        const r = b.chatSetSessionRules(str(args[0]), p.value)
        if (!r.ok) throw new Error(r.reason)
        return { info: info(r.info), pending: r.pending }
      }
      case 'snippets.list': {
        if (!b.snippets) throw new Error('not allowed from remote')
        return b.snippets.list(args[0])
      }
      case 'snippets.save': {
        // 인자는 {id?, kind, name, text} 하나. 알려진 필드만 쓰고 길이·비밀값 검사는 SnippetStore가 한다 (본문은 로그에 남기지 않는다)
        if (!b.snippets) throw new Error('not allowed from remote')
        if (args.length !== 1) throw new Error('bad argument')
        const r = b.snippets.save(args[0])
        if (!r.ok) throw new Error(r.reason)
        return r.item
      }
      case 'snippets.remove':
        if (!b.snippets) throw new Error('not allowed from remote')
        return b.snippets.remove(str(args[0]))
      case 'snippets.touch':
        if (!b.snippets) throw new Error('not allowed from remote')
        return b.snippets.touch(str(args[0]))
      case 'models.list':
        return agentModels()
      case 'agents.list':
        return b.agents ? b.agents() : []
      case 'chat.stop':
        return b.chatStop(str(args[0]))
      case 'chat.close':
        return b.chatClose(str(args[0]))
      case 'history.list':
        if (!b.pastSessions) throw new Error('not allowed from remote')
        if (args.length) throw new Error('bad argument')
        return pastSessions(b.pastSessions())
      case 'history.open': {
        // 인자는 기록 id(UUID) 하나뿐. 폴더·프로필·권한 모드·규칙은 저장된 기록의 것을 쓴다 (폰이 줄 수 없다)
        if (!b.pastSessions || !b.pastSessionOpen) throw new Error('not allowed from remote')
        if (args.length !== 1 || !CHAT_LOG_ID.test(str(args[0]))) throw new Error('bad argument')
        const id = str(args[0])
        const rec = b.pastSessions().find((s) => s.id === id)
        // 오케스트레이터와 함께 열리는 작업자까지 세어 상한을 지킨다. 이미 열린 기록은 새로 여는 것이 없다
        const need = rec && !rec.openChatId ? 1 + rec.openWorkerCount : 0
        if (need && b.chatList().length + need > MAX_OPEN_CHATS) throw new Error(`열린 채팅이 너무 많아요. 이 오케스트레이션은 작업자까지 ${need}개가 열려요. 다른 채팅을 닫고 다시 시도해 주세요`)
        const r = b.pastSessionOpen(id, mac)
        if (!r.ok) throw new Error(hidePaths(r.reason))
        return pastOpened(r)
      }
      case 'chat.rename':
      case 'chats.rename':
      case 'history.rename': {
        // 인자는 id와 새 이름 둘뿐. 앱 잠금 중에는 LockGate가 막는다 (LOCK_OPEN에 없다)
        const run = method === 'chat.rename' ? b.chatRename : method === 'chats.rename' ? b.chatLogRename : b.pastSessionRename
        if (!run) throw new Error('not allowed from remote')
        if (args.length !== 2 || (method !== 'chat.rename' && !CHAT_LOG_ID.test(str(args[0])))) throw new Error('bad argument')
        const r = run.call(b, str(args[0]), str(args[1]))
        if (!r.ok) throw new Error(r.reason)
        return { title: r.title }
      }
      case 'chat.move':
      case 'chats.move':
      case 'history.move': {
        // 인자는 id와 옮길 곳(프로젝트 id, 'general', null) 둘뿐이고 폴더는 받지 않는다. 앱 잠금은 이름 바꾸기와 같다 (LOCK_OPEN에 없다)
        const run = method === 'chat.move' ? b.chatMove : method === 'chats.move' ? b.chatLogMove : b.pastSessionMove
        if (!run) throw new Error('not allowed from remote')
        if (args.length !== 2 || (method !== 'chat.move' && !CHAT_LOG_ID.test(str(args[0])))) throw new Error('bad argument')
        if (args[1] !== null && !parsePlace(args[1])) throw new Error('bad project')
        const r = run.call(b, str(args[0]), args[1] as string | null)
        if (!r.ok) throw new Error(r.reason)
        return { ...(r.projectId ? { projectId: r.projectId } : {}), ...(r.placed ? { placed: true } : {}) }
      }
      case 'chats.favorite':
      case 'history.favorite': {
        // 인자는 기록 id(UUID)와 참/거짓 둘뿐. 없는 기록이면 거부한다. 앱 잠금 중에는 LockGate가 막는다 (LOCK_OPEN에 없다)
        const run = method === 'chats.favorite' ? b.chatLogFavorite : b.pastSessionFavorite
        if (!run) throw new Error('not allowed from remote')
        if (args.length !== 2 || !CHAT_LOG_ID.test(str(args[0])) || typeof args[1] !== 'boolean') throw new Error('bad argument')
        const r = run.call(b, str(args[0]), args[1])
        if (!r.ok) throw new Error(r.reason)
        return { favorite: args[1] }
      }
      case 'history.delete':
      case 'history.restore': {
        // 인자는 기록 id(UUID) 하나뿐. chats.delete·chats.restore와 같은 규칙이고 영구 삭제는 없다.
        // history.restore는 휴지통에서 꺼내기다 (PC IPC의 history:undelete. 다시 열기는 history.open)
        const del = method === 'history.delete'
        if (del ? !b.pastSessionDelete : !b.pastSessionRestore) throw new Error('not allowed from remote')
        if (args.length !== 1 || !CHAT_LOG_ID.test(str(args[0]))) throw new Error('bad argument')
        const r = del ? b.pastSessionDelete!(str(args[0])) : b.pastSessionRestore!(str(args[0]))
        if (!r.ok) throw new Error(hidePaths(r.reason))
        return 'restorable' in r ? { ok: true, restorable: r.restorable } : { ok: true }
      }
      case 'chats.list':
        if (!b.chatLogs) throw new Error('not allowed from remote')
        return b.chatLogs()
      case 'chats.open': {
        // 인자는 기록 id(UUID) 하나뿐. 폴더·프로필·권한 모드는 저장된 기록과 데스크톱 기본값을 쓴다 (폰이 줄 수 없다)
        if (!b.chatLogOpen || !b.chatLogs) throw new Error('not allowed from remote')
        if (args.length !== 1 || !CHAT_LOG_ID.test(str(args[0]))) throw new Error('bad argument')
        const id = str(args[0])
        const live = b.chatLogs().some((c) => c.id === id && c.openChatId)
        if (!live && b.chatList().length >= MAX_OPEN_CHATS) throw new Error('열린 채팅이 너무 많아요. 하나를 닫고 다시 시도해 주세요')
        const r = b.chatLogOpen(id, mac)
        if (!r.ok) throw new Error(r.reason)
        return { info: info(r.info), alreadyOpen: r.alreadyOpen }
      }
      case 'chats.delete':
      case 'chats.restore': {
        // 인자는 기록 id(UUID) 하나뿐. 영구 삭제는 없다: 삭제는 맥의 chats/.trash/로 옮기고, 되살리기는 거기서 꺼낸다
        const del = method === 'chats.delete'
        if (del ? !b.chatLogDelete : !b.chatLogRestore) throw new Error('not allowed from remote')
        if (args.length !== 1 || !CHAT_LOG_ID.test(str(args[0]))) throw new Error('bad argument')
        const r = del ? b.chatLogDelete!(str(args[0])) : b.chatLogRestore!(str(args[0]))
        if (!r.ok) throw new Error(r.reason)
        return { ok: true }
      }
      case 'chats.deleteMany': {
        // 인자는 기록 id(UUID) 배열 하나뿐(최대 MAX_BULK_DELETE개). 형식이 틀린 id가 하나라도 있으면 전체를 거부하고,
        // 없거나 실행 중이라 못 지운 것은 건너뛰어 실패 목록으로 돌려준다. 삭제 자체는 개별 삭제와 같은 경로(.trash로 옮김)다
        if (!b.chatLogDeleteMany) throw new Error('not allowed from remote')
        const ids = args[0]
        if (args.length !== 1 || !Array.isArray(ids) || ids.length > MAX_BULK_DELETE || !ids.every((x) => typeof x === 'string' && CHAT_LOG_ID.test(x))) throw new Error('bad argument')
        const uniq = [...new Set(ids as string[])]
        const rs = uniq.length ? b.chatLogDeleteMany(uniq) : []
        const deletedIds: string[] = []
        const failed: { id: string; reason: string; running?: boolean }[] = []
        uniq.forEach((id, i) => {
          const r = rs[i]
          if (r?.ok) deletedIds.push(id)
          else failed.push({ id, reason: r && !r.ok ? String(r.reason) : '삭제하지 못했습니다.', ...(r && !r.ok && r.running ? { running: true } : {}) })
        })
        return { deleted: deletedIds.length, deletedIds, failed }
      }
      case 'chat.queue':
        return b.chatQueue(str(args[0])).map(phoneQueueItem)
      case 'chat.queueRemove': {
        // 인자는 세션 id와 대기열 항목 id 둘뿐. 보내기 전 메시지를 지우는 것만 한다 (순서 바꾸기는 맥에서)
        if (!b.chatQueueRemove) throw new Error('not allowed from remote')
        if (args.length !== 2 || typeof args[1] !== 'string' || !args[1] || args[1].length > 100) throw new Error('bad argument')
        const id = str(args[0])
        if (!b.chatQueue(id).some((q) => q.id === args[1])) throw new Error('이미 보냈거나 없는 항목이에요')
        b.chatQueueRemove(id, args[1])
        return { ok: true }
      }
      case 'chat.queueSendNow': {
        // 인자는 세션 id와 대기열 항목 id 둘뿐. 글은 받지 않으므로 이미 대기열에 있는 말만 앞당긴다.
        // 항목이 없으면 이미 전달된 것이다: 두 번 누르거나 끊겼다 다시 물어도 두 번 가지 않고, 폰은 목록만 새로 맞춘다
        if (!b.chatQueueSendNow) throw new Error('not allowed from remote')
        if (args.length !== 2 || typeof args[1] !== 'string' || !args[1] || args[1].length > 100) throw new Error('bad argument')
        const id = str(args[0])
        const find = () => b.chatQueue(id).find((q) => q.id === args[1])
        if (!find()) return { ok: true, gone: true }
        try {
          await b.chatQueueSendNow(id, args[1])
        } catch (e) {
          throw new Error(hidePaths((e as Error).message))
        }
        // 그 사이 사용자가 중지했거나 다른 말로 턴이 시작됐으면 보내지 못하고 남는다. 전달 중이면 곧 간다
        const left = find()
        return { ok: true, ...(left && left.state !== 'sending' ? { left: true } : {}) }
      }
      case 'usage.get':
        return b.usage ? b.usage() : null
      case 'usage.refresh':
        // 폰의 "다시 시도": 맥의 새로고침과 같은 확인. 지금 쓰는 계정만 확인하고, 도는 확인이 있으면 그 결과를 함께 받는다
        if (!b.usageRefresh) throw new Error('not allowed from remote')
        if (args.length) throw new Error('bad argument')
        return b.usageRefresh()
      case 'resource.get':
        // 이름과 숫자뿐이다: 명령줄 인자, 경로, 프로세스 번호는 잰 값에 처음부터 없다. 앱 잠금 중에는 LockGate가 막는다
        if (!b.resource) throw new Error('not allowed from remote')
        if (args.length) throw new Error('bad argument')
        return b.resource()
      case 'app.boot':
        // 다시 켜졌는지 폰이 알아보는 번호. 뜻이 없는 값이라 앱이 잠겨 있어도 준다
        return b.restart?.boot ?? null
      case 'app.restartPlan':
        if (!b.restart) throw new Error('not allowed from remote')
        if (args.length) throw new Error('bad argument')
        return b.restart.plan()
      case 'app.restart': {
        // 사용자만 누른다: 자기 맥·모르는 연결 거부(self-peer.ts), 잠금 폰은 증명(lock.ts), 연결한 다른 맥은 mac-scope.ts가 막고 여기서 한 번 더 막는다
        if (!b.restart || mac) throw new Error('not allowed from remote')
        if (args.length) throw new Error('bad argument')
        const r = b.restart.run()
        if (!r.ok) throw new Error(r.reason)
        return { boot: r.boot }
      }
      case 'session.unread':
        return b.unreadSessions?.() ?? []
      case 'ui.metrics':
        if (args.length !== 1) throw new Error('bad argument')
        b.phoneMetrics?.(parsePhoneMetrics(args[0]))
        return { ok: true }
      case 'ui.prefs':
        return { autoDeliveryDisplay: b.viewPrefs?.().autoDeliveryDisplay === 'collapsed' ? 'collapsed' : 'hidden' }
      case 'ui.defaultPrompt': {
        if (!b.defaultPrompt) throw new Error('not allowed from remote')
        return { ...b.defaultPrompt(), max: DEFAULT_PROMPT_MAX }
      }
      case 'ui.setDefaultPrompt': {
        // 인자는 {text?, agents?, applyToOrchestrator?} 하나. 알려진 필드·상한(8000자)만 받는다 (본문은 로그에 남기지 않는다)
        if (!b.setDefaultPrompt) throw new Error('not allowed from remote')
        // 두 번째 인자는 화면이 읽은 글: 있으면 고친 칸만 얹고, 같은 칸이 그사이 바뀌었으면 저장하지 않고 지금 글을 준다
        if (args.length !== 1 && args.length !== 2) throw new Error('bad argument')
        let input = args[0]
        if (args.length === 2) {
          if (!b.defaultPrompt) throw new Error('not allowed from remote')
          const now = b.defaultPrompt()
          const base = parseDefaultPrompt(args[1])
          const mine = parseDefaultPrompt(input, now)
          if (!base.ok) throw new Error(base.reason)
          if (!mine.ok) throw new Error(mine.reason)
          const merged = mergeDefaultPrompt(base.value, mine.value, now)
          if (!merged) return { ok: false, ...now, max: DEFAULT_PROMPT_MAX }
          input = merged
        }
        const r = b.setDefaultPrompt(input)
        if (!r.ok) throw new Error(r.reason)
        return { ok: true, ...r.value, max: DEFAULT_PROMPT_MAX }
      }
      case 'ui.modelDefaults':
        if (!b.modelDefaults) throw new Error('not allowed from remote')
        return b.modelDefaults()
      case 'ui.setModelDefault': {
        // 인자는 AI 이름, 모델, 추론 셋. 빈 글은 "고르지 않음". 값은 shared/models.ts 목록에 있어야 통과한다
        if (!b.setModelDefault) throw new Error('not allowed from remote')
        if (args.length !== 3) throw new Error('bad argument')
        const r = b.setModelDefault({ [str(args[0])]: { model: str(args[1]), effort: str(args[2]) } })
        if (!r) throw new Error('목록에 없는 모델입니다')
        return r
      }
      case 'perm.pending':
        return b.permPending()
      case 'perm.respond': {
        // 폰에서 받는 답: 이번만 허용, 거부
        const d = args[1]
        if (d !== 'once' && d !== 'deny') throw new Error('not allowed from remote')
        return b.permRespond(str(args[0]), d)
      }
      case 'perm.modes':
        return b.permModes ? b.permModes() : null
      case 'perm.setMode': {
        // chatId는 null(기본 모드)이나 지금 열린 대화만
        const [mode, id] = args
        if (!b.setPermMode || args.length !== 2 || !isApprovalMode(mode) || (id !== null && (typeof id !== 'string' || !b.chatList().some((c) => c.id === id)))) throw new Error('bad argument')
        return b.setPermMode(mode, id as string | null)
      }
      case 'perm.setAsk': {
        const [what, on] = args
        if (!b.setPermAsk || args.length !== 2 || !isAskToggle(what) || typeof on !== 'boolean') throw new Error('bad argument')
        return b.setPermAsk(what, on)
      }
      case 'rules.setEvery': {
        // 메시지마다 규칙: 켜기/끄기 하나뿐
        if (!b.rules || args.length !== 1 || typeof args[0] !== 'boolean') throw new Error('bad argument')
        return b.rules.setEvery(args[0])
      }
      case 'rules.get':
      case 'rules.preview':
      case 'rules.save': {
        // 경로는 받지 않는다: null(글로벌)이나 지금 등록된 프로젝트의 id만. 출발지와 앱 잠금은 server.ts가 먼저 본다
        const [target, base, text] = args
        if (!b.rules || (target !== null && !(isProjectId(target) && b.projects?.list().projects.some((p) => p.id === target)))) throw new Error('bad argument')
        if (method === 'rules.get') {
          if (args.length !== 1) throw new Error('bad argument')
          return { ...b.rules.get(target), max: RULES_MAX }
        }
        if (method === 'rules.preview') {
          if (args.length !== 1) throw new Error('bad argument')
          return b.rules.preview(target)
        }
        const clean = parseRulesText(text)
        if (args.length !== 3 || !isRulesVersion(base) || clean === null) throw new Error('bad argument')
        return b.rules.save(target, base, clean)
      }
      case 'secret.pending':
        return b.secret ? b.secret.pending() : []
      case 'secret.submit': {
        // 인자는 요청 id·1회용 토큰·값 셋뿐. 값은 키체인 저장에만 쓰고 돌려주는 것은 글자 수뿐이다 (오류에도 값이 없다)
        if (!b.secret) throw new Error('not allowed from remote')
        if (args.length !== 3 || typeof args[0] !== 'string' || typeof args[1] !== 'string' || typeof args[2] !== 'string') throw new Error('bad argument')
        const v = args[2]
        args[2] = ''
        return b.secret.submit(args[0], args[1], v)
      }
      case 'secret.cancel': {
        if (!b.secret) throw new Error('not allowed from remote')
        if (args.length !== 2 || typeof args[0] !== 'string' || typeof args[1] !== 'string') throw new Error('bad argument')
        return b.secret.cancel(args[0], args[1])
      }
      case 'pin.pending':
        return b.pin ? b.pin.pending() : []
      case 'pin.open':
      case 'pin.press':
      case 'pin.digits':
      case 'pin.done':
      case 'pin.cancel': {
        if (!b.pin) throw new Error('not allowed from remote')
        const n = { 'pin.open': 1, 'pin.press': 5, 'pin.digits': 3, 'pin.done': 2, 'pin.cancel': 2 }[method]
        if (args.length !== n || typeof args[0] !== 'string' || (n > 1 && typeof args[1] !== 'string')) throw new Error('bad argument')
        if (method === 'pin.open') return b.pin.open(args[0])
        if (method === 'pin.press') return b.pin.press(args[0], args[1], args[2], args[3], args[4])
        if (method === 'pin.done') return b.pin.done(args[0], args[1])
        if (method === 'pin.cancel') return b.pin.cancel(args[0], args[1])
        const v = args[2]
        args[2] = ''
        return b.pin.digits(args[0], args[1], v)
      }
      case 'show.pending':
        return b.show ? b.show.pending() : []
      case 'show.open':
      case 'show.reveal':
      case 'show.close': {
        if (!b.show) throw new Error('not allowed from remote')
        if (args.length !== (method === 'show.open' ? 1 : 2) || args.some((x) => typeof x !== 'string')) throw new Error('bad argument')
        if (method === 'show.open') return b.show.open(args[0])
        return method === 'show.reveal' ? b.show.reveal(args[0], args[1], open) : b.show.close(args[0], args[1])
      }
      // 작업 결과물 카드: 답 글 속 파일 경로(작업 폴더·등록된 프로젝트) → 서명 토큰 URL (경로는 폰에 보내지 않는다, 검사는 artifacts.ts)
      case 'artifact.cards': {
        const t = str(args[0])
        return art.cards(t.length > MAX_SCAN_TEXT ? t.slice(0, MAX_SCAN_TEXT) : t)
      }
      case 'artifact.open': {
        const r = art.open(args[0])
        if (!r) throw new Error('not found')
        return r
      }
      default:
        throw new Error('unknown method')
    }
  }
}

/** 데스크톱 렌더러 이벤트 채널 중 폰에 전달하는 것 */
const FORWARD = new Set(['usage:update', 'chats:changed', 'projects:changed', 'history:changed', 'chat:event', 'chat:info', 'chat:activity', 'chat:closed', 'chat:queue', 'perm:request', 'perm:resolved', 'perm:modes', 'rules:changed', 'profiles:changed', 'secret:request', 'secret:resolved', 'pin:request', 'pin:claimed', 'pin:resolved', 'show:request', 'show:seen', 'show:resolved', 'models:changed', 'snippets:changed', 'session:unread', 'lock:changed', 'ui:see', 'app:restarting'])

export function forwardArgs(channel: string, args: unknown[], projectOf?: RemoteBackend['projectOf']): unknown[] | null {
  if (!FORWARD.has(channel)) return null
  if (channel === 'chat:info') return [sanitizeInfo(args[0] as ChatInfo, projectOf)]
  if (channel === 'projects:changed' || channel === 'rules:changed' || channel === 'profiles:changed') return []
  if (channel === 'chat:event') return [args[0], sanitizeEvent(args[1] as ChatEvent, String(args[0]))]
  if (channel === 'chat:queue') return [args[0], (args[1] as QueueItem[]).map(phoneQueueItem)]
  return args
}

const TERM_LOG = { open: ['/terminal/open', '새 터미널을 열었어요'], attach: ['/terminal/attach', '터미널에 연결했어요'], end: ['/terminal/end', '터미널을 끝냈어요'] } as const
const GRANT_LOG = {
  files: [['/grant/files', '파일 보기를 껐어요'], ['/grant/files', '파일 보기를 켰어요']],
  terminal: [['/grant/terminal', '터미널을 껐어요'], ['/grant/terminal', '터미널을 켰어요']],
  work: [['/grant/work', '일 받기를 껐어요'], ['/grant/work', '일 받기를 켰어요']],
  approve: [['/grant/approve', '위험한 승인 받기를 껐어요'], ['/grant/approve', '위험한 승인 받기를 켰어요']]
} as const

const noWork = (): never => {
  throw new MacScopeError()
}

/** 연결한 맥이 맡긴 일 (work-in.ts) */
export interface WorkCalls {
  handle(peer: { device: string; name: string }, method: string, args: unknown[]): unknown
  /** 일 받기를 껐거나 기기를 해제했다 */
  revoke(device: string): unknown
}

/** 연결한 맥의 files.*, term.*, work.* (권한은 server.ts가 본다) */
export const macCall = (files: MacFiles, terminals: MacTerminals, work?: WorkCalls): NonNullable<RemoteServerOptions['mac']> => ({
  handle: (client, peer, m, a) => (m === 'files.list' ? files.list(a[0], a[1]) : m === 'files.read' ? files.read(a[0], a[1], a[2], a[3], a[4]) : !m.startsWith('work.') ? terminals.handle(client, peer, m, a) : work ? work.handle(peer, m, a) : noWork()),
  drop: (client) => terminals.drop(client)
})

/** 원격 접속 켜기/끄기·모드·토큰·짝 맺은 기기·인증서·상태·QR을 묶는다 */
export class RemoteService {
  private server: RemoteServer | null = null
  private token: string | null = null
  private enabled = false
  private listeners = new Set<(s: RemoteStatus) => void>()
  private attach: AttachStore
  private cfg: () => RemoteConfig
  private tls: TlsManager
  private devs: DeviceStore
  private widgets: WidgetTokenStore
  private phoneLock: PhoneLock
  private lockReport: LockReportLog
  private linkLog: LinkLog
  private pairing = new PairingCodes()
  private global = new GlobalLimiter()
  private log: AccessLog
  private mdns: Pick<MdnsAdvertiser, 'host' | 'start' | 'stop'>
  private hostList: HostName[] = []
  private hostTimer: NodeJS.Timeout | null = null
  private files: MacFiles | null
  /** 다른 맥이 함께 보는 터미널. pty.ts의 출력과 창 크기가 여기로도 온다 */
  readonly terminals: MacTerminals | null
  private verifying = false
  /** 지금 서버를 띄운 설정 (바뀌면 다시 띄운다) */
  private running: RemoteConfig | null = null

  constructor(private backend: RemoteBackend, private store: TokenStore = keychainTokenStore(), private portOverride = REMOTE_PORT, private deps: SelfHostDeps = {}) {
    this.attach = new AttachStore({ hasChat: (id) => backend.chatList().some((c) => c.id === id), thumb: backend.attachThumb })
    const dir = deps.dataDir ?? DATA_DIR
    this.cfg = deps.config ?? (() => DEFAULT_REMOTE_CONFIG)
    const tlsDir = join(dir, 'remote-tls')
    this.tls = deps.tls ?? new TlsManager(tlsDir, keychainCaKeyStore(keychainItem('remote-ca-key'), fileCaKeyStore(tlsDir)))
    this.devs = deps.devices ?? new DeviceStore(join(dir, 'remote-devices.json'))
    this.widgets = deps.widgets ?? new WidgetTokenStore(join(dir, 'remote-widget-tokens.json'))
    this.phoneLock = new PhoneLock(join(dir, 'remote-lock.json'))
    this.lockReport = new LockReportLog(join(dir, 'logs', 'phone-lock.jsonl'))
    this.linkLog = new LinkLog(join(dir, 'logs', 'phone-link.jsonl'))
    this.phoneLock.onChange = () => {
      this.server?.broadcast('lock:changed', [])
      this.emit()
    }
    this.log = deps.log ?? new AccessLog(join(dir, 'logs', 'remote-access.jsonl'))
    this.mdns = deps.mdns ?? new MdnsAdvertiser()
    const m = deps.mac
    this.files = m ? new MacFiles({ projects: m.projects }) : null
    this.terminals = m ? new MacTerminals({ ...m.terminals, projects: m.projects, log: (id, what) => this.logMac(id, TERM_LOG[what]) }) : null
  }

  /** 맥에 켜 준 것과 터미널을 쓴 때만 남긴다. 친 글, 화면, 파일 이름은 남기지 않는다 */
  private logMac(id: string, [path, note]: readonly [string, string]): void {
    this.log.write({ ts: Date.now(), ip: this.devs.list().find((d) => d.id === id)?.lastIp ?? '', method: 'MAC', path, status: 200, device: id, note })
  }

  /**
   * 연결한 맥의 파일 보기·터미널·일 받기·위험한 승인 켜고 끄기. 메인 창의 IPC만 부른다: makeCall에도 도구에도 없다.
   * 파일 보기 말고는 켤 때 본인 확인을 거치고, 확인하지 못하면 켜지 않는다
   */
  async grantDevice(id: string, what: MacGrant, on: boolean): Promise<boolean> {
    const d = this.devs.list().find((x) => x.id === id && x.kind === 'mac')
    if (!d) return false
    if (on && this.deps.approvalBlock?.()) throw new Error('기기 등록 파일이 마에로 밖에서 바뀌어 켜지 않았어요. 먼저 그 알림을 확인해 주세요')
    if (on && what !== 'files' && !d[what]) {
      if (this.verifying || !this.deps.verifyUser) return false
      this.verifying = true
      const ok = await this.deps.verifyUser(d.name, what).catch(() => false).finally(() => (this.verifying = false))
      if (!ok) return false
    }
    if (this.devs.grant(id, what, on)) {
      this.logMac(id, GRANT_LOG[what][on ? 1 : 0])
      if (what === 'work' && !on) this.deps.mac?.work?.().revoke(id)
      this.server?.grantsChanged(id)
      this.deps.grantsChanged?.()
      this.emit()
    }
    return this.devs.can(id, what) === on
  }

  private grants = (id: string) => ({ files: !!this.files && this.devs.can(id, 'files'), terminal: !!this.terminals && this.devs.can(id, 'terminal'), ...(this.deps.mac?.work ? { work: this.devs.can(id, 'work') } : {}), approve: this.mayApprove(id) })

  /** 이 기기에서 위험한 승인을 허용해도 되는가. 기기 파일이 앱 밖에서 바뀌었으면 아니다 */
  mayApprove = (id: string): boolean => this.devs.can(id, 'approve') && !this.deps.approvalBlock?.()

  private risk = (r: PermissionRequest | string): boolean => {
    const p = typeof r === 'string' ? this.backend.permPending().find((x) => x.id === r) : r
    return !p || riskyForMac(p, this.backend.chatList().find((c) => c.id === p.chatId)?.cwd)
  }

  /** 이 기기가 맡긴 일이 바뀌었다. 내용은 그 기기가 물어서 받는다 */
  workChanged(id: string): void {
    this.server?.tellMac(id, 'mac:work')
  }

  private about = () => this.deps.about?.() ?? { version: '', name: localHostName() }

  private get port(): number {
    return this.portOverride || this.cfg().port
  }

  onStatus(cb: (s: RemoteStatus) => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  private emit = () => {
    const s = this.status()
    for (const l of this.listeners) l(s)
  }

  status(): RemoteStatus {
    const s = this.server?.status()
    const cfg = this.running ?? this.cfg()
    const policy = modePolicy(cfg.mode)
    return {
      enabled: this.enabled,
      running: !!s?.running,
      port: this.port,
      addresses: s?.addresses ?? [],
      devices: s?.devices ?? 0,
      macs: s?.macs ?? 0,
      error: s?.error,
      push: this.backend.push?.status(),
      config: this.cfg(),
      paired: this.devs.size,
      phoneLocks: this.phoneLock.size,
      tls: policy.tls,
      mdnsHost: s?.running ? this.hostList.find((h) => h.kind === 'mdns')?.name : undefined,
      bootstrap: s?.bootstrap ?? [],
      pairingExpiresAt: this.pairExpiry('phone'),
      macLinkExpiresAt: this.pairExpiry('mac'),
      locked: this.global.blocked() > 0
    }
  }

  /** 토큰이 없으면 만들어 키체인에 저장한다 */
  private async ensureToken(): Promise<string> {
    if (this.token) return this.token
    let t = await this.store.read()
    if (!t) {
      t = newToken()
      await this.store.write(t)
    }
    this.token = t
    return t
  }

  /** IP 말고 받는 이름 (mDNS). mDNS 광고도 여기서 갱신한다 (IP가 바뀌면 다시 광고) */
  private refreshHosts(cfg: RemoteConfig): void {
    const p = modePolicy(cfg.mode)
    const out: HostName[] = []
    if (p.mdns) {
      const ip = detectAddresses().find((a) => a.kind === 'lan')?.address
      const o = { port: this.port, name: cfg.mdnsName || undefined, ip }
      this.mdns.start(o)
      out.push({ name: this.mdns.host(o), kind: 'mdns' })
    }
    this.hostList = out
  }

  private caPage = (host: string, lang: Lang = 'ko'): string => {
    const ca = this.tls.caInfo()
    const h = host.replace(/:\d+$/, '')
    return caPageHtml({ fingerprint: ca?.fingerprint ?? '', hostLabel: localHostName(), httpsUrl: `https://${h}:${this.port}`, lang })
  }

  private makeServer(cfg: RemoteConfig): RemoteServer {
    const policy = modePolicy(cfg.mode)
    const v = this.backend.voice && new VoiceTranscriber(this.backend.voice)
    return new RemoteServer({
      port: this.port,
      token: () => this.token,
      call: makeCall(this.backend, this.attach),
      attach: this.attach,
      lock: { store: this.phoneLock, gate: new LockGate(this.backend), report: this.lockReport },
      voice: v && ((a, t) => v.transcribe(a, t)),
      views: this.backend.phoneViews,
      conv: this.backend.conversation,
      linkLog: this.linkLog,
      push: this.backend.push,
      permHistory: this.backend.permHistory && (() => this.backend.permHistory!()),
      onChange: this.emit,
      policy,
      tls: (names) => this.tls.serverFor(names),
      hostNames: () => this.hostList,
      devices: this.devs,
      pairing: this.pairing,
      global: this.global,
      log: this.log,
      selfPeer: this.deps.selfPeer,
      approvalBlock: this.deps.approvalBlock,
      language: this.deps.language,
      bootstrap: policy.bootstrap
        ? {
            page: this.caPage,
            pem: () => this.tls.caInfo()?.pem ?? '',
            der: () => this.tls.caInfo()?.der ?? Buffer.alloc(0),
            mobileconfig: () => {
              const ca = this.tls.caInfo()
              return ca ? mobileConfig(ca, localHostName()) : ''
            }
          }
        : undefined,
      info: (device) => {
        const a = this.about()
        return serverInfo(a.name, a.version, device && this.files ? this.grants(device) : undefined)
      },
      mac: this.files && this.terminals ? macCall(this.files, this.terminals, this.deps.mac?.work?.()) : undefined,
      macRisk: this.risk,
      leave: (device) => void this.revokeDevice(device),
      onPaired: () => {
        this.pairing.cancel()
        this.deps.onPaired?.()
        const left = this.devs.list().map((d) => d.id)
        this.widgets.keepDevices(left)
        this.backend.push?.keepDevices(left)
      },
      widget: this.backend.widgetSummary
        ? { tokens: this.widgets, summary: (locked) => this.backend.widgetSummary!(locked), issue: (name, device) => this.widgetIssue(name, device), list: () => this.widgets.list(), revoke: (id) => this.widgets.revoke(id) }
        : undefined
    })
  }

  async setEnabled(on: boolean): Promise<void> {
    if (on === this.enabled && !!this.server === on) return
    this.enabled = on
    if (on) {
      const cfg = this.cfg()
      const policy = modePolicy(cfg.mode)
      if (policy.legacyToken) await this.ensureToken()
      if (policy.tls) await this.tls.ensureCa()
      this.running = cfg
      this.refreshHosts(cfg)
      this.hostTimer = setInterval(() => this.running && this.refreshHosts(this.running), 15_000)
      this.server = this.makeServer(cfg)
      this.attach.start()
      await this.server.start()
    } else {
      await this.shutdown()
    }
    this.emit()
  }

  private async shutdown(): Promise<void> {
    const s = this.server
    this.server = null
    this.running = null
    if (this.hostTimer) clearInterval(this.hostTimer)
    this.hostTimer = null
    this.mdns.stop()
    this.pairing.cancel()
    this.attach.stop()
    await s?.stop()
  }

  /** 설정(모드·포트·이름)이 바뀌었다: 켜져 있으면 새 설정으로 다시 띄운다 */
  async configChanged(): Promise<void> {
    if (this.enabled && this.server) {
      await this.shutdown()
      this.enabled = false
      await this.setEnabled(true)
    } else this.emit()
  }

  /** 토큰을 새로 만들고 이전 토큰·세션·연결을 모두 폐기한다 */
  async regenerate(): Promise<void> {
    const t = newToken()
    await this.store.write(t)
    this.token = t
    this.server?.disconnectAll()
    this.devs.setShared(false)
    this.backend.push?.revokeAll() // 토큰이 바뀌면 이전 구독도 폐기한다
    this.widgets.revokeAll() // 위젯 토큰도 함께 폐기한다
    this.emit()
  }

  /** 위젯 토큰 발급. 원문은 이 반환값에만 있다. urls는 위젯에 넣을 서버 주소 후보 (https 우선) */
  private widgetIssue(name: unknown, device?: string): WidgetTokenIssued {
    const { info, token } = this.widgets.add(name, device)
    const urls = (this.server?.status().addresses ?? []).map((a) => a.url).sort((a, b) => Number(b.startsWith('https:')) - Number(a.startsWith('https:')))
    return { info, token, urls }
  }

  /** 데스크톱 이벤트를 연결된 폰에 전달한다 */
  forward(channel: string, args: unknown[]): void {
    if (!this.server) return
    const a = forwardArgs(channel, args, this.backend.projectOf)
    if (a) this.server.broadcast(channel, a)
  }

  /** 설정 화면에서만 부른다: 공용 토큰 접속 링크(Tailscale 모드만, 토큰은 #조각)와 QR(SVG). 자체 모드는 짝 맺기(pairStart)를 쓴다 */
  async links(): Promise<RemoteLink[]> {
    if (!this.server || !this.running || !modePolicy(this.running.mode).legacyToken) return []
    const token = await this.ensureToken()
    const out: RemoteLink[] = []
    for (const a of this.server.status().addresses) {
      const url = `${a.url}/#t=${token}`
      out.push({ ...a, link: url, qrSvg: await qr(url) })
    }
    return out
  }

  /** "폰 연결": 1회용 짝 코드(5분)와 QR. 새로 만들면 이전 코드는 무효 */
  async pairStart(): Promise<RemotePairing> {
    if (!this.server) throw new Error('원격 접속을 먼저 켜세요')
    const addrs = this.server.status().addresses
    const base = addrs.find((a) => a.kind === 'mdns') ?? addrs.find((a) => a.url.startsWith('https:')) ?? addrs[0]
    if (!base) throw new Error('접속할 수 있는 주소가 없습니다')
    const { code, expiresAt } = this.pairing.create()
    const link = `${base.url}/#p=${code}`
    this.emit()
    return { code: formatPairCode(code), expiresAt, link, qrSvg: await qr(link) }
  }

  /** 그 종류의 코드가 살아 있으면 만료 시각 */
  private pairExpiry(kind: DeviceKind): number | null {
    const a = this.pairing.active()
    return a?.kind === kind ? a.expiresAt : null
  }

  /** 폰 연결 화면이 닫힐 때도 부른다: 복사해 둔 다른 맥 링크는 건드리지 않는다 */
  pairCancel(kind: DeviceKind = 'phone'): void {
    if (this.pairExpiry(kind) !== null) this.pairing.cancel()
    this.emit()
  }

  /** "다른 맥 연결" 링크 (5분, 한 번). 폰의 짝 코드와 같은 규칙이고, 이 코드로 붙은 기기는 맥으로 적혀 mac-scope.ts의 일만 할 수 있다 */
  macLink(): { link: string; expiresAt: number } {
    if (!this.server || !this.running) throw new Error('원격 접속을 먼저 켜세요')
    const ca = modePolicy(this.running.mode).tls ? this.tls.caInfo()?.pem : undefined
    const urls = this.server.status().addresses.map((a) => a.url).filter(isSafeUrl)
    // 테일스케일 주소를 먼저: 어디서든 닿는다
    urls.sort((a, b) => Number(viaTailscale(b)) - Number(viaTailscale(a)))
    if (!urls.length) throw new Error('테일스케일 주소를 찾지 못했어요. 이 맥에서 테일스케일을 켜 주세요')
    const { code, expiresAt } = this.pairing.create('mac')
    this.emit()
    return { link: makeLink({ name: this.about().name, urls, code, ca }), expiresAt }
  }

  /** 잠기지 않은 폰 연결 수 */
  openPhones(): number {
    return this.server?.openClients() ?? 0
  }

  /**
   * 짝 코드 카드(show-card.ts)의 값. 코드는 사용자가 카드에서 누를 때(load) 만들고, 카드가 닫히면 그 코드가 아직 살아 있을 때만 취소한다.
   * 짝 맺기의 접속 제한은 그대로다: 카드는 새 폰이 어디에 있어야 하는지만 알린다
   */
  pairCard(): { via: 'lan' | 'tailscale'; load(): Promise<ShowValue>; end(): void } | { blocked: string } {
    if (!this.server || !this.running) return { blocked: '원격 접속이 꺼져 있습니다. 사용자가 맥의 설정 > 폰 연결에서 켜야 합니다' }
    if (this.global.blocked()) return { blocked: '짝 맺기 실패가 많아 잠시 막혀 있습니다. 15분쯤 뒤에 다시 하세요' }
    let made: number | null = null
    return {
      via: this.running.mode === 'tailscale' ? 'tailscale' : 'lan',
      load: async () => {
        const job = this.pairStart()
        made = this.pairing.active()?.expiresAt ?? null
        const p = await job
        return { expiresAt: p.expiresAt, pair: { base: p.link.split('/#')[0], code: p.code, link: p.link, qrSvg: p.qrSvg } }
      },
      end: () => {
        if (made !== null && this.pairing.active()?.expiresAt === made) this.pairCancel()
      }
    }
  }

  devices(): RemoteDevice[] {
    const on = new Set(this.server?.connectedDevices() ?? [])
    return this.devs.list().map((d) => ({ ...d, connected: on.has(d.id) }))
  }

  /** 기기 해지: 토큰을 지우고 그 기기의 연결을 바로 끊는다 */
  revokeDevice(id: string): boolean {
    const ok = this.devs.revoke(id)
    if (ok) {
      this.deps.mac?.work?.().revoke(id)
      this.server?.disconnectDevice(id)
      this.deps.grantsChanged?.()
      this.phoneLock.drop(id)
      this.widgets.revokeDevice(id)
      this.backend.push?.dropDevice(id)
      // 마지막 폰을 해지했으면 남은 알림 구독도 그 폰의 것이다
      if (this.devs.registration() === 'none') this.backend.push?.revokeAll()
    }
    this.emit()
    return ok
  }

  /** PC 설정 › 폰 연결의 "폰 잠금 해제": 폰을 잃었거나 Face ID 등록이 깨졌을 때 모든 폰의 잠금을 끈다 */
  clearPhoneLock(): void {
    this.phoneLock.clear()
  }

  /** 로컬 CA 정보와 CA 받기 페이지 QR (서버가 자체 HTTPS 모드로 켜져 있을 때만 페이지가 있다) */
  async caInfo(): Promise<RemoteCaInfo> {
    const ca = await this.tls.ensureCa()
    const st = this.server?.status()
    const mdnsHost = this.hostList.find((h) => h.kind === 'mdns')?.name
    const urls = [...(st?.bootstrap.length && mdnsHost ? [`http://${mdnsHost}:${this.port + 1}/`] : []), ...(st?.bootstrap ?? [])]
    return { fingerprint: ca.fingerprint, notAfter: ca.notAfter, keyStore: this.tls.keyStoreKind, pages: await Promise.all(urls.map(async (url) => ({ url, qrSvg: await qr(url) }))) }
  }

  accessLog(n = 100): RemoteAccessEntry[] {
    return this.log.tail(Math.max(1, Math.min(500, Math.floor(n) || 100)))
  }

  async dispose(): Promise<void> {
    await this.shutdown()
  }
}
