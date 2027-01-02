import { canWrite } from './write-guard'
import { isUntrusted, readSealed, writeSealed } from './sealed'
import { DATA_DIR, DEFAULT_CWD, STATE_FILE, ensureDir } from './paths'
import { DEFAULT_REMOTE_CONFIG, normalizeRemoteConfig } from '@shared/remote-config'
import { DEFAULT_MAC_NOTIFY_KINDS, DEFAULT_RESTORE, DEFAULT_SETTINGS_APPROVAL, DEFAULT_WORKER_DONE, normalizeMacNotifyKinds, normalizeRestore, normalizeSettingsApproval, normalizeWorkerDone } from './auth-settings'
import { DEFAULT_DEFAULT_PROMPT, loadDefaultPrompt } from '@shared/default-prompt'
import { normalizeShortcuts } from '@shared/shortcuts'
import type { AppSettings, ChatAgent } from '@shared/types'
import { acpMap, normalizeAcpAgents } from '@shared/acp-agents'
import { parsePick, type AccountPick } from '@shared/account'
import { loadModelDefaults } from '@shared/models'
import { isLanguageSetting } from '@shared/i18n/core'
import { DEFAULT_VOICE_EXEC_MODEL, DEFAULT_VOICE_FRONT_MODEL, DEFAULT_VOICE_HOTKEY, isHotkeyAccelerator, isVoiceModelName } from '@shared/voice'
import type { ModelConsent } from './voice/voice-model'
import { parseFirstRun, type FirstRunState } from '@shared/first-run'

interface StateFile {
  settings: AppSettings
  active: Record<ChatAgent, string>
  /** 음성 대화의 넘길 세션 고정. 대화 id는 열 때마다 새로 생기므로 오케스트레이션 기록 id로 남긴다 (일반 채팅은 null) */
  voicePin?: { record: string | null; title: string }
  /** 음성 모델 사용 조건에 동의한 기록 */
  voiceConsent?: ModelConsent
  /** 첫 실행 화면의 단계. 없으면 그 전부터 쓰던 사용자라 띄우지 않는다 */
  firstRun?: FirstRunState
  /** 끝까지 봤거나 닫은 사용법의 판 (GUIDE_VERSION) */
  guideSeen?: number
  /** 사용자가 직접 고른 Claude 계정. 없으면 고른 적이 없다: 이미 있는 대화를 옮기지 않는다 (profiles.ts) */
  claudePick?: AccountPick
  /** 같은 것, GPT와 Gemini */
  accountPicks?: Partial<Record<'codex' | 'gemini', AccountPick>>
}

/** 저장된 고정 값 검사. 모양이 틀리면 없는 것으로 본다 */
export function parseVoicePin(v: unknown): StateFile['voicePin'] {
  const p = v as { record?: unknown; title?: unknown } | null | undefined
  if (!p || typeof p !== 'object' || typeof p.title !== 'string') return undefined
  if (p.record !== null && (typeof p.record !== 'string' || !p.record)) return undefined
  return { record: p.record, title: p.title.slice(0, 300) }
}

function parseConsent(v: unknown): ModelConsent | undefined {
  const c = v as Partial<ModelConsent> | null | undefined
  return typeof c?.licenseSha256 === 'string' && typeof c.at === 'string' ? { licenseSha256: c.licenseSha256, at: c.at } : undefined
}

const defaults: StateFile = {
  settings: { language: 'system', phoneLanguage: 'system', prependRules: false, defaultCwd: DEFAULT_CWD, agentBrowser: true, agentComputer: false, browserEngine: 'builtin', dictationEngine: 'whisper', voiceChat: false, voiceFrontModel: DEFAULT_VOICE_FRONT_MODEL, voiceExecModel: DEFAULT_VOICE_EXEC_MODEL, voiceProgress: true, voicePhoneBarge: true, voiceHotkey: DEFAULT_VOICE_HOTKEY, shortcuts: {}, summonOn: true, autoSendQueue: true, macNotify: true, macNotifyKinds: DEFAULT_MAC_NOTIFY_KINDS, autoUpdateCheck: true, zoomFactor: 1, remoteEnabled: false, remote: DEFAULT_REMOTE_CONFIG, autoCloseWorkers: true, autoCloseGraceSec: 120, sessionRetentionDays: 30, graphSplit: 0.42, chatScale: 1, toolDisplay: 'group', autoDeliveryDisplay: 'hidden', settingsApproval: DEFAULT_SETTINGS_APPROVAL, restore: DEFAULT_RESTORE, workerDone: DEFAULT_WORKER_DONE, defaultPrompt: DEFAULT_DEFAULT_PROMPT, modelDefaults: {}, acpAgents: acpMap(() => false) },
  active: { claude: 'default', codex: 'default', gemini: 'default', ...acpMap(() => 'default') }
}

