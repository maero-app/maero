import { APP_NAME, APP_NAME_EN } from '@shared/app-name'
import { homedir } from 'node:os'
import { app, autoUpdater, BrowserWindow, ClipboardItem, clipboard, dialog as rawDialog, globalShortcut, ipcMain as rawIpc, Menu, nativeImage, net, Notification, powerMonitor, safeStorage, session, shell, systemPreferences } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { appendFileSync, copyFileSync, existsSync, readFileSync, renameSync, statSync } from 'node:fs'
import { MAX_ATTACHMENTS, MAX_FILE_BYTES } from '@shared/attachments'
import { parseChatMode } from '@shared/chat-mode'
import { validateUploads } from './attachments'
import { checkImage, readImageDataUrl, setProjectImageRoots } from './gen-images'
import { lastStep, Restarter, RestartFile, startWatchdog } from './restart'
import { WaitingStore } from './waiting-store'
import type { RestartPlan } from '@shared/restart'
import { appBundle, modelLicense, vadModel, voiceDir } from './app-paths'
import { spawnSession, writeSession, resizeSession, killSession, killAll, busyTerminals, foregroundProgram, runLogin, listSessions, sessionScreen, sessionSize, sharedSessions, watchPty } from './pty'
import { userPresent } from './user-presence'
import { getRules, phoneRules, phoneRulesPreview, savePhoneRules, saveRules } from './rules'
import { isRulesVersion } from '@shared/rules'
import { addProfile, listProfiles, oneAccount } from './profiles'
import { AccountNamer, parseAgyStatus, parseClaudeAuth, run } from './account-names'
import { readCodexAccount } from './usage/codex'
import { makeAccountSwitch } from './account-switch'
import { loadState, saveState } from './state'
import { BuiltinBrowser } from './browser'
import { DOWNLOAD_DIR, downloadDir } from './browser-files'
import { BrowserLibraryStore } from './browser-history'
import { hardenSession } from './browser-session'
import { BIN, DATA_DIR, STATE_FILE, acpBin, ensureDir, ensureWorkDir } from './paths'
import { acpIssue } from './agents/acp'
import { SessionStore, isRecordId, summarize } from './session-store'
import { ChatLogStore } from './chat-log'
import { backfillChats, defaultSources, skipImport } from './chat-import'
import { SlashCatalog } from './slash-catalog'
import { restoreProblem } from './session-restore'
import { TranscriptStore } from './transcript-store'
import { restoreOnStart } from './startup-restore'
import { ChatManager, acpEnabled, defaultRestoreEnv } from './chat'
import { APPROVAL_MODE_FILE, ApprovalModes } from './approval-mode'
import { approvalLine, isApprovalMode, isAskToggle, type ApprovalMode, type ApprovalModeState, type AskToggle } from '@shared/approval-mode'
import { PermissionBroker, joinsPending } from './permissions'
import { PermHistory, askEntry, everyEntry, modeEntry, rulesEntry } from './perm-history'
import { MacNotifier, approvalItem, macChatName, pinItem, secretItem } from './mac-notify'
import { osascriptNotify } from './mac-osascript'
import { SnippetStore } from './snippets'
import { Orchestrator } from './orchestrator'
import { IdleRelease } from './idle-release'
import { WorkerJanitor } from './worker-janitor'
import { BrowserAgent } from './browser-agent'
import { builtinProvider } from './agent-tab'
import { EgoBrowser } from './ego-browser'
import { egoApp } from './ego-bin'
import { ComputerAgent, isPermissionResult } from './computer-agent'
import { mergeWorkerDone, movePushOnError, normalizeMacNotifyKinds, normalizeRestore, normalizeSettingsApproval } from './auth-settings'
import { InstanceFile, OLD_EXIT_WAIT_MS, acquire, isIdeCommand, pidAlive, pollUntil, readProc, sameStart } from './instance'
import { QuitSequence, childrenOf, killNow, listProcs, reapProcs } from './quit'
import { Updater } from './updater'
import { createEngine, updateOff } from './update-engine'
import { canWrite, setWriteGuard } from './write-guard'
import { artifacts } from './remote/artifacts'
import { MAX_OPEN_CHATS, RemoteService, openCount } from './remote/service'
import { widgetSummary } from './remote/widget'
import { listPhoneAgents, type AgentProbe } from './remote/agents'
import { PROVIDERS, PROVIDER_NAME, isProvider, type AiChoice, type Provider } from '@shared/provider-switch'
import { AppPush, loadApnsKey } from './remote/apns'
import { PushService, fileStore, isUrgentApproval, loadVapid, prefsFile } from './remote/push'
import { UserApprovals } from './user-approval'
import type { LifeEvent } from './remote/push'
import { DoneJudge } from './done-notify'
import { PhoneViews, SessionPushQueue, atMac } from './remote/session-push'
import { PhoneMetricsLog } from './remote/phone-metrics'
import { UsageService, usageCacheFile } from './usage/service'
import { agyLoginState, geminiLoginState } from './usage/gemini-login'
import { fetchAgyUsage } from './usage/agy'
import { geminiBackend } from './agents/gemini'
import { loadAgentModels } from './agy-models'
import { agentModels, mergeModelDefaults } from '@shared/models'
import { parseDefaultPrompt } from '@shared/default-prompt'
import { baseEnv } from './env'
import { profileDir } from './profiles'
import { DictationService } from './voice'
import { readWords, WORDS_FILE } from './voice/whisper'
import { DictationModels } from './voice/dictation-models'
import { VoiceError } from './remote/voice'
import { ConversationHub, redactVoiceLog } from './remote/conversation'
import { ConversationService } from './voice/conversation/service'
import { HANDS_FREE_ID, HANDS_FREE_TITLE, HandsFreeExecutor } from './voice/conversation/hands-free-executor'
import { claudeNeed, macNeed } from './voice/conversation/hands-free-need'
import { frontApp, ScreenPeek } from './voice/conversation/hands-free-peek'
import { chatSessionPort, makeHandsFreeGuard, voiceClaudeEnv } from './voice/conversation/ide-ports'
import { electronFork } from './voice/conversation/electron-fork'
import { Shortcuts } from './shortcuts'
import { BROWSER_SHORTCUTS, MAIN_SHORTCUTS, checkShortcuts, isRendererShortcut } from '@shared/shortcuts'
import { VoiceChatSetup } from './voice/voice-chat'
import { MODEL_LICENSE, ModelStore } from './voice/voice-model'
import { isVoiceModelName, VOICE_POLICY } from '@shared/voice'
import { isDictationEngine } from '@shared/dictation'
import type { AppPushKeyResult, AppSettings, Bounds, ChatAgent, ChatOpenRequest, HistoryRestoreResult, SecretSitesResult, SessionSummary, SiteProblem, SpawnRequest, WorkerClosedNotice } from '@shared/types'
import { normalizeRemoteConfig } from '@shared/remote-config'
import { isLanguageSetting } from '@shared/i18n/core'
import { isResourceWatch } from '@shared/resource'
import { ResourceService } from './resource/service'
import { macProbe } from './resource/probe'
import { procTags, tagProc } from './proc-tags'
import { realPath } from './guard-files'
import { Trash } from './trash'
import { isUntrusted, sealInit, trustAll, untrusted } from './sealed'
import { PROJECTS_FILE, Projects } from './projects'
import { addProject } from './add-project'
import { isPlaced, isProjectId, profileLabel, type PhoneProfiles, type ProjectPatch } from '@shared/projects'
import { ACP_IDS, acpMap, isAcpAgent, normalizeAcpAgents, type AcpAgentId } from '@shared/acp-agents'
import { selfPeer } from './remote/self-peer'
import { ShowHub } from './show-card'
import { ShowCards, ShowServer } from './show-server'
import { safeName } from '@shared/attachments'
import { SecretClipboard } from './mac-clipboard'
import { MacHub } from './remote-mac/hub'
import { registerMacIpc } from './remote-mac/ipc'
import { saveTarget } from './remote-mac/save'
import { MacLost, MacRefused } from './remote-mac/errors'
import { WorkIn } from './work-in'
import { WorkLost, WorkOut, WorkRefused } from './work-out'
import { macName } from './remote-mac/name'
import { realRules } from './remote-mac/transport'
import { MacList, keychainVault } from './remote-mac/vault'
import { PAIR_TTL_MS } from './remote/devices'
import { LinkLog } from './remote/link-log'
import { guardDialog, guardIpc, SelfGuard } from './self-guard'
import { SecretInputHub, SecretInputServer, keychainWrite } from './secret-input'
import { keyIdOf, removeApnsKey, saveApnsKey } from './apns-key'
import { keychainStore } from './secrets'
import { SECRET_SITES_FILE, SecretSites, sharedByCookie } from './secret-sites'
import { SecretUses } from './secret-use'
import { PinHub } from './pin-input'
import { lightFrame } from './pin-image'
import { appMenuTemplate, type MenuShortcut } from './app-menu'
import { cancelLogin, checkTool, firstRunStep, isFreshInstall, loginTool, optionalTools } from './first-run'
import { GUIDE_VERSION, isFirstRunStep, isSetupTool, type SetupTool } from '@shared/first-run'
import { mt } from './ui-lang'

// Chromium이 쓰는 폴더도 데이터 폴더 안에 둔다: 시험용 데이터 폴더로 띄우면 브라우저 저장소까지 갈린다
app.setPath('userData', join(ensureDir(DATA_DIR), 'electron'))

const validAgent = (a: unknown): ChatAgent => {
  if (a === 'claude' || a === 'codex' || a === 'gemini' || isAcpAgent(a)) return a
  throw new Error('알 수 없는 에이전트')
}

const ZOOM_MIN = 0.6
const ZOOM_MAX = 2
const clampZoom = (f: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(f * 100) / 100))

/** 화면 배율을 적용하고 설정에 저장한다 (재실행 뒤에도 유지) */
function setZoom(f: number): number {
  const z = clampZoom(f)
  win?.webContents.setZoomFactor(z)
  const st = loadState()
  st.settings.zoomFactor = z
  saveState(st)
  return z
}

let win: BrowserWindow | null = null
/** 앱이 켜진 시각 (폰 위젯 요약) */
const STARTED_AT = Date.now()
/** 연결한 다른 맥의 목록. AI가 맡겨도 되는지도 여기 있어 봉인한다 */
const MACS_FILE = join(DATA_DIR, 'remote-macs.json')
/** 폰 등록·잠금 파일. 앱 밖에서 바뀌었으면 접속은 두고 폰 승인만 멈춘다 */
const PHONE_FILES = ['remote-devices.json', 'remote-lock.json'].map((f) => join(DATA_DIR, f))
/** 아이폰 앱의 푸시 토큰. 밖에서 바뀌면 그 토큰으로 보내지 않을 뿐이고 폰 승인은 막지 않는다 */
const PUSH_APPS_FILE = join(DATA_DIR, 'push-apps.json')
let browser: BuiltinBrowser | null = null

/** AI가 화면을 조작하는 동안 보호된 일을 막는다. 아래 ipcMain과 dialog는 모두 이것을 거친다 */
const guard = new SelfGuard({ send: (ch, ...a) => !!win && !win.isDestroyed() && (win.webContents.send(ch, ...a), true) })
const ipcMain = guardIpc(rawIpc, guard)
const dialog = guardDialog(rawDialog, guard)
/** 마에로 코드가 스스로 끝내는 종료 (사용자가 누른 업데이트 등). 메뉴 "종료"와 cmd+q는 AI가 조작하는 동안 막힌다 */
let quitOk = false
const quitApp = () => {
  quitOk = true
  app.quit()
}

