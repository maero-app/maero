import { lstatSync, readdirSync } from 'node:fs'
import { isAbsolute, join, normalize, relative, sep } from 'node:path'
import { relUnder } from './file-roots'
import { isGuardFile, realPath } from './guard-files'
import { isBroad, isKeyFile, protectedPlace } from './read-guard'
import { SECRET_PATH } from './permission-policy'

/**
 * 프로젝트와 신뢰한 폴더 안의 파일을 묻지 않고 맥의 휴지통으로 옮긴다 (trash_files 도구). 사용자가 되돌릴 수 있다.
 * 무엇이 옮겨질지 확실한 것만 받는다. 하나라도 걸리면 아무것도 옮기지 않는다. 어떤 실패에서도 지우지 않는다.
 */
export const TRASH_MAX = 200
/** 폴더 안을 살펴보는 항목 수. 넘으면 확인하지 못한 것으로 본다 */
const SCAN_MAX = 200_000

export interface TrashScope {
  cwd: string
  trusted: string[]
}
export type TrashCheck = { ok: true; path: string; dir: boolean } | { ok: false; missing?: true; why: string }

/** 폴더 안에 저장소, 키 파일, 보호된 파일이 들어 있는가 */
function holds(dir: string): string | null {
  let left = SCAN_MAX
  const stack = [dir]
  while (stack.length) {
    const d = stack.pop()!
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (left-- <= 0) return '안에 든 것이 너무 많아 확인하지 못했습니다'
      const p = join(d, e.name)
      if (e.name === '.git') return `안에 git 저장소가 있습니다: ${relative(dir, p)}`
      // 내려받은 패키지에 든 시험용 인증서는 다시 받을 수 있다
      if (!e.isDirectory() && isKeyFile(p) && !p.includes(`${sep}node_modules${sep}`)) return `안에 키·인증 정보로 보이는 파일이 있습니다: ${relative(dir, p)}`
      if (e.isDirectory()) stack.push(p)
    }
  }
  return null
}

/** 이 경로를 묻지 않고 휴지통으로 옮겨도 되는가 */
export function checkTrash(raw: string, s: TrashScope): TrashCheck {
  const no = (why: string): TrashCheck => ({ ok: false, why })
  if (typeof raw !== 'string' || !isAbsolute(raw) || raw.includes('\0')) return no('절대 경로가 아닙니다')
  const path = raw.length > 1 ? raw.replace(/\/+$/, '') : raw
  if (normalize(path) !== path) return no("'..'이나 겹친 '/'가 없는 경로여야 합니다")
  const st = lstatSync(path, { throwIfNoEntry: false })
  if (!st) return { ok: false, missing: true, why: '없는 파일입니다' }
  if (st.isSymbolicLink()) return no('링크입니다')
  if (!st.isFile() && !st.isDirectory()) return no('보통 파일이나 폴더가 아닙니다')
  // 앞부분에 링크가 있으면 글자와 다른 곳의 파일이다. 작업 폴더 자체를 링크로 연 것은 괜찮다
  const roots = [s.cwd, ...s.trusted]
  const root = roots.find((r) => relUnder(r, path) !== null)
  if (!root) return no('프로젝트와 신뢰한 폴더 밖입니다')
  const real = realPath(path)
  if (real !== join(realPath(root), relative(root, path))) return no('경로 중간에 링크가 있습니다')
  const top = realPath(root)
  if (isBroad(top)) return no('작업 폴더가 홈이나 디스크 전체입니다')
  if (roots.some((r) => relUnder(real, realPath(r)) !== null)) return no('프로젝트나 신뢰한 폴더 자체이거나 그것을 담은 폴더입니다')
  if (relative(top, real).split(sep).includes('.git')) return no('git 저장소의 기록입니다')
  if (isKeyFile(real) || SECRET_PATH.test('/' + relative(top, real)) || protectedPlace(real) || isGuardFile(real, true)) return no('키·인증 정보이거나 보호된 파일입니다')
  if (st.isDirectory()) {
    try {
      const inner = holds(real)
      if (inner) return no(inner)
    } catch {
      return no('폴더 안을 확인하지 못했습니다')
    }
  }
  return { ok: true, path: real, dir: st.isDirectory() }
}

export interface TrashResult {
  moved: string[]
  missing: string[]
  failed: { path: string; why: string }[]
}

export class Trash {
  constructor(
    private d: {
      /** 휴지통으로 옮긴다 (Electron shell.trashItem). 이름이 겹치면 맥이 뒤에 시각을 붙인다 */
      move(path: string): Promise<void>
      scope(chatId: string): TrashScope | null
      done?(caller: { id: string; title: string }, path: string): void
    }
  ) {}

  async run(caller: { id: string; title: string }, args: { paths?: unknown }): Promise<TrashResult> {
    const paths = Array.isArray(args.paths) ? [...new Set(args.paths.map(String))] : []
    if (!paths.length || paths.length > TRASH_MAX) throw new Error(`paths는 절대 경로 1~${TRASH_MAX}개여야 합니다`)
    const scope = this.d.scope(caller.id)
    if (!scope) throw new Error('이 대화의 프로젝트 폴더를 알 수 없습니다')
    const checked = paths.map((p) => ({ p, c: checkTrash(p, scope) }))
    const bad = checked.flatMap(({ p, c }) => (c.ok || c.missing ? [] : [`${p} (${c.why})`]))
    if (bad.length) throw new Error(`아무것도 옮기지 않았습니다. 묻지 않고 옮길 수 없는 항목: ${bad.join(', ')}. 이 도구로는 옮길 수 없으니 사용자에게 알리세요`)
    const out: TrashResult = { moved: [], missing: checked.filter(({ c }) => !c.ok).map(({ p }) => p), failed: [] }
    for (const { p } of checked) {
      // 앞의 것을 옮기는 동안 바뀌었을 수 있어 바로 앞에서 다시 본다
      const c = checkTrash(p, scope)
      if (!c.ok) {
        if (!c.missing) out.failed.push({ path: p, why: c.why })
        continue
      }
      try {
        await this.d.move(c.path)
        if (lstatSync(c.path, { throwIfNoEntry: false })) throw new Error('옮겼다고 했지만 파일이 그대로 있습니다')
        out.moved.push(p)
        this.d.done?.(caller, c.path)
      } catch (e) {
        out.failed.push({ path: p, why: (e as Error).message })
      }
    }
    return out
  }
}
