import { DEFAULT_VOICE_HOTKEY, parseHotkey, type ParsedHotkey } from './voice'

/**
 * 단축키의 한곳 정의. 설정 › 단축키의 목록, 실제 키 처리(main·렌더러·내장 브라우저), 앱 메뉴, 화면 속 키 표시가 모두 이 표를 쓴다.
 * 여기에 한 줄을 더하면 설정에 보이고, 실제 동작을 잇지 않으면 tests/unit/shortcuts.test.ts가 실패한다.
 *
 * where: global = 다른 앱을 쓰는 중에도 (globalShortcut), app = 마에로 안에서, browser = 내장 브라우저 페이지에 초점이 있을 때
 * by: 누가 동작을 맡나. main = 메인 프로세스, renderer = 화면(메뉴에서 눌러도 화면으로 보낸다), browser = 내장 브라우저
 */
export const SHORTCUTS = {
  summon: { key: 'Control+Alt+M', where: 'global', by: 'main' },
  voice: { key: DEFAULT_VOICE_HOTKEY, where: 'global', by: 'renderer' },
  palette: { key: 'Command+K', where: 'app', by: 'renderer' },
  settings: { key: 'Command+,', where: 'app', by: 'main' },
  dictation: { key: 'Command+Alt+/', where: 'app', by: 'renderer' },
  voiceWindow: { key: 'Command+Alt+Shift+/', where: 'app', by: 'renderer' },
  zoomIn: { key: 'Command+=', where: 'app', by: 'main' },
  zoomOut: { key: 'Command+-', where: 'app', by: 'main' },
  zoomReset: { key: 'Command+0', where: 'app', by: 'main' },
  chatUp: { key: 'Command+Alt+=', where: 'app', by: 'renderer' },
  chatDown: { key: 'Command+Alt+-', where: 'app', by: 'renderer' },
  chatReset: { key: 'Command+Alt+0', where: 'app', by: 'renderer' },
  reload: { key: 'Command+R', where: 'app', by: 'main' },
  forceReload: { key: 'Command+Shift+R', where: 'app', by: 'main' },
  fullScreen: { key: 'Control+Command+F', where: 'app', by: 'main' },
  devTools: { key: 'Command+Alt+I', where: 'app', by: 'main' },
  browserAddress: { key: 'Command+L', where: 'browser', by: 'browser' },
  browserFind: { key: 'Command+F', where: 'browser', by: 'browser' },
  browserNewTab: { key: 'Command+T', where: 'browser', by: 'browser' },
  browserBack: { key: 'Command+[', where: 'browser', by: 'browser' },
  browserForward: { key: 'Command+]', where: 'browser', by: 'browser' }
} as const satisfies Record<string, { key: string; where: 'global' | 'app' | 'browser'; by: 'main' | 'renderer' | 'browser' }>

export type ShortcutId = keyof typeof SHORTCUTS
export type ShortcutWhere = 'global' | 'app' | 'browser'
type By<B> = { [K in ShortcutId]: (typeof SHORTCUTS)[K]['by'] extends B ? K : never }[ShortcutId]
/** 화면이 맡는 앱 안 단축키 (어디서나 쓰는 음성 대화 키는 따로 온다) */
export type RendererShortcut = Exclude<By<'renderer'>, 'voice'>
export type MainShortcut = Exclude<By<'main'>, 'summon'>
export type BrowserShortcut = By<'browser'>
export const SHORTCUT_IDS = Object.keys(SHORTCUTS) as ShortcutId[]
export const shortcutsIn = (where: ShortcutWhere): ShortcutId[] => SHORTCUT_IDS.filter((id) => SHORTCUTS[id].where === where)
const by = <T extends ShortcutId>(b: string): T[] => SHORTCUT_IDS.filter((id) => SHORTCUTS[id].by === b && SHORTCUTS[id].where !== 'global') as T[]
export const RENDERER_SHORTCUTS = by<RendererShortcut>('renderer')
export const MAIN_SHORTCUTS = by<MainShortcut>('main')
export const BROWSER_SHORTCUTS = by<BrowserShortcut>('browser')
export const isRendererShortcut = (v: unknown): v is RendererShortcut => (RENDERER_SHORTCUTS as unknown[]).includes(v)

/** 바꿀 수 없는 키. 바꾸면 쓰기 어려워지거나 macOS가 정한 것이다. 설정에 보여 주기만 한다 */
export const FIXED_SHORTCUTS = {
  send: ['Enter'],
  newLine: ['Shift+Enter'],
  terminalSend: ['Command+Enter'],
  escape: ['Esc'],
  edit: ['Command+C', 'Command+V', 'Command+X', 'Command+A', 'Command+Z', 'Command+Shift+Z'],
  pastePlain: ['Command+Alt+Shift+V'],
  closeWindow: ['Command+W'],
  minimize: ['Command+M'],
  hide: ['Command+H'],
  hideOthers: ['Command+Alt+H'],
  quit: ['Command+Q']
} as const satisfies Record<string, readonly string[]>
export type FixedShortcut = keyof typeof FIXED_SHORTCUTS