const send = (ch: string, ...args: unknown[]) => {
  remote.forward(ch, args)
  if (win && !win.isDestroyed()) win.webContents.send(ch, ...args)
}
const APP_ROOT = join(__dirname, '../..')
/** 명령줄에서 같은 앱인지 볼 때 쓰는 앱 폴더 (심볼릭 링크로 연 경우 명령줄의 글자가 다를 수 있다). 포장한 앱은 명령줄에 폴더가 없어 비워 둔다 */
const APP_ROOTS = app.isPackaged ? [] : [...new Set([APP_ROOT, app.getAppPath()])]
const instance = new InstanceFile(join(DATA_DIR, 'run'))
const instanceLog = (rec: Record<string, unknown>) => {
  try {
    ensureDir(join(DATA_DIR, 'logs'))
    appendFileSync(join(DATA_DIR, 'logs', 'instance.jsonl'), JSON.stringify({ ts: Date.now(), pid: process.pid, ...rec }) + '\n')
  } catch {
    /* 기록 실패는 무시 */
  }
}
const chats = new ChatManager({
  event: (id, ev, seq) => send('chat:event', id, ev, seq),
  info: (info) => {
    send('chat:info', info)
    conversation.sessionsChanged()
    phonePulse()
  },
  activity: (id, a) => send('chat:activity', id, a),
  queue: (id, items) => send('chat:queue', id, items)
})
const permHistory = new PermHistory()
// 글 조각 저장소(규칙·프롬프트): 데스크톱과 폰이 같은 파일을 쓴다. 바뀌면 렌더러·폰에 알린다
const snippets = new SnippetStore()
// 맥 알림: 창이 앞에 없을 때만. 폰 푸시와 따로 돈다 (판단은 mac-notify.ts)
const macNotifier = new MacNotifier({
  enabled: () => loadState().settings.macNotify,
  supported: () => Notification.isSupported(),
  front: windowInFront,
  show: (note, on) => {
    const n = new Notification(note)
    n.on('click', () => on.click())
    n.on('failed', (_e, error) => on.failed(String(error)))
    n.show()
    return { close: () => n.close() }
  },
  fallback: osascriptNotify,
  open: (ids) => {
    if (focusWindow() === 'ok' && ids.length) win?.webContents.send('perm:reveal', ids)
  },
  openChat: revealChat,
  kinds: () => loadState().settings.macNotifyKinds,
  tr: mt,
  log: (rec) => {
    try {
      ensureDir(join(DATA_DIR, 'logs'))
      appendFileSync(join(DATA_DIR, 'logs', 'mac-notify.jsonl'), JSON.stringify({ ts: Date.now(), ...rec }) + '\n')
    } catch {
      /* 기록 실패는 무시 */
    }
  }
})
const permissions = new PermissionBroker({
  request: (r) => {
    send('perm:request', r)
    phonePulse()
    macNotifier.request(approvalItem(r, macChatName(chats.get(r.chatId)?.info, mt)))
    // 폰이 잠겨 있어도 알림이 가게 한다 (내용 없는 푸시). 구독이 없거나 실패해도 데스크톱 카드는 그대로 뜨고, 결과는 원격 패널에 보인다
    if (remote.status().enabled) {
      // 같은 세션에 대기 카드가 있으면 합치고, 일반 요청은 최소 간격을 둔다 (에이전트가 부른 승인은 항상 바로)
      void push.notifyApproval({
        urgent: isUrgentApproval(r),
        sameChatPending: joinsPending(r, permissions.pendingList()),
        minIntervalSec: loadState().settings.settingsApproval.pushCoalesceSec,
        from: noteRoom(r.chatId)
      })
    }
  },
  resolved: (id, result) => {
    send('perm:resolved', id, result)
    macNotifier.resolved(id)
    phonePulse()
  }
}, permHistory)
/** 알림이 가리키는 대화와 다시 열 때 쓸 기록 id. 작업자는 자기 기록이 없어 지휘자 것을 준다 */
function noteRoom(chatId: string): { chatId: string; thread?: string } {
  const i = chats.get(chatId)?.info
  const thread = (i?.parentId ? chats.get(i.parentId)?.info : i)?.thread
  return { chatId, ...(thread ? { thread } : {}) }
}
/** 폰 알림 기록 (logs/push.jsonl): 보낸 결과와 보내지 않은 이유. 1MB가 넘으면 .1로 넘긴다 */
function pushLog(rec: Record<string, unknown>): void {
  const file = join(DATA_DIR, 'logs', 'push.jsonl')
  try {
    ensureDir(join(DATA_DIR, 'logs'))
    if (existsSync(file) && statSync(file).size > 1024 * 1024) renameSync(file, file + '.1')
    appendFileSync(file, JSON.stringify(rec) + '\n')
  } catch {
    /* 기록 실패는 무시 */
  }
}
/** 아이폰 앱으로 보내는 애플 푸시. 키체인에 인증 키가 없으면 꺼져 있다 */
const appPush = new AppPush({
  file: PUSH_APPS_FILE,
  key: () => loadApnsKey(),
  ip: (id) => remote.devices().find((d) => d.id === id)?.lastIp,
  onChange: () => send('remote:status', remote.status()),
  log: (rec) => pushLog(rec)
})
/** 실행 중인 대화와 승인이 바뀌면 폰 위젯과 실시간 현황에 알린다. 작업자의 승인은 지휘자 것으로 센다 */
function phonePulse(): void {
  if (!remote.status().enabled) return
  const list = chats.list()
  const top = (id: string) => list.find((c) => c.id === id)?.parentId ?? id
  appPush.pulse({ running: list.filter((c) => c.status === 'running').map((c) => c.id), asks: permissions.pendingList().map((r) => top(r.chatId)) })
}
const push = new PushService({
  store: fileStore(join(DATA_DIR, 'push-subscriptions.json')),
  app: appPush,
  // 알림 종류별 켜고 끄기 (폰 설정)
  prefs: prefsFile(join(DATA_DIR, 'push-prefs.json')),
  vapid: () => loadVapid(),
  pending: () => {
    const l = permissions.pendingList()
    const ap = l.find((r) => r.approval)
    // 에이전트가 부른 승인(결제·전송 등)은 잠금화면 문구에 종류·제목·금액만 싣는다 (카드 번호 등은 user-approval.ts가 이미 가렸다)
    const pin = pinHub.site()
    const sec = secretHub.headline() ?? (pin ? `${mt('숫자 비밀번호')} · ${pin}` : null)
    // 누르면 갈 대화: 문구에 적힌 승인의 것. 문구가 건수뿐이고 여러 대화의 것이면 없다
    const room = ap?.chatId ?? (new Set(l.map((r) => r.chatId)).size === 1 ? l[0].chatId : null)
    return { count: l.length, ...(l.length ? { from: room ? noteRoom(room) : null } : {}), ...(ap ? { approval: ap.summary } : {}), ...(sec ? { secret: sec } : {}) }
  },
  onChange: () => send('remote:status', remote.status()),
  log: (rec) => pushLog(rec)
})
/** 맥에 따로 있던 작업자 실패 폰 알림 스위치를 폰 설정 하나로 옮긴다. 앱 밖에서 바뀐 설정 파일은 다시 적지 않고 다음에 옮긴다 */
function movePushSwitch(): void {
  const st = loadState()
  if (movePushOnError(st.settings.workerDone, () => void push.setPrefs({ worker: false })) && !isUntrusted(STATE_FILE)) saveState(st)
}
/** IDE 생명주기 알림 (원격 접속을 켜 둔 경우만, 종류별 설정은 PushService가 본다). 실패는 무시 */
const notifyLife = (e: LifeEvent): Promise<unknown> => (loadState().settings.remoteEnabled ? push.notifyLife(e).catch(() => 'failed') : Promise.resolve('off'))
chats.permissions = permissions
const sessionStore = new SessionStore(join(DATA_DIR, 'sessions'))
chats.store = sessionStore
// 이력이 바뀌면 PC 이력 화면과 폰 "지난 오케스트레이션"이 다시 읽는다
const historyChanged = () => send('history:changed')
sessionStore.onChange = historyChanged
const transcripts = new TranscriptStore(join(DATA_DIR, 'transcripts'))
chats.transcripts = transcripts
/** 저장된 오케스트레이션 요약 전부 (PC 이력 화면과 폰이 같은 목록을 쓴다) */
// 프로젝트: 목록에서 보이는 자리는 사용자가 옮긴 소속(place) 먼저, 없으면 작업 폴더로 계산한다. 기본값·신뢰 폴더는 늘 작업 폴더로만 정한다
const projects = new Projects(() => loadState().settings.defaultCwd)
projects.onChange = () => send('projects:changed')
// 결과물 카드와 생성 이미지는 등록된 프로젝트 폴더의 파일도 보여 준다
artifacts.projects = () => projects.list()
setProjectImageRoots(() => projects.list())
chats.projectOf = (c) => projects.shownId(c)
chats.projectDefaults = (cwd, agent) => projects.defaultsFor(cwd, agent)
chats.onCreated = (i) => projects.used(i)
/** 프로젝트마다 가장 최근 대화 시각 */
function projectActivity(): Record<string, number> {
  const at: Record<string, number> = {}
  for (const c of [...chats.chatLogList(), ...historyList()]) if (c.projectId) at[c.projectId] = Math.max(at[c.projectId] ?? 0, c.updatedAt)
  return at
}
const phoneProfiles = (): PhoneProfiles => {
  const p = listProfiles()
  const of = (a: ChatAgent) => ({ active: p.active[a], items: p[a].map((x) => ({ id: x.name, name: profileLabel(x.name) })) })
  // 계정을 하나만 쓰는 AI는 그 하나만 보낸다 (예전에 만든 폴더가 있어도 쓰이지 않는다)
  const gemini = of('gemini')
  return { claude: of('claude'), codex: of('codex'), gemini: p.geminiOne ? { active: 'default', items: gemini.items.filter((x) => x.id === 'default'), one: true } : gemini, ...acpMap((a) => of(a.id as AcpAgentId)) }
}

