// 단축키: 목록과 실제 동작이 같은지, 바꾸기·되돌리기·겹침 막기, 저장값 검사, 어디서나 쓰는 키의 등록
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BROWSER_SHORTCUTS, FIXED_SHORTCUTS, MAIN_SHORTCUTS, RENDERER_SHORTCUTS, SHORTCUTS, SHORTCUT_IDS, acceleratorOf, checkShortcuts, keyProblem, keyTakenBy, normalizeShortcuts, pressOf, sameKey, shortcutMap, shortcutOf, withShortcut, type KeyPress, type ShortcutId, type ShortcutSettings } from '../../src/shared/shortcuts'
import { DEFAULT_VOICE_HOTKEY, parseHotkey } from '../../src/shared/voice'
import { Shortcuts } from '../../src/main/shortcuts'
import { appMenuTemplate } from '../../src/main/app-menu'
import { loadState } from '../../src/main/state'
import { STATE_FILE } from '../../src/main/paths'
import { handleShortcut, setShortcuts, type ShortcutActions } from '../../src/renderer/src/lib/shortcuts'
import { ShortcutKeys } from '../../src/renderer/src/ui/kbd'
import { FIXED_NAME, SHORTCUT_NAME } from '../../src/renderer/src/lib/settingLabels'

const read = (f: string) => readFileSync(join(process.cwd(), 'src', f), 'utf8')
const DEFAULTS: ShortcutSettings = { shortcuts: {}, voiceHotkey: DEFAULT_VOICE_HOTKEY }
const press = (key: string, o: Partial<KeyPress> = {}): KeyPress => {
  const h = parseHotkey(key)!
  return { code: h.code, metaKey: h.cmd, altKey: h.alt, shiftKey: h.shift, ctrlKey: h.ctrl, ...o }
}
const input = (key: string) => {
  const p = press(key)
  return { type: 'keyDown', code: p.code, meta: p.metaKey, alt: p.altKey, shift: p.shiftKey, control: p.ctrlKey }
}
const change = (s: ShortcutSettings, id: ShortcutId, key: string | null): ShortcutSettings => {
  const r = checkShortcuts(s, withShortcut(s, id, key))
  assert.ok(r.ok, JSON.stringify(r))
  return r.value
}
/** 화면의 키 처리에 넣고, 무엇이 불렸고 글 입력이 막혔는지 본다 */
const pressIn = (key: string, o: { failed?: boolean; repeat?: boolean } = {}) => {
  const ran: string[] = []
  let blocked = 0
  const run = Object.fromEntries(RENDERER_SHORTCUTS.map((id) => [id, () => ran.push(id)])) as unknown as ShortcutActions
  handleShortcut({ ...press(key), repeat: !!o.repeat, preventDefault: () => blocked++, stopPropagation: () => {} }, run, o.failed)
  return { ran, blocked: blocked > 0 }
}
const registry = () => {
  const keys = new Map<string, () => void>()
  const refuse = new Set<string>()
  return { keys, refuse, register: (a: string, cb: () => void) => !refuse.has(a) && (keys.set(a, cb), true), unregister: (a: string) => void keys.delete(a) }
}
const globals = () => {
  const gs = registry()
  const log: string[] = []
  const s = new Shortcuts(gs, { voice: () => log.push('voice'), summon: () => log.push('summon'), voiceStatus: () => {}, status: () => log.push('status') })
  return { gs, log, s }
}

