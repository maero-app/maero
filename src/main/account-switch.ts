import { chmodSync, closeSync, constants, copyFileSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, realpathSync, renameSync, unlinkSync, type Stats } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { claudeProjectDirName } from './session-restore'
import { setActiveProfile } from './profiles'
import { isProvider, type Provider } from '@shared/provider-switch'
import type { ProfilesState } from '@shared/types'

// 하던 Claude 대화를 다른 계정(프로필)에서 이어 가게 대화 기록을 복사한다.
// - 복사하는 것: projects/<폴더>/<세션id>.jsonl 과, 그 대화가 딸려 쓰는 projects/<폴더>/<세션id>/ (서브에이전트 기록, 따로 저장된 긴 도구 결과)뿐이다.
//   로그인 정보와 설정 파일은 이 자리에 없고, 다른 자리는 읽지도 쓰지도 않는다.
// - 원본은 고치지 않는다. 받는 쪽에 예전 사본이 있으면 새 사본에 그 내용이 다 들어 있을 때만 바꾸고, 아니면 옆에 남긴다.
// - 임시 파일에 쓴 뒤 이름을 바꾼다. 본 기록을 맨 마지막에 바꾸므로 중간에 끊겨도 반쪽 대화가 생기지 않는다.

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_DEPTH = 6

/**
 * AI마다 쓸 계정을 고르는 하나뿐인 길. 맥과 폰의 설정이 모두 이 함수를 부른다 (에이전트 도구에는 없다).
 * 등록된 이름만 받는다. 활성 계정을 저장하고, 열린 대화에 표시하고, 그 계정의 사용량을 바로 확인한다. 대화 기록은 여기서 옮기지 않는다.
 */
export function makeAccountSwitch(d: { chats: { accountPicked(): void }; usage: { accountChanged(agent: Provider): Promise<void> }; changed(): void }): (agent: unknown, name: unknown) => ProfilesState {
  return (agent, name) => {
    if (!isProvider(agent) || typeof name !== 'string') throw new Error('등록되지 않은 계정입니다')
    const r = setActiveProfile(agent, name)
    d.chats.accountPicked()
    d.changed()
    void d.usage.accountChanged(agent)
    return r
  }
}

export interface CopySessionRequest {
  /** 프로필 폴더. 기본 프로필은 null (~/.claude) */
  from: string | null
  to: string | null
  cwd: string
  sessionId: string
}

class Refused extends Error {}