function historyList(): SessionSummary[] {
  const env = defaultRestoreEnv()
  return sessionStore.list().map((r) => {
    const openId = chats.openChatIdOf(r.id)
    const projectId = projects.shownId(r)
    return { ...summarize(r, !!openId, restoreProblem(r, env), openId), ...(projectId ? { projectId } : {}), ...(isPlaced(r.place, projectId) ? { placed: true as const } : {}) }
  })
}
/** 이력 항목 다시 열기 (PC 클릭·폰 탭 공통). 프로세스는 첫 메시지 때 뜬다 */
function historyRestore(id: string, via?: string): HistoryRestoreResult {
  const r = chats.restoreOrchestration(id, { holdWake: true, via })
  if (r.ok && !r.alreadyOpen) historyChanged()
  return r
}
// 일반 채팅 기록 (폰 "채팅" 탭에서 목록·본문을 보고 이어 간다)
chats.chatLog = new ChatLogStore(join(DATA_DIR, 'chats'))
/** 이 계정으로 CLI를 띄우는 환경 */
function accountEnv(agent: 'claude' | 'codex', profile: string): Record<string, string> {
  const env = baseEnv()
  const dir = profileDir(agent, profile)
  if (dir) env[agent === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'] = dir
  return env
}
const usage: UsageService = new UsageService({
  env: (agent, profile) => accountEnv(agent, profile ?? listProfiles().active[agent]),
  claudeProfile: () => listProfiles().active.claude,
  claudeProfiles: () => listProfiles().claude.map((p) => p.name),
  profile: (agent) => listProfiles().active[agent],
  profiles: (agent) => accountNamesOf(agent),
  geminiBackend: () => geminiBackend(),
  fetchAgy: () => fetchAgyUsage(BIN.agy, baseEnv()),
  geminiState: () => (geminiBackend() === 'agy' ? agyLoginState(BIN.agy) : geminiLoginState(BIN.gemini, profileDir('gemini', listProfiles().active.gemini))),
  emit: (s) => send('usage:update', s),
  cacheFile: usageCacheFile(DATA_DIR)
})
chats.usageSink = usage
/** 고를 수 있는 등록 이름 */
function accountNamesOf(agent: Provider): string[] {
  return oneAccount(agent) ? ['default'] : listProfiles()[agent].map((p) => p.name)
}
// 계정마다 로그인한 사람: 계정 화면을 열 때 CLI에 묻는다. GPT는 같은 물음으로 그 계정의 한도도 읽는다 (모델은 부르지 않는다)
const accountNamer = new AccountNamer({
  names: accountNamesOf,
  read: async (agent, name) => {
    if (agent === 'claude') return parseClaudeAuth((await run(BIN.claude, ['auth', 'status', '--json'], accountEnv('claude', name))).out)
    if (agent === 'codex') {
      const r = await readCodexAccount(accountEnv('codex', name))
      usage.codexSeen(name, r.usage)
      return r.who
    }
    if (geminiBackend() === 'agy') {
      const r = await run(BIN.agy, ['login', '--status'], baseEnv())
      return parseAgyStatus(r.code, r.out)
    }
    return { state: geminiLoginState(BIN.gemini, profileDir('gemini', name)) === 'login-required' ? 'login-required' : 'unknown' }
  }
})
// AI마다 쓸 계정을 고르는 하나뿐인 길: 맥 설정(profiles:setActive)과 폰 설정(account.switch)
const switchAccount = makeAccountSwitch({ chats, usage, changed: () => send('profiles:changed') })
chats.onTurnEnd = (agent, profile) => usage.turnEnded(agent, profile)
/** 앱이 끝날 때 세션을 정리한다 */
const disposeChats = (): void => chats.disposeAll()
chats.waiting = new WaitingStore(join(DATA_DIR, 'run', 'waiting.bin'), { available: () => safeStorage.isEncryptionAvailable(), encrypt: (t) => safeStorage.encryptString(t), decrypt: (b) => safeStorage.decryptString(b) })
/** 마에로 다시 시작. 부르는 곳은 명령 팔레트(app:restart)와 승인된 폰(app.restart) 둘뿐이다: 에이전트 도구와 다른 맥에는 잇지 않는다 */
const restartFile = new RestartFile(join(DATA_DIR, 'run', 'restart.json'))
const restarter = new Restarter({
  now: Date.now,
  lastAt: () => restartFile.lastAt(),
  aiActing: () => guard.on,
  quitting: () => quitSeq.quitting,
  update: () => updater.pending,
  save: () => {
    chats.keepWaiting = true
    chats.flushAll()
    chats.saveWaiting()
  },
  // 시험용 데이터 폴더로 띄웠거나 포장하지 않은 앱은 open으로 같은 상태가 되지 않는다: 끝내기만 한다
  watchdog: () => startWatchdog(process.pid, app.isPackaged && !process.env.MAERO_HOME ? appBundle() : ''),
  mark: (at) => restartFile.mark(at),
  tell: (boot) => remote.forward('app:restarting', [boot]),
  leave: () => {
    quitSeq.begin() // 창이 닫히지 않아도 여기서부터 제한 시간을 잰다
    quitApp()
  },
  log: instanceLog
})
const restartPlan = async (): Promise<RestartPlan> => ({
  boot: restarter.boot,
  items: [
    ...chats.working().map((i) => ({ kind: i?.role === 'chat' || i?.role === 'orchestrator' ? ('chat' as const) : ('worker' as const), title: i?.title ?? '' })),
    ...(await busyTerminals()).map((title) => ({ kind: 'terminal' as const, title }))
  ],
  waiting: chats.waitingCount(),
  update: updater.pending === 'ready' || updater.pending === 'staged' ? updater.pending : null
})
/** 설치·로그인 상태 (값은 읽지 않는다). 폰의 새 대화와, 하던 대화의 AI 바꾸기가 같이 쓴다 */
const agentProbe: AgentProbe = {
  enabled: acpEnabled,
  installed: (a) => existsSync(isAcpAgent(a) ? acpBin(a) : a === 'gemini' && geminiBackend() === 'agy' ? BIN.agy : BIN[a]),
  login: (a) => {
    if (isAcpAgent(a)) {
      const i = acpIssue(a) // 인증 파일을 읽지 않으므로 써 보기 전에는 모른다
      return i === 'login-required' || i === 'payment-required' ? i : 'unknown'
    }
    if (a === 'gemini') return (geminiBackend() === 'agy' ? agyLoginState(BIN.agy) : geminiLoginState(BIN.gemini, profileDir('gemini', listProfiles().active.gemini))) === 'ok' ? 'ok' : 'login-required'
    const st = usage.snapshot()[a]?.state
    return st === 'login-required' ? 'login-required' : st === 'ok' ? 'ok' : 'unknown'
  }
}
const aiProblem = (agent: Provider): AiChoice['problem'] => (!agentProbe.installed(agent) ? 'not-installed' : agentProbe.login(agent) === 'login-required' ? 'login-required' : undefined)
const aiChoices = (): AiChoice[] => PROVIDERS.map((agent) => ({ agent, problem: aiProblem(agent) }))
chats.providerIssue = (agent) => {
  const p = aiProblem(agent)
  return p === 'not-installed' ? `이 맥에 ${PROVIDER_NAME[agent]} CLI가 설치되어 있지 않습니다` : p ? `${PROVIDER_NAME[agent]} 로그인이 필요합니다. 마에로 설정의 계정·AI에서 로그인하세요` : null
}
/** 맥 자원 보기. 맥 창에는 이벤트로, 폰에는 묻는 답으로만 간다 (로그와 파일에는 남기지 않는다) */
const resource = new ResourceService({
  ...macProbe(),
  shown: () => !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized(),
  self: process.pid,
  chats: () => chats.list(),
  chatPids: () => chats.livePids(),
  tags: procTags,
  emit: (s) => toWindow('resource:update', s)
})
const phoneMetrics = new PhoneMetricsLog(join(DATA_DIR, 'logs', 'phone-metrics.jsonl'))
const remote = new RemoteService({
  usage: () => usage.snapshot(),
  usageRefresh: () => usage.refresh(true).then(() => usage.snapshot()),
  resource: () => resource.phone(),
  chatList: () => chats.list(),
  chatHistory: (id) => chats.history(id),
  chatPage: (id, before) => chats.historyPage(id, before),
  chatSlash: (id) => chats.slashList(id),
  viewPrefs: () => ({ autoDeliveryDisplay: loadState().settings.autoDeliveryDisplay }),
  phoneViews: { handle: (c, a) => phoneViews.handle(c, a), drop: (c) => phoneViews.drop(c) },
  unreadSessions: () => sessionPush.unreadIds(),
  phoneMetrics: (m) => phoneMetrics.write(m),
  chatSend: (id, text, refs, mode, mac) => chats.submitRefs(id, text, refs ?? [], mode, mac),
  chatEnqueue: (id, text, refs, mode, mac) => chats.enqueueRefs(id, text, refs ?? [], mode, undefined, undefined, mac ? [mac] : undefined),
  attachThumb: (buf) => {
    // 데스크톱 채팅 화면의 미리보기 (렌더러가 만드는 것과 같은 작은 data URL)
    const img = nativeImage.createFromBuffer(buf)
    if (img.isEmpty()) return undefined
    const { width, height } = img.getSize()
    const r = img.resize(width >= height ? { width: Math.min(width, 160) } : { height: Math.min(height, 160) })
    const url = `data:image/jpeg;base64,${r.toJPEG(70).toString('base64')}`
    return url.length < 40000 ? url : undefined
  },
  chatSetModel: (id, model, effort) => chats.setModel(id, model, effort),
  chatSwitchAgent: (id, agent, model, effort) => chats.switchAgent(id, agent, model, effort),
  chatMoveNow: (id, shown) => chats.moveNow(id, shown),
  restart: { boot: restarter.boot, plan: restartPlan, run: () => restarter.request('phone') },
  accountSwitch: (agent, name) => void switchAccount(agent, name),
  accountNames: () => accountNamer.all(),
  chatSetSessionRules: (id, rules) => chats.setSessionRules(id, rules),
  snippets,
  chatStop: (id) => chats.stop(id),
  chatClose: (id) => chats.close(id),
  chatQueue: (id) => chats.queueOf(id),
  chatQueueRemove: (id, itemId) => chats.queueRemove(id, itemId),
  chatQueueSendNow: (id, itemId) => chats.queueSendNow(id, itemId),
  pastSessions: () => historyList(),
  // 맥에서는 왼쪽 목록에만 나타난다 (chat:info). 보고 있던 칸은 바꾸지 않는다
  pastSessionOpen: historyRestore,
  chatRename: (id, title) => chats.rename(id, title),
  chatLogRename: (id, title) => chats.renameChatLog(id, title),
  pastSessionRename: (id, title) => chats.renameRecord(id, title),
  chatMove: (id, place) => chats.move(id, place),
  chatLogMove: (id, place) => chats.moveChatLog(id, place),
  pastSessionMove: (id, place) => chats.moveRecord(id, place),
  chatLogFavorite: (id, on) => chats.favoriteChatLog(id, on),
  pastSessionFavorite: (id, on) => chats.favoriteRecord(id, on),
  pastSessionDelete: (id) => chats.deleteRecord(id),
  pastSessionRestore: (id) => chats.restoreRecord(id),
  chatLogs: () => chats.chatLogList(),
  chatLogOpen: (id, mac) => chats.openChatLog(id, mac),
  chatLogDelete: (id) => chats.deleteChatLog(id),
  chatLogRestore: (id) => chats.restoreChatLog(id),
  chatLogDeleteMany: (ids) => chats.deleteChatLogs(ids),
  // 폰 새 대화: 에이전트만 폰이 고른다. 폴더·프로필·권한 모드·샌드박스는 데스크톱 새 채팅의 기본값 그대로 (우회 플래그 없음)
  chatCreate: (agent, useDefaultPrompt) => chats.open({ agent, profile: listProfiles().active[agent], cwd: ensureWorkDir(loadState().settings.defaultCwd), injectRules: true, role: 'chat', permissionMode: 'auto', sandbox: 'workspace-write', useDefaultPrompt }),
  chatNew: (q, mac) => {
    // 권한 모드·샌드박스는 데스크톱 새 대화와 같은 기본값. 다른 맥이 열면 그 기기를 적어 승인 방식을 묶는다. Claude 계정은 앱 전체에 하나라 늘 활성 계정이다
    return chats.open({ agent: q.agent, profile: listProfiles().active[q.agent], cwd: projects.folderFor(q.projectId), injectRules: true, role: q.kind, permissionMode: 'auto', sandbox: 'workspace-write', useDefaultPrompt: q.useDefaultPrompt }, undefined, mac ? { via: mac } : undefined)
  },
  projects: { list: () => projects.phoneState(projectActivity()), create: (name) => projects.create(name) },
  projectOf: (i) => projects.shownId(chats.placeOf(i)),
  profiles: phoneProfiles,
  defaultPrompt: () => loadState().settings.defaultPrompt,
  setDefaultPrompt: (input) => {
    const st = loadState()
    const r = parseDefaultPrompt(input, st.settings.defaultPrompt)
    if (!r.ok) return r
    const was = rulesSettings()
    st.settings.defaultPrompt = r.value
    saveState(st)
    if (rulesSettings() !== was) send('rules:changed')
    return r
  },
  modelDefaults: () => loadState().settings.modelDefaults,
  setModelDefault: (patch) => {
    const st = loadState()
    const next = mergeModelDefaults(st.settings.modelDefaults, patch)
    if (!next) return null
    const was = rulesSettings()
    st.settings.modelDefaults = next
    saveState(st)
    if (rulesSettings() !== was) send('rules:changed')
    return next
  },
  agents: () => listPhoneAgents(agentProbe),
  permPending: () => permissions.pendingList(),
  permRespond: (id, d) => permissions.respond(id, d, 'phone'),
  permModes: () => modeState(),
  setPermMode: (mode, chatId) => setMode(mode, chatId, 'phone'),
  setPermAsk: (what, on) => setAsk(what, on, 'phone'),
  rules: {
    get: (target) => ({ ...phoneRules(rulesDir(target)), ...rulesView() }),
    save: (target, base, text) => saveRulesFromPhone(target, base, text),
    preview: (project) => phoneRulesPreview(rulesDir(project), project === null ? '' : (projects.get(project)?.name ?? '')),
    setEvery: (on) => {
      const st = loadState()
      if (st.settings.prependRules !== on) {
        st.settings.prependRules = on
        saveState(st)
        permHistory.record(everyEntry(on))
        send('rules:changed')
      }
      return on
    }
  },
  permHistory: () => permHistory.list(),
  secret: {
    pending: () => secretHub.pending(),
    submit: (id, token, value) => secretHub.submit(id, token, value),
    cancel: (id, token) => secretHub.cancel(id, token)
  },
  pin: {
    pending: () => pinHub.pending(),
    open: (id) => {
      const o = pinHub.open('phone', id)
      return { ...o, frame: lightFrame(o.frame) }
    },
    press: async (id, token, seq, x, y) => {
      const r = await pinHub.press('phone', id, token, seq, x, y)
      return { ...r, frame: lightFrame(r.frame) }
    },
    digits: (id, token, v) => pinHub.digits('phone', id, token, v),
    done: (id, token) => pinHub.done('phone', id, token),
    cancel: (id, token) => pinHub.cancel('phone', id, token)
  },
  show: {
    pending: () => showHub.pending(),
    open: (id) => showHub.open('phone', id),
    reveal: (id, token, open) => showHub.reveal('phone', id, token, open),
    close: (id, token) => showHub.close('phone', id, token)
  },
  push,
  // 폰 위젯(읽기 전용): 대화 상대·작업자·승인 대기·한도 요약. 경로·명령·규칙은 넣지 않고, 앱 잠금이면 제목과 답도 뺀다
  widgetSummary: (locked) =>
    widgetSummary({ chats: chats.list(), pendingChatIds: permissions.pendingList().map((r) => r.chatId), queueLength: (id) => chats.queueOf(id).length, usage: usage.snapshot(), startedAt: STARTED_AT, now: Date.now(), logs: chats.chatLogList(), sessions: historyList(), lastText: (id) => chats.lastReport(id), locked }),
  voice: {
    transcribe: async (wav) => {
      const model = dictation.missingModel()
      if (model) throw new VoiceError(503, 'model-missing', `맥에 ${model} 모델이 없어요. 맥의 마에로에서 받아쓰기를 한 번 켜 모델을 받아 주세요`)
      return dictation.transcribeFile(wav)
    },
    busy: () => dictation.active,
    log: (rec) => {
      try {
        ensureDir(join(DATA_DIR, 'logs'))
        appendFileSync(join(DATA_DIR, 'logs', 'remote-voice.jsonl'), JSON.stringify({ ts: Date.now(), ...rec }) + '\n')
      } catch {
        /* 로그 실패는 무시 */
      }
    }
  },
  conversation: {
    handle: (c, m, a) => phoneConv.handle(c, m, a),
    audio: (c, b) => phoneConv.audio(c, b),
    drop: (c) => phoneConv.drop(c)
  }
}, undefined, undefined, {
  config: () => loadState().settings.remote,
  // 이 맥에서 연 폰 화면은 보기와 거부만 된다: 셸이 원격 토큰으로 폰인 척 승인하지 못하게 한다 (시험할 때만 끈다)
  selfPeer: process.env.MAERO_ALLOW_SELF_PHONE === '1' ? undefined : selfPeer,
  language: () => loadState().settings.phoneLanguage,
  onPaired: () => {
    showHub.paired()
    void linkClipboard.wipe() // 다른 맥 연결 링크는 한 번 쓰면 끝이다
  },
  about: () => ({ version: app.getVersion(), name: macName() }),
  mac: {
    projects: () => projects.list(),
    terminals: {
      pty: {
        list: sharedSessions,
        screen: sessionScreen,
        size: sessionSize,
        write: writeSession,
        resize: resizeSession,
        kill: killSession,
        spawn: (cwd, size) => {
          // 창이 없으면 이 맥의 사용자가 볼 수 없는 터미널이 된다
          if (!win || win.isDestroyed()) throw new Error('상대 맥에 마에로 창이 없어 터미널을 열지 못했어요')
          return spawnSession({ agent: 'shell', profile: 'default', cwd, injectRules: false }, toWindow, size)
        }
      },
      opened: (s) => toWindow('pty:opened', s),
      shared: (l) => toWindow('pty:shared', l)
    },
    work: () => workIn
  },
  verifyUser: (device, what) => userPresent({ canTouchId: () => systemPreferences.canPromptTouchID(), touchId: (r) => systemPreferences.promptTouchID(r) }, mt(what === 'work' ? `${device}의 AI가 이 맥에서 일할 수 있게 하려 합니다` : what === 'approve' ? `${device}에서 이 맥의 위험한 승인을 허용할 수 있게 하려 합니다` : `${device}에서 이 맥을 통째로 조작할 수 있게 하려 합니다`)),
  grantsChanged: () => void modesChanged(),
  approvalBlock: () => (PHONE_FILES.some(isUntrusted) ? '폰 등록 파일이 마에로 밖에서 바뀌어 폰 승인을 멈췄어요. 맥의 마에로 창에서 확인해 주세요' : null)
})
// 비밀값 입력 요청 (로컬 소켓 → 폰 입력 시트). 값은 키체인에만 쓰고 기록에는 변수명·결과·글자 수만 남긴다
const secretHub = new SecretInputHub({
  store: (name, value) => keychainWrite(name, value),
  // 폰에만 보낸다 (데스크톱 렌더러에는 1회용 토큰을 보내지 않는다)
  emit: (ch, args) => {
    remote.forward(ch, args)
    // 맥 알림에는 요청 id만 넘긴다 (토큰·변수명·설명은 넘기지 않는다)
    if (ch === 'secret:request') macNotifier.request(secretItem((args[0] as { id: string }).id))
    else macNotifier.resolved(secretItem(String(args[0])).id)
  },
  push: () => void push.notifySecret().catch(() => 'failed'),
  phoneReady: () => {
    const s = remote.status()
    return s.enabled && s.running && (s.devices > 0 || (s.push?.subscriptions ?? 0) > 0)
  },
  allowed: (name) => keychainStore().allowed(name),
  log: (rec) => {
    try {
      ensureDir(join(DATA_DIR, 'logs'))
      appendFileSync(join(DATA_DIR, 'logs', 'secret-input.jsonl'), JSON.stringify(rec) + '\n')
    } catch {
      /* 기록 실패는 무시 */
    }
  }
})
const secretServer = new SecretInputServer(secretHub)
/** 숫자 비밀번호를 누르거나 카드의 값이 보이는 동안 이 창이 화면 캡처·녹화에 찍히지 않게 한다 */
let pinning = false
const protectWindow = () => {
  if (win && !win.isDestroyed()) win.setContentProtection(pinning || showHub.onMac)
}
// 사용자 화면에만 보이는 카드 (짝 코드·키체인 값·명령 출력). 이벤트에는 겉면과 결과 코드만 있고, 파일에 남기는 기록은 없다
const secretClipboard = new SecretClipboard()
/** "다른 맥 연결" 링크가 유효한 동안만 클립보드에 둔다 */
const linkClipboard = new SecretClipboard('', PAIR_TTL_MS)
const showHub = new ShowHub({
  emit: (ch, args) => send(ch, ...args),
  screens: () => (!!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()) || remote.openPhones() > 0,
  copy: secretClipboard.copy,
  onMac: () => protectWindow()
})
const showCards = new ShowCards({ hub: showHub, store: keychainStore(), pair: () => remote.pairCard() })
const showServer = new ShowServer(showCards)
// 이 맥에서 붙는 다른 맥. 화면(mac:* IPC)만 쓴다: 에이전트 도구·폰 서버·음성에는 잇지 않는다. 일 맡기기(workOut)만 좁은 길로 잇는다
const macLog = new LinkLog(join(DATA_DIR, 'logs', 'mac-link.jsonl'))
const macs = new MacHub({
  list: new MacList(MACS_FILE),
  onWork: (id) => void workOut.refresh(id),
  vault: keychainVault({ available: () => safeStorage.isEncryptionAvailable(), encrypt: (t) => safeStorage.encryptString(t), decrypt: (b) => safeStorage.decryptString(b) }),
  rules: realRules,
  myName: macName,
  emit: (e) => toWindow('mac:event', e),
  confirm: async (mac, what) => {
    if (systemPreferences.canPromptTouchID()) {
      return systemPreferences.promptTouchID(mt(`상대 맥 ${mac}의 일을 한 번 허용하려 합니다`)).then(() => true, () => false)
    }
    const r = await sheet({ type: 'warning', message: `상대 맥 ${mac}의 일을 허용할까요?`, detail: what, buttons: ['취소', '이번만 허용'], defaultId: 0, cancelId: 0 })
    return r?.response === 1
  },
  save: async (name, body) => {
    if (!win) return false
    const r = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath('downloads'), safeName(name)) })
    if (r.canceled || !r.filePath) return false
    writeFileSync(r.filePath, body)
    return true
  },
  saveTo: async (name) => {
    if (!win) return null
    const r = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath('downloads'), safeName(name)) })
    return r.canceled || !r.filePath ? null : saveTarget(r.filePath)
  },
  forgetLink: (link) => void linkClipboard.forget(link),
  log: (l) => macLog.write({ ev: 'mac', ...l })
})
// 숫자 비밀번호 직접 누르기 (browser_request_pin). 이벤트에는 요청 정보와 결과 코드만 있고, 파일에 남기는 기록은 없다
const pinHub = new PinHub({
  emit: (ch, args) => {
    send(ch, ...args)
    if (ch === 'pin:request') macNotifier.request(pinItem((args[0] as { id: string }).id))
    else if (ch === 'pin:resolved') macNotifier.resolved(pinItem(String(args[0])).id)
    pinning = ch !== 'pin:resolved'
    protectWindow()
  },
  push: () => void push.notifySecret().catch(() => 'failed')
})
remote.onStatus((s) => {
  send('remote:status', s)
  showHub.pairingChanged(s.pairingExpiresAt)
})
snippets.onChange = () => send('snippets:changed')
/** 폰 알림을 보낼 곳이 있는가. 승인할 수 있는지와는 상관없다 (승인은 언제나 맥에서도 된다) */
const phoneReachable = () => {
  const st = remote.status()
  return st.running && (st.devices > 0 || (st.push?.subscriptions ?? 0) > 0)
}
/** 켜져 있는 맥이 이 맥에 맡긴 일. 보통 새 대화처럼 이 맥의 계정과 기본값으로 연다 */
const workIn = new WorkIn({
  file: join(DATA_DIR, 'work-in.json'),
  now: () => Date.now(),
  hasProject: (id) => projects.phoneState(projectActivity()).projects.some((p) => p.id === id && !p.missing),
  agentReady: (a): a is ChatAgent => listPhoneAgents(agentProbe).some((x) => x.agent === a && x.installed),
  list: () => chats.list(),
  full: () => (openCount(chats.list()) >= MAX_OPEN_CHATS ? '상대 맥에 열린 채팅이 너무 많아요. 하나를 닫고 다시 시도해 주세요' : null),
  open: (q) => chats.open({ agent: q.agent, profile: listProfiles().active[q.agent], cwd: projects.folderFor(q.project), injectRules: true, role: 'chat', title: q.title, permissionMode: 'auto', sandbox: 'workspace-write', useDefaultPrompt: true }, undefined, { from: q.from }),
  reopen: (thread) => {
    const r = chats.openChatLog(thread)
    if (!r.ok) throw new Error(r.reason)
    return r.info
  },
  send: (id, text) => chats.enqueueRefs(id, text, [], undefined, 'mac-work'),
  stop: (id) => chats.stop(id),
  close: (id) => chats.close(id),
  inUse: (id) => chats.inUse(id),
  goingOn: (id) => chats.switchingAccount(id) || (loadState().settings.autoSendQueue && chats.queueOf(id).length > 0),
  report: (id) => chats.lastReport(id),
  changed: (device) => remote.workChanged(device)
})
/** 이 맥의 지휘자가 맡긴 일. 연결 코드에서 받는 것은 이 두 함수뿐이다 */
const workOut = new WorkOut({
  file: join(DATA_DIR, 'work-out.json'),
  now: () => Date.now(),
  macs: () => macs.workMacs(),
  call: (id, m, a) => macs.work(id, m, a).catch((e) => {
    throw e instanceof MacLost ? new WorkLost(e.message) : e instanceof MacRefused ? new WorkRefused(e.message) : e
  }),
  recordOf: (id) => chats.recordIdOf(id),
  chatOf: (rec) => chats.list().find((c) => c.role === 'orchestrator' && chats.recordIdOf(c.id) === rec)?.id,
  notifier: chats.notifier,
  changed: (work) => toWindow('mac:event', { k: 'work', work })
})
const orchestrator = new Orchestrator(chats, join(__dirname, 'bridge-server.js'), (p) => send('chat:pulse', p))
// 끝난 작업자 탭 자동 닫기: 유예 뒤, 사용 중이 아닐 때만
const janitor = new WorkerJanitor({
  now: () => Date.now(),
  settings: () => loadState().settings,
  list: () => chats.list(),
  hasPendingPermission: (id) => permissions.pendingList().some((r) => r.chatId === id),
  queueLength: (id) => chats.queueOf(id).length,
  inUse: (id) => chats.inUse(id),
  isFinished: (i) => chats.isFinished(i),
  close: (id) => chats.closeWorker(id, 'auto'),
  holdsClose: (id) => chats.notifier.isHeld(id),
  recheck: () => chats.notifier.tick() // 작업자 완료 전달 안전장치 점검 (recheckSec 간격으로 스스로 걸러 돈다)
})
// 30분 넘게 쓰지 않은 대화의 CLI 프로세스를 조용히 내린다. 다음 메시지 때 같은 세션으로 이어 뜬다
const idleRelease = new IdleRelease({
  now: () => Date.now(),
  live: () => chats.restable(),
  busy: (id) => {
    const conv = conversation.state()
    return !chats.resting(id) || phoneViews.watching(id) || (conv.phase !== 'off' && (conv.targetChatId === id || conv.pin?.id === id))
  },
  hold: () => dictation.active,
  release: (id) => chats.releaseRested(id)
})
// 완료 알림: 언제 알릴지는 DoneJudge가 정하고 폰(묶어서 웹 푸시)과 맥이 각자 설정대로 보낸다. 지금 보고 있는 것이 확실한 대화만 폰에 보내지 않는다
const phoneViews = new PhoneViews({ onView: (id) => (sessionPush.markRead(id), idleRelease.touch(id)), ask: (n, ids) => remote.forward('ui:see', [n, ids]) })
/** 이만큼 맥을 쓰지 않았으면 앞에 있는 창도 보고 있지 않을 수 있다 */
const MAC_IDLE_SEC = 60
const sessionPush = new SessionPushQueue({
  // 닫혔거나 맥이 다시 켜져 id가 바뀐 대화도 기록으로 찾아 연다. 작업자는 자기 기록이 없어 지휘자 것을 준다
  thread: (id) => noteRoom(id).thread,
  prefs: () => push.prefs(),
  failure: () => void push.notifyWorker().catch(() => 'failed'),
  enabled: () => remote.status().enabled && phoneReachable(),
  watching: (id) => chats.visible(id) && atMac(windowInFront(), powerMonitor.getSystemIdleState(MAC_IDLE_SEC)),
  phone: phoneViews,
  log: (rec) => pushLog({ ts: new Date().toISOString(), ...rec }),
  onUnread: (ids) => remote.forward('session:unread', [ids]),
  deliver: (notes) => void push.notifySession(notes).catch(() => 'failed')
})
const doneJudge = new DoneJudge({
  view: (id) => chats.workState(id),
  report: (id) => chats.lastReport(id),
  emit: (ev) => {
    sessionPush.note(ev)
    macNotifier.finished(ev)
  },
  fresh: (id) => {
    sessionPush.fresh(id)
    macNotifier.fresh(id)
  },
  staleMs: () => loadState().settings.workerDone.staleMinutes * 60_000
})
chats.onUserSent = (id) => doneJudge.userSent(id)
chats.onStatus = (i) => {
  janitor.observe(i)
  idleRelease.touch(i.id)
  if (!chats.isQuiet(i.id)) doneJudge.observe(i) // /compact 같은 명령이 끝난 것은 새 답이 아니다
  workIn.observe(i)
  if (i.role === 'orchestrator') workOut.flush() // 다시 연 지휘자에게 그사이 끝난 일을 전한다
}
chats.slashCatalog = new SlashCatalog(join(DATA_DIR, 'slash-commands.json'))
chats.onSessionLeft = (agent, sid) => skipImport(join(DATA_DIR, 'chat-import.json'), agent, sid)
chats.onWorkerClosed = (n) => send('chat:closed', n)
chats.onSubagents = (n) => {
  send('chat:subagents-changed', n)
  doneJudge.poke(n.rootId)
}
chats.onChatLogChanged = () => send('chats:changed')
// 이 기능 이전의 일반 채팅을 CLI 자체 대화 기록에서 가져온다 (시작할 때마다, 새로 생긴 기록만). 시작을 붙잡지 않게 조금 뒤에 돈다
setTimeout(() => {
  if (!canWrite()) return
  try {
    const p = listProfiles()
    // 오케스트레이션 이력(지운 것 포함)과 지금 열린 오케스트레이터·작업자의 CLI 세션 id는 채팅이 아니다
    const exclude = [
      ...sessionStore.cliSessionIds(),
      ...chats.list().filter((c) => c.role !== 'chat').map((c) => c.sessionId)
    ].filter((x): x is string => !!x)
    const r = backfillChats({ store: chats.chatLog!, sources: defaultSources(homedir(), [...p.claude, ...p.codex, ...p.gemini]), stateFile: join(DATA_DIR, 'chat-import.json'), excludeSessionIds: exclude })
    if (r.imported.length || r.removed.length) chats.onChatLogChanged?.()
    console.log(`[chat-import] 살펴본 파일 ${r.scanned}, 가져옴 ${r.imported.length}, 작업자로 밝혀져 .trash로 옮김 ${r.removed.length}`)
  } catch (e) {
    console.error('[chat-import]', (e as Error).message)
  }
}, 5000)
chats.onNotifyChange = (n) => {
  workOut.noteTold()
  send('chat:worker-notify', n)
  doneJudge.poke(n.rootId)
}
chats.onWorkerPush = (it) => doneJudge.failure(it)
orchestrator.onDelivered = (id) => janitor.markDelivered(id)
janitor.start()
idleRelease.start()
// 에이전트 브라우저 엔진: 기본은 내장 브라우저, 사용자가 고르면(browserEngine='ego') ego lite. 호출마다 설정을 읽어 바로 바뀐다
const ego = new EgoBrowser()
const builtin = builtinProvider(() => browser)
// 사용자 탭의 방문 기록·북마크: 이 맥에만, 암호화해서. 에이전트 도구와 폰 경로에는 연결하지 않는다
const library = new BrowserLibraryStore(
  { available: () => safeStorage.isEncryptionAvailable(), encrypt: (t) => safeStorage.encryptString(t), decrypt: (b) => safeStorage.decryptString(b) },
  () => {
    send('browser:library-changed', null)
    browser?.pushState()
  }
)
chats.onCancelAsks = (id) => {
  pinHub.drop(id)
  showHub.drop(id)
}
chats.onClosed = (id, info) => {
  // 어느 쪽에서 닫았든 PC 창과 폰 목록에서 함께 사라지게 한다. 닫힌 오케스트레이션은 이력으로 넘어간다
  send('chat:closed', { ids: [id], parentId: info.parentId ?? '', by: 'manual' } satisfies WorkerClosedNotice)
  if (info.role === 'orchestrator') historyChanged()
  if (info.from) workIn.closed(info)
  doneJudge.forget(id)
  sessionPush.forget(id)
  macNotifier.fresh(id)
  ego.release(id)
  browser?.release(id) // 그 대화가 연 내장 탭만 닫는다
  conversation.sessionsChanged() // 고정한 대화였으면 고정을 푼다
}
// 비밀값마다 넣어도 되는 사이트. 더하고 지우는 길은 아래 perm:secret-site-* (이 창의 설정)뿐이다
const secretSites = new SecretSites(
  SECRET_SITES_FILE,
  sharedByCookie(async (url, domain) => {
    // 저장하지 않는 따로 둔 세션이라 사용자의 쿠키와 섞이지 않고, 밖으로 나가는 요청도 없다
    const { cookies } = session.fromPartition('maero-domain-probe')
    await cookies.set({ url, domain, name: 'p', value: '1', secure: true })
    await cookies.remove(url, 'p')
    return true
  })
)
orchestrator.browserAgent = new BrowserAgent(
  () => (loadState().settings.browserEngine === 'builtin' ? builtin : ego),
  (a) => send('browser:agent', a),
  keychainStore(),
  new SecretUses(),
  secretSites
)
orchestrator.browserAgent.pin = pinHub
orchestrator.showCards = showCards
orchestrator.macWork = workOut
chats.showBin = join(app.isPackaged ? process.resourcesPath : APP_ROOT, 'bin', 'maero-show')
orchestrator.showingOnMac = () => showHub.onMac
// 에이전트가 부르는 승인 (request_user_approval)
const userApprovals = new UserApprovals({
  ask: (caller, req, timeoutMs) => permissions.askUser({ ...caller, root: rootOf(caller.id) }, req, timeoutMs),
  log: (rec) => {
    try {
      ensureDir(join(DATA_DIR, 'logs'))
      appendFileSync(join(DATA_DIR, 'logs', 'approvals.jsonl'), JSON.stringify(rec) + '\n')
    } catch {
      /* 기록 실패는 무시 */
    }
  }
})
/** 지휘자 대화의 id (작업자면 부모) */
const rootOf = (chatId: string) => chats.get(chatId)?.info.parentId ?? chatId
// 승인 모드와 규칙 한 줄 (approval-mode.ts): 대화 기록 id로 저장해 재시작해도 이어지고, 작업자는 지휘자를 따른다. 바꾸는 길은 아래 setMode·setAsk뿐이고, 앱 창의 IPC와 인증된 폰 연결만 부른다
const approvalModes = new ApprovalModes()
const modeKey = (rootId: string) => chats.recordIdOf(rootId) ?? rootId
const capMode = (chatId: string, m: ApprovalMode): ApprovalMode => chats.lowerFor(chatId, m)
chats.modeOf = (chatId) => capMode(chatId, approvalModes.of(modeKey(rootOf(chatId))))
chats.mayApprove = (device) => remote.mayApprove(device)
chats.approvalRule = () => approvalLine(approvalModes.asks())
chats.trustedFor = (cwd) => projects.trustedFor(cwd)
const modeState = (): ApprovalModeState => ({ default: approvalModes.default, asks: approvalModes.asks(), chats: Object.fromEntries(chats.list().map((c) => [c.id, chats.modeOf(c.id)])) })
chats.onModeMoved = () => send('perm:modes', modeState())
const modesChanged = (): ApprovalModeState => {
  chats.applyModes()
  const st = modeState()
  send('perm:modes', st)
  return st
}
/** 승인 모드를 바꾼다. chatId가 null이면 기본 모드. 폰에서 바꾼 것은 승인 내역에 남긴다 */
const setMode = (mode: ApprovalMode, chatId: string | null, from: 'desktop' | 'phone'): ApprovalModeState => {
  if (mode === 'bypass' && chatId !== null && chats.get(chatId)?.info.from) throw new Error('다른 맥에서 맡긴 일은 "권한 무시"로 돌릴 수 없어요')
  const key = chatId === null ? null : modeKey(rootOf(chatId))
  const was = key === null ? approvalModes.default : approvalModes.of(key)
  if (mode === 'bypass' && chatId !== null) chats.claim(rootOf(chatId))
  if (key === null) approvalModes.setDefault(mode)
  else approvalModes.setChat(key, mode)
  if (from === 'phone' && was !== mode) permHistory.record(modeEntry(was, mode, chatId === null ? null : (chats.get(rootOf(chatId))?.info.title ?? '')))
  return modesChanged()
}
const setAsk = (what: AskToggle, on: boolean, from: 'desktop' | 'phone'): ApprovalModeState => {
  const was = approvalModes.asks()[what]
  approvalModes.setAsk(what, on)
  if (from === 'phone' && was !== on) permHistory.record(askEntry(what, on))
  return modesChanged()
}
/** 폰이 고른 규칙의 폴더. 등록된 프로젝트 id만 온다 (service.ts가 검사). null이면 글로벌 */
const rulesDir = (target: string | null): string | null => {
  if (target === null) return null
  const p = projects.get(target)
  if (!p) throw new Error('bad argument')
  return p.path
}
/** 규칙 화면이 규칙 글과 함께 보이는 것 */
const rulesView = () => ({ everyMessage: loadState().settings.prependRules, project: projects.idOf(loadState().settings.defaultCwd) ?? null })
/** 규칙 화면에 보이는 설정과 새 대화 기본값. 바뀌었을 때만 맥 창과 폰에 알린다 */
const rulesSettings = (): string => JSON.stringify([loadState().settings.prependRules, loadState().settings.defaultPrompt, loadState().settings.modelDefaults])
/** 폰에서 절대 규칙을 저장한다. 맥 창과 다른 폰에 알리고, 고쳤다는 사실만 승인 내역에 남긴다 */
const saveRulesFromPhone = (target: string | null, base: string, text: string) => {
  const { ok, changed, text: now, version } = savePhoneRules(rulesDir(target), text, base)
  if (changed) {
    permHistory.record(rulesEntry(target === null ? null : (projects.get(target)?.name ?? '')))
    send('rules:changed')
  }
  return { ok, text: now, version, ...rulesView() }
}
orchestrator.requestApproval = (caller, args) => userApprovals.request(caller, args)
// 프로젝트와 신뢰한 폴더 안 파일은 묻지 않고 맥 휴지통으로 옮긴다 (trash.ts가 경로를 검사한다)
const trash = new Trash({
  move: (path) => shell.trashItem(path),
  scope: (chatId) => {
    const cwd = chats.get(chatId)?.info.cwd
    return cwd ? { cwd, trusted: projects.trustedFor(chats.homeOf(chatId)) } : null
  },
  done: (caller, path) => permissions.trashed(caller, path)
})
orchestrator.trashFiles = (caller, args) => trash.run(caller, args)
orchestrator.addProject = (path) => addProject(projects, path)
orchestrator.computerAgent = new ComputerAgent()
orchestrator.computerAgent.guard = guard
// 개발자 도구에서는 어떤 코드든 늦춰 돌릴 수 있어 막는 때를 비켜 갈 수 있다
orchestrator.computerAgent.selfRefusal = () => (win?.webContents.isDevToolsOpened() ? `${APP_NAME}의 개발자 도구가 열려 있어 조작하지 않습니다. 사용자에게 닫아 달라고 알리세요` : null)
permissions.phoneState = () => {
  const st = remote.status()
  return { remote: st.running, devices: st.devices, subscriptions: st.push?.subscriptions ?? 0 }
}
// 인증창이 뜨면 폰에 알린다
orchestrator.computerAgent.onAttention = () => void push.notify('attention')
const dictationModels = new DictationModels({ onChange: (v) => toWindow('voice:engines', v) })
const dictation = new DictationService(
  (ev) => send('voice:event', ev),
  () => loadState().settings.dictationEngine,
  dictationModels
)

