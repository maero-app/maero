// 폰 채팅의 작업 결과물 보기(HTML·이미지·PDF·마크다운). 에이전트 답에 적힌 파일 경로(기본 작업 폴더와 등록된 프로젝트 아래)를 카드로 붙이고,
// 누르면 전체 화면 뷰어(artifact-client.ts)가 연다.
//
// 보안 설계:
// - 허용 루트는 기본 작업 폴더와 지금 등록된 프로젝트 폴더(file-roots.ts)다. 요청마다 목록을 다시 보므로 프로젝트를 빼면 이미 준 토큰도 막힌다.
// - 파일은 루트의 실경로(realpath) 안, 숨김 경로(.git·.env·.claude 등)·키 폴더(signing 등)·비밀 파일 이름이 아닌 것, 허용 확장자만 준다.
//   입력 경로와 실경로 모두를 검사하므로 심볼릭 링크·".."로 밖이나 숨김 폴더를 가리킬 수 없다.
// - 폰은 로그인된 WebSocket RPC(artifact.cards / artifact.open)로만 URL을 받는다. URL은 /av/<토큰>/<파일> 꼴이고
//   토큰은 루트·범위(파일 하나 또는 HTML 폴더)·만료 시각을 HMAC으로 서명한 것이다 (키는 실행마다 새로 만든다, 15분).
//   sandbox iframe 안의 페이지는 쿠키를 보내지 못하므로 이 토큰이 그 요청의 유일한 인증이다.
// - HTML은 신뢰하지 않는다: 응답 CSP의 sandbox allow-scripts(allow-same-origin 없음)로 고유하지 않은 출처(opaque)에서 돌고,
//   폰 앱 쿠키·승인·채팅 API에 닿을 수 없다. 네트워크는 자기 토큰 경로(<출처>/av/<토큰>/)만 허용하고 외부 요청은 CSP가 막는다.
//   뷰어 iframe도 sandbox="allow-scripts"로 한 번 더 감싼다. 주소를 직접 열어도 CSP sandbox가 그대로 걸린다.
import { execFile } from 'node:child_process'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, normalize, relative, sep } from 'node:path'
import { sniffImage } from '../attachments'
import { badSegs, inKeyDir, isSecretName, openRoots, relUnder, type ProjectRoot } from '../file-roots'
import { DATA_DIR, DEFAULT_CWD } from '../paths'

export type ArtifactKind = 'html' | 'image' | 'pdf' | 'md'

/** 폰 카드·뷰어가 받는 정보. 로컬 경로는 없다 (folder는 기본 작업 폴더 또는 project 폴더 기준 상대 폴더) */
export interface ArtifactInfo {
  id: string
  kind: ArtifactKind
  name: string
  folder: string
  /** 기본 작업 폴더 밖 프로젝트의 파일이면 그 프로젝트 이름 */
  project?: string
  size: number
  /** 보기 주소 (서명 토큰, 같은 출처 상대 경로) */
  url: string
  /** 내려받기 주소 (attachment) */
  dl: string
  /** 만료 시각 (ms) */
  exp: number
}

/** 카드가 붙는 확장자 */
const CARD_EXT: Record<string, ArtifactKind> = { '.html': 'html', '.htm': 'html', '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image', '.svg': 'image', '.pdf': 'pdf', '.md': 'md' }

/** HTML 폴더 안에서 주는 자원 (그 밖의 확장자는 404) */
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav'
}

export const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024
export const ARTIFACT_TTL_MS = 15 * 60_000
const MAX_CARDS = 8
const MAX_REGISTERED = 500
export const MAX_SCAN_TEXT = 200_000

export { isSecretName }

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url')

// 글 속 경로 후보: 절대(/…)·홈(~/…)·file:// 주소. 앞이 경로 문자나 ':'이면(예: https://…) 건너뛴다. 공백이 든 경로는 백틱으로 감싼 것만
const PATH_RE = /(?<![^\s"'`()<>[\],;=*])(?:file:\/\/)?(?:~\/|\/)[^\s"'`()<>[\]:*?|]*?\.(?:html?|png|jpe?g|webp|svg|pdf|md)(?![\w/])/gi
const TICK_RE = /`([^`\n]{3,400})`/g
const TICK_PATH = /^(?:file:\/\/)?(?:~\/|\/)[^`\n]*\.(?:html?|png|jpe?g|webp|svg|pdf|md)$/i