const stat = (p: string): Stats | null => {
  try {
    return lstatSync(p)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

/** 링크가 아닌 진짜 폴더인가. 없으면 false, 링크나 파일이면 거부 */
function realDir(p: string): boolean {
  const s = stat(p)
  if (!s) return false
  if (!s.isDirectory()) throw new Refused('대화 기록 폴더가 링크이거나 폴더가 아닙니다')
  return true
}

function makeDir(p: string): void {
  if (!realDir(p)) mkdirSync(p, { mode: 0o700 })
}

/** 링크가 아닌 진짜 파일인가. 없으면 false, 링크나 폴더면 거부 */
function realFile(p: string): boolean {
  const s = stat(p)
  if (!s) return false
  if (!s.isFile()) throw new Refused('대화 기록 파일이 링크이거나 파일이 아닙니다')
  return true
}

/** old의 내용이 next의 앞부분에 그대로 들어 있는가 (이어 쓴 기록이면 예전 사본을 따로 남길 필요가 없다) */
function contains(next: string, old: string): boolean {
  const a = openSync(old, 'r')
  const b = openSync(next, 'r')
  try {
    const size = fstatSync(a).size
    if (size > fstatSync(b).size) return false
    const x = Buffer.allocUnsafe(1024 * 1024)
    const y = Buffer.allocUnsafe(1024 * 1024)
    for (let at = 0; at < size; ) {
      const n = readSync(a, x, 0, Math.min(x.length, size - at), at)
      if (!n || readSync(b, y, 0, n, at) !== n || x.compare(y, 0, n, 0, n) !== 0) return false
      at += n
    }
    return true
  } finally {
    closeSync(a)
    closeSync(b)
  }
}

/** 파일 하나를 임시 파일에 복사한 뒤 바꿔 끼운다. 예전 사본의 내용을 잃게 되면 먼저 <이름>.maero-<시각>으로 남긴다 */
function copyFile(src: string, dst: string): void {
  const had = realFile(dst)
  const tmp = `${dst}.${randomUUID()}.tmp`
  try {
    copyFileSync(src, tmp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
    chmodSync(tmp, 0o600)
    if (had && !contains(tmp, dst)) linkSync(dst, `${dst}.maero-${Date.now()}-${randomUUID().slice(0, 8)}`)
    renameSync(tmp, dst)
  } catch (e) {
    try {
      unlinkSync(tmp)
    } catch {
      /* 만들기 전에 실패했다 */
    }
    throw e
  }
}

/** 딸린 폴더. 링크와 특수 파일은 건너뛰고, 우리가 남긴 예전 사본도 다시 옮기지 않는다 */
function copyTree(src: string, dst: string, depth = 0): void {
  if (depth > MAX_DEPTH) return
  makeDir(dst)
  for (const e of readdirSync(src, { withFileTypes: true })) {
    if (e.isDirectory()) copyTree(join(src, e.name), join(dst, e.name), depth + 1)
    else if (e.isFile() && !/\.(?:tmp|maero-\d+-[0-9a-f]{8})$/.test(e.name)) copyFile(join(src, e.name), join(dst, e.name))
  }
}

/** 이 대화의 기록이 있는 projects 아래 폴더 이름. CLI의 이름 규칙이 우리와 다르면(긴 경로 등) 세션 id로 찾는다 */
function findFolder(projects: string, cwd: string, file: string): string | null {
  if (!realDir(projects)) return null
  const guess = claudeProjectDirName(cwd)
  if (realDir(join(projects, guess)) && realFile(join(projects, guess, file))) return guess
  let best: { name: string; at: number } | null = null
  for (const e of readdirSync(projects, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    const s = stat(join(projects, e.name, file))
    if (s?.isFile() && (!best || s.mtimeMs > best.at)) best = { name: e.name, at: s.mtimeMs }
  }
  return best?.name ?? null
}

/** 이 계정 폴더(기본 프로필은 null)에 이어 갈 기록 파일이 있는가 */
export function hasClaudeSession(home: string | null, cwd: string, sessionId: string): boolean {
  try {
    return SESSION_ID.test(sessionId) && !!findFolder(join(realpathSync(home ?? join(homedir(), '.claude')), 'projects'), cwd, `${sessionId}.jsonl`)
  } catch {
    return false
  }
}

/** 대화 기록을 다른 프로필의 같은 자리로 복사한다. 실패해도 원본과 받는 쪽의 예전 기록은 그대로다 */
export function copyClaudeSession(q: CopySessionRequest): { ok: true } | { ok: false; reason: string } {
  try {
    if (!SESSION_ID.test(q.sessionId)) throw new Refused('대화 id의 형식이 올바르지 않습니다')
    const home = (dir: string | null): string => {
      const p = dir ?? join(homedir(), '.claude')
      // 프로필 폴더 자체는 사용자가 링크로 둘 수 있다. 그 안에서는 링크를 따라가지 않는다
      if (!stat(p)) throw new Refused('고른 계정의 폴더가 없습니다. 먼저 로그인해 주세요')
      return realpathSync(p)
    }
    const from = join(home(q.from), 'projects')
    const to = join(home(q.to), 'projects')
    if (from === to) throw new Refused('두 계정이 같은 폴더를 씁니다')
    const file = `${q.sessionId}.jsonl`
    const folder = findFolder(from, q.cwd, file)
    if (!folder) throw new Refused('지금 계정에서 이 대화의 기록 파일을 찾지 못했습니다')
    makeDir(to)
    makeDir(join(to, folder))
    const extra = stat(join(from, folder, q.sessionId))
    if (extra?.isDirectory()) copyTree(join(from, folder, q.sessionId), join(to, folder, q.sessionId))
    copyFile(join(from, folder, file), join(to, folder, file))
    return { ok: true }
  } catch (e) {
    if (e instanceof Refused) return { ok: false, reason: e.message }
    const code = (e as NodeJS.ErrnoException).code
    console.error('[account-switch]', code ?? 'error')
    return { ok: false, reason: code === 'ENOSPC' ? '디스크 공간이 모자랍니다' : '대화 기록을 복사하지 못했습니다' }
  }
}