/** 데스크톱 창에만 보낸다 (폰 원격으로는 보내지 않는다) */
const toWindow = (ch: string, ...args: unknown[]) => {
  if (win && !win.isDestroyed()) win.webContents.send(ch, ...args)
}

// ── 음성 대화: 모든 턴·동작은 logs/voice-conversation.jsonl에 남긴다 ──
const voiceLog = (rec: Record<string, unknown>) => {
  try {
    ensureDir(join(DATA_DIR, 'logs'))
    // 폰 대화는 말·답 내용을 남기지 않는다 (글자 수만)
    appendFileSync(join(DATA_DIR, 'logs', 'voice-conversation.jsonl'), JSON.stringify({ ts: Date.now(), ...(conversation.source === 'phone' ? redactVoiceLog(rec) : rec) }) + '\n')
  } catch {
    /* 기록 실패가 대화를 막지 않는다 */
  }
}
const licenseText = () => readFileSync(modelLicense(MODEL_LICENSE.file), 'utf8')
const voiceSetup = new VoiceChatSetup({
  // MAERO_FAKE_MACOS는 낮은 macOS의 화면을 시험할 때만 쓴다
  macOS: process.env.MAERO_FAKE_MACOS || process.getSystemVersion(),
  helperDir: voiceDir(),
  store: new ModelStore({ root: join(DATA_DIR, 'models'), licenseText: () => licenseText(), fetch: (u, o) => net.fetch(u as string, o) }),
  saveConsent: (c) => {
    const st = loadState()
    st.voiceConsent = c
    saveState(st)
  },
  onModel: (m) => toWindow('voice-chat:model', m),
  log: voiceLog
})
/** 설정에서 켰고 이 Mac에서 쓸 수 있다 */
const voiceOn = () => loadState().settings.voiceChat && voiceSetup.support === 'ok'
// 전역 단축키: 상태는 데스크톱 창에만 보낸다. 음성 대화 키는 음성 대화가 켜져 있을 때만 잡는다
const shortcuts = new Shortcuts(globalShortcut, {
  voice: () => toWindow('conv:hotkey'),
  summon: () => summonWindow(),
  voiceStatus: (st) => toWindow('conv:hotkey-status', st),
  status: (st) => toWindow('shortcuts:status', st)
})
/** 설정대로 건다. 음성 대화 키는 음성 대화를 켰을 때만 */
const applyShortcuts = () => shortcuts.apply(loadState().settings, voiceOn())
/** 어디서나: 마에로가 맨 앞이면 숨기고, 아니면(뒤, 최소화, 숨김, 다른 데스크탑) 앞으로 가져온다 */
function summonWindow(): void {
  if (win && !win.isDestroyed() && app.isActive() && win.isVisible() && !win.isMinimized()) return app.hide()
  app.show()
  focusWindow()
}
/** 새 키를 받는 동안에는 전역 단축키와 메뉴 단축키를 멈춘다. 창을 떠나거나 새로고침하면 스스로 풀린다 */
function recordShortcut(on: boolean): void {
  shortcuts.pause(on)
  if (win && !win.isDestroyed()) win.webContents.setIgnoreMenuShortcuts(on)
}
const claudeMissing = () => claudeNeed(() => checkTool('claude'))
const screenPeek = new ScreenPeek({
  front: frontApp,
  call: (method, args) => orchestrator.handsFreeCall(method, args, true),
  others: () => orchestrator.computerAgent?.usedByOther(HANDS_FREE_ID) ?? false,
  log: voiceLog
})
const handsFree = new HandsFreeExecutor({
  bin: () => BIN.claude,
  env: voiceClaudeEnv,
  model: () => loadState().settings.voiceExecModel,
  mcp: (keep) => chats.bridgeLaunch?.(HANDS_FREE_ID, ['computer', 'approval'], undefined, keep) ?? null,
  retire: (mcp) => orchestrator.retireToken(mcp.env.IDE_BRIDGE_TOKEN_FILE),
  peek: screenPeek,
  quick: { front: frontApp, resolve: (app) => orchestrator.computerAgent!.resolveApp(app), call: (method, args) => orchestrator.handsFreeCall(method, args) },
  approvalRule: () => approvalLine(approvalModes.asks()),
  need: () => macNeed({ allowed: () => loadState().settings.agentComputer, engine: () => orchestrator.computerAgent!.tools(), log: voiceLog }),
  claudeNeed: claudeMissing,
  cancelAsks: () => permissions.cancelChat(HANDS_FREE_ID),
  release: () => orchestrator.revoke(HANDS_FREE_ID),
  log: voiceLog
})
orchestrator.handsFree = {
  id: HANDS_FREE_ID,
  title: HANDS_FREE_TITLE,
  guard: makeHandsFreeGuard({ acting: () => handsFree.acting, stale: (tool, args, bundles) => screenPeek.stale(tool, args, bundles), resolve: (app) => orchestrator.computerAgent!.resolveApp(app), log: voiceLog }),
  result: (r) => handsFree.sawResult(isPermissionResult(r))
}
const conversation = new ConversationService({
  emit: (ev) => {
    toWindow('conv:event', ev)
    phoneConv.onEvent(ev)
  },
  paths: { helperDir: voiceDir(), vadModel: vadModel() },
  get claudeBin() {
    return BIN.claude
  },
  claudeEnv: voiceClaudeEnv,
  models: () => ({ front: loadState().settings.voiceFrontModel }),
  tts: () => {
    const model = voiceSetup.modelDir
    return model ? { supertonic: { entry: join(__dirname, 'supertonic-worker.js'), model, fork: electronFork, sid: VOICE_POLICY.voiceId, lang: VOICE_POLICY.language } } : { supertonic: null, missing: '음성 모델을 아직 내려받지 않았습니다' }
  },
  savePin: (pin) => {
    const st = loadState()
    st.voicePin = pin ? { record: chats.recordIdOf(pin.id) ?? null, title: pin.title } : undefined
    saveState(st)
  },
  handsFree,
  claudeNeed: claudeMissing,
  session: chatSessionPort(chats, { asking: (id) => permissions.pendingList().some((p) => p.chatId === id) }),
  talk: () => {
    const s = loadState().settings
    return { progress: s.voiceProgress, phoneBarge: s.voicePhoneBarge }
  },
  log: voiceLog
})
const phoneConv = new ConversationHub({
  service: conversation,
  ready: () => voiceOn(),
  chat: (id) => chats.list().find((c) => c.id === id) ?? null,
  log: voiceLog
})
conversation.on('turn', (rec: Record<string, unknown>) => phoneConv.onTurn(rec))

