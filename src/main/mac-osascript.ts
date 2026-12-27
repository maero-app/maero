import { execFile } from 'node:child_process'
import type { MacNote } from './mac-notify'

/**
 * 맥 알림 대신 띄우기: Electron 알림이 거부될 때 osascript의 display notification을 쓴다.
 * - 글은 스크립트에 끼워 넣지 않고 argv로만 넘긴다. 셸을 거치지 않는다.
 * - 이 알림은 눌러도 마에로가 열리지 않을 수 있고, 띄운 뒤 닫거나 바꿀 수 없다.
 * - 종료 코드 0은 macOS가 요청을 받았다는 뜻이다. 방해 금지나 알림 설정 때문에 화면에 안 보일 수 있다.
 */
const SCRIPT = (sound: boolean) => ['on run argv', `display notification (item 2 of argv) with title (item 1 of argv) subtitle (item 3 of argv)${sound ? ' sound name "Ping"' : ''}`, 'end run']

/** osascript에 줄 인자. "--" 뒤의 글은 "-e"로 시작해도 옵션으로 읽히지 않는다 */
export const osascriptArgs = (n: MacNote): string[] => [...SCRIPT(!n.silent).flatMap((l) => ['-e', l]), '--', n.title, n.body, n.subtitle]

export function osascriptNotify(n: MacNote, done: (error?: string) => void): void {
  execFile('/usr/bin/osascript', osascriptArgs(n), { timeout: 5000 }, (e) => {
    // 오류 메시지에는 인자(대화 이름)가 들어 있어 종료 코드만 남긴다
    done(e ? `exit ${e.code ?? e.signal ?? '?'}` : undefined)
  })
}
