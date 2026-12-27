import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, join } from 'node:path'

/**
 * 에이전트가 적은 앱 이름·경로·번들 ID를 실제 번들 ID로 바꾼다. computer-policy.ts의 차단·승인 판단이 이름 표기(경로, 다른 언어, 바꾼 이름)에 속지 않게 한다.
 * 실행 중인 앱(lsappinfo)과 설치된 앱(Spotlight)에서 이름이 같은 것을 모두 모은다. 앱을 켜거나 창을 띄우지 않는다
 * (osascript 'id of application'은 못 찾으면 선택 창을 띄우고 멈추므로 쓰지 않는다).
 */
export type AppResolver = (app: string) => Promise<string[]>

export interface RunningApp {
  name: string
  bundle: string
  path: string
}

const BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9_-]+){2,}$/
const fold = (s: string) => s.normalize('NFC').trim().toLowerCase().replace(/\.app$/, '')

const run = (bin: string, args: string[]): Promise<string> =>
  new Promise((res) => execFile(bin, args, { timeout: 4000, maxBuffer: 8 * 1024 * 1024 }, (e, out) => res(e ? '' : String(out))))

/** `lsappinfo list` 출력에서 이름·번들 ID·경로를 뽑는다 */
export function parseRunning(out: string): RunningApp[] {
  const apps: RunningApp[] = []
  for (const block of out.split(/^\s*\d+\) (?=")/m).slice(1)) {
    const name = /^"([^"]*)"/.exec(block)?.[1] ?? ''
    const bundle = /bundleID="([^"]+)"/.exec(block)?.[1] ?? ''
    const path = /bundle path="([^"]+)"/.exec(block)?.[1] ?? ''
    if (bundle) apps.push({ name, bundle, path })
  }
  return apps
}

const bundleOf = async (path: string): Promise<string> => {
  const plist = join(path, 'Contents', 'Info.plist')
  return existsSync(plist) ? (await run('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', plist])).trim() : ''
}

/** 맞는 번들 ID 전부. 못 찾으면 빈 배열 (호출 쪽이 거부한다) */
export async function lookupApp(app: string): Promise<string[]> {
  const raw = app.normalize('NFC').trim()
  if (!raw) return []
  if (raw.includes('/')) {
    if (!isAbsolute(raw)) return []
    try {
      const b = await bundleOf(realpathSync(raw))
      return b ? [b] : []
    } catch {
      return []
    }
  }
  const want = fold(raw)
  const found = new Set<string>()
  if (BUNDLE_ID.test(raw)) found.add(raw)
  // Spotlight 질의 문법으로 해석될 글자가 있으면 이름 검색은 하지 않는다 (실행 중인 앱에서만 찾는다)
  const q = /['"*?\\\n\r]/.test(raw) ? '' : raw.replace(/\.app$/i, '')
  const [running, paths] = await Promise.all([
    run('/usr/bin/lsappinfo', ['list']).then(parseRunning),
    q
      ? run('/usr/bin/mdfind', [`kMDItemContentType == 'com.apple.application-bundle' && (kMDItemDisplayName == '${q}'cd || kMDItemDisplayName == '${q}.app'cd || kMDItemFSName == '${q}.app'cd || kMDItemAlternateNames == '${q}'cd || kMDItemAlternateNames == '${q}.app'cd || kMDItemCFBundleIdentifier == '${q}'c)`])
      : ''
  ])
  for (const a of running) if (fold(a.name) === want || fold(a.bundle) === want || (a.path && fold(basename(a.path)) === want)) found.add(a.bundle)
  for (const b of await Promise.all(paths.split('\n').filter(Boolean).slice(0, 40).map(bundleOf))) if (b) found.add(b)
  return [...found]
}

/** 같은 앱을 연달아 조작할 때 다시 찾지 않게 잠깐 기억한다 */
export function cachedResolver(lookup: AppResolver = lookupApp, ttlMs = 10_000): AppResolver {
  const memo = new Map<string, { at: number; ids: string[] }>()
  return async (app) => {
    const hit = memo.get(app)
    if (hit && Date.now() - hit.at < ttlMs) return hit.ids
    const ids = await lookup(app)
    if (memo.size > 200) memo.clear()
    if (ids.length) memo.set(app, { at: Date.now(), ids })
    return ids
  }
}