/** 앱 메뉴를 지금 언어와 단축키로 다시 만든다 */
function installMenu(): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(mt, shortcuts.map, runShortcut, () => toFront('first-run:guide'))))
}

/** 창을 앞으로 가져와 화면에 시킨다 */
function toFront(ch: 'settings:open' | 'first-run:guide' | 'shortcuts:run', ...args: unknown[]): void {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.webContents.focus()
  win.webContents.send(ch, ...args)
}

/** 메뉴나 키로 고른 단축키의 동작. 화면이 맡는 것은 창을 앞으로 가져와 화면으로 보낸다 */
function runShortcut(id: MenuShortcut): void {
  if (!win || win.isDestroyed()) return
  const wc = win.webContents
  if (id === 'settings') toFront('settings:open')
  else if (isRendererShortcut(id)) toFront('shortcuts:run', id)
  else if ((id === 'reload' || id === 'forceReload' || id === 'devTools') && guard.blocks(id)) return
  else if (id === 'zoomIn') setZoom(wc.getZoomFactor() + 0.1)
  else if (id === 'zoomOut') setZoom(wc.getZoomFactor() - 0.1)
  else if (id === 'zoomReset') setZoom(1)
  else if (id === 'reload') wc.reload()
  else if (id === 'forceReload') wc.reloadIgnoringCache()
  else if (id === 'devTools') wc.toggleDevTools()
  else if (id === 'fullScreen') win.setFullScreen(!win.isFullScreen())
  else id satisfies never
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 900,
    minHeight: 600,
    title: APP_NAME,
    backgroundColor: '#1b1d23',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  browser = new BuiltinBrowser(win, { visit: (u, t) => library.visit(u, t), retitle: (u, t) => library.retitle(u, t), isBookmarked: (u) => library.isBookmarked(u), outside: () => (egoApp() ? 'ego' : 'default'), shortcut: (i) => shortcuts.match([...BROWSER_SHORTCUTS, 'reload', 'zoomIn', 'zoomOut', 'zoomReset'], i) })

  // 확대/축소: 단축키(기본 Cmd+= / Cmd+- / Cmd+0), 트랙패드 핀치(시각 확대)
  win.webContents.setVisualZoomLevelLimits(1, 3).catch(() => {})
  win.webContents.on('did-finish-load', () => win?.webContents.setZoomFactor(clampZoom(loadState().settings.zoomFactor)))
  // main이 맡는 앱 안 단축키. 메뉴보다 먼저 물리 키로 받아 한글 입력 상태에서도 같게 동작한다
  win.webContents.on('before-input-event', (e, input) => {
    const id = shortcuts.match(MAIN_SHORTCUTS, input)
    if (!id) return
    e.preventDefault()
    if (!input.isAutoRepeat || id === 'zoomIn' || id === 'zoomOut') runShortcut(id)
  })
  win.on('blur', () => recordShortcut(false))
  win.webContents.on('did-start-loading', () => recordShortcut(false))

  // 앱 창 자체는 외부로 이동하지 않는다. 링크는 기본 브라우저로.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) e.preventDefault()
  })

  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))

  // 창을 닫으면 앱이 끝나고 대화도 끊긴다
  win.on('close', (e) => {
    if (!quitOk && !quitSeq.quitting && guard.blocks('close')) e.preventDefault()
  })
  for (const ev of ['show', 'hide', 'minimize', 'restore'] as const) win.on(ev as 'show', () => resource.refresh())

  win.on('closed', () => {
    resource.watch('off')
    dictation.dispose()
    conversation.stop()
    killAll()
    disposeChats()
    win = null
    browser = null
  })
}