test('목록의 단축키마다 맡은 곳에 실제 동작이 있다', () => {
  const app = read('renderer/src/App.tsx')
  const main = read('main/index.ts')
  const browser = read('main/browser.ts')
  const keys = app.slice(app.indexOf('useShortcutKeys('), app.indexOf('// 설정을 여는 길은 모두'))
  for (const id of RENDERER_SHORTCUTS) assert.match(keys, new RegExp(`\\b${id}: \\(\\) =>`), id)
  const run = main.slice(main.indexOf('function runShortcut('), main.indexOf('function createWindow('))
  for (const id of MAIN_SHORTCUTS) assert.ok(run.includes(`id === '${id}'`), id)
  const inPage = browser.slice(browser.indexOf('private shortcut('))
  for (const id of BROWSER_SHORTCUTS) assert.ok(inPage.includes(`key === '${id}'`), id)
  assert.match(main, /summon: \(\) => summonWindow\(\)/)
  assert.match(app, /onHotkey\(\(\) => talkRef\.current\(true\)\)/)
  assert.equal(RENDERER_SHORTCUTS.length + MAIN_SHORTCUTS.length + BROWSER_SHORTCUTS.length + 2, SHORTCUT_IDS.length)
  // 설정 화면은 같은 표를 그린다
  const section = read('renderer/src/components/settings/ShortcutsSection.tsx')
  assert.match(section, /shortcutsIn\('app'\)\.map\(row\)/)
  assert.match(section, /shortcutsIn\('browser'\)\.map\(row\)/)
  for (const id of SHORTCUT_IDS) assert.ok(SHORTCUT_NAME[id], id)
  for (const id of Object.keys(FIXED_SHORTCUTS)) assert.ok(FIXED_NAME[id as keyof typeof FIXED_NAME], id)
})

