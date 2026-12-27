import type { MenuItemConstructorOptions } from 'electron'

/**
 * 맥 앱 메뉴. Electron 기본 메뉴와 같은 구성에 "설정…"(⌘,)과 도움말의 "사용법 보기"만 더한다.
 * 메뉴 단축키라 내장 브라우저나 터미널에 초점이 있어도 동작한다.
 */
export function appMenuTemplate(settingsLabel: string, openSettings: () => void, guideLabel: string, openGuide: () => void): MenuItemConstructorOptions[] {
  return [
    {
      role: 'appMenu',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: settingsLabel, accelerator: 'CmdOrCtrl+,', click: openSettings },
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
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: guideLabel, click: openGuide }] }
  ]
}