function registerIpc(): void {
  const fromMain = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => e.sender === win?.webContents

  ipcMain.handle('pty:spawn', (e, req: SpawnRequest) => {
    if (!fromMain(e)) throw new Error('forbidden')
    const s = spawnSession(req, toWindow)
    remote.terminals?.changed()
    return s
  })
  watchPty({ data: (id, d) => remote.terminals?.data(id, d), exit: (id, code) => remote.terminals?.exit(id, code) })
  ipcMain.on('pty:write', (e, id: string, data: string) => fromMain(e) && writeSession(id, data))
  ipcMain.on('pty:resize', (e, id: string, c: number, r: number) => fromMain(e) && remote.terminals?.localResize(id, c, r))
  ipcMain.on('pty:take-size', (e, id: unknown) => fromMain(e) && typeof id === 'string' && remote.terminals?.takeLocal(id))
  ipcMain.handle('pty:shared', (e) => (fromMain(e) ? (remote.terminals?.shares() ?? []) : []))
  ipcMain.handle('pty:foreground', (e, id: unknown) => (fromMain(e) && typeof id === 'string' ? foregroundProgram(id) : null))
  ipcMain.handle('pty:list', (e) => (fromMain(e) ? listSessions() : []))
  ipcMain.handle('pty:screen', (e, id: unknown) => (fromMain(e) && typeof id === 'string' ? sessionScreen(id) : null))
  ipcMain.on('pty:kill', (e, id: string) => fromMain(e) && killSession(id))

  ipcMain.handle('chat:open', (e, req: ChatOpenRequest) => {
    if (!fromMain(e)) throw new Error('forbidden')
    // 복원은 history:restore로만 한다 (저장된 레코드를 거치지 않은 resume 요청은 받지 않는다)
    validAgent(req.agent)
    const { resumeSessionId: _omit, ...safe } = req
    // 없어진 프로젝트 폴더면 홈 폴더에서 열지 않는다
    const p = projects.idOf(String(req.cwd))
    if (p && !existsSync(req.cwd)) projects.folderFor(p)
    // Claude 계정은 앱 전체에 하나다: 대화마다 다른 계정으로 열 수 없다
    return chats.open(isProvider(safe.agent) ? { ...safe, profile: listProfiles().active[safe.agent] } : safe)
  })

  // ── 일반 채팅 목록 (폰 "채팅" 탭과 같은 기록·같은 경로) ──
  ipcMain.handle('chats:list', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return chats.chatLogList()
  })
  ipcMain.handle('chats:open', (e, id: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isRecordId(id)) throw new Error('bad id')
    return chats.openChatLog(id)
  })
  // 채팅 지우기와 실행 취소: 폰과 같은 경로. 실행 중이면 거부하고, 기록은 휴지통으로 옮긴다
  ipcMain.handle('chats:remove', (e, id: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isRecordId(id)) throw new Error('bad id')
    return chats.deleteChatLog(id)
  })
  ipcMain.handle('chats:undelete', (e, id: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isRecordId(id)) throw new Error('bad id')
    return chats.restoreChatLog(id)
  })
  // ── 세션 이력: 목록은 읽기만, 복원은 클릭(history:restore)으로만 ──
  ipcMain.handle('history:list', () => historyList())
  ipcMain.handle('history:restore', (e, id: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isRecordId(id)) throw new Error('bad id')
    return historyRestore(id)
  })
  ipcMain.handle('history:remove', (e, id: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isRecordId(id)) throw new Error('bad id')
    if (chats.openChatIdOf(id)) throw new Error('열려 있는 세션은 먼저 닫아 주세요.')
    chats.trashRecord(id)
  })
  ipcMain.handle('history:undelete', (e, id: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isRecordId(id)) throw new Error('bad id')
    return chats.untrashRecord(id)
  })
  ipcMain.handle('history:patch', (e, id: unknown, p: { title?: unknown; pinned?: unknown }) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isRecordId(id)) throw new Error('bad id')
    if (typeof p?.pinned === 'boolean') {
      const r = chats.favoriteRecord(id, p.pinned)
      if (!r.ok) throw new Error(r.reason)
    }
    if (typeof p?.title === 'string') {
      const r = chats.renameRecord(id, p.title)
      if (!r.ok) throw new Error(r.reason)
    }
  })
  // 이름 바꾸기: 폰의 chat.rename·chats.rename과 같은 경로
  ipcMain.handle('chat:rename', (e, id: unknown, title: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (typeof id !== 'string') throw new Error('bad id')
    return chats.rename(id, title)
  })
  ipcMain.handle('chats:rename', (e, id: unknown, title: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isRecordId(id)) throw new Error('bad id')
    return chats.renameChatLog(id, title)
  })
  // 프로젝트로 옮기기: 폰의 chat.move·chats.move·history.move와 같은 경로. 옮길 곳은 ChatManager가 검사한다
  ipcMain.handle('chat:move', (e, id: unknown, place: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (typeof id !== 'string') throw new Error('bad id')
    return chats.move(id, place)
  })
  ipcMain.handle('chats:move', (e, id: unknown, place: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isRecordId(id)) throw new Error('bad id')
    return chats.moveChatLog(id, place)
  })
  ipcMain.handle('history:move', (e, id: unknown, place: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isRecordId(id)) throw new Error('bad id')
    return chats.moveRecord(id, place)
  })
  ipcMain.handle('chats:favorite', (e, id: unknown, on: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isRecordId(id) || typeof on !== 'boolean') throw new Error('bad argument')
    return chats.favoriteChatLog(id, on)
  })
  ipcMain.on('guard:ack', (e, id: unknown, drawn: unknown) => fromMain(e) && guard.ack(id, drawn))
  // AI가 마에로를 조작하며 보낸 글이거나 그렇게 써 둔 글이면 사용자의 말로 받지 않는다. ai는 화면이 알려 주는 것이라 더 엄하게만 쓴다
  const typed = (id: string, text: string, atts: unknown, mode: unknown, ai: unknown): boolean => {
    const now = guard.typing()
    if (!now.length && ai !== true) return false
    if (typeof text !== 'string') throw new Error('bad text')
    chats.submitTyped(id, text, validateUploads(atts), parseChatMode(mode), now.length ? now : guard.lastTyping, now.length > 0)
    return true
  }
  ipcMain.handle('chat:send', (e, id: string, text: string, atts?: unknown, mode?: unknown, ai?: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (typed(id, text, atts, mode, ai)) return
    chats.submit(id, text, validateUploads(atts), parseChatMode(mode))
  })
  ipcMain.handle('chat:enqueue', (e, id: string, text: string, atts?: unknown, mode?: unknown, ai?: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (typeof text !== 'string') throw new Error('bad text')
    if (typed(id, text, atts, mode, ai)) return
    chats.enqueue(id, text, validateUploads(atts), parseChatMode(mode))
  })
  ipcMain.handle('chat:image-data', (e, path: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return typeof path === 'string' ? readImageDataUrl(path) : null
  })
  // 채팅에 보인 이미지·파일 내보내기/복사: 허용 폴더 안 이미지(checkImage)만
  const shownFile = (path: unknown): string | null => (typeof path === 'string' ? checkImage(path) : null)
  ipcMain.handle('chat:save-file', async (e, path: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    const real = shownFile(path)
    if (!real || !win) return false
    const r = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath('downloads'), basename(real)) })
    if (r.canceled || !r.filePath) return false
    copyFileSync(real, r.filePath)
    return true
  })
  ipcMain.handle('chat:copy-image', async (e, path: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    const real = typeof path === 'string' ? checkImage(path) : null
    if (!real) return false
    const img = nativeImage.createFromPath(real)
    if (img.isEmpty()) return false
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(img.toPNG())], { type: 'image/png' }) })])
    return true
  })
  ipcMain.handle('chat:queue', (_e, id: string) => chats.queueOf(id))
  ipcMain.on('chat:queue-remove', (e, id: string, itemId: string) => fromMain(e) && chats.queueRemove(id, String(itemId)))
  ipcMain.on('chat:queue-move', (e, id: string, itemId: string, d: number) => fromMain(e) && chats.queueMove(id, String(itemId), d < 0 ? -1 : 1))
  ipcMain.handle('chat:queue-send-now', async (e, id: string, itemId: string) => {
    if (!fromMain(e)) throw new Error('forbidden')
    await chats.queueSendNow(id, String(itemId))
  })
  ipcMain.on('perm:respond', (e, id: string, d: string) => {
    if (fromMain(e) && (d === 'once' || d === 'deny')) permissions.respond(String(id), d)
  })
  // 승인 모드와 규칙 한 줄의 항목: 여기는 앱 창만, 폰은 인증된 연결의 RPC(remote/service.ts)로 바꾼다. 에이전트 도구에는 바꾸는 길이 없다
  ipcMain.handle('perm:modes', () => modeState())
  ipcMain.handle('perm:set-mode', (e, mode: unknown, chatId: unknown) => {
    if (!fromMain(e) || !isApprovalMode(mode) || (chatId !== null && (typeof chatId !== 'string' || !chats.get(chatId)))) throw new Error('forbidden')
    return setMode(mode, chatId, 'desktop')
  })
  ipcMain.handle('perm:set-ask', (e, what: unknown, on: unknown) => {
    if (!fromMain(e) || !isAskToggle(what) || typeof on !== 'boolean') throw new Error('forbidden')
    return setAsk(what, on, 'desktop')
  })
  // 비밀값 사용 기록: 값은 없다
  ipcMain.handle('perm:secret-uses', (e, limit: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return orchestrator.browserAgent!.secretUses.list(typeof limit === 'number' && Number.isInteger(limit) ? limit : 100)
  })
  // 비밀값마다 넣어도 되는 사이트: 이 창만. 쓴 적이 있는 이름도 함께 보여 준다
  const siteState = (problem?: SiteProblem | null): SecretSitesResult => ({ ...secretSites.state(orchestrator.browserAgent!.secretUses.list(1000).map((u) => u.name)), ...(problem ? { problem } : {}) })
  const siteCall = (fn: (name: unknown, site: unknown) => Promise<SiteProblem | null> | SiteProblem | null | void) => async (e: Electron.IpcMainInvokeEvent, name: unknown, site: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return siteState((await fn(name, site)) ?? null)
  }
  ipcMain.handle('perm:secret-sites', siteCall(() => null))
  ipcMain.handle('perm:secret-site-add', siteCall((name, site) => secretSites.add(name, site)))
  ipcMain.handle('perm:secret-site-remove', siteCall((name, site) => secretSites.remove(name, site)))
  ipcMain.handle('perm:secret-sites-trust', siteCall(() => secretSites.trust()))
  // 숫자 비밀번호 직접 누르기: 앱 창만. 인자 검사는 PinHub가 한다
  const pinCalls: Record<string, (...a: unknown[]) => unknown> = {
    pending: () => pinHub.pending(),
    open: (id) => pinHub.open('mac', id),
    press: (id, token, seq, x, y) => pinHub.press('mac', id, token, seq, x, y),
    digits: (id, token, v) => pinHub.digits('mac', id, token, v),
    done: (id, token) => pinHub.done('mac', id, token),
    cancel: (id, token) => pinHub.cancel('mac', id, token)
  }
  for (const [name, fn] of Object.entries(pinCalls))
    ipcMain.handle('pin:' + name, (e, ...a: unknown[]) => {
      if (!fromMain(e)) throw new Error('forbidden')
      return fn(...a)
    })
  // 사용자 화면에만 보이는 카드: 앱 창만. 인자 검사는 ShowHub가 한다
  const showCalls: Record<string, (...a: unknown[]) => unknown> = {
    pending: () => showHub.pending(),
    open: (id) => showHub.open('mac', id),
    reveal: (id, token) => showHub.reveal('mac', id, token),
    copy: (id, token, what) => showHub.copy(id, token, what),
    close: (id, token) => showHub.close('mac', id, token)
  }
  for (const [name, fn] of Object.entries(showCalls))
    ipcMain.handle('show:' + name, (e, ...a: unknown[]) => {
      if (!fromMain(e)) throw new Error('forbidden')
      return fn(...a)
    })
  ipcMain.handle('perm:pending', () => permissions.pendingList())
  // 모델·추론 수준 변경: 값은 shared/models.ts 목록만 통과한다 (chats.setModel이 검사)
  ipcMain.handle('chat:set-model', (e, id: unknown, model: unknown, effort: unknown) => {
    if (!fromMain(e) || typeof id !== 'string') return { ok: false, reason: '허용되지 않은 요청입니다' }
    return chats.setModel(id, model, effort)
  })
  // 하던 대화의 AI 바꾸기: 이 창과 폰에서 사용자가 고를 때만. 에이전트 도구에는 이 길이 없다
  ipcMain.handle('chat:switch-agent', (e, id: unknown, agent: unknown, model: unknown, effort: unknown) => {
    if (!fromMain(e) || typeof id !== 'string' || typeof model !== 'string' || typeof effort !== 'string') return { ok: false, reason: '허용되지 않은 요청입니다' }
    return chats.switchAgent(id, agent, model, effort)
  })
  // 뒤에서 도는 명령을 멈추고 고른 계정으로 지금 바꾸기: 사용자만 누른다 (self-guard.ts의 FREE에 넣지 않는다)
  ipcMain.handle('chat:move-now', (e, id: unknown, shown: unknown) => {
    if (!fromMain(e) || typeof id !== 'string') return { ok: false, reason: '허용되지 않은 요청입니다' }
    return chats.moveNow(id, shown)
  })
  ipcMain.handle('chat:ai-choices', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return aiChoices()
  })
  // 세션 규칙 변경: 길이·형식은 chats.setSessionRules가 검사한다 (shared/session-rules.ts)
  ipcMain.handle('chat:set-session-rules', (e, id: unknown, rules: unknown) => {
    if (!fromMain(e) || typeof id !== 'string') return { ok: false, reason: '허용되지 않은 요청입니다' }
    return chats.setSessionRules(id, rules)
  })
  // 글 조각 저장소: 형식·길이·비밀값 검사는 SnippetStore(shared/snippets.ts)가 한다
  ipcMain.handle('snippets:list', (e, kind: unknown) => (fromMain(e) ? snippets.list(kind) : []))
  ipcMain.handle('snippets:save', (e, input: unknown) => (fromMain(e) ? snippets.save(input) : { ok: false, reason: '허용되지 않은 요청입니다' }))
  ipcMain.handle('snippets:remove', (e, id: unknown) => fromMain(e) && snippets.remove(id))
  ipcMain.handle('snippets:touch', (e, id: unknown) => fromMain(e) && snippets.touch(id))
  ipcMain.on('chat:stop', (e, id: string) => fromMain(e) && chats.stop(id))
  ipcMain.on('chat:close', (e, id: string) => fromMain(e) && chats.close(id))
  // 작업자 탭의 X: 끝났으면 바로 닫고, 실행 중이면 렌더러가 확인을 받은 뒤 중지하고 닫는다. 기록은 이력에 남는다
  ipcMain.handle('chat:close-worker', (e, id: string) => (fromMain(e) && typeof id === 'string' ? chats.closeWorker(id, 'manual', true) : false))
  ipcMain.handle('chat:close-finished', (e, rootId?: string) => (fromMain(e) ? chats.closeFinishedWorkers(typeof rootId === 'string' ? rootId : undefined, 'manual').length : 0))
  ipcMain.handle('chat:closed-workers', (e, rootId: string) => (fromMain(e) && typeof rootId === 'string' ? chats.closedWorkerViews(rootId) : []))
  ipcMain.handle('chat:worker-notify', (e, rootId: string) => (fromMain(e) && typeof rootId === 'string' ? chats.notifyStates(rootId) : {}))
  ipcMain.handle('chat:subagents', (e, rootId: string) => (fromMain(e) && typeof rootId === 'string' ? chats.subagentList(rootId) : []))
  ipcMain.handle('chat:slash', (e, id: unknown) => (fromMain(e) && typeof id === 'string' ? chats.slashList(id) : { cli: false, known: false, commands: [] }))
  ipcMain.handle('chat:commands', (e, rootId: string) => (fromMain(e) && typeof rootId === 'string' ? chats.commandList(rootId) : []))
  ipcMain.handle('chat:reopen-worker', (e, rootId: string, id: string) => {
    if (!fromMain(e) || typeof rootId !== 'string' || typeof id !== 'string') return { ok: false, reason: '허용되지 않은 요청입니다' }
    return orchestrator.reopenClosed(rootId, id)
  })
  ipcMain.on('chat:presence', (e, id: string, p: { viewing?: unknown; draft?: unknown; visible?: unknown }) => {
    if (!fromMain(e) || typeof id !== 'string' || !p || typeof p !== 'object') return
    idleRelease.touch(id)
    chats.setPresence(id, { viewing: typeof p.viewing === 'boolean' ? p.viewing : undefined, draft: typeof p.draft === 'boolean' ? p.draft : undefined, visible: typeof p.visible === 'boolean' ? p.visible : undefined })
  })
  ipcMain.handle('chat:list', () => chats.list())
  ipcMain.handle('chat:history', (_e, id: string) => chats.history(id))
  ipcMain.handle('chat:page', (e, id: unknown, before: unknown) => {
    if (!fromMain(e) || typeof id !== 'string' || (before !== undefined && !(Number.isInteger(before) && (before as number) > 0))) throw new Error('bad argument')
    return chats.historyPage(id, before as number | undefined)
  })

  ipcMain.handle('rules:get', (_e, dir: string) => getRules(dir))
  ipcMain.handle('rules:save', (e, scope: unknown, dir: unknown, text: unknown, base: unknown) => {
    if (!fromMain(e) || (scope !== 'global' && scope !== 'project') || typeof dir !== 'string' || !dir.startsWith('/') || typeof text !== 'string') throw new Error('forbidden')
    if (!isRulesVersion(base)) throw new Error('규칙 파일을 읽지 못해 저장하지 않았습니다')
    const { ok, changed, info } = saveRules(scope, dir, text, base)
    if (changed) send('rules:changed')
    return { ok, info }
  })

  ipcMain.handle('usage:get', (e) => (fromMain(e) ? usage.snapshot() : Promise.reject(new Error('forbidden'))))
  ipcMain.handle('usage:refresh', async (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    await usage.refresh(true)
    return usage.snapshot()
  })
  ipcMain.handle('resource:get', (e) => (fromMain(e) ? resource.get() : Promise.reject(new Error('forbidden'))))
  ipcMain.on('resource:watch', (e, w: unknown) => fromMain(e) && isResourceWatch(w) && resource.watch(w))
  // 로그인 터미널을 연 뒤 상태만 다시 계산한다 (Claude 프로브 없이, 파일·키체인 항목의 존재만 본다)
  ipcMain.handle('usage:gemini-recheck', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return usage.recheckGemini()
  })
  ipcMain.handle('profiles:list', () => listProfiles())
  ipcMain.handle('profiles:add', (_e, agent: unknown, name: string) => {
    const r = addProfile(validAgent(agent), name)
    send('profiles:changed')
    return r
  })
  // 앱 전체의 계정을 바꾼다 (등록된 이름만). 에이전트 도구에는 이 길이 없다
  ipcMain.handle('profiles:setActive', (e, agent: unknown, name: unknown) => {
    if (!fromMain(e) || typeof name !== 'string') throw new Error('forbidden')
    return switchAccount(agent, name)
  })
  ipcMain.handle('profiles:names', (e) => (fromMain(e) ? accountNamer.all() : Promise.reject(new Error('forbidden'))))

  // ── 프로젝트: 폴더를 골라 추가하는 것은 이 창에서만 (폰은 이름으로 새로 만들기만, 에이전트의 요청은 add-project.ts) ──
  ipcMain.handle('projects:list', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return projects.state(projectActivity())
  })
  ipcMain.handle('projects:pick', async (e) => {
    if (!win || !fromMain(e)) throw new Error('forbidden')
    const r = await dialog.showOpenDialog(win, { title: mt('프로젝트로 쓸 폴더'), buttonLabel: mt('추가'), properties: ['openDirectory', 'createDirectory'], defaultPath: loadState().settings.defaultCwd })
    return r.canceled ? null : projects.add(r.filePaths[0])
  })
  ipcMain.handle('projects:create', (e, name: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return projects.create(name)
  })
  ipcMain.handle('projects:update', (e, id: unknown, patch: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isProjectId(id) || !patch || typeof patch !== 'object') throw new Error('bad argument')
    const { name, pinned, models, instructions } = patch as ProjectPatch
    return projects.update(id, { name, pinned, models, instructions })
  })
  ipcMain.handle('projects:remove', (e, id: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isProjectId(id)) throw new Error('bad argument')
    return projects.remove(id)
  })
  ipcMain.handle('projects:trust-pick', async (e, id: unknown) => {
    if (!win || !fromMain(e)) throw new Error('forbidden')
    if (!isProjectId(id)) throw new Error('bad argument')
    const r = await dialog.showOpenDialog(win, { title: mt('이 프로젝트가 신뢰할 폴더'), buttonLabel: mt('추가'), properties: ['openDirectory'] })
    return r.canceled || !r.filePaths[0] ? null : projects.trust(id, realPath(r.filePaths[0]))
  })
  ipcMain.handle('projects:untrust', (e, id: unknown, path: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!isProjectId(id) || typeof path !== 'string') throw new Error('bad argument')
    return projects.untrust(id, path)
  })

  // ── 원격 접속 (폰): 켜기/끄기·토큰 재발급은 데스크톱 창에서만 ──
  ipcMain.handle('remote:status', () => remote.status())
  ipcMain.handle('remote:set-enabled', async (e, on: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    const v = on === true
    const st = loadState()
    st.settings.remoteEnabled = v
    saveState(st)
    await remote.setEnabled(v)
    return remote.status()
  })
  ipcMain.handle('remote:push-test', async (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (push.canTest()) await push.notify('test')
    return remote.status()
  })
  // 아이폰 앱 알림 키: 화면에는 켜짐 여부와 오류 종류만 돌려준다
  ipcMain.handle('remote:app-push-key', async (e): Promise<AppPushKeyResult> => {
    if (!fromMain(e)) throw new Error('forbidden')
    return { on: !!(await loadApnsKey()) }
  })
  ipcMain.handle('remote:app-push-key-set', async (e, keyId: unknown, team: unknown): Promise<AppPushKeyResult | null> => {
    if (!fromMain(e) || !win) throw new Error('forbidden')
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'AuthKey', extensions: ['p8'] }] })
    const file = r.canceled ? undefined : r.filePaths[0]
    if (!file) return null
    let p8 = ''
    try {
      if (statSync(file).size <= 4096) p8 = readFileSync(file, 'utf8')
    } catch {
      /* 읽지 못한 파일은 아래에서 잘못된 파일로 알린다 */
    }
    const saved = await saveApnsKey(p8, String(keyId ?? '').trim() || keyIdOf(file), String(team ?? '').trim())
    await appPush.rekey()
    return saved
  })
  ipcMain.handle('remote:app-push-key-remove', async (e): Promise<AppPushKeyResult> => {
    if (!fromMain(e)) throw new Error('forbidden')
    const r = await removeApnsKey()
    await appPush.rekey()
    return r
  })
  ipcMain.handle('remote:links', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return remote.links()
  })
  ipcMain.handle('remote:regenerate', async (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    await remote.regenerate()
    return remote.status()
  })
  // 자체 접속(Tailscale 없이): 모드·기기·인증서. 입력은 알려진 키·형식만 받는다 (normalizeRemoteConfig)
  ipcMain.handle('remote:set-config', async (e, patch: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('bad config')
    const st = loadState()
    const next = normalizeRemoteConfig(patch, st.settings.remote)
    const changed = JSON.stringify(next) !== JSON.stringify(st.settings.remote)
    st.settings.remote = next
    saveState(st)
    if (changed) await remote.configChanged()
    return remote.status()
  })
  ipcMain.handle('remote:pair-start', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return remote.pairStart()
  })
  ipcMain.handle('remote:pair-cancel', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    remote.pairCancel()
    return remote.status()
  })
  // 다른 맥 연결 링크: 화면에도 넘기지 않고 클립보드에 바로 넣는다. 내 다른 맥에 붙여 넣을 것이라 기기 간 클립보드는 막지 않는다
  ipcMain.handle('remote:mac-link-copy', async (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    const { link, expiresAt } = remote.macLink()
    if (await linkClipboard.copy(link, { shared: true })) return { expiresAt }
    remote.pairCancel('mac')
    throw new Error('클립보드에 넣지 못했어요')
  })
  ipcMain.handle('remote:mac-link-cancel', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    remote.pairCancel('mac')
    void linkClipboard.wipe()
    return remote.status()
  })
  registerMacIpc((ch, fn) => ipcMain.handle(ch, fn as never), fromMain as never, macs, workOut)
  ipcMain.handle('remote:devices', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return remote.devices()
  })
  ipcMain.handle('remote:revoke-device', (e, id: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id)) throw new Error('bad id')
    remote.revokeDevice(id)
    return remote.devices()
  })
  // 연결한 맥의 파일 보기·터미널·일 받기·위험한 승인. 이 창에서만 켠다 (원격 RPC와 도구에는 길이 없다). 파일 보기 말고는 remote가 본인 확인을 거친다
  ipcMain.handle('remote:grant-device', async (e, id: unknown, what: unknown, on: unknown) => {
    if (!fromMain(e)) throw new Error('forbidden')
    if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id) || (what !== 'files' && what !== 'terminal' && what !== 'work' && what !== 'approve') || typeof on !== 'boolean') throw new Error('bad argument')
    const ok = await remote.grantDevice(id, what, on)
    return { ok, devices: remote.devices() }
  })
  ipcMain.handle('remote:clear-phone-lock', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    remote.clearPhoneLock()
    return remote.status()
  })
  ipcMain.handle('remote:ca-info', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return remote.caInfo()
  })
  ipcMain.handle('remote:access-log', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return remote.accessLog(200)
  })

  ipcMain.handle('models:list', () => agentModels())
  ipcMain.handle('settings:get', () => loadState().settings)
  ipcMain.handle('acp:status', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return ACP_IDS.map((id) => ({ id, issue: acpIssue(id) }))
  })
  ipcMain.handle('settings:set', (e, patch: Partial<AppSettings>) => {
    const st = loadState()
    // 단축키: 하나라도 쓸 수 없거나 겹치면 아무것도 저장하지 않는다. 화면도 같은 검사로 먼저 알린다 (shared/shortcuts.ts)
    const rekey = fromMain(e) && (patch.shortcuts !== undefined || patch.voiceHotkey !== undefined || typeof patch.summonOn === 'boolean')
    if (rekey) {
      const r = checkShortcuts(st.settings, patch)
      if (!r.ok) throw new Error('쓸 수 없는 단축키입니다')
      Object.assign(st.settings, r.value)
      if (typeof patch.summonOn === 'boolean') st.settings.summonOn = patch.summonOn
    }
    // 알려진 키만, 맞는 타입으로만 받는다
    const rulesWas = rulesSettings()
    const relabel = isLanguageSetting(patch.language) && patch.language !== st.settings.language
    if (isLanguageSetting(patch.language)) st.settings.language = patch.language
    if (typeof patch.prependRules === 'boolean') st.settings.prependRules = patch.prependRules
    if (typeof patch.zoomFactor === 'number' && isFinite(patch.zoomFactor)) {
      setZoom(patch.zoomFactor)
      st.settings.zoomFactor = clampZoom(patch.zoomFactor)
    }
    if (typeof patch.autoSendQueue === 'boolean') st.settings.autoSendQueue = patch.autoSendQueue
    if (typeof patch.macNotify === 'boolean' && fromMain(e)) {
      st.settings.macNotify = patch.macNotify
      if (!patch.macNotify) macNotifier.clear()
      else askNotifyPermission()
    }
    if (patch.macNotifyKinds && fromMain(e)) st.settings.macNotifyKinds = normalizeMacNotifyKinds(patch.macNotifyKinds, st.settings.macNotifyKinds)
    if (typeof patch.autoUpdateCheck === 'boolean' && fromMain(e)) st.settings.autoUpdateCheck = patch.autoUpdateCheck
    if (typeof patch.agentBrowser === 'boolean') st.settings.agentBrowser = patch.agentBrowser
    if (typeof patch.agentComputer === 'boolean') st.settings.agentComputer = patch.agentComputer
    if (patch.browserEngine === 'ego' || patch.browserEngine === 'builtin') st.settings.browserEngine = patch.browserEngine
    if (isDictationEngine(patch.dictationEngine)) st.settings.dictationEngine = patch.dictationEngine
    if (isVoiceModelName(patch.voiceFrontModel)) st.settings.voiceFrontModel = patch.voiceFrontModel
    if (isVoiceModelName(patch.voiceExecModel)) st.settings.voiceExecModel = patch.voiceExecModel
    if (typeof patch.voiceProgress === 'boolean') st.settings.voiceProgress = patch.voiceProgress
    if (typeof patch.voicePhoneBarge === 'boolean') st.settings.voicePhoneBarge = patch.voicePhoneBarge
    if (typeof patch.autoCloseWorkers === 'boolean') st.settings.autoCloseWorkers = patch.autoCloseWorkers
    if (typeof patch.autoCloseGraceSec === 'number' && isFinite(patch.autoCloseGraceSec)) st.settings.autoCloseGraceSec = Math.min(3600, Math.max(5, Math.round(patch.autoCloseGraceSec)))
    if (typeof patch.sessionRetentionDays === 'number' && isFinite(patch.sessionRetentionDays)) st.settings.sessionRetentionDays = Math.min(3650, Math.max(0, Math.round(patch.sessionRetentionDays)))
    if (typeof patch.graphSplit === 'number' && patch.graphSplit >= 0.05 && patch.graphSplit <= 0.9) st.settings.graphSplit = Math.round(patch.graphSplit * 1000) / 1000
    if (typeof patch.chatScale === 'number' && isFinite(patch.chatScale)) st.settings.chatScale = Math.min(1.5, Math.max(0.75, Math.round(patch.chatScale * 100) / 100))
    if (patch.toolDisplay === 'group' || patch.toolDisplay === 'lines' || patch.toolDisplay === 'open') st.settings.toolDisplay = patch.toolDisplay
    if (patch.autoDeliveryDisplay === 'hidden' || patch.autoDeliveryDisplay === 'collapsed') st.settings.autoDeliveryDisplay = patch.autoDeliveryDisplay
    if (typeof patch.defaultCwd === 'string' && patch.defaultCwd) st.settings.defaultCwd = patch.defaultCwd
    // 아래는 이 데스크톱 렌더러에서 온 변경만 받는다 (폰 원격 경로·에이전트 도구에는 설정 변경 입구가 없다)
    if (fromMain(e)) {
      if (patch.settingsApproval) st.settings.settingsApproval = normalizeSettingsApproval(patch.settingsApproval, st.settings.settingsApproval)
      if (typeof patch.voiceChat === 'boolean') st.settings.voiceChat = patch.voiceChat
      if (patch.modelDefaults !== undefined) {
        const next = mergeModelDefaults(st.settings.modelDefaults, patch.modelDefaults)
        if (!next) throw new Error('목록에 없는 모델입니다')
        st.settings.modelDefaults = next
      }
      if (patch.restore) st.settings.restore = normalizeRestore(patch.restore, st.settings.restore)
      if (patch.workerDone) st.settings.workerDone = mergeWorkerDone(st.settings.workerDone, patch.workerDone)
    }
    // 다른 회사 AI 켜기도 데스크톱에서만: 내용이 그 회사로 나가고 사용량이 든다
    if (patch.acpAgents && fromMain(e)) st.settings.acpAgents = normalizeAcpAgents(patch.acpAgents, st.settings.acpAgents)
    // 기본 프롬프트: 알려진 필드·상한(8000자)만 받고, 틀리면 저장하지 않고 이유를 돌려준다 (shared/default-prompt.ts)
    if (patch.defaultPrompt !== undefined) {
      const r = parseDefaultPrompt(patch.defaultPrompt, st.settings.defaultPrompt)
      if (!r.ok) throw new Error(r.reason)
      st.settings.defaultPrompt = r.value
    }
    saveState(st)
    if (rulesSettings() !== rulesWas) send('rules:changed')
    if (rekey || (fromMain(e) && patch.voiceChat !== undefined)) applyShortcuts()
    if (relabel || rekey) installMenu()
    if (fromMain(e) && patch.voiceChat !== undefined && !voiceOn()) conversation.stop()
    if (patch.autoSendQueue === true) chats.steerAll()
    return st.settings
  })

  // 앱 업데이트: 이 데스크톱 렌더러에서만 된다 (폰 원격 경로·에이전트 도구에는 입구가 없다)
  const fromUser = <A extends unknown[], R>(run: (...a: A) => R) => (e: Electron.IpcMainInvokeEvent, ...a: A): R => {
    if (!fromMain(e)) throw new Error('forbidden')
    return run(...a)
  }
  ipcMain.handle('update:get', fromUser(() => updater.state()))
  ipcMain.handle('update:check', fromUser(() => updater.check(true)))
  ipcMain.handle('update:download', fromUser(() => updater.download()))
  ipcMain.handle('update:restart', fromUser((confirmed: unknown) => updater.restart(confirmed === true)))

  // 마에로 다시 시작: AI가 화면을 조작하는 동안에는 ipcMain(self-guard.ts)이 먼저 막는다
  ipcMain.handle('app:restart-plan', fromUser(() => restartPlan()))
  ipcMain.handle('app:restart', fromUser(() => restarter.request('desktop')))

  // 첫 실행 화면과 준비 상태 확인: 이 데스크톱 렌더러에서만 된다. 확인 결과는 저장하지 않는다
  const tool = (v: unknown): SetupTool => {
    if (!isSetupTool(v)) throw new Error('forbidden')
    return v
  }
  ipcMain.handle('first-run:get', fromUser(() => firstRunStep(loadState().firstRun)))
  ipcMain.handle('first-run:step', fromUser((step: unknown) => {
    const st = loadState()
    if (isFirstRunStep(step) && firstRunStep(st.firstRun)) saveState({ ...st, firstRun: { step } })
  }))
  ipcMain.handle('first-run:done', fromUser(() => {
    const st = loadState()
    if (firstRunStep(st.firstRun)) {
      st.firstRun = { step: 'guide', doneAt: new Date().toISOString() }
    }
    saveState({ ...st, guideSeen: GUIDE_VERSION })
  }))
  ipcMain.handle('first-run:check', fromUser((t: unknown) => checkTool(tool(t))))
  ipcMain.handle('first-run:optional', fromUser(() => optionalTools()))
  ipcMain.handle('first-run:login', fromUser((t: unknown) => loginTool(tool(t), runLogin)))
  ipcMain.handle('first-run:login-cancel', fromUser((t: unknown) => cancelLogin(tool(t))))

  // 시작 복원 안내는 한 번만 준다
  ipcMain.handle('start-notice', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    const m = startNotice
    startNotice = null
    return m
  })

  ipcMain.handle('dialog:pickFolder', async (_e, start?: string) => {
    if (!win) return null
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: start })
    return r.canceled ? null : r.filePaths[0]
  })

  ipcMain.handle('dialog:pickFiles', async (e) => {
    if (!win || !fromMain(e)) return []
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] })
    if (r.canceled) return []
    // 한도를 넘는 파일은 읽지 않고 data만 비워 돌려준다 (렌더러가 안내를 보여 준다)
    // 하나 더 넘겨야 렌더러가 개수 초과를 알린다
    return r.filePaths.slice(0, MAX_ATTACHMENTS + 1).map((p) => {
      const size = statSync(p).size
      return { name: basename(p), size, data: size <= MAX_FILE_BYTES ? readFileSync(p).toString('base64') : null }
    })
  })

  ipcMain.handle('conv:start', async (e, target: unknown) => {
    if (!fromMain(e)) return { ok: false, message: 'forbidden' }
    if (!voiceOn()) return { ok: false, message: '설정에서 음성 대화를 먼저 켜 주세요' }
    if (phoneConv.active) return { ok: false, message: '폰에서 음성 대화를 쓰는 중입니다. 먼저 끄고 다시 켜 주세요' }
    if (dictation.active) dictation.stop(true) // 마이크는 하나: 받아쓰기는 멈춘다
    return conversation.start({ mic: true, target: typeof target === 'string' ? target : null })
  })
  ipcMain.on('conv:stop', (e) => fromMain(e) && conversation.stop())
  ipcMain.handle('conv:state', () => conversation.state())
  ipcMain.handle('conv:hotkey-status', () => shortcuts.status.voice)
  ipcMain.handle('shortcuts:status', () => shortcuts.status)
  ipcMain.on('shortcuts:recording', (e, on: unknown) => fromMain(e) && recordShortcut(on === true))
  // 폰 대화는 폰이 연 채팅으로만 넘긴다: 폰이 쓰는 동안 맥의 창 이동·답·고정은 받지 않는다
  ipcMain.on('conv:view', (e, id: unknown) => fromMain(e) && !phoneConv.active && conversation.setView(typeof id === 'string' ? id : null))
  ipcMain.handle('conv:switch', (e, id: unknown, move: unknown) => (fromMain(e) && !phoneConv.active ? conversation.answerSwitch(id, move) : conversation.state()))
  ipcMain.handle('conv:pin', (e, id: unknown) => (fromMain(e) && !phoneConv.active ? conversation.setPin(id) : conversation.state())) // 값 검사는 setPin이 한다
  ipcMain.handle('conv:hands-free', (e, on: unknown) => {
    if (!fromMain(e) || typeof on !== 'boolean') return conversation.state()
    phoneConv.macHandsFree(on)
    return conversation.setHandsFree(on)
  })
  ipcMain.handle('voice-chat:info', () => voiceSetup.info())
  ipcMain.handle('voice-chat:license', () => licenseText())
  ipcMain.on('voice-chat:install', (e, fresh: unknown) => fromMain(e) && void voiceSetup.install(fresh === true))
  ipcMain.on('voice-chat:cancel', (e) => fromMain(e) && voiceSetup.cancel())
  ipcMain.handle('voice-chat:remove', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    conversation.stop() // 합성기가 쓰는 파일을 지우기 전에 끈다
    return voiceSetup.remove()
  })
  ipcMain.handle('voice:start', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return dictation.start('ko-KR')
  })
  ipcMain.on('voice:stop', (e, discard: unknown) => fromMain(e) && dictation.stop(discard === true))
  ipcMain.on('voice:open-words', (e) => {
    if (!fromMain(e)) return
    readWords() // 없으면 기본 목록으로 만든다
    void shell.openPath(WORDS_FILE)
  })
  ipcMain.handle('voice:engines', (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    return dictationModels.views()
  })
  // 실패한 까닭은 상태(error)로 화면에 간다
  ipcMain.on('voice:install-model', (e, engine: unknown) => fromMain(e) && isDictationEngine(engine) && void dictationModels.ensure(engine).catch(() => {}))
  ipcMain.on('voice:cancel-model', (e, engine: unknown) => fromMain(e) && isDictationEngine(engine) && dictationModels.cancel(engine))
  ipcMain.on('voice:remove-model', (e, engine: unknown) => fromMain(e) && isDictationEngine(engine) && void dictationModels.remove(engine, () => dictation.release(engine)))
  // 알려진 화면만 연다
  const PRIVACY: Record<string, string> = {
    microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
    speech: 'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition'
  }
  ipcMain.on('privacy:open', (e, pane: unknown) => {
    if (fromMain(e) && typeof pane === 'string' && Object.hasOwn(PRIVACY, pane)) void shell.openExternal(PRIVACY[pane])
  })

  ipcMain.on('browser:bounds', (e, b: Bounds | null) => fromMain(e) && browser?.setBounds(b))
  ipcMain.on('browser:navigate', (e, url: string) => fromMain(e) && browser?.navigate(url))
  ipcMain.on('browser:open-outside', (e) => {
    const url = fromMain(e) && browser?.outsidePage()
    if (!url) return
    const byDefault = () => void shell.openExternal(url).catch((err) => console.error('[browser]', (err as Error).message))
    const ego = egoApp()
    if (ego) execFile('/usr/bin/open', ['-a', ego, url], (err) => err && byDefault())
    else byDefault()
  })
  ipcMain.on('browser:back', (e) => fromMain(e) && browser?.back())
  ipcMain.on('browser:forward', (e) => fromMain(e) && browser?.forward())
  ipcMain.on('browser:reload', (e) => fromMain(e) && browser?.reload())
  ipcMain.on('browser:select-tab', (e, id: unknown) => fromMain(e) && typeof id === 'string' && browser?.show(id))
  ipcMain.on('browser:new-tab', (e) => fromMain(e) && browser?.newTab())
  ipcMain.on('browser:stop', (e) => fromMain(e) && browser?.stop())
  ipcMain.on('browser:zoom', (e, step: unknown) => fromMain(e) && (step === 0 || step === 0.1 || step === -0.1) && browser?.zoom(step))
  ipcMain.on('browser:find', (e, text: unknown, forward: unknown) => fromMain(e) && typeof text === 'string' && browser?.find(text.slice(0, 200), forward !== false))
  ipcMain.on('browser:stop-find', (e) => fromMain(e) && browser?.stopFind())
  ipcMain.on('browser:hold', (e, id: unknown, on: unknown) => fromMain(e) && typeof id === 'string' && typeof on === 'boolean' && browser?.hold(id, on))
  ipcMain.handle('browser:freeze', async (e) => {
    if (!fromMain(e)) throw new Error('forbidden')
    const s = await browser?.captureShown(2000, 80).catch(() => null)
    return s ? `data:image/jpeg;base64,${s.jpeg.toString('base64')}` : null
  })
  // 폴더만 연다 (받은 파일을 열거나 실행하지 않는다)
  ipcMain.on('browser:open-downloads', (e) => {
    if (fromMain(e)) void shell.openPath(downloadDir(DOWNLOAD_DIR))
  })
  const forbidden = () => Promise.reject(new Error('forbidden'))
  const word = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : '')
  ipcMain.handle('browser:library', (e, q: unknown) => (fromMain(e) ? library.get(word(q)) : forbidden()))
  ipcMain.handle('browser:suggest', (e, q: unknown) => (fromMain(e) ? library.suggest(word(q)) : forbidden()))
  ipcMain.on('browser:bookmark', (e) => {
    const p = fromMain(e) && browser?.userPage()
    if (p) library.toggleBookmark(p.url, p.title)
  })
  ipcMain.on('browser:remove-bookmark', (e, id: unknown) => fromMain(e) && library.removeBookmark(word(id)))
  ipcMain.on('browser:remove-visit', (e, id: unknown) => fromMain(e) && library.removeVisit(word(id)))
  ipcMain.on('browser:clear-visits', (e) => fromMain(e) && library.clearVisits())
  ipcMain.on('browser:configure-history', (e, p: unknown) => fromMain(e) && p && typeof p === 'object' && library.configure(p))
  ipcMain.on('browser:close-tab', (e, id: unknown) => fromMain(e) && typeof id === 'string' && browser?.closeTab(id))
}

