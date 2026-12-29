import type { MenuItemConstructorOptions } from 'electron'
import type { MainShortcut, RendererShortcut, ShortcutMap } from '@shared/shortcuts'

export type MenuShortcut = MainShortcut | RendererShortcut

/**
 * 맥 앱 메뉴. Electron 기본 메뉴와 같은 구성에 "설정…", 마에로 단축키, 도움말의 "사용법 보기"를 더한다. 키는 설정 › 단축키에서 바꾼 것을 따른다.
 * 메뉴 단축키라 내장 브라우저나 터미널에 초점이 있어도 동작한다. 창 안에서는 키 입력을 먼저 받아 처리하고 메뉴로 넘기지 않는다.
 * 보기 메뉴의 항목을 모두 적는 까닭: 기본 구성을 쓰면 키를 바꾼 뒤에도 ⌘+, ⌘R 같은 옛 키가 메뉴에 남는다.
 */
export function appMenuTemplate(tr: (ko: string) => string, keys: ShortcutMap, run: (id: MenuShortcut) => void, openGuide: () => void): MenuItemConstructorOptions[] {
  const item = (id: MenuShortcut, label: string): MenuItemConstructorOptions => ({ id, label: tr(label), accelerator: keys[id], click: () => run(id) })
  return [
    {
      role: 'appMenu',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        item('settings', '설정…'),
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      role: 'viewMenu',
      submenu: [
        item('palette', '명령, 프로젝트, 대화 찾기'),
        { type: 'separator' },
        item('dictation', '받아쓰기 켜고 끄기'),
        item('voiceWindow', '음성 대화 켜고 끄기'),
        { type: 'separator' },
        item('zoomIn', '화면 확대'),
        item('zoomOut', '화면 축소'),
        item('zoomReset', '화면 크기 100%로'),
        { type: 'separator' },
        item('chatUp', '채팅 글씨 키우기'),
        item('chatDown', '채팅 글씨 줄이기'),
        item('chatReset', '채팅 글씨 기본 크기'),
        { type: 'separator' },
        item('reload', '새로고침'),
        item('forceReload', '캐시 없이 새로고침'),
        item('devTools', '개발자 도구'),
        { type: 'separator' },
        item('fullScreen', '전체 화면 켜고 끄기')
      ]
    },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: tr('사용법 보기'), click: openGuide }] }
  ]
}
