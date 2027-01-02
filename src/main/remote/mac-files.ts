// 연결한 다른 맥에 프로젝트 폴더의 파일을 보여 준다 (읽기만). 권한 검사는 mac-scope.ts와 server.ts가 부를 때마다 한다.
// 요청 경로와 링크를 푼 실제 경로를 모두 본다. 폴더 밖, 숨김, 비밀 파일, 보호된 위치는 목록에서도 빼고 읽기도 막는다.
import { constants as C } from 'node:fs'
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import type { MacDir, MacEntryKind } from '@shared/mac-remote'
import { badSegs, inKeyDir, isSecretName, openRoots, relUnder } from '../file-roots'
import { isKeyFile, KEY_DIR, protectedPlace } from '../read-guard'

/** 한 번에 주는 크기. 답은 base64라 1/3이 더 붙는다 */
export const CHUNK = 512 * 1024
const MAX_LIST = 2000
const MAX_PATH = 2000

/** 로그인·접속 정보가 든 파일. 점으로 시작하지 않는 .env 꼴도 여기서 본다 */
const LOGIN_NAME = /(?:^|\.)env(?:\.[^/]*)?$|^(?:auth|token|cookies?|oauth[^.]*|client[-_]secret[^.]*|credentials?)\.[^/]+$|^kubeconfig|\.(?:ovpn|tfstate|tfvars|kubeconfig|agekey|asc|gpg)(?:\.backup)?$/i
// eslint-disable-next-line no-control-regex
const ODD_NAME = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/

export class MacFileError extends Error {
  constructor(readonly code: 'blocked' | 'missing' | 'changed', message: string) {
    super(message)
  }
}
const blocked = () => new MacFileError('blocked', '이 파일은 다른 맥에서 볼 수 없어요')
const missing = () => new MacFileError('missing', '파일이나 폴더를 찾지 못했어요')

/** 이름만 보고 뺄 것인가 */
const hiddenName = (name: string): boolean => name.startsWith('.') || ODD_NAME.test(name) || KEY_DIR.test(name) || isKeyFile(name) || isSecretName(name) || LOGIN_NAME.test(name)

export interface MacFilesDeps {
  projects(): { id: string; name: string; path: string }[]
  home?: string
}

export class MacFiles {
  constructor(private d: MacFilesDeps) {}

  /** 검사를 지난 실제 경로. rel이 ''이면 프로젝트 폴더 */
  private async at(project: unknown, rel: unknown): Promise<{ root: string; path: string }> {
    if (typeof project !== 'string' || typeof rel !== 'string' || rel.length > MAX_PATH || rel.includes('\0')) throw blocked()
    const p = this.d.projects().find((x) => x.id === project)
    if (!p) throw missing()
    if (!openRoots([p], this.d.home).length) throw blocked()
    const root = p.path
    this.check(root, rel)
    let real: string
    try {
      real = await realpath(join(root, rel))
    } catch {
      throw missing()
    }
    const inside = relUnder(root, real)
    if (inside === null) throw blocked()
    this.check(root, inside)
    return { root, path: real }
  }

  private check(root: string, rel: string): void {
    if (rel === '') return
    const segs = rel.split(sep)
    if (rel.startsWith(sep) || badSegs(rel) || segs.some(hiddenName) || inKeyDir(join(root, rel)) || protectedPlace(join(root, rel))) throw blocked()
  }

  list = async (project: unknown, rel: unknown): Promise<MacDir> => {
    const { root, path } = await this.at(project, rel)
    const all = await readdir(path, { withFileTypes: true }).catch(() => {
      throw missing()
    })
    const seen = all.filter((e) => !hiddenName(e.name))
    let hidden = all.length - seen.length
    // 폴더 먼저. 너무 많으면 앞에서부터 보이고 나머지는 수만 알린다
    seen.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name, 'ko', { numeric: true }))
    const entries: MacDir['entries'] = []
    for (const e of seen.slice(0, MAX_LIST)) {
      const full = join(path, e.name)
      try {
        const real = e.isSymbolicLink() ? await realpath(full) : full
        const inside = relUnder(root, real)
        if (inside === null) throw blocked()
        this.check(root, inside)
        const st = await lstat(real)
        const kind: MacEntryKind | null = st.isDirectory() ? 'dir' : st.isFile() && st.nlink === 1 ? 'file' : null
        if (!kind) throw blocked()
        entries.push({ name: e.name, kind, size: kind === 'file' ? st.size : 0, mtime: Math.round(st.mtimeMs) })
      } catch {
        hidden++
      }
    }
    entries.sort((a, b) => Number(b.kind === 'dir') - Number(a.kind === 'dir'))
    return { entries, hidden, more: Math.max(0, seen.length - MAX_LIST) }
  }

  /** 한 조각. len이 0이면 크기만. v를 주면 그 판일 때만 준다 */
  read = async (project: unknown, rel: unknown, offset: unknown, len: unknown, v?: unknown): Promise<{ size: number; mtime: number; v: string; data: string }> => {
    if (!Number.isSafeInteger(offset) || (offset as number) < 0 || !Number.isSafeInteger(len) || (len as number) < 0) throw blocked()
    const { path } = await this.at(project, rel)
    // 파이프를 열다 멈추지 않게 NONBLOCK, 검사한 뒤 링크로 바뀌었으면 열지 않게 NOFOLLOW
    const f = await open(path, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK).catch(() => {
      throw missing()
    })
    try {
      const st = await f.stat()
      if (!st.isFile() || st.nlink > 1) throw blocked()
      // 검사와 열기 사이에 중간 폴더가 바뀌었는지 본다
      const again = await this.at(project, rel)
      const now = await stat(again.path).catch(() => null)
      if (again.path !== path || now?.ino !== st.ino || now.dev !== st.dev) throw blocked()
      const ver = `${st.size}-${Math.round(st.mtimeMs)}-${st.ino}`
      if (v !== undefined && v !== null && v !== ver) throw new MacFileError('changed', '받는 사이에 파일이 바뀌었어요. 다시 받아 주세요')
      const buf = Buffer.alloc(Math.max(0, Math.min(len as number, CHUNK, st.size - (offset as number))))
      const { bytesRead } = buf.length ? await f.read(buf, 0, buf.length, offset as number) : { bytesRead: 0 }
      return { size: st.size, mtime: Math.round(st.mtimeMs), v: ver, data: buf.subarray(0, bytesRead).toString('base64') }
    } finally {
      await f.close()
    }
  }
}
