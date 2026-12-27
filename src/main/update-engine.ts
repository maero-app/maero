import { execFile } from 'node:child_process'
import { app, autoUpdater } from 'electron'
import type { MacUpdater } from 'electron-updater'
import type { UpdateOff } from '@shared/update'
import { appBundle } from './app-paths'
import { signedTeam, type UpdateEngine } from './updater'

/**
 * electron-updater로 GitHub Releases에서 새 버전을 받는다. 주소는 포장할 때 앱 안에 적힌 app-update.yml에서 온다.
 *
 * 파일은 두 번 확인한다.
 *  1) 내려받은 뒤 latest-mac.yml의 sha512와 맞춰 본다 (electron-updater).
 *  2) 설치하기 전에 새 앱의 코드 서명이 지금 앱의 서명 조건(번들 ID와 팀)에 맞는지 macOS 업데이트 도구(Squirrel.Mac)가 본다.
 */
const STAGE_LIMIT_MS = 5 * 60_000
/** electron-updater는 설치마다 임의의 번호를 만들어 보낸다. 쓰지 않으므로 모두 같은 값을 보낸다 */
const NO_ID = '00000000-0000-0000-0000-000000000000'

/** 업데이트를 쓸 수 없는 까닭. 서명한 팀이 없으면 새 앱의 서명을 견줄 수 없어 쓰지 않는다 */
export async function updateOff(): Promise<UpdateOff | null> {
  if (!app.isPackaged) return 'dev'
  const out = await new Promise<string>((done) => execFile('/usr/bin/codesign', ['-d', '--verbose=2', appBundle()], { timeout: 10_000 }, (_e, _out, err) => done(err)))
  return signedTeam(out) ? null : 'unsigned'
}

/** setup은 시험에서 주소를 바꿀 때만 쓴다 */
export async function createEngine(setup?: (u: MacUpdater) => void): Promise<UpdateEngine> {
  const { MacUpdater } = await import('electron-updater')
  const u = new MacUpdater()
  // 라이브러리 안쪽 메서드를 가린다 (번호 파일 .updaterId도 만들지 않는다). 판을 올리면 이름이 그대로인지 시험이 본다
  Object.assign(u, { getOrCreateStagingUserId: () => Promise.resolve(NO_ID) })
  u.logger = null
  u.autoDownload = false
  u.autoInstallOnAppQuit = false
  u.allowPrerelease = false
  u.allowDowngrade = false
  u.disableDifferentialDownload = true
  setup?.(u)
  return {
    check: async () => {
      const r = await u.checkForUpdates()
      if (!r) throw new Error('update check skipped') // 라이브러리가 확인하지 않았다: 최신이라고 하지 않는다
      return r.isUpdateAvailable ? r.updateInfo.version : null
    },
    download: async (onPercent) => {
      const progress = (p: { percent: number }) => onPercent(p.percent)
      u.on('download-progress', progress)
      try {
        await u.downloadUpdate()
      } finally {
        u.off('download-progress', progress)
      }
    },
    stage: () =>
      new Promise<void>((resolve, reject) => {
        const end = (e?: Error) => {
          clearTimeout(limit)
          autoUpdater.off('update-downloaded', ok).off('update-not-available', none).off('error', end)
          if (e) reject(e)
          else resolve()
        }
        const ok = () => end()
        const none = () => end(new Error('update-not-available'))
        const limit = setTimeout(() => end(new Error('stage timeout')), STAGE_LIMIT_MS)
        autoUpdater.on('update-downloaded', ok).on('update-not-available', none).on('error', end)
        autoUpdater.checkForUpdates()
      })
  }
}
