import { execFile } from 'node:child_process'

/**
 * 지금 이 맥 앞의 사용자인지 확인한다. Touch ID가 있으면 그 창(암호로도 풀 수 있다)을, 없으면 맥 관리자 암호 창을 띄운다.
 * 암호는 macOS가 받아 확인하고 마에로에는 됐는지만 온다. 창을 닫거나 띄우지 못하면 모두 '확인하지 못함'이다.
 */
export interface PresenceDeps {
  canTouchId(): boolean
  touchId(reason: string): Promise<void>
  /** 종료 코드가 0이면 true */
  run?: (file: string, args: string[]) => Promise<boolean>
}

const osascript = (file: string, args: string[]): Promise<boolean> => new Promise((ok) => execFile(file, args, { timeout: 120_000 }, (e) => ok(!e)))

/** 글은 스크립트에 끼워 넣지 않고 argv로 넘긴다. 확인만 하고 하는 일은 없다 (/usr/bin/true) */
export const passwordArgs = (reason: string): string[] => ['-e', 'on run argv', '-e', 'do shell script "/usr/bin/true" with prompt (item 1 of argv) with administrator privileges', '-e', 'end run', '--', reason]

export function userPresent(d: PresenceDeps, reason: string): Promise<boolean> {
  if (d.canTouchId()) return d.touchId(reason).then(() => true, () => false)
  return (d.run ?? osascript)('/usr/bin/osascript', passwordArgs(reason)).catch(() => false)
}