/** 데이터 폴더의 주인이 된다: 밀려나거나 마지막 저장을 마치면 대화·상태 파일을 더 쓰지 못하고, 밀려난 쪽은 스스로 끝난다 */
let sealed = false
let fenced = false
function claimInstance(): void {
  instance.claim()
  setWriteGuard(() => {
    if (sealed) return false
    if (instance.mine()) return true
    if (!fenced) {
      fenced = true
      instanceLog({ event: 'fenced' })
      setImmediate(quitApp)
    }
    return false
  })
}

/** 마에로 창이 앞에 있는가 (보이고, 최소화가 아니고, 포커스가 있음) */
function windowInFront(): boolean {
  return !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused()
}

/** 완료 알림을 눌렀다: 창을 앞으로 가져오고 그 대화를 연다 */
function revealChat(id: string): void {
  if (focusWindow() === 'ok') win?.webContents.send('chat:reveal', id)
}

/** 나중에 뜬 인스턴스가 부르면 창을 앞으로 */
function focusWindow(): 'ok' | 'quitting' {
  if (quitSeq.quitting) return 'quitting'
  if (!win || win.isDestroyed()) createWindow()
  if (win?.isMinimized()) win.restore()
  win?.show()
  app.focus({ steal: true })
  return 'ok'
}