/** 글에서 결과물 경로 후보를 나온 순서대로 뽑는다 (존재·허용 검사 전, 중복 제거, ~는 home으로 푼다) */
export function artifactPathsInText(text: string, home = homedir()): string[] {
  if (typeof text !== 'string' || !text) return []
  const t = text.length > MAX_SCAN_TEXT ? text.slice(0, MAX_SCAN_TEXT) : text
  const found: { at: number; p: string }[] = []
  for (const m of t.matchAll(TICK_RE)) {
    const s = m[1].trim()
    if (TICK_PATH.test(s)) found.push({ at: m.index ?? 0, p: s })
  }
  for (const m of t.matchAll(PATH_RE)) found.push({ at: m.index ?? 0, p: m[0] })
  found.sort((a, b) => a.at - b.at)
  const out: string[] = []
  for (const { p: raw } of found) {
    let p = raw
    if (/^file:\/\//i.test(p)) {
      try {
        p = decodeURIComponent(p.slice(7))
      } catch {
        continue
      }
    }
    if (p.startsWith('~/')) p = join(home, p.slice(2))
    if (!isAbsolute(p) || p.includes('\0')) continue
    p = normalize(p)
    if (!out.includes(p)) out.push(p)
    if (out.length >= MAX_CARDS * 4) break
  }
  return out
}

export interface ServeResult {
  code: number
  type: string
  /** 오류 응답의 글. 성공(200)이면 비어 있고 file을 스트리밍으로 보낸다 */
  body: Buffer | string
  headers: Record<string, string>
  /** 보낼 파일 실경로 (서버가 createReadStream·Range로 보낸다. 한꺼번에 읽어 이벤트 루프를 막지 않는다) */
  file?: string
  size?: number
  /** 그림 축소본을 원하면 긴 변 최대 픽셀 (respond()가 처리한다) */
  resize?: number
}

/**
 * 그림 축소본. 폰은 Tailscale DERP 릴레이(한 TCP 줄)로 붙는 일이 많아 큰 PNG 여러 장이 WebSocket 응답을 수십 초 막는다.
 * - ?w=N: 명시 요청 (카드 썸네일 등). 단계로 올림해 캐시 종류를 묶는다.
 * - HTML 폴더 범위 안 페이지가 <img>로 부른 그림(Sec-Fetch-Dest: image): 자동으로 AUTO_SIDE. 원본은 ?dl=1(내려받기)·fetch로 그대로 받는다.
 */
export const THUMB_STEPS = [160, 320, 640, 1280, 1920]
export const AUTO_SIDE = 1280
/** 이보다 작고 긴 변도 작으면 원본 그대로 */
const THUMB_MIN_BYTES = 200 * 1024
const RASTER = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const MAX_THUMB_FILES = 400

export function thumbStep(w: string | null): number {
  const n = Number(w)
  if (!w || !Number.isFinite(n) || n <= 0) return 0
  return THUMB_STEPS.find((x) => x >= n) ?? THUMB_STEPS[THUMB_STEPS.length - 1]
}

/** 같은 시각에 도는 sips 수 제한 (CPU·메모리) */
class Gate {
  private n = 0
  private q: (() => void)[] = []
  constructor(private max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.n >= this.max) await new Promise<void>((r) => this.q.push(r))
    this.n++
    try {
      return await fn()
    } finally {
      this.n--
      this.q.shift()?.()
    }
  }
}

const run = (cmd: string, args: string[]): Promise<string> =>
  new Promise((res, rej) => execFile(cmd, args, { timeout: 20_000, maxBuffer: 1 << 20 }, (e, out) => (e ? rej(e) : res(String(out)))))