test('표에 없는 앱 안 단축키를 따로 처리하는 곳이 없다', () => {
  for (const f of ['renderer/src/App.tsx', 'renderer/src/lib/useChatScale.ts', 'renderer/src/components/BrowserPanel.tsx', 'main/browser.ts']) assert.doesNotMatch(read(f), /metaKey|i\.meta|input\.meta|<CmdKey/, f)
  assert.doesNotMatch(read('main/index.ts'), /input\.(meta|key)\b/)
  assert.doesNotMatch(read('main/app-menu.ts'), /accelerator: '/)
})

test('기본 키는 서로 겹치지 않고, 물리 키로 맞춘다', () => {
  const map = shortcutMap(DEFAULTS)
  for (const id of SHORTCUT_IDS) {
    assert.equal(keyTakenBy(map, id, map[id]), null, id)
    assert.equal(shortcutOf(map, SHORTCUT_IDS, press(map[id])), id)
  }
  assert.equal(SHORTCUTS.summon.key, 'Control+Alt+M')
  // Cmd++ (Shift와 =), 숫자판
  assert.equal(shortcutOf(map, MAIN_SHORTCUTS, press('Command+Shift+=')), 'zoomIn')
  assert.equal(shortcutOf(map, MAIN_SHORTCUTS, press('Command+=', { code: 'NumpadAdd' })), 'zoomIn')
  assert.equal(shortcutOf(map, RENDERER_SHORTCUTS, press('Command+Alt+0', { code: 'Numpad0' })), 'chatReset')
  // 예전에는 Control+K도 명령 창을 열어 글 칸의 "줄 끝까지 지우기"를 막았다
  assert.equal(shortcutOf(map, SHORTCUT_IDS, press('Control+K')), null)
})

test('글을 쓰는 중: 글자, 한글 조합, 편집 키는 건드리지 않고 단축키만 글에 들어가지 않게 막는다', () => {
  setShortcuts(DEFAULTS)
  const run = Object.fromEntries(RENDERER_SHORTCUTS.map((id) => [id, () => assert.fail(id)])) as unknown as ShortcutActions
  for (const code of ['KeyK', 'Enter', 'Space', 'Slash', 'Escape', 'Backspace'])
    for (const shiftKey of [false, true]) assert.equal(handleShortcut({ code, metaKey: false, altKey: false, ctrlKey: false, shiftKey, repeat: false, preventDefault: () => assert.fail(code), stopPropagation: () => {} }, run), null)
  for (const k of [...FIXED_SHORTCUTS.edit, 'Control+K', 'Control+A']) assert.deepEqual(pressIn(k), { ran: [], blocked: false }, k)
  assert.deepEqual(pressIn('Command+K'), { ran: ['palette'], blocked: true })
  // 꾹 누르면 글씨 크기만 이어서 바뀐다. 나머지는 한 번만 하되 글자는 막는다
  assert.deepEqual(pressIn('Command+K', { repeat: true }), { ran: [], blocked: true })
  assert.deepEqual(pressIn('Command+Alt+=', { repeat: true }), { ran: ['chatUp'], blocked: true })
})

test('앱 안 단축키 바꾸기: 새 키가 동작하고 옛 키는 멈추며, 표시와 메뉴가 따라온다. 되돌리면 처음과 같다', () => {
  const menuKeys = (s: ShortcutSettings) => Object.fromEntries(appMenuTemplate((x) => x, shortcutMap(s), () => {}, () => {}).flatMap((m) => (Array.isArray(m.submenu) ? m.submenu : [])).filter((i) => i.id).map((i) => [i.id, i.accelerator]))
  const shown = () => renderToStaticMarkup(createElement(ShortcutKeys, { id: 'palette' }))
  setShortcuts(DEFAULTS)
  const before = shown()
  assert.match(before, /Command.*K$/)
  const next = change(DEFAULTS, 'palette', 'Command+Shift+P')
  setShortcuts(next)
  assert.deepEqual(pressIn('Command+K'), { ran: [], blocked: false })
  assert.deepEqual(pressIn('Command+Shift+P').ran, ['palette'])
  assert.match(shown(), /Shift.*Command.*P$/)
  assert.equal(menuKeys(next).palette, 'Command+Shift+P')
  // main과 내장 브라우저가 맡는 키도 같다
  const { s } = globals()
  const moved = change(change(next, 'zoomIn', 'Command+Shift+.'), 'browserFind', 'Command+Shift+F')
  s.apply({ ...moved, summonOn: true })
  assert.equal(s.match(MAIN_SHORTCUTS, input('Command+=')), null)
  assert.equal(s.match(MAIN_SHORTCUTS, input('Command+Shift+=')), null)
  assert.equal(s.match(MAIN_SHORTCUTS, input('Command+Shift+.')), 'zoomIn')
  assert.equal(s.match(BROWSER_SHORTCUTS, input('Command+F')), null)
  assert.equal(s.match(BROWSER_SHORTCUTS, input('Command+Shift+F')), 'browserFind')
  assert.ok(!Object.values(menuKeys(moved)).includes('Command+='))
  // 하나만 되돌리기, 모두 되돌리기
  const one = change(moved, 'palette', null)
  assert.deepEqual(one.shortcuts, { zoomIn: 'Command+Shift+.', browserFind: 'Command+Shift+F' })
  setShortcuts(one)
  assert.equal(shown(), before)
  assert.deepEqual(pressIn('Command+K').ran, ['palette'])
  assert.deepEqual(pressIn('Command+Shift+P').ran, [])
  const all = checkShortcuts({ ...moved, voiceHotkey: 'Control+Alt+V' }, DEFAULTS)
  assert.deepEqual(all, { ok: true, value: DEFAULTS })
  // 기본 키를 직접 눌러 고르면 바꾼 것으로 남기지 않는다
  assert.deepEqual(change(next, 'palette', 'Command+K').shortcuts, {})
})

test('겹침 막기: 앱 안, 내장 브라우저, 어디서나 쓰는 키 전체에서 같은 키를 두 번 쓰지 못한다', () => {
  const clash = (s: ShortcutSettings, id: ShortcutId, key: string | null) => {
    const r = checkShortcuts(s, withShortcut(s, id, key))
    return r.ok ? null : [r.id, r.problem, r.other]
  }
  assert.deepEqual(clash(DEFAULTS, 'voice', 'Control+Alt+M'), ['voice', 'taken', 'summon'])
  assert.deepEqual(clash(DEFAULTS, 'summon', 'Option+Space'), ['summon', 'taken', 'voice'])
  assert.deepEqual(clash(DEFAULTS, 'palette', 'Command+F'), ['palette', 'taken', 'browserFind'])
  assert.deepEqual(clash(DEFAULTS, 'palette', 'Alt+Control+M'), ['palette', 'taken', 'summon'])
  assert.deepEqual(clash(DEFAULTS, 'summon', 'Command+Alt+/'), ['summon', 'taken', 'dictation'])
  // 비운 기본 키를 다른 것이 쓰면 되돌리기도 막고 알린다
  const s = change(change(DEFAULTS, 'palette', 'Command+Shift+P'), 'reload', 'Command+K')
  assert.deepEqual(clash(s, 'palette', null), ['palette', 'taken', 'reload'])
  // 전부터 겹쳐 있던 것 때문에 다른 단축키를 못 바꾸지는 않는다
  const old = { shortcuts: {}, voiceHotkey: 'Command+R' }
  assert.equal(clash(old, 'palette', 'Command+Shift+P'), null)
})

test('macOS와 글 편집에 필요한 키는 까닭과 함께 막는다', () => {
  const p = (key: string, id: ShortcutId = 'palette') => keyProblem(id, key)
  for (const k of ['C', 'V', 'X', 'A', 'Z']) assert.equal(p(`Command+${k}`), 'editing', k)
  for (const k of ['Q', 'W', 'H', 'M', 'Space']) assert.equal(p(`Command+${k}`), 'mac', k)
  for (const k of ['Command+Shift+4', 'Control+Space', 'Control+Command+Q', 'Control+F2']) assert.equal(p(k), 'mac', k)
  for (const k of ['K', 'Shift+K', 'Enter', 'Esc', 'Command+Tab', 'Command+Enter', '', null, 7]) assert.equal(keyProblem('palette', k), 'shape', String(k))
  assert.equal(p('Control+C'), 'editing')
  assert.equal(p('Alt+K'), 'types')
  assert.equal(p('Alt+K', 'summon'), null)
  assert.equal(p('Command+S', 'summon'), 'apps')
  assert.equal(p('Command+S'), null)
  assert.equal(acceleratorOf(press('Command+Shift+K')), 'Shift+Command+K')
  assert.equal(acceleratorOf(press('Command+K', { code: 'MetaLeft' })), null)
  for (const id of SHORTCUT_IDS) assert.ok(sameKey(acceleratorOf(press(SHORTCUTS[id].key))!, SHORTCUTS[id].key), id)
  // 지금 쓰는 기본 키는 막는 목록과 겹쳐도 그대로 둔다
  for (const id of SHORTCUT_IDS) assert.equal(keyProblem(id, SHORTCUTS[id].key), null, id)
})

test('저장값이 이상하면 그 단축키만 기본값으로 읽는다', () => {
  assert.deepEqual(normalizeShortcuts({ palette: 'Command+Shift+P', dictation: 'rm -rf /', settings: 42, chatUp: 'Command+C', nope: 'Command+J', voice: 'Command+J', constructor: 'Command+J' }, DEFAULT_VOICE_HOTKEY), { palette: 'Command+Shift+P' })
  for (const v of [null, undefined, [], 'x', 3]) assert.deepEqual(normalizeShortcuts(v, DEFAULT_VOICE_HOTKEY), {})
  // 서로 겹치거나 음성 대화 키와 겹치면 겹침이 없을 때까지 버린다
  for (const raw of [{ palette: 'Command+J', reload: 'Command+J' }, { palette: 'Command+R' }, { palette: 'Command+R', reload: 'Command+K', settings: 'Command+K' }, { palette: 'Alt+Control+V' }]) {
    const map = shortcutMap({ shortcuts: normalizeShortcuts(raw, 'Control+Alt+V'), voiceHotkey: 'Control+Alt+V' })
    for (const id of SHORTCUT_IDS) assert.equal(keyTakenBy(map, id, map[id]), null, JSON.stringify(raw))
  }
  assert.deepEqual(normalizeShortcuts({ palette: 'Command+R', reload: 'Command+K' }, DEFAULT_VOICE_HOTKEY), { palette: 'Command+R', reload: 'Command+K' }) // 맞바꾼 것은 겹치지 않는다
  // 실제 저장 파일로
  mkdirSync(join(STATE_FILE, '..'), { recursive: true })
  writeFileSync(STATE_FILE, JSON.stringify({ settings: { voiceHotkey: 'nope', shortcuts: { palette: 'K', reload: 'Command+Shift+J' }, summonOn: 'yes' } }))
  const s = loadState().settings
  assert.deepEqual([s.voiceHotkey, s.shortcuts, s.summonOn], [DEFAULT_VOICE_HOTKEY, { reload: 'Command+Shift+J' }, true])
})

test('어디서나 쓰는 키: 등록, 바꾸기, 끄기, 등록 실패, 새 키를 받는 동안 멈춤', () => {
  const { gs, log, s } = globals()
  s.apply({ ...DEFAULTS, summonOn: true })
  assert.deepEqual([...gs.keys.keys()].sort(), ['Alt+Space', 'Control+Alt+M'])
  gs.keys.get('Control+Alt+M')!()
  gs.keys.get('Alt+Space')!()
  assert.deepEqual(log.filter((x) => x !== 'status'), ['summon', 'voice'])
  // 두 키를 맞바꿔도 둘 다 걸린다
  s.apply({ shortcuts: { summon: 'Alt+Space' }, voiceHotkey: 'Control+Alt+M', summonOn: true })
  assert.deepEqual([s.status.voice.registered, s.status.summon?.registered], [true, true])
  gs.keys.get('Alt+Space')!()
  assert.equal(log.filter((x) => x !== 'status').at(-1), 'summon')
  // 받는 동안 멈추고, 그사이 바뀐 키로 다시 건다
  s.pause(true)
  assert.equal(gs.keys.size, 0)
  assert.equal(s.match(MAIN_SHORTCUTS, input('Command+=')), null)
  s.apply({ ...DEFAULTS, shortcuts: { summon: 'Control+Alt+J' }, summonOn: true })
  assert.equal(gs.keys.size, 0)
  s.pause(false)
  assert.deepEqual([...gs.keys.keys()].sort(), ['Alt+Space', 'Control+Alt+J'])
  // 끄기
  s.apply({ ...DEFAULTS, summonOn: false })
  assert.deepEqual([[...gs.keys.keys()], s.status.summon], [['Alt+Space'], null])
  // 등록 실패: 상태로 알리고, 설정 화면이 그 글을 보인다
  gs.refuse.add('Control+Alt+M')
  s.apply({ ...DEFAULTS, summonOn: true })
  assert.equal(s.status.summon?.registered, false)
  assert.ok(s.status.summon?.message)
  assert.match(read('renderer/src/components/settings/ShortcutsSection.tsx'), /!s\.registered \? tr\('scNotRegistered'/)
  // 저장된 음성 대화 키가 창 불러오기와 같으면 음성 대화가 갖고, 겹친다고 알린다
  gs.refuse.clear()
  s.apply({ shortcuts: {}, voiceHotkey: 'Control+Alt+M', summonOn: true })
  assert.deepEqual([s.status.voice.registered, s.status.summon?.registered], [true, false])
  assert.match(s.status.summon!.message!, /같은 키/)
  s.dispose()
  assert.equal(gs.keys.size, 0)
})

test('음성 대화 키를 전역으로 등록하지 못하면 창이 앞에 있을 때 대신 받는다', () => {
  setShortcuts(DEFAULTS)
  assert.deepEqual(pressIn('Alt+Space').ran, [])
  assert.deepEqual(pressIn('Alt+Space', { failed: true }).ran, ['voiceWindow'])
})

test('설정 저장은 main에서 다시 검사하고, 창 불러오기는 앞에 있으면 숨긴다', () => {
  const main = read('main/index.ts')
  assert.match(main, /const rekey = fromMain\(e\) &&/)
  assert.match(main, /const r = checkShortcuts\(st\.settings, patch\)\s+if \(!r\.ok\) throw/)
  assert.match(main, /if \(rekey \|\| \(fromMain\(e\) && patch\.voiceChat !== undefined\)\) applyShortcuts\(\)/)
  assert.match(main, /app\.isActive\(\) && win\.isVisible\(\) && !win\.isMinimized\(\)\) return app\.hide\(\)/)
  assert.equal(pressOf({ code: 'KeyK', meta: true, alt: false, shift: false, control: false }).metaKey, true)
})
