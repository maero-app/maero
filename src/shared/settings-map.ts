import type { AppSettings } from './types'

/** 설정 화면의 분류 (이 순서로 보인다) */
export const SETTINGS_SECTIONS = ['approval', 'general', 'rules', 'notify', 'phone', 'ai', 'voice', 'shortcuts', 'advanced'] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

/** 설정 항목이 있는 분류. 화면의 `data-setting` 값과 ⌘K의 "설정" 묶음이 이 표를 쓴다 */
export const SETTING_SECTION = {
  approvalMode: 'approval',
  askRule: 'approval',
  update: 'general',
  language: 'general',
  zoom: 'general',
  chatText: 'general',
  toolDisplay: 'general',
  defaultFolder: 'general',
  restore: 'general',
  guide: 'general',
  absoluteRules: 'rules',
  prependRules: 'rules',
  defaultPrompt: 'rules',
  macNotify: 'notify',
  phoneInterval: 'notify',
  phonePush: 'notify',
  remote: 'phone',
  setup: 'ai',
  macs: 'phone',
  accounts: 'ai',
  newChatModels: 'ai',
  otherAi: 'ai',
  dictationEngine: 'voice',
  dictationWords: 'voice',
  voiceChat: 'voice',
  voiceProgress: 'voice',
  voicePhoneBarge: 'voice',
  handsFree: 'voice',
  voiceHotkey: 'voice',
  voiceModels: 'voice',
  globalShortcuts: 'shortcuts',
  appShortcuts: 'shortcuts',
  browserShortcuts: 'shortcuts',
  fixedShortcuts: 'shortcuts',
  agentControl: 'advanced',
  secretSites: 'advanced',
  autoSend: 'advanced',
  autoDelivery: 'advanced',
  autoClose: 'advanced',
  macPermissions: 'advanced',
  appPushKey: 'advanced'
} as const satisfies Record<string, SettingsSection>
export type SettingId = keyof typeof SETTING_SECTION
export const SETTING_IDS = Object.keys(SETTING_SECTION) as SettingId[]
export const isSettingId = (v: unknown): v is SettingId => typeof v === 'string' && Object.hasOwn(SETTING_SECTION, v)

/** 저장되는 설정 값마다 바꾸는 자리. 새 값을 더하면 여기에 자리를 정해야 타입 검사가 통과한다. `—`로 시작하면 설정 화면에 두지 않는 이유다 */
export const SETTING_OF_KEY: Record<keyof AppSettings, SettingId | `— ${string}`> = {
  language: 'language',
  phoneLanguage: '— 폰마다 폰 설정에서 고른다',
  prependRules: 'prependRules',
  defaultCwd: 'defaultFolder',
  agentBrowser: 'agentControl',
  browserEngine: 'agentControl',
  agentComputer: 'agentControl',
  dictationEngine: 'dictationEngine',
  voiceChat: 'voiceChat',
  voiceFrontModel: 'voiceModels',
  voiceExecModel: 'voiceModels',
  voiceProgress: 'voiceProgress',
  voicePhoneBarge: 'voicePhoneBarge',
  voiceHotkey: 'voiceHotkey',
  shortcuts: 'appShortcuts',
  summonOn: 'globalShortcuts',
  autoSendQueue: 'autoSend',
  macNotify: 'macNotify',
  macNotifyKinds: 'macNotify',
  autoUpdateCheck: 'update',
  zoomFactor: 'zoom',
  remoteEnabled: 'remote',
  remote: 'remote',
  autoCloseWorkers: 'autoClose',
  autoCloseGraceSec: 'autoClose',
  sessionRetentionDays: '— 지금은 읽는 곳이 없어 바꿔도 달라지는 것이 없다',
  graphSplit: '— 그래프 경계를 끌어서 바꾼다',
  chatScale: 'chatText',
  toolDisplay: 'toolDisplay',
  autoDeliveryDisplay: 'autoDelivery',
  settingsApproval: 'phoneInterval',
  restore: 'restore',
  workerDone: 'autoDelivery',
  defaultPrompt: 'defaultPrompt',
  modelDefaults: 'newChatModels',
  acpAgents: 'otherAi'
}

/** 설정 화면이 생기기 전의 자리 → 지금 항목. 시험이 빠진 것이 없는지 본다 */
export const OLD_PLACES = {
  // 오른쪽 위 아이콘
  'header:rules': 'absoluteRules',
  'header:remote': 'remote',
  'header:profiles': 'accounts',
  'header:language': 'language',
  // 옛 "승인 정책" 창의 구역
  'policy:mode': 'approvalMode',
  'policy:ask': 'askRule',
  'policy:mac-notify': 'macNotify',
  'policy:push-interval': 'phoneInterval',
  'policy:restore': 'restore',
  'policy:worker-delivery': 'autoDelivery',
  'policy:push-on-error': 'phonePush',
  'policy:other-ai': 'otherAi',
  // 옛 "원격 접속" 창에서 옮긴 구역
  'remote:push-test': 'phonePush',
  // ⌘K 설정 명령
  'cmd:rules': 'absoluteRules',
  'cmd:default-prompt': 'defaultPrompt',
  'cmd:remote': 'remote',
  'cmd:acp-agents': 'otherAi',
  'cmd:approval-policy': 'approvalMode',
  'cmd:autoclose': 'autoClose',
  'cmd:autoclose-grace': 'autoClose',
  'cmd:zoom': 'zoom',
  'cmd:chat-scale': 'chatText',
  'cmd:tools': 'toolDisplay',
  'cmd:delivery': 'autoDelivery',
  'cmd:gemini-login': 'accounts',
  'cmd:lang': 'language',
  'cmd:profiles': 'accounts',
  'cmd:cwd': 'defaultFolder',
  'cmd:prepend': 'prependRules',
  'cmd:computer': 'agentControl',
  'cmd:engine': 'agentControl',
  'cmd:dictation-engine': 'dictationEngine',
  'cmd:dictation-words': 'dictationWords'
} as const satisfies Record<string, SettingId>
