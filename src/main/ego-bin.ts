import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { findCli } from './paths'

/** ego lite의 ego-browser CLI 위치. 없으면 null (그때는 앱 안의 브라우저를 쓴다) */
export const egoBin = (): string | null => process.env.MAERO_EGO_BIN || findCli('ego-browser')

/** ego lite 앱 위치. 없으면 null */
export function egoApp(): string | null {
  return ['/Applications/ego lite.app', join(homedir(), 'Applications/ego lite.app')].find((p) => existsSync(p)) ?? null
}