interface Root {
  real: string
  /** 토큰에 적는 짧은 표식 (경로를 드러내지 않는다) */
  tag: string
  /** 프로젝트 루트면 그 이름, 기본 루트면 없음 */
  project?: string
}

interface Scope {
  root: Root
  /** 루트 기준 상대 경로 (파일 또는 폴더) */
  rel: string
  file: boolean
  exp: number
}

export interface ArtifactStoreOptions {
  /** 허용 루트 (기본 작업 폴더) */
  root?: string
  /** 지금 등록된 프로젝트 폴더. 요청마다 부른다 */
  projects?: () => readonly ProjectRoot[]
  /** 서명 키 (기본 실행마다 무작위 32바이트) */
  key?: Buffer
  now?: () => number
  ttlMs?: number
  /** 그림 축소본 캐시 폴더 (기본 데이터 폴더의 cache/av-img) */
  cacheDir?: string
  /** 그림 축소 (기본 macOS sips). null을 돌려주면 원본을 보낸다 */
  shrink?: (src: string, out: string, side: number) => Promise<{ file: string; type: string } | null>
}

export class ArtifactStore {
  readonly root: string
  /** 앱이 켜질 때 index.ts가 프로젝트 목록을 연결한다 */
  projects: () => readonly ProjectRoot[]
  private key: Buffer
  private now: () => number
  private ttl: number
  private reg = new Map<string, string>()
  private cacheDir: string
  private shrink: NonNullable<ArtifactStoreOptions['shrink']>
  private gate = new Gate(2)
  private pending = new Map<string, Promise<{ file: string; type: string } | null>>()
  private made = 0

  constructor(o: ArtifactStoreOptions = {}) {
    this.root = o.root ?? DEFAULT_CWD
    this.projects = o.projects ?? (() => [])
    this.key = o.key ?? randomBytes(32)
    this.now = o.now ?? Date.now
    this.ttl = o.ttlMs ?? ARTIFACT_TTL_MS
    this.cacheDir = o.cacheDir ?? join(DATA_DIR, 'cache', 'av-img')
    this.shrink = o.shrink ?? sipsShrink
  }

  /** 허용 루트: 기본 루트 먼저, 다음은 깊은(좁은) 프로젝트부터 */
  private roots(): Root[] {
    const out: Root[] = []
    const tag = (real: string) => createHmac('sha256', this.key).update('root\0').update(real).digest('hex').slice(0, 12)
    try {
      const real = realpathSync.native(this.root)
      out.push({ real, tag: tag(real) })
    } catch {
      /* 기본 작업 공간이 없어도 프로젝트는 연다 */
    }
    const list = openRoots(this.projects()).sort((a, b) => b.path.length - a.path.length)
    for (const p of list) if (!out.some((r) => r.real === p.path)) out.push({ real: p.path, tag: tag(p.path), project: p.name })
    return out
  }

  /**
   * 루트 안의 허용 파일이면 { real, rel, root }. exts는 허용 확장자 목록(카드면 CARD_EXT, 폴더 자원이면 MIME).
   * 입력 경로와 실경로 모두 숨김 조각·키 폴더·비밀 이름을 검사한다. 루트가 겹치면 어느 하나에서라도 숨김이면 거부한다
   * (숨김 폴더 밖의 넓은 루트에서 막힌 파일이 다른 루트로 열리지 않게).
   */
  check(path: string, exts: Record<string, unknown> = CARD_EXT, roots = this.roots()): { real: string; rel: string; size: number; root: Root } | null {
    if (typeof path !== 'string' || !path || path.includes('\0') || !isAbsolute(path)) return null
    const lex = normalize(path)
    let real: string
    let size: number
    try {
      real = realpathSync.native(lex)
      const st = statSync(real)
      if (!st.isFile() || st.size > MAX_ARTIFACT_BYTES) return null
      size = st.size
    } catch {
      return null
    }
    // 입력 경로가 루트(표기 그대로 또는 실경로) 아래라면 그 상대 경로에도 숨김 조각이 없어야 한다
    for (const r of new Set([normalize(this.root), ...roots.map((x) => x.real)]))
      for (const p of [lex, real]) {
        const rel = relUnder(r, p)
        if (rel && badSegs(rel)) return null
      }
    const root = roots.find((r) => relUnder(r.real, real))
    if (!root) return null
    const name = basename(real)
    if (isSecretName(name) || isSecretName(basename(lex)) || inKeyDir(real) || inKeyDir(lex)) return null
    if (!Object.prototype.hasOwnProperty.call(exts, extname(name).toLowerCase())) return null
    return { real, rel: relative(root.real, real), size, root }
  }