/** 바꾼 키만 저장한다. 음성 대화 키는 전부터 있던 voiceHotkey 한 곳에만 있다 (설정 › 음성과 같은 값) */
export type StoredShortcut = Exclude<ShortcutId, 'voice'>
export type ShortcutOverrides = Partial<Record<StoredShortcut, string>>
export type ShortcutMap = Record<ShortcutId, string>
export interface ShortcutSettings {
  shortcuts: ShortcutOverrides
  voiceHotkey: string
}

export function shortcutMap(s: Partial<ShortcutSettings> | null | undefined): ShortcutMap {
  const out = Object.fromEntries(SHORTCUT_IDS.map((id) => [id, SHORTCUTS[id].key])) as ShortcutMap
  return { ...out, ...s?.shortcuts, voice: s?.voiceHotkey ?? DEFAULT_VOICE_HOTKEY }
}

const signOf = (h: ParsedHotkey) => `${h.ctrl ? 'c' : ''}${h.alt ? 'a' : ''}${h.shift ? 's' : ''}${h.cmd ? 'm' : ''}:${h.code}`
/** 적는 법이 달라도(Option+Space, Alt+Space) 같은 키인지 */
export function sameKey(a: string, b: string): boolean {
  const x = parseHotkey(a)
  const y = parseHotkey(b)
  return !!x && !!y && signOf(x) === signOf(y)
}

/** macOS가 쓰는 키. macOS는 이미 쓰는 키도 등록을 받아 주므로(2026-12-29 확인) 등록 결과로는 알 수 없어 여기서 막는다 */
const MAC_KEYS = [
  ...['Q', 'W', 'H', 'M', 'Space', '`'].map((k) => `Command+${k}`),
  'Command+Alt+H', 'Command+Alt+M', 'Command+Alt+W', 'Command+Alt+D', 'Command+Alt+Space', 'Command+Shift+`', 'Command+Shift+Q', 'Command+Alt+Shift+Q', 'Command+Shift+/',
  ...['3', '4', '5', '6'].flatMap((k) => [`Command+Shift+${k}`, `Control+Command+Shift+${k}`]),
  // 키보드로 메뉴 막대·Dock 고르기, VoiceOver 켜고 끄기
  ...['1', '2', '3', '4', '5', '6', '7', '8'].map((n) => `Control+F${n}`), 'Command+F5', 'Command+Alt+F5',
  'Control+Space', 'Control+Alt+Space', 'Control+Command+Space', 'Control+Command+Q'
]
const EDIT_KEYS = [...FIXED_SHORTCUTS.edit, ...FIXED_SHORTCUTS.pastePlain]
const signs = (l: string[]) => new Set(l.map((k) => signOf(parseHotkey(k)!)))
const MAC = signs(MAC_KEYS)
const EDIT = signs(EDIT_KEYS)

/** 고를 수 없는 까닭. shape = 수정 키가 없거나 모르는 키, types = 글자가 입력되는 조합, editing = 글 편집·터미널, mac = macOS, apps = 다른 앱의 기본 키 */
export type KeyProblem = 'shape' | 'types' | 'editing' | 'mac' | 'apps'

export function keyProblem(id: ShortcutId, key: unknown): KeyProblem | null {
  const h = parseHotkey(key)
  if (!h) return 'shape'
  if (sameKey(key as string, SHORTCUTS[id].key)) return null
  if (MAC.has(signOf(h))) return 'mac'
  if (EDIT.has(signOf(h))) return 'editing'
  const fn = /^F\d+$/.test(h.code)
  // Control+글자는 글 칸의 커서 옮기기·지우기와 터미널의 멈춤(Control+C) 같은 키다
  if (h.ctrl && !h.cmd && !h.alt && !h.shift && !fn) return 'editing'
  const global = SHORTCUTS[id].where === 'global'
  if (h.alt && !h.cmd && !h.ctrl && !fn && !global) return 'types'
  if (global && h.cmd && !h.alt && !h.ctrl && !h.shift && !fn) return 'apps'
  return null
}

/** 이 키를 이미 쓰는 다른 단축키 */
export function keyTakenBy(map: ShortcutMap, id: ShortcutId, key: string): ShortcutId | null {
  return SHORTCUT_IDS.find((o) => o !== id && sameKey(map[o], key)) ?? null
}

export type ShortcutChange = { ok: true; value: ShortcutSettings } | { ok: false; id: ShortcutId; problem: KeyProblem | 'taken'; other?: ShortcutId }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * 바꾼 값 전체를 검사한다 (화면과 main이 같은 함수). next에 없는 것은 기본값이다.
 * 이번에 바뀐 단축키만 따진다: 전부터 있던 겹침 때문에 다른 키를 못 바꾸지 않게.
 */