export function loadState(): StateFile {
  try {
    const raw = readSealed(STATE_FILE) as any
    if (raw) {
      // 앱 밖에서 고친 파일이면 승인 알림 설정, 다른 회사 AI 켜기, 새 대화 기본 모델만 기본값으로 읽는다. 나머지 설정과 원격 접속은 그대로 둔다
      if (isUntrusted(STATE_FILE) && raw.settings) raw.settings = { ...raw.settings, settingsApproval: undefined, acpAgents: undefined, modelDefaults: undefined }
      const settings = { ...defaults.settings, ...(raw.settings || {}) }
      if (!isLanguageSetting(raw.settings?.language)) settings.language = 'system'
      if (!isLanguageSetting(raw.settings?.phoneLanguage)) settings.phoneLanguage = 'system'
      // 저장된 값은 그대로 둔다. 0.1.3까지는 ego lite가 있으면 저절로 'ego'를 저장해서, 직접 고른 것과 가릴 수 없다
      if (settings.browserEngine !== 'ego') settings.browserEngine = 'builtin'
      // 중첩 정책은 범위 검사를 거쳐 읽는다 (깨진·손댄 값은 안전한 쪽으로)
      settings.settingsApproval = normalizeSettingsApproval(raw.settings?.settingsApproval)
      // 시간 허용과 인증창 정책은 없어졌다: 예전에 저장한 값은 버린다
      delete (settings as { toolApproval?: unknown }).toolApproval
      delete (settings as { authDialog?: unknown }).authDialog
      settings.restore = normalizeRestore(raw.settings?.restore)
      settings.workerDone = normalizeWorkerDone(raw.settings?.workerDone)
      settings.remote = normalizeRemoteConfig(raw.settings?.remote)
      settings.defaultPrompt = loadDefaultPrompt(raw.settings?.defaultPrompt)
      settings.modelDefaults = loadModelDefaults(raw.settings?.modelDefaults)
      settings.acpAgents = normalizeAcpAgents(raw.settings?.acpAgents)
      for (const k of ['voiceChat', 'voiceProgress', 'voicePhoneBarge'] as const) if (typeof settings[k] !== 'boolean') settings[k] = defaults.settings[k]
      if (!isVoiceModelName(settings.voiceFrontModel)) settings.voiceFrontModel = DEFAULT_VOICE_FRONT_MODEL
      if (!isVoiceModelName(settings.voiceExecModel)) settings.voiceExecModel = DEFAULT_VOICE_EXEC_MODEL
      if (!isHotkeyAccelerator(settings.voiceHotkey)) settings.voiceHotkey = DEFAULT_VOICE_HOTKEY
      settings.shortcuts = normalizeShortcuts(raw.settings?.shortcuts, settings.voiceHotkey)
      if (typeof settings.summonOn !== 'boolean') settings.summonOn = true
      const voicePin = parseVoicePin(raw.voicePin)
      const voiceConsent = parseConsent(raw.voiceConsent)
      const firstRun = parseFirstRun(raw.firstRun)
      if (typeof settings.macNotify !== 'boolean') settings.macNotify = true
      settings.macNotifyKinds = normalizeMacNotifyKinds(raw.settings?.macNotifyKinds)
      if (typeof settings.autoUpdateCheck !== 'boolean') settings.autoUpdateCheck = true
      if (settings.autoDeliveryDisplay !== 'collapsed') settings.autoDeliveryDisplay = 'hidden'
      const claudePick = parsePick(raw.claudePick)
      // 앱 밖에서 고친 파일이면 사용자가 고른 것인지 알 수 없다: 다시 고를 때까지 대화를 옮기지 않는다
      const picks = Object.fromEntries((['codex', 'gemini'] as const).flatMap((a) => { const p = parsePick(raw.accountPicks?.[a]); return p ? [[a, p]] : [] })) as StateFile['accountPicks'] & object
      if (isUntrusted(STATE_FILE)) for (const p of [claudePick, ...Object.values(picks)]) if (p) p.profile = ''
      return {
        settings,
        active: { ...defaults.active, ...(raw.active || {}) },
        ...(voicePin ? { voicePin } : {}),
        ...(voiceConsent ? { voiceConsent } : {}),
        ...(firstRun ? { firstRun } : {}),
        ...(typeof raw.guideSeen === 'number' ? { guideSeen: raw.guideSeen } : {}),
        ...(claudePick ? { claudePick } : {}),
        ...(Object.keys(picks).length ? { accountPicks: picks } : {})
      }
    }
  } catch {
    /* 깨진 파일이면 기본값 사용 */
  }
  return structuredClone(defaults)
}

export function saveState(s: StateFile): void {
  if (!canWrite()) return
  ensureDir(DATA_DIR)
  writeSealed(STATE_FILE, s)
}

/** 원격 접속 포트. 환경 변수로 고정하면 그 값이 우선한다 (remote/service.ts의 REMOTE_PORT와 같다) */
export const remotePort = (): number => Number(process.env.MAERO_REMOTE_PORT) || loadState().settings.remote.port