  // ── 서명 토큰: <만료36>.<루트12>.<범위b64u>.<f|d>.<서명22> ──

  private mac(payload: string): string {
    return createHmac('sha256', this.key).update('av2\0').update(payload).digest('base64url').slice(0, 22)
  }

  private sign(root: Root, rel: string, file: boolean, exp = this.now() + this.ttl): string {
    const payload = `${exp.toString(36)}.${root.tag}.${b64u(rel)}.${file ? 'f' : 'd'}`
    return `${payload}.${this.mac(payload)}`
  }

  /** 서명·만료가 맞고 루트가 아직 허용되면 범위, 아니면 이유 */
  verify(token: string, roots = this.roots()): Scope | { error: 'bad' | 'expired' } {
    const m = /^([0-9a-z]{1,12})\.([0-9a-f]{12})\.([A-Za-z0-9_-]{1,1400})\.([fd])\.([A-Za-z0-9_-]{22})$/.exec(token)
    if (!m) return { error: 'bad' }
    const want = Buffer.from(this.mac(`${m[1]}.${m[2]}.${m[3]}.${m[4]}`))
    const got = Buffer.from(m[5])
    if (want.length !== got.length || !timingSafeEqual(want, got)) return { error: 'bad' }
    const exp = parseInt(m[1], 36)
    if (!(exp > this.now())) return { error: 'expired' }
    const root = roots.find((r) => r.tag === m[2])
    if (!root) return { error: 'bad' }
    const rel = Buffer.from(m[3], 'base64url').toString('utf8')
    if (!rel || isAbsolute(rel) || rel.includes('\0') || badSegs(rel)) return { error: 'bad' }
    return { root, rel, file: m[4] === 'f', exp }
  }

  // ── 카드·열기 ──

  private idOf(real: string): string {
    return createHmac('sha256', this.key).update('id\0').update(real).digest('hex').slice(0, 24)
  }

  /**
   * HTML의 토큰 범위 폴더: 상대 자원(../shared 등)을 위해 HTML 폴더의 부모까지 연다. 단 루트 바로 아래 폴더보다 위로는
   * 열지 않는다 (루트 전체를 열지 않는다). HTML이 루트에 바로 있으면 파일 하나만.
   */
  static htmlScope(rel: string): { rel: string; file: boolean } {
    const dir = dirname(rel)
    if (dir === '.' || !dir) return { rel, file: true }
    const up = dirname(dir)
    return { rel: up === '.' ? dir : up, file: false }
  }

  private info({ real, rel, size, root }: { real: string; rel: string; size: number; root: Root }): ArtifactInfo {
    const name = basename(real)
    const kind = CARD_EXT[extname(name).toLowerCase()]
    const id = this.idOf(real)
    this.reg.delete(id)
    this.reg.set(id, real)
    while (this.reg.size > MAX_REGISTERED) this.reg.delete(this.reg.keys().next().value as string)
    const exp = this.now() + this.ttl
    const sc = kind === 'html' ? ArtifactStore.htmlScope(rel) : { rel, file: true }
    const tok = this.sign(root, sc.rel, sc.file, exp)
    const inner = sc.file ? name : relative(sc.rel, rel)
    const url = `/av/${tok}/${inner.split(sep).map(encodeURIComponent).join('/')}`
    const folder = dirname(rel) === '.' ? '' : dirname(rel).split(sep).join('/')
    return { id, kind, name, folder, ...(root.project !== undefined ? { project: root.project } : {}), size, url, dl: `${url}?dl=1`, exp }
  }

