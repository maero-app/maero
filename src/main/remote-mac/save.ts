// 내려받는 파일을 조각째 쓴다. 다 받을 때까지는 옆의 임시 이름에 두고, 끝나면 고른 이름으로 바꾼다.
import { execFile } from 'node:child_process'
import { open, rename, rm } from 'node:fs/promises'
import type { SaveTarget } from './hub'

/** 인터넷에서 받은 파일 표시. 앱이나 스크립트를 열 때 macOS가 한 번 묻는다 */
const mark = (path: string): Promise<void> => new Promise((r) => execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${Math.floor(Date.now() / 1000).toString(16)};Maero;`, path], { timeout: 5000 }, () => r()))

export async function saveTarget(path: string): Promise<SaveTarget> {
  const part = `${path}.maero-part`
  await rm(part, { force: true })
  const f = await open(part, 'wx', 0o600)
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    await f.close()
  }
  return {
    write: async (b) => void (await f.writeFile(b)),
    done: async () => {
      await f.chmod(0o644)
      await close()
      await mark(part)
      await rename(part, path)
    },
    undo: async () => {
      await close()
      await rm(part, { force: true })
    }
  }
}
