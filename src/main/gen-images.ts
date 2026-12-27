// 에이전트가 만든 이미지 파일 검사. Codex는 생성한 이미지를 <CODEX_HOME>/generated_images/<thread_id>/<항목 id>.png 로 저장한다.
// 허용 폴더(루트) 안의 이미지 파일만 통과시킨다: realpath로 심볼릭 링크·".." 탈출을 막고, 확장자·크기·머리 바이트까지 본다.
import { lstatSync, openSync, readdirSync, readFileSync, readSync, closeSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { ATTACH_ROOT, sniffImage } from './attachments'
import { badSegs, inKeyDir, isSecretName, openRoots, relUnder, type ProjectRoot } from './file-roots'
import { realPath } from './guard-files'
import { WORK_DIR_PARTS } from '@shared/identity'
import type { ChatEvent } from '@shared/types'

export const MAX_GEN_IMAGE_BYTES = 30 * 1024 * 1024
const EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])

/** Codex 이미지 폴더: 프로필의 CODEX_HOME이 있으면 그 안, 없으면 ~/.codex */
export const codexImageRoot = (env?: Record<string, string | undefined>): string => join(env?.CODEX_HOME || join(homedir(), '.codex'), 'generated_images')

/** agy(Gemini) 대화별 산출물 폴더: 이미지 생성 하위 에이전트가 brain/<대화 id>/ 에 저장한다. 인증 파일이 있는 ~/.gemini 자체는 허용하지 않는다 */
export const agyBrainRoot = (home = homedir()): string => join(home, '.gemini', 'antigravity-cli', 'brain')

/** 기본 허용 폴더: 기본 작업 폴더, 첨부 폴더, Codex·agy 이미지 폴더 (이 안에서도 실제 이미지 파일만 통과) */
export const defaultImageRoots = (home = homedir()): string[] => [join(home, ...WORK_DIR_PARTS), ATTACH_ROOT, codexImageRoot(), agyBrainRoot(home)]

const roots = new Set<string>(defaultImageRoots())

let projectRoots: () => readonly ProjectRoot[] = () => []
/** 등록된 프로젝트 폴더도 허용한다. 검사할 때마다 목록을 다시 부르므로 추가·빼기가 바로 반영된다 */
export function setProjectImageRoots(list: () => readonly ProjectRoot[]): void {
  projectRoots = list
}

/** 프로젝트 폴더 안: 숨김 경로·키 폴더·비밀 파일 이름은 이미지여도 주지 않는다 */
const inProject = (path: string): boolean => {
  const real = realPath(path) // 디스크에 적힌 표기(대소문자·한글 조합)로 비교한다
  if (inKeyDir(real) || isSecretName(basename(real))) return false
  const rels = openRoots(projectRoots()).map((r) => relUnder(r.path, real)).filter((r) => !!r) as string[]
  return rels.length > 0 && !rels.some(badSegs)
}

/** 이 폴더 아래의 이미지를 허용한다 (폴더가 아직 없어도 된다) */
export function addImageRoot(dir: string): void {
  roots.add(dir)
}

/** 에이전트 작업 폴더를 허용한다. 홈 아래 한 단계 이상 깊은 곳만 받고, 숨김 폴더(.ssh 등)·Library는 거부한다 (홈 전체·루트를 열지 않는다) */
export function addWorkspaceRoot(cwd: string, home = homedir()): boolean {
  if (!cwd || !isAbsolute(cwd) || cwd.includes('\0')) return false
  const dir = resolve(cwd)
  const rel = relative(home, dir)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return false
  const segs = rel.split(sep)
  if (segs[0] === 'Library' || segs.some((x) => x.startsWith('.'))) return false
  roots.add(dir)
  return true
}

export function clearImageRootsForTest(): void {
  roots.clear()
}

