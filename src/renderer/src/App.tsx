import { ACP_AGENTS, acpAgent, enabledAcp, isAcpAgent } from '@shared/acp-agents'
import { AcpNotice } from './components/AcpAgents'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Columns2, AudioLines, FoldHorizontal, UnfoldHorizontal, ChevronDown, FolderOpen, Globe, Mic, MicOff, FileText, Network, Plus, Search, SquareTerminal, MonitorCog, History, CircleCheck, LogIn, PanelLeft, RotateCw, Settings, X } from 'lucide-react'
import { Toaster } from 'sonner'
import { toast } from './lib/toast'
import { localizeTitles } from '@shared/i18n/view'
import type { AgentKind, AppSettings, ChatAgent, ChatInfo, ConvHotkeyStatus, ProfilesState, RulesInfo, SessionSummary, SpawnResult } from '@shared/types'
import TerminalPane from './components/TerminalPane'
import ChatPane from './components/ChatPane'
import OrchestratorPane from './components/OrchestratorPane'
import BrowserPanel from './components/BrowserPanel'
import ChatListPanel from './components/ChatListPanel'
import { refreshProjects, useProjects } from './lib/useProjects'
import { GENERAL_NAME, profileLabel, projectOf } from '@shared/projects'
import DefaultPromptNote from './components/DefaultPromptNote'
import { resolveDefaultPrompt } from '@shared/default-prompt'
import SettingsDialog from './components/settings/SettingsDialog'
import PermissionPrompts from './components/PermissionPrompts'
import PinPrompt from './components/PinPrompt'
import ShowCard from './components/ShowCard'
import { RecentSessions, SessionHistoryDialog } from './components/SessionHistory'
import StatusBar from './components/StatusBar'
import MacChatPane from './components/MacChatPane'
import MacFilesPane from './components/MacFilesPane'
import MacTermPane from './components/MacTermPane'
import ConversationBar from './components/ConversationBar'
import VoiceSetupDialog from './components/VoiceSetupDialog'
import { getConv, handleConvEvent, setConvState, useConversation } from './lib/conversation'
import { getVoiceChat, useVoiceChat, voiceBlocked, watchVoiceChat } from './lib/voiceChat'
import { closingWork, type ClosingWork } from './lib/paneCollapse'
import { firstLayout, parseLayout, reviveLayout, savedPanes, saveLayout, STRIP, type SavedPane } from './lib/paneLayout'
import { COMPACT_W } from './lib/pane'
import type { DragItem } from './lib/paneDrag'
import type { ConvRow } from './lib/projectRows'
import { usePanes } from './lib/usePanes'
import { findMacChat, findMacTool, macData, useMacs } from './lib/useMacs'
import { answeredUnseen, markRead, markUnread, threadOf } from './lib/unread'
import { dropDrafts } from './lib/drafts'
import { pickWorkerTab } from './lib/workerTab'
import PaneShell, { ChatStrip, MacStrip, MacToolStrip, TerminalStrip } from './components/PaneShell'
import Workspace from './components/Workspace'
import CloseConfirm from './components/CloseConfirm'
import RestartDialog from './components/RestartDialog'
import { macKey, parseMacKey, threadOf as macThread } from '@shared/mac-remote'
import { shownStatus } from '@shared/background'
import { approvalsOf } from './lib/pendingPerms'
import CommandPalette, { type PaletteItem } from './components/CommandPalette'
import { Button, IconButton } from './ui/button'
import { cn } from './lib/cn'
import { ipcMessage } from './lib/ipcMessage'
import { Dialog } from './ui/dialog'
import { Field, Input, Select, Switch } from './ui/form'
import { Kbd, ShortcutKeys } from './ui/kbd'
import { hotkeyLabel } from '@shared/voice'
import { getShortcuts, setShortcuts as setAppShortcuts, useShortcutKeys } from './lib/shortcuts'
import { ViewPrefsProvider } from './lib/viewPrefs'
import { applyChatScale } from './lib/useChatScale'
import { formatScale, stepScale } from './lib/chatScale'
import { isProvider, type Provider } from '@shared/provider-switch'
import { SETTING_IDS, SETTING_SECTION, type SettingId, type SettingsSection } from '@shared/settings-map'
import { SETTING_WORDS } from '@shared/i18n/setting-words'
import { SECTION_LABEL, SETTING_NAME } from './lib/settingLabels'
import { draftSections } from './lib/settingsDrafts'
import UpdateChip from './components/UpdateChip'
import FirstRun from './components/firstRun/FirstRun'
import { GuideDialog } from './components/firstRun/Guide'
import type { FirstRunStep } from '@shared/first-run'
import { onOpenSettings, openSettings } from './lib/settingsNav'
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from './ui/menu'
import { TipProvider } from './ui/tooltip'
import { AGENT_LOGO, AGENT_NAME, AGENT_TEXT, terminalTitle } from './ui/status'
import { beginSession, endSession, getState as dictationState, handleVoiceEvent, markStopping, useDictation } from './lib/dictation'
import type { VoiceErrorCode } from '@shared/types'
import { DICTATION_ENGINES } from '@shared/dictation'
import { engineName } from './lib/dictationEngines'
import { tr, tw, appName, setLanguage, useLang } from './lib/i18n'

type Modal = null | 'new' | 'history' | 'settings' | 'voice' | 'guide'
/** 열려 있는 터미널. 칸에 없어도 화면 내용을 지키려고 내리지 않는다. exit: 끝났으면 종료 코드 */
type Term = { session: SpawnResult; exit: number | null }
const LAYOUT_KEY = 'paneLayout'
type NewKind = 'chat' | 'terminal' | 'orchestrator'

/** 받아쓰기 오류 안내. 권한 문제는 시스템 설정을 여는 버튼을 붙인다 */
function dictationError(code: VoiceErrorCode, message: string) {
  if (code === 'mic-denied' || code === 'speech-denied') {
    const mic = code === 'mic-denied'
    toast.error(mic ? tr('cantDictateBecauseMicrophoneAccess') : tr('cantDictateBecauseSpeechRecognition'), {
      description: tr('inSystemSettingsPrivacySecurity', { v: mic ? tr('microphone') : tr('speechRecognition') }),
      duration: 12000,
      action: { label: tr('openSettings'), onClick: () => window.api.openPrivacySettings(mic ? 'microphone' : 'speech') }
    })
    return
  }
  toast.error(tr('couldntDictate'), { description: tw(message) })
}

/** 맥에서 음성 대화가 켜져 있나 (폰이 쓰는 중이면 맥 마이크는 비어 있다) */
const convHere = () => getConv().state.phase !== 'off' && getConv().state.source !== 'phone'

async function toggleDictation() {
  // 마이크는 하나: 음성 대화가 켜져 있으면 받아쓰기를 시작하지 않고 대화를 끈다
  if (convHere()) return window.api.conversation.stop()
  const st = dictationState()
  if (st.phase === 'starting' || st.phase === 'listening') {
    markStopping()
    window.api.voice.stop()
    return
  }
  if (st.phase === 'stopping') return
  if (!beginSession()) {
    toast(tr('noMessageBoxToDictate'), { description: tr('openAClaudeOrCodex') })
    return
  }
  const r = await window.api.voice.start()
  if (!r.ok) {
    endSession()
    dictationError(r.code, r.message)
  }
}

/** 음성 대화를 켜고 끈다. target: 일을 넘길 세션(보고 있는 채팅) */
async function toggleConversation(target: string | null) {
  if (getConv().state.phase !== 'off') return window.api.conversation.stop()
  if (dictationState().phase !== 'idle') {
    markStopping()
    window.api.voice.stop({ discard: true })
  }
  const r = await window.api.conversation.start(target)
  if (!r.ok) toast.error(tr('couldntTurnOnVoiceChat'), { description: tw(r.message), duration: 10000 })
}

