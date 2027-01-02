// 설정 화면: 옛 설정이 모두 새 분류에서 닿는지, 창 위에 창이 없는지, 쓰던 글이 남는지
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { OLD_PLACES, SETTINGS_SECTIONS, SETTING_IDS, SETTING_OF_KEY, SETTING_SECTION, isSettingId, type SettingsSection } from '../../src/shared/settings-map'
import { SETTING_WORDS } from '../../src/shared/i18n/setting-words'
import { shortcutMap } from '../../src/shared/shortcuts'
import { appMenuTemplate } from '../../src/main/app-menu'
import { clearDraft, draftSections, getDraft, setDraft } from '../../src/renderer/src/lib/settingsDrafts'

const dir = join(process.cwd(), 'src/renderer/src')
const read = (f: string) => readFileSync(join(dir, f), 'utf8')
const app = read('App.tsx')
/** 분류를 그리는 파일 */
const FILES: Record<SettingsSection, string[]> = {
  approval: ['components/ApprovalModes.tsx'],
  general: ['components/settings/GeneralSection.tsx'],
  rules: ['components/settings/RulesSection.tsx', 'components/settings/DefaultPromptSection.tsx'],
  notify: ['components/settings/NotifySection.tsx'],
  phone: ['components/settings/RemoteSection.tsx', 'components/settings/MacSection.tsx', 'components/RemoteSelfHost.tsx'],
  ai: ['components/settings/AiSection.tsx', 'components/settings/AccountsSection.tsx', 'components/settings/AccountDetail.tsx', 'components/AcpAgents.tsx'],
  voice: ['components/settings/VoiceSection.tsx'],
  shortcuts: ['components/settings/ShortcutsSection.tsx'],
  advanced: ['components/settings/AdvancedSection.tsx', 'components/settings/SecretSites.tsx', 'components/settings/AppPushKey.tsx']
}
const source = (s: SettingsSection) => FILES[s].map(read).join('\n')

test('분류는 정한 순서대로 아홉 개이고 승인이 맨 앞이다', () => {
  assert.deepEqual([...SETTINGS_SECTIONS], ['approval', 'general', 'rules', 'notify', 'phone', 'ai', 'voice', 'shortcuts', 'advanced'])
})

test('항목마다 자기 분류의 화면에 한 번씩 그려진다', () => {
  for (const s of SETTINGS_SECTIONS) {
    const drawn = [...source(s).matchAll(/<Setting id="(\w+)"/g)].map((m) => m[1]).sort()
    assert.deepEqual(drawn, SETTING_IDS.filter((id) => SETTING_SECTION[id] === s).sort(), s)
  }
})

test('옛 아이콘, 옛 창의 구역, 옛 ⌘K 설정 명령이 모두 새 항목으로 간다', () => {
  // 설정 화면이 생기기 전에 있던 것
  const old = [
    ...['rules', 'remote', 'profiles', 'language'].map((x) => `header:${x}`),
    ...['mode', 'ask', 'mac-notify', 'push-interval', 'restore', 'worker-delivery', 'push-on-error', 'other-ai'].map((x) => `policy:${x}`),
    ...['push-test'].map((x) => `remote:${x}`),
    ...['rules', 'default-prompt', 'remote', 'acp-agents', 'approval-policy', 'autoclose', 'autoclose-grace', 'zoom', 'chat-scale', 'tools', 'delivery', 'gemini-login', 'lang', 'profiles', 'cwd', 'prepend', 'computer', 'engine', 'dictation-engine', 'dictation-words'].map((x) => `cmd:${x}`)
  ]
  assert.deepEqual(Object.keys(OLD_PLACES).sort(), old.sort())
  for (const [k, id] of Object.entries(OLD_PLACES)) assert.ok(isSettingId(id), k)
})

