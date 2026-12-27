import { AudioLines, Bell, CircleUserRound, ScrollText, ShieldCheck, SlidersHorizontal, Smartphone, Wrench } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { SettingId, SettingsSection } from '@shared/settings-map'
import type { PlainKey } from './i18n'

/** 분류의 이름과 아이콘. 문구는 열쇠로만 두고 그릴 때 옮긴다 */
export const SECTION_LABEL: Record<SettingsSection, { name: PlainKey; icon: LucideIcon }> = {
  approval: { name: 'setTabApproval', icon: ShieldCheck },
  general: { name: 'setTabGeneral', icon: SlidersHorizontal },
  rules: { name: 'setTabRules', icon: ScrollText },
  notify: { name: 'setTabNotify', icon: Bell },
  phone: { name: 'setTabPhone', icon: Smartphone },
  ai: { name: 'setTabAi', icon: CircleUserRound },
  voice: { name: 'setTabVoice', icon: AudioLines },
  advanced: { name: 'setTabAdvanced', icon: Wrench }
}

/** 항목의 이름 (Cmd+K). 찾는 말은 shared/i18n/setting-words.ts에 있다 */
export const SETTING_NAME: Record<SettingId, PlainKey> = {
  approvalMode: 'approvalMode',
  askRule: 'askRule',
  update: 'update',
  language: 'language',
  zoom: 'setZoom',
  chatText: 'setChatText',
  toolDisplay: 'setToolDisplay',
  defaultFolder: 'setDefaultFolder',
  restore: 'restoreAtStartup',
  guide: 'frGuideShow',
  absoluteRules: 'absoluteRules',
  prependRules: 'rulesInEveryMessage',
  defaultPrompt: 'defaultPrompt',
  macNotify: 'macNotifications',
  phoneInterval: 'setPhoneInterval',
  phonePush: 'phoneNotifications',
  remote: 'remoteAccess',
  setup: 'frSetup',
  accounts: 'accounts',
  otherAi: 'acpSection',
  dictationEngine: 'setDictationEngine',
  dictationWords: 'setDictationWords',
  voiceChat: 'voiceChat',
  voiceProgress: 'setProgress',
  voicePhoneBarge: 'setBarge',
  voiceHotkey: 'setHotkey',
  voiceModels: 'setVoiceModels',
  agentControl: 'setAgentControl',
  autoSend: 'setAutoSend',
  autoDelivery: 'automaticDeliveryOfWorkerResults',
  autoClose: 'setAutoClose',
  macPermissions: 'setMacPermissions'
}