export default function App() {
  const lang = useLang()
  const [settings, putSettings] = useState<AppSettings | null>(null)
  // 언어를 먼저 맞추고 그린다. 바뀌면 useLang이 전체를 다시 그린다
  const setSettings = (s: AppSettings) => {
    setLanguage(s.language)
    setAppShortcuts(s)
    putSettings(s)
  }
  // 마운트 때 건 이벤트 핸들러가 최신 엔진 설정을 보도록 ref에도 둔다
  const engineRef = useRef<AppSettings['browserEngine']>('builtin')
  engineRef.current = settings?.browserEngine ?? 'builtin'
  const [profiles, setProfiles] = useState<ProfilesState | null>(null)
  const [rules, setRules] = useState<RulesInfo | null>(null)
  // 칸에 보이는 것. 여기 없는 대화도 메인에서 계속 돌고 왼쪽 목록에 있다
  const panes = usePanes()
  const { layout, folded, focusKey, show: showPane, fold: foldPane } = panes
  const [terms, setTerms] = useState<Term[]>([])
  const [rawChats, setChats] = useState<Record<string, ChatInfo>>({})
  const chats = useMemo(() => (lang === 'ko' ? rawChats : Object.fromEntries(Object.entries(rawChats).map(([k, c]) => [k, localizeTitles(lang, c)]))), [rawChats, lang])
  /** 펼쳐져 화면에 보이는 칸들 */
  const seen = [...panes.rects.keys()].filter((k) => !folded.includes(k))
  const seenRef = useRef(seen)
  seenRef.current = seen
  // 보이는 대화의 "새 답" 표시를 지운다
  useEffect(() => markRead(seen.flatMap((k) => (rawChats[k] ? [threadOf(rawChats[k])] : []))), [seen.join(' '), rawChats])
  // 배치를 남긴다: 앱을 다시 켜거나 새로고침하면 돌아온다. 되살리기 전에는 쓰지 않는다
  const [restored, setRestored] = useState(false)
  useEffect(() => {
    if (!restored) return
    const ref = (key: string): SavedPane | null => {
      const at = folded.includes(key) ? { folded: true as const } : {}
      const info = rawChats[key]
      if (parseMacKey(key)) return { kind: 'mac', id: key, ...at }
      if (info) return info.thread ? { kind: info.role === 'orchestrator' ? 'orchestrator' : 'chat', id: info.thread, ...at } : null
      return terms.some((t) => t.session.id === key) ? { kind: 'terminal', id: key, ...at } : null
    }
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(saveLayout(layout, ref, focusKey)))
  }, [restored, layout, folded, focusKey, rawChats, terms])
  // 상대 맥들. 이 맥의 대화(chats)에 넣지 않는다: 기록, 음성 대화, 작업자, 완료 정리는 chats만 본다
  const macs = useMacs()
  const macIds = macs.views.map((v) => v.id).join(' ')
  const hadMacs = useRef<string[]>([])
  useEffect(() => {
    const ids = macIds ? macIds.split(' ') : []
    const gone = hadMacs.current.filter((id) => !ids.includes(id))
    hadMacs.current = ids
    const keys = [...panes.rects.keys()].filter((k) => gone.includes(parseMacKey(k)?.id ?? ''))
    if (!keys.length) return
    panes.remove(keys)
    dropDrafts(keys)
  }, [macIds])
  /** 도는 일이 있어 끝낼지 묻고 있는 대화나 터미널 */
  const [restarting, setRestarting] = useState(false)
  const [ending, setEnding] = useState<{ work: ClosingWork; action: string; run(): void } | null>(null)
  /** 끝낼지 묻는 상대 맥의 터미널 */
  const [macEnd, setMacEnd] = useState<{ mac: string; run(): void } | null>(null)
  const [modal, setModal] = useState<Modal>(null)
  // 처음 켠 사람에게만 띄우는 화면. 떠 있는 동안에는 앱 화면과 단축키를 열지 않는다
  const [firstRun, setFirstRun] = useState<FirstRunStep | null>(null)
  const inFirstRun = useRef(false)
  inFirstRun.current = firstRun !== null
  // 설정 화면: 보고 있는 분류(다시 열면 마지막 분류), 바로 갈 항목, 닫은 뒤 돌아갈 창
  const [section, setSection] = useState<SettingsSection>('approval')
  const [target, setTarget] = useState<{ id: SettingId; n: number; agent?: Provider } | null>(null)
  const settingsBack = useRef<(() => void) | null>(null)
  const [showBrowser, setShowBrowser] = useState(() => localStorage.getItem('showBrowser') === '1')
  useEffect(() => localStorage.setItem('showBrowser', showBrowser ? '1' : '0'), [showBrowser])
  // 왼쪽 프로젝트 목록 (닫지 않았으면 보인다)
  const [showProjects, setShowProjects] = useState(() => localStorage.getItem('showProjects') !== '0')
  useEffect(() => localStorage.setItem('showProjects', showProjects ? '1' : '0'), [showProjects])
  /** Cmd+K에서 고른 프로젝트: 왼쪽 목록에서 펼친다 */
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null)
  const { projects } = useProjects()
  const [palette, setPalette] = useState(false)
  // 열린 채팅의 이름은 왼쪽 목록과 같게 (열린 대화 정보의 title은 "Claude"처럼 AI 이름이라 여럿이면 구별되지 않는다)
  const [logTitles, setLogTitles] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!palette) return
    void window.api.chatLogs.list().then((l) => setLogTitles(Object.fromEntries(l.flatMap((c) => (c.openChatId && (c.count || c.named) ? [[c.openChatId, c.title]] : [])))), () => {})
  }, [palette])
  const [rawHistory, setHistory] = useState<SessionSummary[]>([])
  const history = useMemo(() => localizeTitles(lang, rawHistory), [rawHistory, lang])
  const refreshHistory = () => window.api.history.list().then(setHistory, () => {})
  // 새 기록이 쌓이거나 오케스트레이션을 열고 닫으면(폰에서 한 것도) 이력 화면·명령 팔레트가 바로 따라온다
  useEffect(() => window.api.history.onChanged(() => void refreshHistory()), [])
  // 시작 화면으로 돌아오면(칸을 모두 닫으면) 목록을 다시 읽는다
  useEffect(() => {
    if (!layout) void refreshHistory()
  }, [!layout])
  const openHistoryRef = useRef<() => Promise<void>>(async () => {})
  const revealRef = useRef<(id: string) => void>(() => {})
  const dictation = useDictation()
  const conv = useConversation()
  const voice = useVoiceChat()
  // 음성 대화 전역 단축키(기본 Option+Space) 등록 상태. 등록 실패면 창이 앞에 있을 때 창 단축키로 대신한다
  const hotkeyRef = useRef<ConvHotkeyStatus | null>(null)
  // 마운트 때 건 단축키 핸들러가 최신 값을 보도록 ref에 둔다
  const talkRef = useRef<(byKey?: boolean) => void>(() => {})
  // 새 창 대화상자
  const [nKind, setNKind] = useState<NewKind>('chat')
  const [nAgent, setNAgent] = useState<AgentKind>('claude')
  const [nCwd, setNCwd] = useState('')
  const [nRules, setNRules] = useState(true)
  // 새 세션 화면의 "이번만 빼기": 기본 프롬프트를 이 세션에는 넣지 않는다
  const [nSkipDefault, setNSkipDefault] = useState(false)

  useEffect(() => {
    ;(async () => {
      const [s, step] = await Promise.all([window.api.settings.get(), window.api.firstRun.get().catch(() => null)])
      setFirstRun(step)
      setSettings(s)
      setNCwd(s.defaultCwd)
      setProfiles(await window.api.profiles.list())
      void refreshHistory()
      setRules(await window.api.rules.get(s.defaultCwd))
      await restorePanes(s).catch((e) => console.error('[panes]', e))
      setRestored(true)
    })()
    const offExit = window.api.pty.onExit((id, exit) => setTerms((t) => t.map((x) => (x.session.id === id ? { ...x, exit } : x))))
    // 연결한 다른 맥이 이 맥에 연 터미널: 목록에만 넣는다 (보던 칸을 바꾸지 않는다)
    const offOpened = window.api.pty.onOpened((session) => setTerms((t) => (t.some((x) => x.session.id === session.id) ? t : [...t, { session, exit: null }])))
    const last = new Map<string, ChatInfo>()
    const offInfo = window.api.chat.onInfo((info) => {
      if (answeredUnseen(last.get(info.id), info, seenRef.current.includes(info.id))) markUnread(threadOf(info))
      last.set(info.id, info)
      setChats((c) => ({ ...c, [info.id]: info }))
    })
    // 세션이 닫히면(폰에서 닫은 것도) 탭·창에서 빼고, 자동으로 닫힌 작업자만 모아서 한 번 알린다
    let closedCount = 0
    let closedTimer: ReturnType<typeof setTimeout> | undefined
    const offClosed = window.api.chat.onWorkerClosed((n) => {
      setChats((c) => Object.fromEntries(Object.entries(c).filter(([id]) => !n.ids.includes(id))))
      for (const id of n.ids) last.delete(id)
      dropDrafts(n.ids)
      panes.remove(n.ids)
      if (n.by !== 'auto') return
      closedCount += n.ids.length
      clearTimeout(closedTimer)
      closedTimer = setTimeout(() => {
        toast(tr('closedFinished', { closedCount }), { description: tr('theirRecordsAreInHistory'), action: { label: tr('openInHistory'), onClick: () => void openHistoryRef.current() } })
        closedCount = 0
      }, 1500)
    })
    // 내장 엔진일 때만: 에이전트가 브라우저를 조작하기 시작하면 패널을 자동으로 연다 (ego lite는 자기 창에서 보인다)
    const offAgent = window.api.browser.onAgent((a) => a.status === 'running' && engineRef.current === 'builtin' && setShowBrowser(true))
    const offConv = window.api.conversation.onEvent(handleConvEvent)
    const offSetup = watchVoiceChat()
    const offReveal = window.api.chat.onReveal((id) => revealRef.current(id))
    // 전역 단축키: 마에로 창이 뒤에 있어도 main이 알려 준다
    const offHotkey = window.api.conversation.onHotkey(() => talkRef.current(true))
    const onHotkeyStatus = (st: ConvHotkeyStatus) => {
      hotkeyRef.current = st
      // 빈 키는 음성 대화를 켜지 않아 잡지 않은 것이다
      if (st.accelerator && !st.registered)
        toast.warning(tr('couldntRegisterTheVoiceChat', { hotkeyLabel: hotkeyLabel(st.accelerator) }), {
          id: 'conv-hotkey',
          description: tr('thisKeyAndCmdOption', { v: tw(st.message ?? ''), key: hotkeyLabel(getShortcuts().voiceWindow) }),
          duration: 10000
        })
    }
    const offHotkeyStatus = window.api.conversation.onHotkeyStatus(onHotkeyStatus)
    void window.api.conversation.hotkeyStatus().then((st) => st.accelerator && onHotkeyStatus(st), () => {})
    void window.api.conversation.state().then(setConvState, () => {})
    const offVoice = window.api.voice.onEvent((ev) => {
      handleVoiceEvent(ev)
      if (ev.type === 'error') dictationError(ev.code, ev.message)
      // 받아쓰기 모델을 처음 받을 때 진행 토스트 (끝나면 닫는다)
      if (ev.type === 'status' && ev.download !== undefined)
        toast.loading(tr('downloadingTheDictationModel'), { id: 'dictation-model', description: tr('onlyNeededOnce', { message: tw(ev.message) }), duration: Infinity })
      if (ev.type === 'ready' || ev.type === 'stopped') toast.dismiss('dictation-model')
    })
    return () => {
      offInfo()
      offExit()
      offOpened()
      offClosed()
      clearTimeout(closedTimer)
      offAgent()
      offVoice()
      offConv()
      offReveal()
      offSetup()
      offHotkey()
      offHotkeyStatus()
    }
  }, [])

  useEffect(() => {
    if (!settings) return
    const load = () => void window.api.rules.get(settings.defaultCwd).then(setRules)
    load()
    // 폰에서 규칙 화면의 무엇이든 바꾸면 상태 줄과 설정 화면도 바로 맞춘다
    return window.api.rules.onChanged(() => {
      load()
      void window.api.settings.get().then(setSettings)
    })
  }, [settings?.defaultCwd])

  function fail(e: unknown) {
    toast.error(tr('couldntOpenTheWindow'), { description: ipcMessage(e) })
  }

  async function updateSettings(patch: Partial<AppSettings>) {
    setSettings(await window.api.settings.set(patch))
  }

  // 화면이 맡는 앱 안 단축키 (키는 shared/shortcuts.ts, 설정 › 단축키에서 바꾼다)
  const scaleChat = (dir: 1 | -1 | 0) => {
    const cur = settings?.chatScale ?? 1
    applyChatScale(dir ? stepScale(cur, dir) : 1, (chatScale) => {
      putSettings((s) => s && { ...s, chatScale }) // 꾹 눌렀을 때 저장을 기다리지 않고 이어서 바꾼다
      void window.api.settings.set({ chatScale })
    }, dir ? cur : undefined)
  }
  useShortcutKeys(
    {
      palette: () => !inFirstRun.current && setPalette((v) => !v),
      // 음성 대화가 켜져 있으면 끄고, 아니면 받아쓰기
      dictation: () => !inFirstRun.current && (getConv().state.phase !== 'off' && getConv().state.source !== 'phone' ? window.api.conversation.stop() : void toggleDictation()),
      voiceWindow: () => !inFirstRun.current && talkRef.current(true),
      chatUp: () => scaleChat(1),
      chatDown: () => scaleChat(-1),
      chatReset: () => scaleChat(0)
    },
    () => !!hotkeyRef.current?.accelerator && !hotkeyRef.current.registered
  )

  // 설정을 여는 길은 모두 여기로 온다: 톱니, 앱 메뉴(Cmd+,), Cmd+K, 상태 막대, 다른 창의 편집 단추
  onOpenSettings((at, back, agent) => {
    if (firstRun) return
    if (modal !== 'settings') {
      // 새로 만들기 창은 쓰던 값을 둔 채 비켰다가 돌아온다. 그 밖의 창은 쓰던 것을 잃지 않게 먼저 닫아 달라고 한다
      if (!back && modal !== 'new' && document.querySelector('[data-dialog-body]')) return void toast(tr('setCloseFirst'), { id: 'settings-blocked' })
      settingsBack.current = back ?? (modal === 'new' ? () => setModal('new') : null)
    }
    toast.dismiss('settings-blocked')
    toast.dismiss('settings-drafts')
    setPalette(false)
    if (at) setSection(SETTING_SECTION[at])
    setTarget((t) => (at ? { id: at, n: (t?.n ?? 0) + 1, agent } : null))
    setModal('settings')
    // 폰이나 음성, 확대 단축키로 바뀐 값을 다시 읽는다
    void window.api.settings.get().then(setSettings)
    void window.api.profiles.list().then(setProfiles)
  })
  useEffect(() => window.api.settings.onOpen(() => openSettings()), [])
  /** 사용법 다시 보기 (도움말 메뉴, 설정, 끝난 뒤의 알림). 다른 창이 떠 있으면 쓰던 것을 잃지 않게 먼저 닫아 달라고 한다 */
  const guideRef = useRef<() => void>(() => {})
  guideRef.current = () => {
    if (firstRun || modal === 'guide') return
    if (document.querySelector('[data-dialog-body]')) return void toast(tr('setCloseFirst'), { id: 'settings-blocked' })
    setPalette(false)
    setModal('guide')
  }
  useEffect(() => window.api.firstRun.onGuide(() => guideRef.current()), [])
  function endFirstRun() {
    setFirstRun(null)
    void window.api.firstRun.done().then(() => window.api.settings.get()).then(setSettings).finally(() => {
      toast(tr('frSeeAgain'), { duration: 10000, action: { label: tr('frGuideShow'), onClick: () => guideRef.current() } })
    })
  }
  function closeGuide() {
    setModal(null)
    void window.api.firstRun.done()
    const back = settingsBack.current
    settingsBack.current = null
    back?.()
  }
  // 대화 메뉴나 폰에서 계정을 바꿨다
  useEffect(() => window.api.profiles.onChanged(() => void window.api.profiles.list().then(setProfiles).catch(() => {})), [])
  // 설정을 연 채로 Cmd +/-를 누르면 창 크기 이벤트가 온다: 화면 크기 숫자를 맞춘다
  useEffect(() => {
    if (modal !== 'settings') return
    const sync = () => void window.api.settings.get().then(setSettings)
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [modal])

  function closeSettings() {
    setModal(null)
    const back = settingsBack.current
    settingsBack.current = null
    back?.()
    if (draftSections().size) toast(tr('setDraftsKept'), { id: 'settings-drafts', description: tr('setDraftsKeptWhy'), action: { label: tr('setOpen'), onClick: () => openSettings() } })
  }

  /** Cmd+K로 연 것이 창에 가리지 않게 한다. */
  function uncover() {
    if (modal === 'settings') closeSettings()
    else setModal(null)
  }

  async function openTerminal(agent: AgentKind, profile: string, cwd: string, injectRules: boolean, loginFlow = false, resumeId?: string) {
    try {
      const s = await window.api.pty.spawn({ agent, profile, cwd, injectRules, loginFlow, resumeId })
      setTerms((t) => [...t, { session: s, exit: null }])
      showPane(s.id)
    } catch (e) {
      fail(e)
    }
  }

  /** Gemini 로그인: IDE 터미널에서 agy login(agy가 없으면 gemini)을 열어 브라우저에서 인증하게 하고, 자격 파일이 생기면 상태를 갱신한다 */
  async function geminiLogin() {
    const fresh = await window.api.profiles.list()
    setProfiles(fresh)
    await openTerminal('gemini', fresh.active.gemini, settings!.defaultCwd, false, true)
    toast(tr('openedATerminalForGemini'), { description: tr(fresh.geminiOne ? 'approveGoogleInBrowser' : 'chooseLoginWithGoogleAnd'), duration: 12000 })
    // 최대 10분, 3초마다 로그인 흔적(파일·키체인 항목 존재)만 다시 본다
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setTimeout(r, 3000))
      const g = await window.api.usage.geminiRecheck().catch(() => null)
      if (g && g.state !== 'login-required') {
        toast.success(tr('signedInToGemini'))
        return
      }
    }
  }

  async function openChat(agent: ChatAgent, profile: string, cwd: string, injectRules: boolean, orchestrator = false, useDefaultPrompt = true) {
    try {
      const info = await window.api.chat.open({ agent, profile, cwd, injectRules, role: orchestrator ? 'orchestrator' : 'chat', useDefaultPrompt })
      setChats((c) => ({ ...c, [info.id]: info }))
      showPane(info.id)
    } catch (e) {
      fail(e)
    }
  }

  /** 새 창 대화상자. 안 준 것은 마지막에 고른 프로젝트·종류·에이전트로 채운다 (projectId null = 일반) */
  async function openNewDialog(kind?: NewKind, agent?: AgentKind, projectId?: string | null) {
    const [fresh, known] = await Promise.all([window.api.profiles.list(), refreshProjects()])
    const a = agent ?? known.last.agent
    const id = projectId === undefined ? known.last.projectId : projectId
    setProfiles(fresh)
    setNKind(kind ?? known.last.kind)
    setNAgent(a)
    setNCwd(known.projects.find((p) => p.id === id && !p.missing)?.path ?? settings?.defaultCwd ?? '')
    setNRules(true)
    setNSkipDefault(false)
    setSettings(await window.api.settings.get()) // 기본 프롬프트 표시를 최신 값으로 (폰에서 바꿨을 수 있다)
    setModal('new')
  }

  function confirmNew() {
    setModal(null)
    const profile = nAgent === 'shell' ? 'default' : profiles!.active[nAgent] // 계정은 AI마다 앱 전체에 하나다
    if (nKind === 'terminal' || nAgent === 'shell') openTerminal(nAgent, profile, nCwd, nRules)
    else openChat(nAgent as ChatAgent, profile, nCwd, nRules, nKind === 'orchestrator', !nSkipDefault)
  }

  /** 저장된 채팅을 연다 (열려 있으면 그 대화). 화면에는 아직 두지 않는다 */
  async function openChatLog(logId: string): Promise<string | null> {
    try {
      const r = await window.api.chatLogs.open(logId)
      if (!r.ok) {
        toast.error(tr('couldntOpenTheChat'), { description: r.reason })
        return null
      }
      setChats((c) => ({ ...c, [r.info.id]: r.info }))
      return r.info.id
    } catch (e) {
      fail(e)
      return null
    }
  }

  /** 저장해 둔 배치를 되살린다. 닫혀 있는 대화는 다시 연다 (프로세스는 첫 메시지 때 뜬다). 저장한 적이 없으면 최근 대화 둘만 보인다 */
  async function restorePanes(s: AppSettings) {
    const [live, open, linked] = await Promise.all([window.api.chat.list(), window.api.pty.list(), window.api.macs.views().catch(() => [])])
    const infos = new Map(live.map((i) => [i.id, i]))
    const saved = parseLayout(localStorage.getItem(LAYOUT_KEY))
    const keys = new Map<string, string>(open.map((t) => [t.id, t.id]))
    for (const i of live) if (!i.parentId && i.thread) keys.set(i.thread, i.id)
    for (const p of savedPanes(saved?.layout ?? null)) {
      if (p.kind === 'mac') {
        if (linked.some((v) => v.id === parseMacKey(p.id)?.id)) keys.set(p.id, p.id)
        continue
      }
      if (keys.has(p.id) || p.kind === 'terminal') continue
      // 지난 오케스트레이션을 되살리지 않기로 한 설정은 지킨다
      if (p.kind === 'orchestrator' && !s.restore.restoreLastOrchestration) continue
      const r = await (p.kind === 'chat' ? window.api.chatLogs.open(p.id).then((x) => (x.ok ? [x.info] : [])) : window.api.history.restore(p.id).then((x) => (x.ok ? [x.main, ...x.workers] : []))).catch(() => [])
      for (const i of r) infos.set(i.id, i)
      if (r[0]) keys.set(p.id, r[0].id)
    }
    setChats((c) => ({ ...Object.fromEntries(infos), ...c }))
    setTerms((t) => [...open.filter((o) => !t.some((x) => x.session.id === o.id)).map((session): Term => ({ session, exit: null })), ...t])
    if (saved) return panes.restore(reviveLayout(saved, (p) => keys.get(p.id)))
    const [logs, past] = await Promise.all([window.api.chatLogs.list(), window.api.history.list()])
    const at = new Map([...logs, ...past].map((r) => [r.id, r.updatedAt]))
    const roots = live.filter((i) => !i.parentId)
    panes.restore({ layout: firstLayout(roots.map((i) => ({ key: i.id, at: at.get(i.thread ?? '') ?? 0 }))), folded: [], focus: null })
  }

  /** 맥 완료 알림을 눌렀다: 그 대화(작업자면 지휘자의 그 작업자 탭)를 보인다 */
  async function revealChat(id: string) {
    const live = await window.api.chat.list()
    const hit = live.find((c) => c.id === id)
    const top = hit?.parentId ? live.find((c) => c.id === hit.parentId) : hit
    if (!top) return
    setModal(null)
    setChats((c) => ({ ...Object.fromEntries(live.map((i) => [i.id, i])), ...c }))
    pickWorkerTab(top.id, id === top.id ? null : id)
    showPane(top.id)
  }
  revealRef.current = (id) => void revealChat(id).catch(fail)

  /** 칸을 닫는다: 화면에서만 치운다. 이미 끝난 터미널은 볼 것이 남지 않으므로 함께 내린다 */
  function closePane(key: string) {
    if (terms.some((t) => t.session.id === key && t.exit !== null)) endTerminal(key)
    else panes.remove([key])
  }

  function endTerminal(id: string) {
    window.api.pty.kill(id)
    panes.remove([id])
    setTerms((t) => t.filter((x) => x.session.id !== id))
  }

  /** 대화나 터미널을 정말 끝낸다: 도는 일이 있으면 한 번 묻는다. run은 끝낸 뒤 이어서 할 일까지 한다 */
  async function requestEnd(key: string, action?: string, run?: () => void) {
    if (findMacTool(macs, key)) return endMacTool(key)
    if (parseMacKey(key)) return endMacChat(key)
    const term = terms.find((t) => t.session.id === key)
    let work: ClosingWork | null = null
    const info = chats[key]
    if (term) {
      // 셸만 확실히 알 수 있다. 에이전트 터미널은 쉬는 중인지 구분할 수 없어 묻지 않는다
      const program = term.session.agent === 'shell' ? await window.api.pty.foreground(key).catch(() => null) : null
      if (program) work = { replying: false, workers: 0, subagents: 0, commands: 0, queued: 0, program }
    } else if (info) {
      const workers = Object.values(chats).filter((c) => c.parentId === info.id)
      const [subagents, commands, ...queues] = await Promise.all([
        window.api.chat.subagents(info.id).catch(() => []),
        window.api.chat.commands(info.id).catch(() => []),
        ...[info, ...workers].map((c) => window.api.chat.queue(c.id).catch(() => []))
      ])
      work = closingWork(info, { workers, subagents, commands }, queues.reduce((n, q) => n + q.length, 0))
    }
    const go = run ?? (() => (term ? endTerminal(key) : window.api.chat.close(key)))
    if (work) setEnding({ work, action: action ?? tr(term ? 'endTerminal' : 'endChat'), run: go })
    else go()
  }

  /** 상대 맥의 터미널을 끝낸다. 안에서 무엇이 도는지 이 맥은 모르므로 늘 한 번 묻는다. 이미 끝났거나 파일이면 칸만 닫는다 */
  async function endMacTool(key: string) {
    const at = findMacTool(macs, key)
    if (!at?.term) return panes.remove([key])
    setMacEnd({
      mac: at.mac.name,
      run: () =>
        void window.api.macs.termEnd(at.mac.id, at.ref).then(
          () => panes.remove([key]),
          (e) => toast.error(tw(ipcMessage(e)))
        )
    })
  }

  /** 상대 맥의 대화를 끝낸다 (상대 맥에서 닫힌다) */
  async function endMacChat(key: string) {
    const at = findMacChat(macs, key)
    const chat = at?.chat
    if (!at || !chat) return panes.remove([key])
    const { chats: far } = macData(macs, at.mac.id)
    const queued = await window.api.macs.queue(at.mac.id, chat.id).catch(() => [])
    const run = () =>
      void window.api.macs.close(at.mac.id, chat.id).then(
        () => (panes.remove([key]), dropDrafts([key])),
        (e) => toast.error(tw(ipcMessage(e)))
      )
    const workers = far.filter((c) => c.parentId === chat.id)
    const under = [...(chat.background ?? []), ...workers.flatMap((w) => w.background ?? [])]
    const work: ClosingWork = { replying: chat.status === 'running', workers: workers.filter((w) => w.status === 'running').length, subagents: under.filter((b) => b.kind === 'subagent').length, commands: under.filter((b) => b.kind === 'command').length, queued: queued.length }
    if (shownStatus(chat, far) === 'running' || shownStatus(chat, far) === 'background' || queued.length) setEnding({ work, action: tr('endChat'), run })
    else run()
  }

  /** 목록의 대화를 지운다 (휴지통으로 옮기고 실행 취소를 보인다). 열려 있으면 먼저 끝낸다 */
  async function deleteRow(r: ConvRow) {
    const run = async () => {
      const undo = async () => {
        const back = await (r.kind === 'chat' ? window.api.chatLogs.undelete(r.id).then((x) => x.ok) : window.api.history.undelete(r.id)).catch(() => false)
        if (back) void refreshHistory()
        else toast.error(tr('couldntUndoDeletion'))
      }
      try {
        if (r.openChatId) window.api.chat.close(r.openChatId)
        const res = await (r.kind === 'chat' ? window.api.chatLogs.remove(r.id) : window.api.history.remove(r.id).then(() => ({ ok: true as const })))
        if (!res.ok) return void toast.error(tr('couldntDelete'), { description: tw(res.reason) })
      } catch (e) {
        return void toast.error(tr('couldntDelete'), { description: tw(ipcMessage(e)) })
      }
      markRead([r.id])
      void refreshHistory()
      toast(tr(r.kind === 'chat' ? 'deletedTheChat' : 'deletedTheOrchestration'), { duration: 10000, action: { label: tr('undoDeletion'), onClick: () => void undo() } })
    }
    if (r.openChatId) await requestEnd(r.openChatId, tr('deleteWord3'), () => void run())
    else await run()
  }

  // 이력 항목을 클릭했을 때만 복원한다. 프로세스는 첫 메시지를 보낼 때 --resume으로 뜬다
  async function restoreSession(id: string, quiet = false): Promise<string | null> {
    try {
      const r = await window.api.history.restore(id)
      if (!r.ok) {
        toast.error(tr('cantContinueThisSession'), { description: r.reason })
        void refreshHistory()
        return null
      }
      setChats((c) => ({ ...c, ...Object.fromEntries([r.main, ...r.workers].map((i) => [i.id, i] as const)) }))
      void refreshHistory()
      if (quiet && r.alreadyOpen) return r.main.id
      setModal(null)
      if (r.alreadyOpen) toast(tr('thisOrchestrationIsAlreadyOpen'))
      else toast.success(tr('openedThePastSession'), { description: r.warnings.length ? r.warnings.map(tw).join('\n') : tr('sendAMessageToContinue') })
      return r.main.id
    } catch (e) {
      toast.error(tr('cantContinueThisSession'), { description: ipcMessage(e) })
      return null
    }
  }
  const showSession = (id: string) => void restoreSession(id).then((key) => key && showPane(key))

  /** 목록의 대화를 연다 (화면에는 아직 두지 않는다). 이미 열려 있으면 그 대화 */
  async function openRow(r: ConvRow): Promise<string | null> {
    if (r.openChatId && chats[r.openChatId]) return r.openChatId
    return r.kind === 'chat' ? openChatLog(r.id) : restoreSession(r.id, true)
  }

  /** 옆에 나누어 연다. 나눌 자리가 없으면 보고 있는 칸을 바꾸고 알린다 */
  function openBeside(key: string) {
    if (!panes.beside(key)) toast(tr('noRoomToSplit'), { id: 'no-room' })
  }

  async function dropItem(item: DragItem, target: string | null, zone: Parameters<typeof panes.drop>[2]) {
    const key = await item.open()
    if (key) panes.drop(key, target, zone)
  }

  openHistoryRef.current = () => openHistory()

  async function openHistory() {
    await refreshHistory()
    setModal('history')
  }

  function terminalFromChat(info: ChatInfo) {
    openTerminal(info.agent, info.profile, info.cwd, info.rulesInjected.length > 0, false, info.sessionId)
  }

  async function pickProjectDir() {
    const d = await window.api.dialog.pickFolder(settings?.defaultCwd)
    if (d) void updateSettings({ defaultCwd: d })
  }

  // 훅은 아래 조기 return보다 앞에 있어야 한다 (React #310)
  const convOn = conv.state.phase !== 'off'
  const focusedChatId = focusKey && chats[focusKey] ? focusKey : null
  useEffect(() => {
    // 켜져 있을 때 바뀌면 main이 넘길 세션은 두고 막대에서 묻게 한다. 켜고 끌 때도 다시 알린다 (폰 대화 중에 한 이동은 main이 받지 않는다)
    window.api.conversation.setView(focusedChatId)
  }, [focusedChatId, convOn])
  // 고정한 대화가 없어져 고정이 풀렸다 (앱을 켤 때 이미 풀렸으면 첫 화면이 뜬 뒤 알린다)
  const ready = !!(settings && profiles && rules)
  const pinLost = conv.state.pinLost
  useEffect(() => {
    if (ready && pinLost) toast.warning(tr('voicePinReleased'), { id: 'voice-pin', description: tr('voicePinReleasedWhy', { title: pinLost.title }), duration: 10000 })
  }, [ready, pinLost?.at])

  if (!settings || !profiles || !rules) return <div className="flex h-full items-center justify-center text-fg-faint">{tr('loading')}</div>

  if (firstRun) return <FirstRun start={firstRun} settings={settings} update={updateSettings} onPickDir={() => void pickProjectDir()} onDone={endFirstRun} />

  const allChats = Object.values(chats)
  const running = allChats.filter((c) => c.status === 'running').length
  const background = allChats.filter((c) => c.status !== 'running' && c.background).length
  const noVoice = voiceBlocked(voice?.support)
  /** 음성 대화 단추: 못 쓰면 이유를 알리고, 아직 안 켰으면 준비 창을 연다. 단축키는 켜 둔 뒤에만 듣는다 */
  const talk = (byKey = false) => {
    if (convOn) return window.api.conversation.stop()
    if (!settings.voiceChat && byKey) return
    if (noVoice) return void toast(tr('voiceUnavailable'), { id: 'voice-blocked', description: noVoice })
    if (!settings.voiceChat) return getVoiceChat() ? setModal('voice') : undefined
    void toggleConversation(focusedChatId)
  }
  talkRef.current = talk
  // 칸에 없는, 열려 있는 대화와 터미널: 목록을 접어 두었어도 Cmd+K로 간다 (대화를 여는 줄은 Cmd+K의 대화 묶음에 있다)
  const placed = [...panes.rects.keys()]
  const hidden = [
    ...allChats.filter((c) => !c.parentId && !placed.includes(c.id)).map((c) => ({ key: c.id, title: logTitles[c.id] ?? c.title, terminal: false })),
    ...terms.filter((t) => !placed.includes(t.session.id)).map((t) => ({ key: t.session.id, title: terminalTitle(t.session), terminal: true }))
  ]
  const convTarget = conv.state.targetChatId ? chats[conv.state.targetChatId] : undefined
  const paletteItems: PaletteItem[] = [
    ...hidden.flatMap((h): PaletteItem[] => [
      ...(h.terminal ? [{ id: `open-${h.key}`, group: tr('openNow'), label: h.title, icon: SquareTerminal, keywords: ['open', 'switch', 'terminal'], run: () => showPane(h.key) }] : []),
      ...(layout ? [{ id: `beside-${h.key}`, group: tr('openNow'), label: `${h.title} › ${tr('openBeside')}`, icon: Columns2, keywords: ['split', 'beside'], run: () => openBeside(h.key) }] : [])
    ]),
    ...macs.views.flatMap((v) =>
      macData(macs, v.id)
        .chats.filter((c) => !c.parentId)
        .map((c): PaletteItem => ({ id: `mac-${v.id}-${c.id}`, group: v.name, label: `${v.name} › ${c.title}`, icon: AGENT_LOGO[c.agent], iconClass: AGENT_TEXT[c.agent], keywords: ['mac', v.name], run: () => showPane(macKey(v.id, macThread(c))) }))
    ),
    { id: 'n-claude', group: tr('newWord'), label: tr('newClaudeChat'), icon: AGENT_LOGO.claude, iconClass: 'text-claude', keywords: ['claude', 'chat'], run: () => openNewDialog('chat', 'claude') },
    { id: 'n-codex', group: tr('newWord'), label: tr('newCodexChat'), icon: AGENT_LOGO.codex, iconClass: 'text-codex', keywords: ['codex', 'gpt', 'chat'], run: () => openNewDialog('chat', 'codex') },
    { id: 'n-gemini', group: tr('newWord'), label: tr('newGeminiChat'), icon: AGENT_LOGO.gemini, iconClass: 'text-gemini', keywords: ['gemini', tr('geminiAi'), tr('googleAi'), 'chat'], run: () => openNewDialog('chat', 'gemini') },
    ...enabledAcp(settings?.acpAgents).map((a) => ({ id: `n-${a}`, group: tr('newWord'), label: tr('newAgentChat', { name: AGENT_NAME[a] }), icon: AGENT_LOGO[a], iconClass: AGENT_TEXT[a], keywords: [a, 'chat'], run: () => openNewDialog('chat', a) })),
    { id: 'n-orch', group: tr('newWord'), label: tr('orchestrator'), icon: Network, keywords: ['orchestrator', 'worker', tr('worker')], run: () => openNewDialog('orchestrator', 'claude') },
    { id: 'n-term', group: tr('newWord'), label: tr('newTerminal'), icon: SquareTerminal, keywords: ['terminal', 'shell'], run: () => openNewDialog('terminal', 'shell') },
    { id: 'history', group: tr('pastOrchestrations'), label: tr('viewAllPastOrchestrations'), icon: History, keywords: ['history', tr('history'), tr('session'), tr('continueWord')], run: () => void openHistory() },
    { id: 'settings', group: tr('settings'), label: tr('setOpen'), icon: Settings, keywords: ['settings', 'preferences', tr('settings')], shortcut: <ShortcutKeys id="settings" />, run: () => openSettings() },
    ...SETTING_IDS.map(
      (id): PaletteItem => {
        const at = SECTION_LABEL[SETTING_SECTION[id]]
        return { id: `set-${id}`, group: tr('settings'), label: `${tr(at.name)} › ${tr(SETTING_NAME[id])}`, icon: at.icon, keywords: SETTING_WORDS[id], run: () => openSettings(id) }
      }
    ),
    ...(focusKey
      ? [
          { id: 'fold-pane', group: tr('command'), label: tr('foldThisPane'), icon: FoldHorizontal, keywords: ['collapse', 'fold', 'pane'], run: () => foldPane(focusKey) },
          { id: 'close-pane', group: tr('command'), label: tr('closeThisPane'), icon: X, keywords: ['close', 'hide', 'pane'], run: () => closePane(focusKey) }
        ]
      : []),
    ...(folded.length ? [{ id: 'unfold-panes', group: tr('command'), label: tr('unfoldAllPanes'), icon: UnfoldHorizontal, keywords: ['expand', 'unfold', 'pane'], run: () => panes.unfoldAll() }] : []),
    { id: 'close-finished', group: tr('command'), label: tr('closeAllFinishedWork'), icon: CircleCheck, keywords: ['close', 'worker', tr('worker'), tr('cleanUp'), tr('close')], run: async () => { const n = await window.api.chat.closeFinished(); toast(n ? tr('closedFinished2', { n }) : tr('noFinishedWorkToClose')) } },
    { id: 'restart-app', group: tr('command'), label: tr('restartMaero'), icon: RotateCw, keywords: ['restart', 'relaunch', 'reopen', tr('updateRestart')], run: () => setRestarting(true) },
    { id: 'zoom-in', group: tr('view'), label: tr('zoomInCmd'), icon: Search, shortcut: <ShortcutKeys id="zoomIn" />, keywords: ['zoom', tr('enlarge'), tr('textSize')], run: async () => updateSettings({ zoomFactor: (await window.api.settings.get()).zoomFactor + 0.1 }) },
    { id: 'zoom-out', group: tr('view'), label: tr('zoomOutCmd'), icon: Search, shortcut: <ShortcutKeys id="zoomOut" />, keywords: ['zoom', tr('shrink'), tr('textSize')], run: async () => updateSettings({ zoomFactor: (await window.api.settings.get()).zoomFactor - 0.1 }) },
    { id: 'zoom-reset', group: tr('view'), label: tr('resetZoomTo100Cmd'), icon: Search, shortcut: <ShortcutKeys id="zoomReset" />, keywords: ['zoom', tr('defaultWord'), tr('textSize')], run: () => updateSettings({ zoomFactor: 1 }) },
    ...(
      [
        { id: 'chat-up', key: 'chatUp', label: tr('largerChatText'), dir: 1 },
        { id: 'chat-down', key: 'chatDown', label: tr('smallerChatText'), dir: -1 },
        { id: 'chat-reset', key: 'chatReset', label: tr('resetChatTextSizeNow', { formatScale: formatScale(settings.chatScale) }), dir: 0 }
      ] as const
    ).map(
      (c): PaletteItem => ({ id: c.id, group: tr('view'), label: c.label, icon: Search, shortcut: <ShortcutKeys id={c.key} />, keywords: ['chat', 'font', 'size', tr('chat'), tr('text'), tr('letters'), tr('size'), tr('font')], run: () => scaleChat(c.dir) })
    ),
    { id: 'gemini-login', group: tr('command'), label: tr('geminiSignIn'), icon: LogIn, iconClass: 'text-gemini', keywords: ['gemini', tr('geminiAi'), 'login', tr('signIn'), 'google'], run: () => void geminiLogin() },
    {
      id: 'dictation',
      group: tr('input'),
      label: dictation.phase === 'idle' ? tr('startDictation') : tr('stopDictation'),
      icon: dictation.phase === 'idle' ? Mic : MicOff,
      keywords: ['dictation', 'voice', 'mic', tr('voice'), tr('microphone')],
      shortcut: <ShortcutKeys id="dictation" />,
      run: () => void toggleDictation()
    },
    {
      id: 'conversation',
      group: tr('input'),
      label: convOn ? tr('turnOffVoiceChat') : noVoice ? `${tr('voiceChat')} · ${noVoice}` : tr('turnOnVoiceChatSpeak'),
      icon: AudioLines,
      keywords: ['conversation', 'voice', 'talk', tr('conversation'), tr('voice')],
      shortcut: settings.voiceChat && !noVoice ? <ShortcutKeys id="voice" /> : undefined,
      run: () => talk()
    },
    {
      id: 'hands-free',
      group: tr('input'),
      label: conv.state.handsFree ? tr('turnOffHandsFree') : tr('turnOnHandsFreeControl'),
      icon: MonitorCog,
      keywords: ['handsfree', 'hands-free', tr('handsFree'), 'computer', tr('control')],
      run: () => void window.api.conversation.setHandsFree(!conv.state.handsFree)
    },
    ...DICTATION_ENGINES.filter((e) => e !== settings.dictationEngine).map(
      (e): PaletteItem => ({ id: `dictation-${e}`, group: tr('input'), label: tr('dictSwitchTo', { name: engineName(e) }), icon: Mic, keywords: ['dictation', 'engine', e, tr('startDictation')], run: () => updateSettings({ dictationEngine: e }) })
    ),
    { id: 'dictation-words', group: tr('input'), label: tr('editDictationVocabulary'), icon: FileText, keywords: ['dictation', 'words', 'prompt', tr('vocabulary')], run: () => window.api.voice.openWords() },
    { id: 'chats', group: tr('view'), label: showProjects ? tr('hideProjectList') : tr('showProjectList'), icon: PanelLeft, keywords: ['project', 'chat', 'list', tr('project'), tr('chat'), tr('list')], run: () => setShowProjects((v) => !v) },
    { id: 'browser', group: tr('view'), label: showBrowser ? tr('hideBrowser') : tr('showBrowser'), icon: Globe, keywords: ['browser'], run: () => setShowBrowser((v) => !v) }
  ]
  const slotOf = (id: string, rect: { w: number } | null, title: string) => ({
    id,
    title,
    compact: !!rect && rect.w < COMPACT_W,
    current: panes.rects.size > 1 && focusKey === id,
    fold: () => foldPane(id),
    close: () => closePane(id)
  })
  const isOrch = nKind === 'orchestrator'
  const nProject = projectOf(nCwd, projects)
  return (
    <TipProvider>
    <ViewPrefsProvider settings={settings} update={(p) => void updateSettings(p)}>
      {/* 내장 브라우저는 화면 위에 얹히는 네이티브 뷰라 그 자리에 뜬 것은 보이지 않는다. 승인 카드와 알림은 브라우저 왼쪽에 띄운다 (너비는 BrowserPanel과 같다) */}
      <div className="flex h-full flex-col" style={{ '--over-right': showBrowser ? 'calc(max(42%, 360px) + 16px)' : '16px' } as CSSProperties}>
        <header className="flex h-10 shrink-0 items-center gap-1 border-b border-line-subtle bg-panel pr-2 pl-20 [-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]">
          <span className="mr-2 text-sm font-semibold text-fg-muted">{appName()}</span>
          <IconButton icon={PanelLeft} label={showProjects ? tr('hideProjectList') : tr('showProjectList')} aria-pressed={showProjects} onClick={() => setShowProjects((v) => !v)} />
          <Menu>
            <MenuTrigger asChild>
              <Button size="md" icon={Plus}>
                {tr('newWord')}
                <ChevronDown size={14} strokeWidth={1.5} className="-mr-1 text-fg-faint" />
              </Button>
            </MenuTrigger>
            <MenuContent>
              <MenuItem icon={AGENT_LOGO.claude} iconClass="text-claude" hint={tr('chat')} onSelect={() => openNewDialog('chat', 'claude')}>
                Claude
              </MenuItem>
              <MenuItem icon={AGENT_LOGO.codex} iconClass="text-codex" hint={tr('chat')} onSelect={() => openNewDialog('chat', 'codex')}>
                GPT
              </MenuItem>
              <MenuItem icon={AGENT_LOGO.gemini} iconClass="text-gemini" hint={tr('chat')} onSelect={() => openNewDialog('chat', 'gemini')}>
                Gemini
              </MenuItem>
              {enabledAcp(settings.acpAgents).map((a) => (
                <MenuItem key={a} icon={AGENT_LOGO[a]} iconClass={AGENT_TEXT[a]} hint={tr('chat')} onSelect={() => openNewDialog('chat', a)}>
                  {AGENT_NAME[a]}
                </MenuItem>
              ))}
              <MenuItem icon={Network} hint={tr('workerGraph')} onSelect={() => openNewDialog('orchestrator', 'claude')}>
                {tr('orchestrator')}
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={SquareTerminal} onSelect={() => openNewDialog('terminal', 'shell')}>
                {tr('terminal')}
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={History} onSelect={() => void openHistory()}>
                {tr('setOpenPast')}
              </MenuItem>
            </MenuContent>
          </Menu>
          <span className="flex-1" />
          <button
            onClick={() => setPalette(true)}
            className="flex h-7 w-80 items-center gap-2 rounded-md border border-line-subtle bg-app px-2.5 text-sm text-fg-faint transition-colors hover:border-line hover:text-fg-muted"
          >
            <Search size={14} strokeWidth={1.5} />
            <span className="min-w-0 flex-1 truncate text-left">{tr('searchCommands')}</span>
            <Kbd>
              <ShortcutKeys id="palette" />
            </Kbd>
          </button>
          <span className="flex-1" />
          <UpdateChip />
          <IconButton icon={Globe} label={showBrowser ? tr('hideBrowser') : tr('showBrowser')} tipSide="left" aria-pressed={showBrowser} onClick={() => setShowBrowser((v) => !v)} />
          <IconButton
            icon={AudioLines}
            label={convOn ? tr('turnOffVoiceChat') : noVoice ? `${tr('voiceChat')} · ${noVoice}` : tr('turnOnVoiceChatSpeak')}
            shortcut={settings.voiceChat && !noVoice ? <ShortcutKeys id="voice" /> : undefined}
            tipSide="left"
            aria-pressed={convOn}
            aria-disabled={!convOn && !!noVoice}
            className={cn(convOn && 'bg-accent-soft text-accent hover:text-accent aria-pressed:bg-accent-soft aria-pressed:text-accent', !convOn && noVoice && 'opacity-40')}
            onClick={() => talk()}
          />
          <IconButton
            icon={Mic}
            label={dictation.phase === 'idle' ? tr('startDictationKorean', { v: engineName(settings.dictationEngine) }) : tr('stopDictation')}
            shortcut={<ShortcutKeys id="dictation" />}
            tipSide="left"
            aria-pressed={dictation.phase !== 'idle'}
            disabled={dictation.phase === 'stopping' || (convOn && conv.state.source !== 'phone')}
            className={cn(dictation.phase !== 'idle' && 'bg-danger/15 text-danger hover:bg-danger/25 hover:text-danger aria-pressed:bg-danger/15 aria-pressed:text-danger', dictation.phase === 'listening' && '[&_svg]:animate-blink')}
            onClick={() => void toggleDictation()}
          />
          <IconButton icon={Settings} label={tr('settings')} shortcut={<ShortcutKeys id="settings" />} tipSide="left" aria-pressed={modal === 'settings'} onClick={() => openSettings()} />
        </header>

        <main className="flex min-h-0 flex-1">
          {showProjects && (
            <ChatListPanel
              chats={chats}
              history={history}
              baseDir={settings.defaultCwd}
              currentId={focusKey}
              terminals={terms}
              shownIds={seen}
              onOpen={openRow}
              onShow={(key, beside) => (beside ? openBeside(key) : showPane(key))}
              onEnd={(key) => void requestEnd(key)}
              onDelete={(r) => void deleteRow(r)}
              onNew={(projectId) => void openNewDialog(undefined, undefined, projectId)}
              onClose={() => setShowProjects(false)}
              reveal={reveal}
              onPalette={() => setPalette(true)}
            />
          )}
          <Workspace panes={panes} onDrop={(item, target, zone) => void dropItem(item, target, zone)}>
            {!layout && (
              <div className="flex h-full flex-col items-center justify-center bg-app px-6">
                <h1 className="text-xl font-semibold">{tr('whatDoYouWantTo')}</h1>
                <p className="mt-1 text-base text-fg-muted">{tr('chatWithAnAgentOr')}</p>
                <div className="mt-6 grid w-full max-w-2xl grid-cols-3 gap-3">
                  {[
                    { icon: AGENT_LOGO.claude, cls: 'text-claude', title: tr('claudeChat'), desc: tr('workWithClaudeCodeIn'), run: () => openChat('claude', profiles.active.claude, settings.defaultCwd, true) },
                    { icon: AGENT_LOGO.codex, cls: 'text-codex', title: tr('codexChat'), desc: tr('workWithCodexInA'), run: () => openChat('codex', profiles.active.codex, settings.defaultCwd, true) },
                    { icon: Network, cls: 'text-accent', title: tr('orchestrator'), desc: tr('createsWorkersAndSplitsThe'), run: () => openNewDialog('orchestrator', 'claude') }
                  ].map((c) => (
                    <button
                      key={c.title}
                      onClick={c.run}
                      className="group flex flex-col items-start gap-2 rounded-lg border border-line-subtle bg-panel p-4 text-left transition-colors hover:border-line hover:bg-elevated"
                    >
                      <c.icon size={18} strokeWidth={1.5} className={c.cls} />
                      <span className="text-base font-semibold">{c.title}</span>
                      <span className="text-sm text-fg-muted">{c.desc}</span>
                    </button>
                  ))}
                </div>
                <RecentSessions items={history} onRestore={showSession} onShowAll={() => void openHistory()} />
                <p className="mt-6 flex items-center gap-1.5 text-sm text-fg-faint">
                  {tr('findEveryCommandWith')}
                  <Kbd>
                    <ShortcutKeys id="palette" />
                  </Kbd>
                  {tr('text2')}
                </p>
              </div>
            )}
            {placed.length > 0 && placed.every((k) => folded.includes(k)) && (
              <div className="flex h-full items-center justify-center bg-app px-16 text-center text-base text-fg-faint">{tr('allPanesFolded')}</div>
            )}
            {[...panes.rects].map(([key, rect]) => {
              const info = chats[key]
              if (!info) return null // 터미널은 아래에서 그린다
              const end = () => void requestEnd(key)
              // 작업자 탭을 눌러도 이 칸의 최상위 대화가 보고 있는 칸이 된다
              return (
                <PaneShell key={key} rect={rect} folded={folded.includes(key)} slot={slotOf(key, rect, info.title)} onFocus={() => panes.focus(key)} strip={<ChatStrip info={info} all={allChats} flat={rect.w > STRIP} onOpen={() => panes.unfold(key)} />}>
                  {info.role === 'orchestrator' || info.bridge ? (
                    <OrchestratorPane root={info} all={allChats} prependRules={settings.prependRules} onEnd={end} onOpenTerminal={terminalFromChat} onShow={showPane} />
                  ) : (
                    <ChatPane info={info} prependRules={settings.prependRules} onEnd={end} onOpenTerminal={terminalFromChat} onGeminiLogin={() => void geminiLogin()} />
                  )}
                </PaneShell>
              )
            })}
            {[...panes.rects].map(([key, rect]) => {
              const at = findMacChat(macs, key)
              if (!at) return null
              const far = macData(macs, at.mac.id)
              return (
                <PaneShell key={key} rect={rect} folded={folded.includes(key)} slot={slotOf(key, rect, at.chat ? `${at.mac.name} · ${at.chat.title}` : at.mac.name)} onFocus={() => panes.focus(key)} strip={<MacStrip mac={at.mac.name} info={at.chat} approvals={at.chat && at.mac.state === 'online' ? approvalsOf(at.chat.id, far.chats, far.perms) : 0} flat={rect.w > STRIP} onOpen={() => panes.unfold(key)} />}>
                  <MacChatPane id={key} mac={at.mac} thread={at.thread} chat={at.chat} onShow={showPane} onEnd={() => void requestEnd(key)} />
                </PaneShell>
              )
            })}
            {[...panes.rects].map(([key, rect]) => {
              const at = findMacTool(macs, key)
              if (!at) return null
              const title = [at.mac.name, tr(at.kind === 'files' ? 'macFiles' : 'terminal'), at.name].filter(Boolean).join(' · ')
              return (
                <PaneShell key={key} rect={rect} folded={folded.includes(key)} slot={slotOf(key, rect, title)} onFocus={() => panes.focus(key)} strip={<MacToolStrip agent={at.term?.agent ?? 'shell'} title={title} flat={rect.w > STRIP} onOpen={() => panes.unfold(key)} />}>
                  {at.kind === 'files' ? <MacFilesPane mac={at.mac} project={at.ref} name={at.name} /> : <MacTermPane mac={at.mac} term={at.ref} info={at.term} name={at.name} focused={focusKey === key} onEnd={() => void requestEnd(key)} />}
                </PaneShell>
              )
            })}
            {terms.map(({ session, exit }) => {
              const key = session.id
              const rect = panes.rects.get(key) ?? null
              return (
                <PaneShell key={key} rect={rect} folded={folded.includes(key)} slot={slotOf(key, rect, terminalTitle(session))} onFocus={() => panes.focus(key)} strip={<TerminalStrip session={session} exit={exit} flat={!!rect && rect.w > STRIP} onOpen={() => panes.unfold(key)} />}>
                  <TerminalPane session={session} exit={exit} prependRules={settings.prependRules} focused={!!rect && focusKey === key} onEnd={() => void requestEnd(key)} />
                </PaneShell>
              )
            })}
          </Workspace>
          {showBrowser && (
            <BrowserPanel
              hidden={modal !== null || palette}
              agentEnabled={settings?.agentBrowser ?? true}
              onToggleAgent={(v) => updateSettings({ agentBrowser: v })}
              engine={settings?.browserEngine ?? 'builtin'}
              onEngine={(v) => updateSettings({ browserEngine: v })}
            />
          )}
        </main>

        <ConversationBar
          targetTitle={convTarget?.title ?? null}
          askTitle={conv.state.switchAsk ? (chats[conv.state.switchAsk.id]?.title ?? conv.state.switchAsk.title) : null}
          onStop={() => window.api.conversation.stop()}
          onRestart={() => talk()}
        />

        <StatusBar
          rules={rules}
          cwd={settings.defaultCwd}
          prependRules={settings.prependRules}
          agentComputer={settings.agentComputer ?? false}
          profiles={profiles}
          running={running}
          background={background}
          dictation={dictation}
          onDictation={() => void toggleDictation()}
          onRules={() => openSettings('absoluteRules')}
          onPickDir={pickProjectDir}
          onPrepend={(v) => updateSettings({ prependRules: v })}
          onComputer={(v) => updateSettings({ agentComputer: v })}
          onProfiles={() => openSettings('accounts')}
          onGeminiLogin={() => void geminiLogin()}
          onOpenChat={(id) => void revealChat(id).catch(fail)}
        />

        <Dialog
          open={modal === 'new'}
          onOpenChange={(v) => !v && setModal(null)}
          title={tr('newWord')}
          icon={isOrch ? Network : Plus}
          description={isOrch ? tr('youTalkToTheMain') : undefined}
          footer={
            <>
              <Button onClick={() => setModal(null)}>{tr('cancel')}</Button>
              <Button variant="primary" disabled={nProject?.missing} onClick={confirmNew}>
                {tr('open')}
              </Button>
            </>
          }
        >
          <Field label={tr('project')} htmlFor="n-project" hint={nProject?.missing ? tr('thisProjectsFolderIsMissing') : undefined}>
            <Select
              id="n-project"
              value={nProject?.id ?? 'general'}
              onValueChange={(id) => setNCwd(projects.find((p) => p.id === id)?.path ?? settings.defaultCwd)}
              options={[...projects.map((p) => ({ value: p.id, label: p.name, hint: p.missing ? tr('folderMissing') : undefined })), { value: 'general', label: tw(GENERAL_NAME), hint: tr('noProject') }]}
            />
          </Field>
            <Field label={tr('mode')} htmlFor="n-kind">
              <Select
                id="n-kind"
                value={nKind}
                onValueChange={(k) => {
                  setNKind(k)
                  // 새 방식에서 못 쓰는 에이전트면 Claude로 
                  if ((k !== 'terminal' && nAgent === 'shell') || (k === 'orchestrator' && nAgent === 'gemini') || (k !== 'chat' && isAcpAgent(nAgent))) setNAgent('claude')
                }}
                options={[
                  { value: 'chat' as NewKind, label: tr('chat'), hint: tr('defaultWord') },
                  { value: 'orchestrator' as NewKind, label: tr('orchestration'), hint: tr('workSplitAmongWorkers') },
                  { value: 'terminal' as NewKind, label: tr('terminal'), hint: tr('theInteractiveCliAsIs') }
                ]}
              />
            </Field>
          <Field label={isOrch ? tr('mainAgent') : tr('type')} htmlFor="n-agent">
            <Select
              id="n-agent"
              value={nAgent}
              onValueChange={(a) => setNAgent(a)}
              options={[
                { value: 'claude' as AgentKind, label: 'Claude Code' },
                { value: 'codex' as AgentKind, label: 'GPT' },
                ...(nKind !== 'orchestrator' ? [{ value: 'gemini' as AgentKind, label: 'Gemini' }] : []),
                ...(nKind === 'chat' ? enabledAcp(settings.acpAgents).map((a) => ({ value: a as AgentKind, label: AGENT_NAME[a], hint: acpAgent(a).company })) : []),
                ...(nKind === 'terminal' ? [{ value: 'shell' as AgentKind, label: tr('plainTerminal') }] : [])
              ]}
            />
          </Field>
          {isAcpAgent(nAgent) && <AcpNotice id={nAgent} />}
          {/* 계정은 AI마다 앱 전체에 하나다: 여기서 따로 고르지 않는다 */}
          {isProvider(nAgent) && profiles[nAgent].length > 1 && !(nAgent === 'gemini' && profiles.geminiOne) && (
            <Field label={tr('account')}>
              <p className="text-sm text-fg-muted">{tw(profileLabel(profiles.active[nAgent]))}</p>
            </Field>
          )}
          <Field label={tr('workingFolder')} htmlFor="n-cwd">
            <div className="flex gap-2">
              <Input id="n-cwd" className="font-mono text-sm" value={nCwd} onChange={(e) => setNCwd(e.target.value)} />
              <Button
                size="lg"
                icon={FolderOpen}
                onClick={async () => {
                  const d = await window.api.dialog.pickFolder(nCwd)
                  if (d) setNCwd(d)
                }}
              >
                {tr('choose')}
              </Button>
            </div>
          </Field>
          {nAgent !== 'shell' && (
            <div className="pt-2">
              <Switch checked={nRules} onCheckedChange={setNRules} label={tr('includeAbsoluteRules')} />
            </div>
          )}
          {nAgent !== 'shell' && nKind !== 'terminal' && (
            <DefaultPromptNote
              text={resolveDefaultPrompt(settings.defaultPrompt, nAgent as ChatAgent, isOrch ? 'orchestrator' : 'chat')}
              orchestratorOff={isOrch && !settings.defaultPrompt?.applyToOrchestrator}
              skip={nSkipDefault}
              onSkip={setNSkipDefault}
              onEdit={() => openSettings('defaultPrompt')}
            />
          )}
        </Dialog>
        <SessionHistoryDialog open={modal === 'history'} items={history} onClose={() => setModal(null)} onRestore={showSession} onChanged={() => void refreshHistory()} />
        <PermissionPrompts chats={chats} />
        <PinPrompt />
        <ShowCard />
        {voice && (
          <VoiceSetupDialog
            open={modal === 'voice'}
            model={voice.model}
            onClose={() => setModal(null)}
            onAgree={() => void updateSettings({ voiceChat: true })}
            onStart={async () => {
              setModal(null)
              await updateSettings({ voiceChat: true })
              void toggleConversation(focusedChatId)
            }}
          />
        )}
        {modal === 'settings' && (
          <SettingsDialog
            section={section}
            onSection={(v) => (setTarget(null), setSection(v))}
            target={target}
            settings={settings}
            update={updateSettings}
            onClose={closeSettings}
            onPickDir={() => void pickProjectDir()}
            onGuide={() => {
              // 설정 위에 창을 또 띄우지 않는다: 비켰다가 사용법을 닫으면 돌아온다
              const back = settingsBack.current ?? (() => {})
              settingsBack.current = () => openSettings('guide', back)
              setModal('guide')
            }}
            onRules={setRules}
            profiles={profiles}
            chats={allChats}
            onProfiles={setProfiles}
            onLogin={(agent, name) => {
              closeSettings()
              void openTerminal(agent, name, settings.defaultCwd, false, true)
            }}
            onGeminiLogin={() => {
              closeSettings()
              void geminiLogin()
            }}
          />
        )}
        {modal === 'guide' && <GuideDialog onClose={closeGuide} />}
        {restarting && <RestartDialog onClose={() => setRestarting(false)} />}
        {ending && <CloseConfirm work={ending.work} action={ending.action} onCancel={() => setEnding(null)} onConfirm={() => (setEnding(null), ending.run())} />}
        <Dialog
          open={!!macEnd}
          onOpenChange={(v) => !v && setMacEnd(null)}
          title={tr('macTermEndTitle')}
          footer={
            <>
              <Button autoFocus onClick={() => setMacEnd(null)}>{tr('cancel')}</Button>
              <Button variant="danger" onClick={() => (setMacEnd(null), macEnd?.run())}>{tr('endTerminal')}</Button>
            </>
          }
        >
          <p className="text-base text-fg-muted">{macEnd && tr('macTermEndAsk', { name: macEnd.mac })}</p>
        </Dialog>
        <CommandPalette
          open={palette}
          onOpenChange={setPalette}
          items={paletteItems}
          chats={chats}
          history={history}
          currentId={focusKey}
          onChat={(r) => {
            uncover()
            void openRow(r).then((key) => key && showPane(key))
          }}
          onProject={(p) => {
            uncover()
            setShowProjects(true)
            setReveal((v) => ({ id: p.id, n: (v?.n ?? 0) + 1 }))
          }}
        />
        <Toaster
          theme="dark"
          position="top-right"
          offset={{ top: 88, right: 'var(--over-right)' }}
          toastOptions={{ classNames: { toast: '!bg-overlay !border-line !text-fg !font-sans !text-base !shadow-overlay', description: '!text-fg-muted !text-sm' } }}
        />
      </div>
    </ViewPrefsProvider>
    </TipProvider>
  )
}