/** 알림 권한 묻기: Electron은 알림 기능을 처음 부를 때 macOS에 권한을 묻는다. 첫 승인 알림이 그 창에 밀려 사라지지 않게 미리 부른다 */
function askNotifyPermission(): void {
  try {
    Notification.isSupported()
  } catch {
    /* 알림이 안 되는 환경 */
  }
}

/** 이 데이터 폴더를 쓰고 있는 살아 있는 인스턴스 */
function liveHolder(): number | null {
  const o = instance.read()
  if (!o || o.pid === process.pid) return null
  const p = readProc(o.pid)
  return p && isIdeCommand(p.command, process.execPath, APP_ROOTS) && sameStart(p.startedAt, o.startedAt) ? o.pid : null
}

/** 창에 붙는 알림. 부모 창 없는 알림창은 macOS에서 메인 프로세스를 멈춰(폰 접속도 멈춘다) 쓰지 않는다 */
const sheet = (o: Electron.MessageBoxOptions) =>
  win && !win.isDestroyed() ? dialog.showMessageBox(win, { ...o, message: mt(o.message), detail: o.detail && mt(o.detail), buttons: o.buttons?.map(mt) }) : Promise.resolve(null)
/** 창을 만든 뒤에 부르는, 믿을 수 없는 파일 확인 */
let askSeal = (): void => {}

/** 승인 관련 파일의 서명을 확인한다. 저장된 것을 읽기 전, 이전 인스턴스가 끝난 뒤에 부른다 */
function startSeal(): void {
  const names = (l: string[]) => l.map((f) => basename(f)).join(', ')
  const note = (event: string, files: string[]) => {
    try {
      appendFileSync(join(ensureDir(join(DATA_DIR, 'logs')), 'security.jsonl'), JSON.stringify({ ts: Date.now(), event, files: files.map((f) => basename(f)) }) + '\n')
    } catch {
      /* 기록 실패는 무시 */
    }
  }
  const told = new Set<string>()
  sealInit({
    dir: DATA_DIR,
    files: [APPROVAL_MODE_FILE, STATE_FILE, PROJECTS_FILE, MACS_FILE, ...PHONE_FILES, PUSH_APPS_FILE, SECRET_SITES_FILE],
    box: { available: () => safeStorage.isEncryptionAvailable(), encrypt: (t) => safeStorage.encryptString(t), decrypt: (b) => safeStorage.decryptString(b) },
    onTamper: (f) => {
      approvalModes.noteTamper(f)
      if (told.has(f)) return
      told.add(f)
      note('reverted', [f])
      void sheet({ type: 'warning', message: '설정 파일이 마에로 밖에서 바뀌었습니다', detail: `${basename(f)}의 바뀐 내용을 쓰지 않고 마에로가 알고 있던 값으로 되돌렸습니다. 직접 고친 것이면 설정 화면에서 바꿔 주세요.`, buttons: ['확인'] })
    }
  })
  const bad = untrusted()
  if (!bad.length) return
  note('untrusted', bad)
  askSeal = () => {
    void sheet({
      type: 'warning',
      message: '마에로가 꺼져 있는 동안 설정 파일이 바뀌었습니다',
      detail: `바뀐 파일: ${names(bad)}\n\n확인할 때까지 승인 모드는 자동으로 두고 저장된 신뢰 폴더는 쓰지 않습니다. 폰 등록 파일이 바뀌었으면 폰 접속은 되지만 폰 승인은 멈춥니다. 비밀값을 넣을 사이트 목록이 바뀌었으면 저장된 비밀값을 웹에 넣지 않습니다.\n직접 바꾼 기억이 없으면 계속 막아 두세요.`,
      buttons: ['계속 막아 두기', '내가 바꿨음: 그대로 사용'],
      defaultId: 0,
      cancelId: 0
    })
    .then((r) => {
      if (r?.response !== 1) return
      note('trusted', bad)
      trustAll()
      projects.onChange()
    })
  }
}

/** 자리를 잡으면 true. 이미 떠 있는 인스턴스가 있으면 그 창을 앞으로 가져오고 false */
async function takeInstance(): Promise<boolean> {
  return acquire({
    holder: liveHolder,
    ask: (pid) => instance.ask(pid),
    // 이 프로세스가 끝난 뒤에 불러야 자기 자신이 활성화되지 않는다 (-n 없음: 새로 띄우지 않는다)
    focusFallback: (pid) => {
      const bundle = appBundle()
      spawn('/bin/sh', ['-c', 'sleep 1; kill -0 "$1" && exec /usr/bin/open -a "$0"', bundle, String(pid)], { detached: true, stdio: 'ignore' }).unref()
    },
    waitGone: (pid) => pollUntil(() => !pidAlive(pid), OLD_EXIT_WAIT_MS),
    claim: claimInstance,
    settled: async () => {
      await new Promise((r) => setTimeout(r, 200))
      return instance.mine()
    }
  })
}

/** 시작 복원에서 사용자에게 보일 안내. 창이 뜨면 한 번 가져간다 */
let startNotice: string | null = null

/** 시작할 때 항상: 가장 최근 오케스트레이션을 복원하거나 새로 만든다 */
function restoreAtStart(): void {
  try {
    const st = loadState().settings
    const r = restoreOnStart(st.restore, {
      records: () => sessionStore.list(),
      corrupt: () => sessionStore.corrupt(),
      openIds: () => chats.openRecordIds(),
      restore: (id, opts) => chats.restoreOrchestration(id, opts),
      createNew: () => {
        chats.open({ agent: 'claude', profile: listProfiles().active.claude, cwd: ensureWorkDir(st.defaultCwd), injectRules: true, role: 'orchestrator', useDefaultPrompt: true })
      },
      env: defaultRestoreEnv()
    })
    startNotice = r.message ?? null
  } catch (e) {
    console.error('[restore]', (e as Error).message)
  }
}

/** 남길 수를 넘은 오래된 대화 본문을 지운다 (열린 것·고정한 것은 남긴다) */
function tidyTranscripts(): void {
  const open = new Set(chats.openRecordIds())
  const list = sessionStore.list().map((r) => ({ id: r.id, keep: r.pinned || open.has(r.id) }))
  transcripts.tidy([...list, ...[...open].map((id) => ({ id, keep: true }))])
}

app.whenReady().then(async () => {
  ensureDir(DATA_DIR)
  // 저장된 것을 읽거나 포트를 열기 전에 자리를 잡는다. 이미 떠 있으면 정리 없이 바로 끝낸다 (아직 아무것도 시작하지 않았다)
  if (!(await takeInstance())) return app.exit(0)
  const took = restartFile.came(Date.now())
  if (took !== null) instanceLog({ event: 'restarted', took })
  const fresh = isFreshInstall(DATA_DIR) // 무엇이든 저장하기 전에 본다
  startSeal()
  if (fresh) saveState({ ...loadState(), firstRun: { step: 'language' } })
  movePushSwitch()
  void appPush.warm()
  instance.listen(focusWindow)
  // 모델 목록: 캐시(없으면 정적 기본값)로 바로 정하고, agy 목록이 없거나 하루 지났으면 뒤에서 `agy models`로 갱신한다
  void loadAgentModels(geminiBackend(), BIN.agy, () => send('models:changed', agentModels()))
  // 웹 권한 요청(카메라, 마이크, 위치 등)은 기본 거부. 받아쓰기는 웹 마이크가 아니라 네이티브 헬퍼(voice/)를 쓴다.
  hardenSession(session.defaultSession, (wc) => wc === win?.webContents, [app.getName(), APP_NAME_EN])
  registerIpc()
  applyShortcuts()
  installMenu()
  orchestrator.start()
  void secretServer.start().catch((e) => console.error('[secret-input]', (e as Error).message))
  void showServer.start().catch((e) => console.error('[show-card]', (e as Error).message))
  powerMonitor.on('lock-screen', () => showHub.macLocked())
  powerMonitor.on('resume', () => macs.wake())
  // 맥 목록은 start가 곧바로 읽는다. 읽기 전에 workOut을 켜면 연결이 지워진 것으로 보고 일을 끊는다
  void macs.start()
  workOut.start()
  usage.start()
  restoreAtStart()
  const pin = loadState().voicePin
  if (pin) conversation.restorePin((pin.record && chats.openChatIdOf(pin.record)) || null, pin.title)
  setTimeout(tidyTranscripts, 60_000).unref()
  createWindow()
  win?.webContents.once('did-finish-load', () => askSeal())
  if (loadState().settings.remoteEnabled) {
    void remote
      .setEnabled(true)
      .catch((e) => console.error('[remote]', (e as Error).message))
  }
  if (loadState().settings.macNotify) askNotifyPermission()
  updater.start()
  app.on('activate', () => {
    // 종료 중에 Dock·단축키로 활성화돼도 창을 다시 만들지 않는다
    if (!quitSeq.quitting && BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

/** 정리가 끝난 뒤 그냥 끄지 않고 새 버전으로 바꿔 다시 연다 */
let installOnQuit = false
let engine: ReturnType<typeof createEngine> | undefined
const updater = new Updater({
  version: app.getVersion(),
  off: updateOff,
  engine: () => (engine ??= createEngine()),
  auto: () => loadState().settings.autoUpdateCheck,
  working: () => chats.workingCount(),
  quitAndInstall: () => {
    installOnQuit = true
    chats.keepWaiting = true
    quitApp()
  },
  changed: (s) => toWindow('update:state', s),
  log: instanceLog
})

/** 설치할 준비를 마친 새 버전은 앱이 꺼질 때 바뀐다. 그때 옛 앱을 켜지 않게 다시 켜는 일을 업데이트 도구에 맡긴다 */
const last = lastStep({
  restarting: () => restarter.on,
  installing: () => installOnQuit || (restarter.on && updater.pending === 'staged'),
  relaunch: () => app.relaunch(),
  quitAndInstall: () => autoUpdater.quitAndInstall(),
  quit: quitApp,
  closeWindows: () => BrowserWindow.getAllWindows().forEach((w) => w.destroy()),
  exit: () => app.exit(0),
  kill: () => process.kill(process.pid, 'SIGKILL')
})
const ownChildren = () => childrenOf(process.pid, listProcs())
// 종료 순서와 안전장치는 quit.ts. Cmd+Q·창 닫기가 모두 will-quit 하나로 모인다
const quitSeq = new QuitSequence({
  waits: () => {
    // ego lite TaskSpace를 닫고, 정상 종료 알림을 보낸다 (최대 2.5초). 다시 시작이면 폰 화면이 이미 알려 준다
    return [ego.dispose(), !fenced && !restarter.on ? Promise.race([notifyLife({ k: 'quit' }), new Promise((r) => setTimeout(r, 2500))]) : Promise.resolve()]
  },
  steps: [
    ['browser-history', () => library.flush()],
    ['chats', disposeChats], // 열린 오케스트레이션·채팅 저장이 먼저
    ['seal', () => (sealed = true)], // 마지막 저장 뒤로는 쓰지 않는다
    ['mac-notify', () => macNotifier.clear()],
    ['usage', () => usage.stop()],
    ['updater', () => updater.stop()],
    ['resource', () => resource.stop()],
    ['dictation', () => dictation.dispose()],
    ['hotkey', () => shortcuts.dispose()],
    ['voice-model', () => voiceSetup.cancel()],
    ['conversation', () => conversation.stop()],
    ['pty', killAll],
    ['orchestrator', () => orchestrator.stop()],
    ['secret', () => secretServer.stop()],
    ['show', () => (showHub.stop(), showServer.stop(), void secretClipboard.wipe())],
    ['computer', () => orchestrator.computerAgent?.dispose()],
    ['macs', () => (macs.dispose(), void linkClipboard.wipe())],
    ['remote', () => void remote.dispose().catch(() => {})]
  ],
  reap: async () => {
    const forced = await reapProcs(ownChildren())
    if (forced.length) instanceLog({ event: 'children-killed', count: forced.length })
  },
  reapNow: () => killNow(ownChildren()),
  // autoUpdater.quitAndInstall()도 앱을 끄므로 정리가 끝난 이 자리에서만 부른다
  quit: last.quit,
  forceExit: last.force,
  log: instanceLog
})
app.on('before-quit', (e) => {
  // AI가 메뉴 "종료"나 cmd+q, Dock 메뉴로 끄지 못하게 한다. 사용자가 누른 업데이트 재시작은 quitApp을 거친다
  if (!quitOk && !quitSeq.quitting && guard.blocks('quit')) return e.preventDefault()
  quitSeq.begin()
})
app.on('window-all-closed', quitApp)
app.on('will-quit', (e) => quitSeq.onWillQuit(e))