  /** 답 글 속 결과물 카드 (존재하고 허용된 것만, 최대 8개) */
  cards(text: unknown): ArtifactInfo[] {
    if (typeof text !== 'string') return []
    const out: ArtifactInfo[] = []
    const seen = new Set<string>()
    const paths = artifactPathsInText(text)
    const roots = paths.length ? this.roots() : []
    for (const p of paths) {
      const c = this.check(p, CARD_EXT, roots)
      if (!c || seen.has(c.real)) continue
      seen.add(c.real)
      out.push(this.info(c))
      if (out.length >= MAX_CARDS) break
    }
    return out
  }

  /** 카드 id로 새 토큰 URL을 받는다 (뷰어를 열 때마다). 등록되지 않았거나 이제 허용되지 않으면 null */
  open(id: unknown): ArtifactInfo | null {
    if (typeof id !== 'string' || !/^[0-9a-f]{24}$/.test(id)) return null
    const real = this.reg.get(id)
    const c = real ? this.check(real) : null
    return c ? this.info(c) : null
  }

  // ── GET /av/<토큰>/<경로> ──

  /**
   * 요청 하나를 처리한다. origin은 브라우저가 본 이 서버의 출처(https://이름 또는 http://주소:포트)로, CSP에 자기 토큰 경로를 적는 데 쓴다.
   * 쿠키 인증은 보지 않는다(sandbox 페이지는 쿠키를 못 보낸다). 토큰이 인증이다.
   */
  serve(method: string, pathname: string, search: URLSearchParams, origin: string, dest = ''): ServeResult {
    const fail = (code: number, msg: string): ServeResult => ({
      code,
      type: 'text/plain; charset=utf-8',
      body: msg,
      headers: { 'Content-Security-Policy': "sandbox; default-src 'none'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' }
    })
    if (method !== 'GET' && method !== 'HEAD') return fail(405, 'method not allowed')
    if (!pathname.startsWith('/av/')) return fail(404, 'not found')
    const parts = pathname.slice(4).split('/')
    const tok = parts.shift() ?? ''
    const roots = this.roots()
    const v = this.verify(tok, roots)
    if ('error' in v) return fail(v.error === 'expired' ? 410 : 403, v.error === 'expired' ? 'expired' : 'forbidden')
    let segs: string[]
    try {
      segs = parts.map((s) => decodeURIComponent(s))
    } catch {
      return fail(404, 'not found')
    }
    if (!segs.length || segs.some((s) => !s || s === '.' || s === '..' || s.startsWith('.') || /[/\\\0]/.test(s))) return fail(404, 'not found')
    let target: string
    if (v.file) {
      if (segs.length !== 1 || segs[0] !== basename(v.rel)) return fail(404, 'not found')
      target = join(v.root.real, v.rel)
    } else target = join(v.root.real, v.rel, ...segs)
    const c = this.check(target, v.file ? CARD_EXT : MIME, roots)
    // 링크로 다른 루트의 파일을 가리켜도 토큰의 루트를 벗어나면 주지 않는다
    if (!c || c.root.tag !== v.root.tag) return fail(404, 'not found')
    // 실경로도 토큰 범위 안이어야 한다 (범위 안 심볼릭 링크로 범위 밖 파일을 가리키는 것 차단)
    if (v.file ? c.rel !== v.rel : !(c.rel + sep).startsWith(v.rel + sep) || c.rel === v.rel) return fail(404, 'not found')
    const ext = extname(c.real).toLowerCase()
    const type = MIME[ext] ?? 'application/octet-stream'
    // 머리 바이트 확인: 확장자만 그림·PDF인 다른 파일을 그 형식으로 주지 않는다 (앞 16바이트만 읽는다)
    if (!headOk(ext, readHead(c.real))) return fail(404, 'not found')
    const base = `${origin}/av/${tok}/`
    const headers: Record<string, string> = {
      'Content-Security-Policy': cspFor(ext, base, origin),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'SAMEORIGIN',
      'Cache-Control': `private, max-age=${Math.max(0, Math.min(600, Math.floor((v.exp - this.now()) / 1000)))}`,
      'Content-Disposition': `${search.get('dl') ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(basename(c.real))}`
    }
    if (v.file) headers['Cross-Origin-Resource-Policy'] = 'same-origin'
    // HTML 폴더 자원: sandbox(opaque 출처) 페이지의 모듈 스크립트·글꼴은 CORS 요청이다. 쿠키 없는 공개 응답이고 토큰이 범위를 묶는다
    else headers['Access-Control-Allow-Origin'] = '*'
    // 그림 축소본: 명시 ?w=, 또는 HTML 폴더 안 페이지의 <img> (내려받기는 늘 원본)
    let resize = 0
    if (RASTER.has(ext) && !search.get('dl')) resize = thumbStep(search.get('w')) || (!v.file && dest === 'image' ? AUTO_SIDE : 0)
    if (resize) headers['Vary'] = 'Sec-Fetch-Dest'
    return { code: 200, type, body: '', headers, file: c.real, size: c.size, ...(resize ? { resize } : {}) }
  }

  /** serve() + 그림 축소본. 축소가 필요 없거나 실패하면 원본 파일 그대로 */
  async respond(method: string, pathname: string, search: URLSearchParams, origin: string, dest = ''): Promise<ServeResult> {
    const r = this.serve(method, pathname, search, origin, dest)
    if (!r.file || !r.resize) return r
    const t = await this.thumb(r.file, r.size ?? 0, r.resize).catch(() => null)
    if (!t) return r
    let size: number
    try {
      size = statSync(t.file).size
    } catch {
      return r
    }
    return { ...r, type: t.type, file: t.file, size }
  }

  /** 축소본 경로 (캐시: 실경로·크기·수정 시각·변 길이). 원본이 이미 작으면 null */
  private async thumb(real: string, size: number, side: number): Promise<{ file: string; type: string } | null> {
    let mtime: number
    try {
      mtime = statSync(real).mtimeMs
    } catch {
      return null
    }
    const id = createHash('sha256').update(`${real}\0${size}\0${mtime}\0${side}`).digest('hex').slice(0, 32)
    for (const [e, type] of [['.jpg', 'image/jpeg'], ['.png', 'image/png']] as const) {
      const f = join(this.cacheDir, id + e)
      if (existsSync(f)) return { file: f, type }
    }
    if (existsSync(join(this.cacheDir, id + '.orig'))) return null
    const p0 = this.pending.get(id)
    if (p0) return p0
    const p = this.gate
      .run(async () => {
        mkdirSync(this.cacheDir, { recursive: true, mode: 0o700 })
        const out = await this.shrink(real, join(this.cacheDir, id), side)
        if (!out) {
          // 작아서 원본을 쓰는 그림도 기억한다 (다음에 sips를 다시 부르지 않게)
          try {
            closeSync(openSync(join(this.cacheDir, id + '.orig'), 'w', 0o600))
          } catch {
            /* 캐시 실패는 무시 */
          }
          return null
        }
        if (++this.made % 50 === 0) this.prune()
        return out
      })
      .finally(() => this.pending.delete(id))
    this.pending.set(id, p)
    return p
  }

  /** 캐시가 MAX_THUMB_FILES를 넘으면 오래된 것부터 지운다 */
  private prune(): void {
    try {
      const fs = readdirSync(this.cacheDir).map((n) => {
        const f = join(this.cacheDir, n)
        return { f, t: statSync(f).mtimeMs }
      })
      if (fs.length <= MAX_THUMB_FILES) return
      fs.sort((a, b) => a.t - b.t)
      for (const x of fs.slice(0, fs.length - MAX_THUMB_FILES)) unlinkSync(x.f)
    } catch {
      /* 캐시 정리 실패는 무시 */
    }
  }
}

/**
 * macOS sips로 축소. 긴 변이 side 이하이고 파일도 작으면 null(원본 사용). 투명도가 없으면 JPEG(품질 70), 있으면 PNG.
 * 임시 이름에 쓴 뒤 옮겨 반쯤 쓴 파일을 보내지 않는다.
 */
export async function sipsShrink(src: string, outBase: string, side: number): Promise<{ file: string; type: string } | null> {
  const info = await run('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', src])
  const num = (k: string) => Number(new RegExp(`${k}: (\\d+)`).exec(info)?.[1] ?? 0)
  const w = num('pixelWidth')
  const h = num('pixelHeight')
  if (!w || !h) return null
  let bytes = 0
  try {
    bytes = statSync(src).size
  } catch {
    return null
  }
  if (Math.max(w, h) <= side && bytes <= THUMB_MIN_BYTES) return null
  const alpha = /hasAlpha: yes/.test(info)
  const ext = alpha ? '.png' : '.jpg'
  const tmp = `${outBase}.${process.pid}.${randomBytes(4).toString('hex')}${ext}`
  const args = Math.max(w, h) > side ? ['-Z', String(side)] : []
  if (!alpha) args.push('-s', 'format', 'jpeg', '-s', 'formatOptions', '70')
  else args.push('-s', 'format', 'png')
  try {
    await run('/usr/bin/sips', [...args, src, '--out', tmp])
    // 줄인 결과가 원본보다 크면 원본을 쓴다
    if (statSync(tmp).size >= bytes) {
      unlinkSync(tmp)
      return null
    }
    renameSync(tmp, outBase + ext)
  } catch {
    try {
      unlinkSync(tmp)
    } catch {
      /* 없음 */
    }
    return null
  }
  return { file: outBase + ext, type: alpha ? 'image/png' : 'image/jpeg' }
}