export function checkShortcuts(prev: ShortcutSettings, next: { shortcuts?: unknown; voiceHotkey?: unknown }): ShortcutChange {
  const before = shortcutMap(prev)
  const shortcuts: ShortcutOverrides = {}
  const raw = next.shortcuts === undefined ? prev.shortcuts : isRecord(next.shortcuts) ? next.shortcuts : {}
  for (const id of SHORTCUT_IDS) {
    if (id === 'voice' || !Object.hasOwn(raw, id)) continue
    const key = (raw as Record<string, unknown>)[id]
    const problem = keyProblem(id, key)
    if (problem && key !== before[id]) return { ok: false, id, problem }
    if (!sameKey(key as string, SHORTCUTS[id].key)) shortcuts[id] = key as string
  }
  const voiceHotkey = next.voiceHotkey === undefined ? prev.voiceHotkey : next.voiceHotkey
  if (voiceHotkey !== prev.voiceHotkey) {
    const problem = keyProblem('voice', voiceHotkey)
    if (problem) return { ok: false, id: 'voice', problem }
  }
  const value = { shortcuts, voiceHotkey: voiceHotkey as string }
  const after = shortcutMap(value)
  for (const id of SHORTCUT_IDS) {
    if (sameKey(after[id], before[id])) continue
    const other = keyTakenBy(after, id, after[id])
    if (other) return { ok: false, id, problem: 'taken', other }
  }
  return { ok: true, value }
}

/** 단축키 하나를 바꾼 설정 값. key가 null이면 기본값으로 */
export function withShortcut(s: ShortcutSettings, id: ShortcutId, key: string | null): ShortcutSettings {
  if (id === 'voice') return { shortcuts: s.shortcuts, voiceHotkey: key ?? DEFAULT_VOICE_HOTKEY }
  const { [id]: _old, ...rest } = s.shortcuts
  return { shortcuts: key === null ? rest : { ...rest, [id]: key }, voiceHotkey: s.voiceHotkey }
}

/** 저장된 값 읽기: 모르는 이름, 쓸 수 없는 키, 서로 겹치는 키는 버리고 그 단축키만 기본값으로 둔다 */
export function normalizeShortcuts(raw: unknown, voiceHotkey: string): ShortcutOverrides {
  const out: ShortcutOverrides = {}
  if (!isRecord(raw)) return out
  for (const id of SHORTCUT_IDS) {
    if (id === 'voice' || !Object.hasOwn(raw, id)) continue
    const key = raw[id]
    if (!keyProblem(id, key) && !sameKey(key as string, SHORTCUTS[id].key)) out[id] = key as string
  }
  // 하나를 기본값으로 돌리면 다른 것과 새로 겹칠 수 있어 겹침이 없을 때까지 본다
  for (;;) {
    const map = shortcutMap({ shortcuts: out, voiceHotkey })
    const bad = (Object.keys(out) as StoredShortcut[]).find((id) => keyTakenBy(map, id, map[id]))
    if (!bad) return out
    delete out[bad]
  }
}

/** 키 입력 (KeyboardEvent, 또는 Electron before-input-event의 값을 옮긴 것) */
export interface KeyPress {
  code: string
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
  ctrlKey: boolean
}

export const pressOf = (i: { code: string; meta: boolean; alt: boolean; shift: boolean; control: boolean }): KeyPress => ({ code: i.code, metaKey: i.meta, altKey: i.alt, shiftKey: i.shift, ctrlKey: i.control })

/** 숫자판의 +, -, 숫자도 같은 키로 본다 */
const mainCode = (code: string) => (code === 'NumpadAdd' ? 'Equal' : code === 'NumpadSubtract' ? 'Minus' : code.replace(/^Numpad(?=\d$)/, 'Digit'))

/** 이 키 입력에 해당하는 단축키. 글자가 아니라 물리 키(code)로 보므로 한글 입력 상태와 상관없다 */
export function shortcutOf<T extends ShortcutId>(map: ShortcutMap, ids: readonly T[], e: KeyPress): T | null {
  if (!e.metaKey && !e.ctrlKey && !e.altKey) return null
  const code = mainCode(e.code)
  const hit = (shift: boolean) => {
    const sign = signOf({ code, cmd: e.metaKey, alt: e.altKey, shift, ctrl: e.ctrlKey })
    return (list: readonly ShortcutId[]) =>
      list.find((id) => {
        const h = parseHotkey(map[id])
        return !!h && signOf(h) === sign
      })
  }
  const exact = hit(e.shiftKey)(ids)
  if (exact) return exact as T
  // Cmd+Shift+=(글자로는 Cmd++)도 확대다. 다른 단축키가 그 키를 쓰면 그쪽이 먼저다
  if (e.shiftKey && (code === 'Equal' || code === 'Minus') && !hit(true)(SHORTCUT_IDS)) return (hit(false)(ids) as T | undefined) ?? null
  return null
}

const CODE_KEYS: Record<string, string> = { Space: 'Space', Slash: '/', Period: '.', Comma: ',', Semicolon: ';', Quote: "'", Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\' }

/** 누른 키를 저장할 글로. 수정 키만 눌렀거나 쓸 수 없는 키면 null */
export function acceleratorOf(e: KeyPress): string | null {
  const code = mainCode(e.code)
  const key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\d$/.test(code) ? code.slice(5) : /^F([1-9]|1[0-2])$/.test(code) ? code : CODE_KEYS[code]
  if (!key) return null
  return [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Command', key].filter(Boolean).join('+')
}
