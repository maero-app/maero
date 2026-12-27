import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants, chmodSync, copyFileSync, existsSync, lstatSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, join, sep } from 'node:path'
import { DATA_DIR, DEFAULT_CWD, ensureDir } from './paths'
import { SECRET_PATH } from './permission-policy'
import { safeName } from '@shared/attachments'

/**
 * 에이전트 브라우저의 파일 주고받기 규칙.
 * - 내려받기: 정한 폴더 하나에만, 이름의 경로 조작을 막고, 임시 이름(.part)으로 받아 macOS 격리 속성을 붙인 뒤에 제 이름으로 바꾼다. 열거나 실행하지 않는다.
 * - 올리기: 묻지 않는다. 보호 경로·숨김 폴더·비밀 파일은 막고, 심볼릭 링크의 실제 경로로 판정한다.
 *   검사한 내용과 보내는 내용이 같도록 사본을 떠서 그 사본을 보낸다.
 */
export const DOWNLOAD_DIR = process.env.MAERO_HOME ? join(DATA_DIR, 'browser-downloads') : join(DEFAULT_CWD, 'browser-downloads')
export const MAX_DOWNLOAD_BYTES = 1024 ** 3
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024
export const MAX_UPLOAD_FILES = 5
const STAGE_DIR = join(DATA_DIR, 'run', 'uploads')
const STAGE_KEEP_MS = 60 * 60_000

/** 내려받기 폴더. 심볼릭 링크로 바뀌어 있으면 쓰지 않는다 */
export function downloadDir(dir = DOWNLOAD_DIR): string {
  ensureDir(dir)
  if (lstatSync(dir).isSymbolicLink()) throw new Error('내려받기 폴더가 다른 곳을 가리키는 링크라서 저장하지 않았습니다')
  return dir
}

/** 폴더 안의 겹치지 않는 저장 경로. 이름의 경로 구분자·앞쪽 점은 safeName이 없앤다. taken은 지금 받는 중인 경로 */
export function downloadPath(name: string, dir: string, taken: ReadonlySet<string> = new Set()): string {
  const safe = safeName(name.normalize('NFC'))
  const ext = extname(safe)
  const stem = ext ? safe.slice(0, -ext.length) : safe
  for (let i = 0; i < 1000; i++) {
    const p = join(dir, i ? `${stem} (${i})${ext}` : safe)
    if (!p.startsWith(dir + sep)) break
    if (!taken.has(p) && !existsSync(p) && !existsSync(p + '.part')) return p
  }
  throw new Error('저장할 파일 이름을 정하지 못했습니다')
}

/** macOS 격리 속성을 붙인다 (열 때 Gatekeeper가 확인하게). Electron은 스스로 붙이지 않는다 */
export function quarantine(path: string): Promise<void> {
  const value = `0081;${Math.floor(Date.now() / 1000).toString(16)};Maero;${randomUUID().toUpperCase()}`
  return new Promise((res, rej) => execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', value, path], (e) => (e ? rej(new Error('격리 속성을 붙이지 못했습니다')) : res())))
}

/** 이름이 열쇠·자격 증명인 파일 */
const KEY_FILE = /\.(pem|key|p8|p12|pfx|jks|keystore|kdbx|keychain(-db)?|ovpn|asc|gpg|netrc)$|^(id_(rsa|dsa|ecdsa|ed25519)|authorized_keys|known_hosts|secrets?\.(md|json|ya?ml|toml|txt)|credentials?([._-].*)?|service-?account.*\.json|cookies(\.sqlite|\.binarycookies)?|login data|browser-(history|bookmarks)\.json)$/i

/**
 * 올려도 되는 파일인지 본다. 통과하면 실제 경로와 크기, 아니면 던진다.
 * 요청한 경로와 심볼릭 링크를 푼 실제 경로를 둘 다 검사한다.
 */
export function checkUpload(path: string, home = homedir()): { real: string; name: string; size: number } {
  const shown = basename(path) || path.slice(0, 60)
  if (!path.startsWith('/')) throw new Error(`절대 경로가 필요합니다: ${shown}`)
  let real: string
  try {
    real = realpathSync.native(path)
  } catch {
    throw new Error(`파일이 없습니다: ${shown}`)
  }
  const homeReal = existsSync(home) ? realpathSync.native(home) : home
  const roots = [homeReal, '/private/tmp', '/private/var/folders', '/Volumes']
  const under = (p: string, dir: string) => p.toLowerCase().startsWith(dir.toLowerCase() + sep)
  const no = (why: string): never => {
    throw new Error(`${shown}: ${why} 승인으로도 올리지 않습니다`)
  }
  if (!roots.some((r) => under(real, r))) no('사용자 폴더 밖의 파일이라')
  if (under(real, join(homeReal, 'Library'))) no('앱 데이터가 든 라이브러리 폴더의 파일이라')
  for (const p of [path, real]) {
    if (p.split(sep).some((s) => s.startsWith('.') && s !== '.' && s !== '..')) no('숨김 폴더·숨김 파일이라')
    if (SECRET_PATH.test(p) || KEY_FILE.test(basename(p))) no('비밀값·열쇠가 들었을 수 있는 파일이라')
  }
  const st = statSync(real)
  if (!st.isFile()) no('보통 파일이 아니라')
  if (st.size > MAX_UPLOAD_BYTES) throw new Error(`${shown}: 파일이 너무 큽니다 (최대 ${MAX_UPLOAD_BYTES / 1024 / 1024}MB)`)
  return { real, name: basename(path), size: st.size }
}

/** 보낼 사본을 뜬다. 승인 카드의 크기와 실제로 보내는 파일이 이 사본으로 묶인다. 오래된 사본은 지운다 */
export function stageUpload(f: { real: string; name: string }, dir = STAGE_DIR): { path: string; size: number } {
  sweepStaged(dir)
  const own = join(ensureDir(dir), randomUUID())
  ensureDir(own)
  chmodSync(dir, 0o700)
  chmodSync(own, 0o700)
  const path = join(own, f.name)
  copyFileSync(f.real, path, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL)
  chmodSync(path, 0o600)
  // 검사한 뒤에 그 자리가 링크로 바뀌었으면 보내지 않는다
  if (realpathSync.native(f.real) !== f.real) {
    dropStaged(path)
    throw new Error(`${f.name}: 확인하는 동안 파일이 바뀌었습니다`)
  }
  return { path, size: statSync(path).size }
}

export function dropStaged(path: string): void {
  rmSync(join(path, '..'), { recursive: true, force: true })
}

/** 한 시간 지난 사본을 지운다 (페이지가 나중에 읽을 수 있어 바로 지우지 않는다) */
function sweepStaged(dir: string): void {
  try {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n)
      if (/^[0-9a-f-]{36}$/.test(n) && Date.now() - statSync(p).mtimeMs > STAGE_KEEP_MS) rmSync(p, { recursive: true, force: true })
    }
  } catch {
    /* 아직 폴더가 없음 */
  }
}