function readHead(path: string): Buffer {
  const b = Buffer.alloc(16)
  let fd = -1
  try {
    fd = openSync(path, 'r')
    return b.subarray(0, readSync(fd, b, 0, 16, 0))
  } catch {
    return Buffer.alloc(0)
  } finally {
    if (fd >= 0) closeSync(fd)
  }
}

function headOk(ext: string, head: Buffer): boolean {
  if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.gif' || ext === '.webp') {
    const m = sniffImage(head.subarray(0, 16))
    return !!m && (ext === '.jpg' || ext === '.jpeg' ? m === 'image/jpeg' : m === MIME[ext])
  }
  if (ext === '.pdf') return head.subarray(0, 5).toString('latin1') === '%PDF-'
  return true
}

/**
 * 응답 CSP.
 * - HTML: sandbox allow-scripts(같은 출처·폼·팝업·최상위 이동 없음). 스크립트·스타일·그림·글꼴·연결은 자기 토큰 경로와 인라인·data:만.
 * - PDF: 브라우저 내장 뷰어가 sandbox 문서를 막으므로 sandbox 없이 모든 하위 자원을 끈다 (PDF 뷰어는 페이지 스크립트가 아니다).
 * - 그 밖(그림·SVG·글·CSS·JS 파일을 직접 열었을 때): sandbox, 스크립트 없음.
 */
export function cspFor(ext: string, base: string, origin: string): string {
  const anc = `frame-ancestors ${origin}`
  if (ext === '.html' || ext === '.htm') {
    return [
      'sandbox allow-scripts',
      "default-src 'none'",
      `script-src 'unsafe-inline' ${base}`,
      `style-src 'unsafe-inline' ${base}`,
      `img-src ${base} data: blob:`,
      `font-src ${base} data:`,
      `media-src ${base} data: blob:`,
      `connect-src ${base}`,
      `frame-src ${base}`,
      "worker-src 'none'",
      "object-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
      anc
    ].join('; ')
  }
  if (ext === '.pdf') return `default-src 'none'; object-src 'self'; ${anc}`
  return `sandbox; default-src 'none'; img-src ${base} data:; style-src 'unsafe-inline'; ${anc}`
}

/** 원격 서버와 RPC가 함께 쓰는 저장소 (서명 키는 실행마다 새로 만든다) */
export const artifacts = new ArtifactStore()