/** 허용된 폴더 안의 실제 이미지 파일이면 realpath, 아니면 null */
export function checkImage(path: string): string | null {
  if (!path || path.includes('\0') || !EXT.has(extname(path).toLowerCase())) return null
  let real: string
  try {
    real = realpathSync(path)
    const st = statSync(real)
    if (!st.isFile() || st.size === 0 || st.size > MAX_GEN_IMAGE_BYTES) return null
  } catch {
    return null
  }
  const inside = [...roots].some((r) => {
    try {
      return real.startsWith(realpathSync(r) + sep)
    } catch {
      return false
    }
  })
  if (!inside && !inProject(real)) return null
  const head = Buffer.alloc(16)
  let fd = -1
  try {
    fd = openSync(real, 'r')
    readSync(fd, head, 0, 16, 0)
  } catch {
    return null
  } finally {
    if (fd >= 0) closeSync(fd)
  }
  return sniffImage(head) ? real : null
}

/** Gemini 이미지 폴더: 작업 폴더 아래 nanobanana-output(이미지 확장)·generated_images. ~/.gemini(인증 파일)는 절대 넣지 않는다 */
export const geminiImageRoots = (cwd: string): string[] => ['nanobanana-output', 'generated_images'].map((d) => join(cwd, d))

const MAX_TEXT_IMAGES = 8
/** 글에 이미지 확장자가 있는지 (경로 정규식을 돌리기 전 빠른 거르기) */
export const mentionsImage = (text: string): boolean => /\.(?:png|jpe?g|webp|gif)/i.test(text)
// 글 속 경로 후보: 절대(/…)·홈(~/…)·상대(./… 또는 폴더/파일)·file:// 주소. 앞이 경로 문자나 ':'이면(예: https://…) 건너뛴다
const PATH_RE = /(?<![^\s"'`()<>[\],;=])(?:file:\/\/)?[^\s"'`()<>[\]:*?|]+?\.(?:png|jpe?g|webp|gif)(?![\w/])/gi

/** 응답 글·도구 출력 안에 적힌 이미지 경로(존재하고 허용 폴더 안인 것만, 중복 제거). 상대 경로는 baseDir 기준 */
export function imagePathsInText(text: string, baseDir?: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(PATH_RE)) {
    let p = m[0].replace(/^file:\/\//i, '')
    try {
      if (m[0].toLowerCase().startsWith('file://')) p = decodeURIComponent(p)
    } catch {
      continue
    }
    if (p.startsWith('~/')) p = join(homedir(), p.slice(1))
    else if (!p.startsWith('/')) {
      if (!baseDir) continue
      p = join(baseDir, p)
    }
    const real = checkImage(p)
    if (real && !out.includes(real)) out.push(real)
    if (out.length >= MAX_TEXT_IMAGES) break
  }
  return out
}

/** 저장된 채팅을 다시 열 때: 기록 파일은 글만 남기므로 답 글에 적힌 이미지를 그 답 바로 뒤에 image 이벤트로 끼운다 */
export function withTextImages(events: ChatEvent[], cwd: string): ChatEvent[] {
  addWorkspaceRoot(cwd)
  const seen = new Set<string>()
  return events.flatMap((e, i): ChatEvent[] => {
    if (e.type !== 'text' || !mentionsImage(e.text)) return [e]
    const imgs = imagePathsInText(e.text, cwd).filter((p) => !seen.has(p) && seen.add(p))
    return [e, ...imgs.map((p): ChatEvent => ({ type: 'image', id: `log-${i}:${basename(p)}`, name: basename(p), path: p }))]
  })
}

/**
 * 저장된 Codex 채팅을 다시 열 때: 답 글에 경로를 적지 않은 그림도 보이게, 세션의 이미지 폴더에 남은 파일을 만든 시각 자리에 끼운다.
 * 이미 나온 그림은 건너뛴다. 시각이 없는 옛 메시지는 앞 메시지와 같은 때로 본다.
 */
export function withSavedImages(events: ChatEvent[], root: string, sessionId?: string): ChatEvent[] {
  if (!sessionId || !/^[\w-]+$/.test(sessionId)) return events
  addImageRoot(root)
  const dir = join(root, sessionId)
  const shown = new Set(events.flatMap((e) => (e.type === 'image' ? [e.path] : [])))
  let files: { path: string; at: number }[]
  try {
    files = readdirSync(dir).flatMap((n) => {
      const path = checkImage(join(dir, n))
      return path && !shown.has(path) ? [{ path, at: statSync(path).mtimeMs }] : []
    })
  } catch {
    return events
  }
  files.sort((a, b) => a.at - b.at || (a.path < b.path ? -1 : 1))
  const out: ChatEvent[] = []
  const put = (f: { path: string }) => out.push({ type: 'image', id: `saved:${basename(f.path)}`, name: basename(f.path), path: f.path })
  for (const e of events) {
    const at = 'at' in e && typeof e.at === 'number' ? e.at : 0
    // 첫 메시지보다 앞에는 두지 않는다 (복사하며 시각이 바뀐 파일)
    while (at && out.length && files.length && files[0].at < at) put(files.shift()!)
    out.push(e)
  }
  files.forEach(put)
  return out
}

/** PC 채팅용: 허용된 이미지를 data URL로 읽는다 (렌더러는 파일을 직접 못 읽는다). 허용 밖이면 null */
export function readImageDataUrl(path: string): string | null {
  const real = typeof path === 'string' ? checkImage(path) : null
  if (!real) return null
  try {
    const buf = readFileSync(real)
    const mime = sniffImage(buf.subarray(0, 16))
    return mime ? `data:${mime};base64,${buf.toString('base64')}` : null
  } catch {
    return null
  }
}

/** 이 시각(ms) 이후 만들어진 이미지 파일을 폴더 아래(깊이 3)까지 훑어 오래된 것부터 돌려준다. 허용 폴더 검사는 checkImage가 한다 */
export function newImagesSince(dirs: string[], sinceMs: number, limit = MAX_TEXT_IMAGES): string[] {
  const found: { p: string; t: number }[] = []
  const walk = (d: string, depth: number) => {
    let names: string[]
    try {
      names = readdirSync(d)
    } catch {
      return
    }
    for (const n of names) {
      // 숨김 항목(agy의 .tempmediaStorage·.user_uploaded 등 중간 파일·사용자 첨부)은 새 그림으로 보지 않는다
      if (n.startsWith('.')) continue
      const p = join(d, n)
      try {
        const st = lstatSync(p)
        if (st.isSymbolicLink()) continue
        if (st.isDirectory()) depth < 3 && walk(p, depth + 1)
        else if (EXT.has(extname(n).toLowerCase()) && Math.max(st.mtimeMs, st.birthtimeMs) >= sinceMs) found.push({ p, t: st.mtimeMs })
      } catch {
        /* 사라진 파일은 건너뛴다 */
      }
    }
  }
  for (const d of dirs) walk(d, 0)
  return found.sort((a, b) => a.t - b.t).map((f) => f.p).filter((p) => checkImage(p)).slice(-limit)
}

/** 이미지 생성 옵션을 켠 메시지에 붙이는 지시문. 지원하지 않는 에이전트는 null */
export function imageGenInstruction(agent: string): string | null {
  if (agent === 'codex')
    return '\n\n[이미지 생성 요청]\n이 메시지는 이미지 생성 요청이다. 내장 image_gen(이미지 생성) 도구로 이미지를 만들고, 만든 뒤 저장된 파일 경로를 답변에 한 줄로 적을 것.\n[/이미지 생성 요청]'
  if (agent === 'gemini')
    return '\n\n[이미지 생성 요청]\n이 메시지는 이미지 생성 요청이다. 이미지 생성 도구(nanobanana 등 확장)를 쓴다. API 키를 직접 다루거나 REST로 직접 호출하지는 말 것. 구독 이미지 한도 초과(429·RESOURCE_EXHAUSTED)면 한도가 풀리는 때를 알리고 멈출 것. 결과 파일은 작업 폴더의 nanobanana-output/ 폴더에 .png로 저장하고, 저장한 경로를 답변에 한 줄로 적을 것.\n[/이미지 생성 요청]'
  return null
}

export const imageName = (path: string): string => basename(path)