test('저장되는 설정 값은 그 항목의 분류 화면에서 바꾸거나, 두지 않는 이유가 적혀 있다', () => {
  // 원격 접속 값은 remote:* IPC로 바꾼다
  const viaRemote: Record<string, string> = { remoteEnabled: 'remote.setEnabled', remote: 'remote.setConfig' }
  // 단축키는 ShortcutRow가 두 값을 함께 저장한다
  const viaRow: Record<string, string> = { voiceHotkey: '<ShortcutRow id="voice"', shortcuts: '<ShortcutRow key={id} id={id}' }
  for (const [key, id] of Object.entries(SETTING_OF_KEY)) {
    if (!isSettingId(id)) {
      assert.match(id, /^— ./, key)
      continue
    }
    const src = source(SETTING_SECTION[id])
    if (key === 'defaultCwd') assert.match(app, /pickProjectDir\(\) \{[\s\S]{0,200}updateSettings\(\{ defaultCwd/) // 폴더 고르기는 App이 연다
    else if (viaRemote[key]) assert.ok(src.includes(viaRemote[key]), key)
    else if (viaRow[key]) assert.ok(src.includes(viaRow[key]), key)
    else assert.match(src, new RegExp(`update\\(\\{ ${key}\\b`), key)
  }
})

test('⌘K는 모든 항목을 표에서 만들고, 찾는 말이 있다', () => {
  assert.match(app, /SETTING_IDS\.map\([\s\S]{0,300}openSettings\(id\)/)
  for (const id of SETTING_IDS) assert.ok(SETTING_WORDS[id].length > 0, id)
})

test('오른쪽 위 막대에는 브라우저, 받아쓰기, 설정만 있고 설정이 맨 끝이다', () => {
  const head = app.slice(app.indexOf('<header'), app.indexOf('</header>'))
  const icons = [...head.slice(head.lastIndexOf('flex-1')).matchAll(/<IconButton\s+icon=\{(\w+)\}/g)].map((m) => m[1])
  assert.deepEqual(icons, ['Globe', 'AudioLines', 'Mic', 'Settings'])
  assert.match(head, /icon=\{History\} onSelect=\{\(\) => void openHistory\(\)\}/)
  assert.match(app, /id: 'history'/)
})

test('설정 안에서는 창을 또 띄우지 않는다', () => {
  const files = [...new Set([...SETTINGS_SECTIONS.flatMap((s) => FILES[s]), ...readdirSync(join(dir, 'components/settings')).map((f) => `components/settings/${f}`)])]
  for (const f of files) {
    assert.doesNotMatch(read(f), /window\.(confirm|alert|prompt)/, f)
    // 입력창 곁의 모드 고르기만 따로 뜨는 확인 창을 쓴다
    if (f !== 'components/ApprovalModes.tsx') assert.doesNotMatch(read(f), /ui\/dialog'/, f)
  }
})

test('앱 메뉴의 설정…은 ⌘,이고 누르면 연다. 기본 메뉴의 항목은 그대로다', () => {
  const ran: string[] = []
  let guided = 0
  const menu = appMenuTemplate((x) => x, shortcutMap(null), (id) => ran.push(id), () => (guided += 1))
  assert.deepEqual(menu.map((m) => m.role), ['appMenu', 'fileMenu', 'editMenu', 'viewMenu', 'windowMenu', 'help'])
  const items = menu[0].submenu as { label?: string; accelerator?: string; role?: string; click?(): void }[]
  const it = items.find((i) => i.label === '설정…')!
  assert.equal(it.accelerator, 'Command+,')
  it.click!()
  assert.deepEqual(ran, ['settings'])
  const help = menu.at(-1)!.submenu as { label?: string; click?(): void }[]
  assert.deepEqual(help.map((i) => i.label), ['사용법 보기'])
  help[0].click!()
  assert.equal(guided, 1)
  assert.deepEqual(items.flatMap((i) => i.role ?? []), ['about', 'services', 'hide', 'hideOthers', 'unhide', 'quit'])
  // 보기 메뉴: 새로고침, 개발자 도구, 확대, 전체 화면이 그대로 있다
  const view = (menu[3].submenu as { id?: string }[]).flatMap((i) => i.id ?? [])
  for (const id of ['reload', 'forceReload', 'devTools', 'zoomReset', 'zoomIn', 'zoomOut', 'fullScreen']) assert.ok(view.includes(id), id)
})

test('쓰다 만 글은 저장하거나 버릴 때까지 남고, 그 분류에 표시된다', () => {
  setDraft('absoluteRules/global', '쓰는 중', '원래')
  setDraft('remote/port', '5000', '4777')
  assert.deepEqual([...draftSections()].sort(), ['phone', 'rules'])
  assert.equal(getDraft('absoluteRules/global'), '쓰는 중')
  setDraft('absoluteRules/global', '원래', '원래') // 되돌려 쓰면 쓰다 만 글이 아니다
  clearDraft('remote/port')
  assert.equal(draftSections().size, 0)
})
