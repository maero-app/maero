import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, realpathSync, rmdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { parseModelSpec } from '@shared/models'
import { MAX_PROJECTS, MAX_TRUSTED, parseFolderName, parseInstructions, parseProjectName, projectOf, shownProject, sortProjects, type PhoneProjects, type ProjectInfo, type ProjectLast, type ProjectModel, type ProjectPatch, type ProjectRecord, type ProjectResult, type ProjectsState } from '@shared/projects'
import type { ChatAgent, ChatInfo } from '@shared/types'
import { isGuardFile, realPath } from './guard-files'
import { DATA_DIR, ensureDir } from './paths'
import { protectedPlace } from './read-guard'
import { ACP_IDS } from '@shared/acp-agents'
import { isUntrusted, readSealed, writeSealed } from './sealed'
import { trustProblem } from './trusted-dirs'
import { canWrite } from './write-guard'

export const PROJECTS_FILE = join(DATA_DIR, 'projects.json')
const AGENTS: ChatAgent[] = ['claude', 'codex', 'gemini', ...ACP_IDS]
const TAMPERED = '프로젝트 목록 파일이 마에로 밖에서 바뀌어 쓰지 않고 있습니다. 앱을 다시 열어 확인해 주세요'
const NO_LAST: ProjectLast = { projectId: null, kind: 'chat', agent: 'claude', profiles: {} }

const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}
/** 폴더 이름으로 만든 프로젝트 이름 */
const labelOf = (folder: string): string => {
  const n = parseProjectName(folder)
  return n.ok ? n.value : '프로젝트'
}
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** 저장된 값은 모양만 본다: 모델 목록이 아직 안 왔거나 바뀌었다고 사용자가 고른 것을 지우지 않는다 */
const looseSpec = (m: ProjectModel): ProjectModel => {
  const s = (v: unknown) => (typeof v === 'string' && v && v.length <= 100 ? v : undefined)
  return { ...(s(m.model) ? { model: m.model } : {}), ...(s(m.effort) ? { effort: m.effort } : {}) }
}

function loadModels(v: unknown): ProjectRecord['models'] {
  const out: NonNullable<ProjectRecord['models']> = {}
  if (v && typeof v === 'object')
    for (const a of AGENTS) {
      const m = (v as Record<string, ProjectModel | undefined>)[a]
      const s = m && typeof m === 'object' ? looseSpec(m) : null
      if (s && (s.model || s.effort)) out[a] = s
    }
  return Object.keys(out).length ? out : undefined
}

function loadRecord(v: unknown): ProjectRecord | null {
  const o = v as Partial<ProjectRecord> | null
  if (!o || typeof o !== 'object' || typeof o.id !== 'string' || typeof o.path !== 'string' || !o.path.startsWith('/')) return null
  const name = parseProjectName(o.name)
  const text = parseInstructions(o.instructions ?? '')
  const models = loadModels(o.models)
  const trusted = (Array.isArray(o.trusted) ? o.trusted : []).filter((t): t is string => typeof t === 'string' && t.startsWith('/')).slice(0, MAX_TRUSTED)
  return {
    id: o.id,
    name: name.ok ? name.value : basename(o.path),
    path: o.path,
    ...(o.pinned === true ? { pinned: true as const } : {}),
    addedAt: num(o.addedAt, 0),
    lastUsedAt: num(o.lastUsedAt, 0),
    ...(models ? { models } : {}),
    ...(text.ok && text.value ? { instructions: text.value } : {}),
    ...(trusted.length ? { trusted } : {})
  }
}

/**
 * 프로젝트 목록 (데이터 폴더의 projects.json). 폴더와 대화 기록은 만지지 않는다: 목록에서 빼면 대화는 "일반"에 보인다.
 * 폴더를 넓히는 파일이라 권한 파일처럼 서명하고, 에이전트가 읽거나 고치지 못하게 막는다 (guard-files.ts).
 */
export class Projects {
  onChange: () => void = () => {}
  constructor(
    private baseDir: () => string,
    private file = PROJECTS_FILE,
    private now: () => number = Date.now
  ) {}

  /** 목록 한 번에 대화마다 불리므로 파일이 그대로면 다시 읽지 않는다. 고치는 쪽(load)은 사본을 받는다 */
  private cache: { key: string; data: { projects: ProjectRecord[]; last: ProjectLast } } | null = null
  private view(): { projects: ProjectRecord[]; last: ProjectLast } {
    const st = statSync(this.file, { throwIfNoEntry: false })
    const key = st ? `${st.mtimeMs}:${st.size}:${st.ino}:${isUntrusted(this.file)}` : ''
    if (!key) return { projects: [], last: NO_LAST }
    if (this.cache?.key !== key) this.cache = { key, data: this.load() }
    return this.cache.data
  }

  private load(): { projects: ProjectRecord[]; last: ProjectLast } {
    const j = readSealed(this.file)
    if (!j || isUntrusted(this.file)) return { projects: [], last: { ...NO_LAST, profiles: {} } }
    const projects = (Array.isArray(j.projects) ? j.projects : []).map(loadRecord).filter((p) => !!p)
    const l = (j.last ?? {}) as Partial<ProjectLast>
    const profiles: ProjectLast['profiles'] = {}
    for (const a of AGENTS) if (typeof l.profiles?.[a] === 'string') profiles[a] = l.profiles[a]
    return {
      projects,
      last: {
        projectId: projects.some((p) => p.id === l.projectId) ? l.projectId! : null,
        kind: l.kind === 'orchestrator' ? 'orchestrator' : 'chat',
        agent: AGENTS.includes(l.agent as ChatAgent) ? l.agent! : 'claude',
        profiles
      }
    }
  }

  /** 지금 저장할 수 없는 이유. 깨졌거나 밖에서 바뀐 파일을 빈 목록으로 덮지 않는다 */
  private locked(): string | null {
    if (isUntrusted(this.file)) return TAMPERED
    if (existsSync(this.file) && !readSealed(this.file)) return '프로젝트 목록 파일을 읽지 못해 저장하지 않았습니다'
    return canWrite() ? null : '지금은 저장할 수 없습니다'
  }

  private save(d: { projects: ProjectRecord[]; last: ProjectLast }): void {
    const no = this.locked()
    if (no) throw new Error(no)
    ensureDir(DATA_DIR)
    writeSealed(this.file, { version: 1, ...d })
    this.onChange()
  }

  list(): ProjectRecord[] {
    return this.view().projects
  }

  get(id: string): ProjectRecord | undefined {
    return this.list().find((p) => p.id === id)
  }

  /** 이 폴더의 프로젝트. 권한과 새 대화처럼 작업에 영향을 주는 곳이 쓴다 */
  idOf(cwd: string): string | undefined {
    return projectOf(cwd, this.list())?.id
  }

  /** 목록에서 이 대화가 보이는 프로젝트 (사용자가 옮긴 소속 먼저) */
  shownId(c: { cwd: string; place?: string }): string | undefined {
    return shownProject(c, this.list())?.id
  }

  /** activity: 프로젝트마다 가장 최근 대화 시각 */
  state(activity: Record<string, number> = {}): ProjectsState {
    const { projects, last } = this.view()
    const list = projects.map((p): ProjectInfo => ({ ...p, lastUsedAt: Math.max(p.lastUsedAt, activity[p.id] ?? 0), missing: !isDir(p.path), trustedDirs: (p.trusted ?? []).map((path) => ({ path, ...(trustProblem(path) ? { problem: trustProblem(path)! } : {}) })) }))
    return { projects: sortProjects(list), last, ...(isUntrusted(this.file) ? { problem: TAMPERED } : {}) }
  }

  phoneState(activity?: Record<string, number>): PhoneProjects {
    const s = this.state(activity)
    return { projects: s.projects.map((p) => ({ id: p.id, name: p.name, pinned: !!p.pinned, missing: p.missing, lastUsedAt: p.lastUsedAt })), last: s.last }
  }

  /** 추가할 수 있는 폴더인지 등록 없이 본다. path는 링크를 푼 실제 경로, name은 등록될 이름 */
  check(path: unknown): { ok: true; path: string; name: string } | { ok: false; reason: string } {
    if (typeof path !== 'string' || !path.startsWith('/')) return { ok: false, reason: '폴더를 골라 주세요' }
    const real = realPath(path)
    if (!isDir(real)) return { ok: false, reason: '폴더를 찾을 수 없습니다' }
    if (isGuardFile(real, true) || isGuardFile(join(real, 'state.json'))) return { ok: false, reason: '마에로 설정 폴더는 프로젝트로 쓸 수 없습니다' }
    const base = realPath(this.baseDir())
    // 기본 작업 폴더나 그 위를 넣으면 "일반" 대화가 모두 그 프로젝트로 보인다
    if (!relative(real, base).startsWith('..')) return { ok: false, reason: real === base ? '기본 작업 폴더는 "일반"이 쓰고 있습니다. 그 안의 폴더를 골라 주세요' : '기본 작업 폴더를 담은 넓은 폴더는 프로젝트로 쓸 수 없습니다' }
    const secret = protectedPlace(real)
    if (real === homedir() || secret) return { ok: false, reason: '비밀값이나 개인 정보가 있는 폴더는 프로젝트로 쓸 수 없습니다' }
    const no = this.locked() ?? this.full(real)
    return no ? { ok: false, reason: no } : { ok: true, path: real, name: labelOf(basename(real)) }
  }

  add(path: unknown): ProjectResult {
    const c = this.check(path)
    return c.ok ? this.register(c.path, basename(c.path)) : c
  }

  /** 이미 있거나 개수가 찼으면 그 이유 */
  private full(path: string): string | null {
    const all = this.load().projects
    const have = all.find((p) => p.path === path)
    if (have) return `이미 있는 프로젝트입니다: ${have.name}`
    return all.length >= MAX_PROJECTS ? `프로젝트는 ${MAX_PROJECTS}개까지입니다` : null
  }

  /** 이름만 받아 기본 작업 폴더 바로 아래에 새 폴더를 만들고 추가한다 (폰·PC 공통) */
  create(input: unknown): ProjectResult {
    const n = parseFolderName(input)
    if (!n.ok) return n
    let base: string
    try {
      base = realpathSync.native(this.baseDir())
    } catch {
      return { ok: false, reason: '기본 작업 폴더를 찾을 수 없습니다' }
    }
    const path = join(base, n.value)
    if (join(path, '..') !== base || basename(path) !== n.value) return { ok: false, reason: '쓸 수 없는 이름입니다' }
    if (this.list().length >= MAX_PROJECTS) return { ok: false, reason: `프로젝트는 ${MAX_PROJECTS}개까지입니다` }
    if (isUntrusted(this.file)) return { ok: false, reason: TAMPERED }
    const st = lstatSync(path, { throwIfNoEntry: false })
    if (st) return { ok: false, reason: this.taken(path, base, n.value, st.isSymbolicLink()) }
    try {
      mkdirSync(path, { mode: 0o755 })
    } catch (e) {
      return { ok: false, reason: (e as NodeJS.ErrnoException).code === 'EEXIST' ? '같은 이름의 파일이나 폴더가 이미 있습니다' : '폴더를 만들지 못했습니다' }
    }
    // 만든 뒤에도 실제 위치가 기본 작업 폴더 바로 아래인지 다시 본다
    const real = realPath(path)
    if (join(real, '..') !== base) {
      rmdirSync(path)
      return { ok: false, reason: '기본 작업 폴더 밖에는 만들 수 없습니다' }
    }
    const r = this.register(real, n.value)
    if (!r.ok) rmdirSync(path)
    return r
  }

  private taken(path: string, base: string, name: string, link: boolean): string {
    if (link && (!existsSync(path) || join(realPath(path), '..') !== base)) return '같은 이름의 링크가 다른 곳을 가리키고 있어 쓸 수 없습니다'
    const have = this.list().find((p) => p.path === realPath(path))
    if (have) return `이미 있는 프로젝트입니다: ${have.name}`
    return isDir(path) ? `"${name}" 폴더가 이미 있습니다. 그 폴더를 쓰려면 PC에서 추가해 주세요` : '같은 이름의 파일이 이미 있습니다'
  }

  private register(path: string, name: string): ProjectResult {
    const no = this.full(path)
    if (no) return { ok: false, reason: no }
    const d = this.load()
    const t = this.now()
    const id = randomUUID()
    d.projects.push({ id, name: labelOf(name), path, addedAt: t, lastUsedAt: t })
    return this.done(d, id)
  }

  update(id: string, patch: ProjectPatch): ProjectResult {
    const d = this.load()
    const p = d.projects.find((x) => x.id === id)
    if (!p) return { ok: false, reason: '프로젝트를 찾을 수 없습니다' }
    if (patch.name !== undefined) {
      const n = parseProjectName(patch.name)
      if (!n.ok) return n
      p.name = n.value
    }
    if (patch.instructions !== undefined) {
      const t = parseInstructions(patch.instructions)
      if (!t.ok) return t
      if (t.value) p.instructions = t.value
      else delete p.instructions
    }
    if (patch.models !== undefined) {
      for (const a of AGENTS) if (patch.models[a] && !parseModelSpec(a, patch.models[a].model, patch.models[a].effort)) return { ok: false, reason: '목록에 없는 모델입니다' }
      const m = loadModels(patch.models)
      if (m) p.models = m
      else delete p.models
    }
    if (patch.pinned === true) p.pinned = true
    else if (patch.pinned === false) delete p.pinned
    return this.done(d, id)
  }

  /** 이 폴더의 대화가 속한 프로젝트가 신뢰하는 폴더. 없어졌거나 바뀐 폴더는 뺀다. 목록 파일을 믿을 수 없으면 비어 있다 */
  trustedFor(cwd: string): string[] {
    return (projectOf(cwd, this.list())?.trusted ?? []).filter((d) => !trustProblem(d))
  }

  /** 신뢰하는 폴더에 넣는다. path는 실제 경로여야 한다. 부르는 곳은 앱의 설정 화면(index.ts)뿐이다 */
  trust(id: string, path: string): ProjectResult {
    const no = trustProblem(path)
    if (no) return { ok: false, reason: no }
    const d = this.load()
    const p = d.projects.find((x) => x.id === id)
    if (!p) return { ok: false, reason: '프로젝트를 찾을 수 없습니다' }
    const have = p.trusted ?? []
    if (have.includes(path)) return { ok: true, id, state: this.state() }
    if (have.length >= MAX_TRUSTED) return { ok: false, reason: `신뢰하는 폴더는 ${MAX_TRUSTED}개까지입니다` }
    p.trusted = [...have, path]
    return this.done(d, id)
  }

  untrust(id: string, path: string): ProjectResult {
    const d = this.load()
    const p = d.projects.find((x) => x.id === id)
    if (!p) return { ok: false, reason: '프로젝트를 찾을 수 없습니다' }
    p.trusted = (p.trusted ?? []).filter((x) => x !== path)
    if (!p.trusted.length) delete p.trusted
    return this.done(d, id)
  }

  /** 목록에서만 뺀다. 폴더·파일·대화는 그대로다 */
  remove(id: string): ProjectResult {
    const d = this.load()
    const projects = d.projects.filter((p) => p.id !== id)
    if (projects.length === d.projects.length) return { ok: false, reason: '프로젝트를 찾을 수 없습니다' }
    return this.done({ projects, last: d.last.projectId === id ? { ...d.last, projectId: null } : d.last }, id)
  }

  private done(d: { projects: ProjectRecord[]; last: ProjectLast }, id: string): ProjectResult {
    try {
      this.save(d)
    } catch (e) {
      return { ok: false, reason: (e as Error).message }
    }
    return { ok: true, id, state: this.state() }
  }

  /** 새 대화를 만들었다: 최근 순서와 "마지막에 고른 것"을 남긴다. 실패해도 대화는 그대로 쓴다 */
  used(i: Pick<ChatInfo, 'cwd' | 'agent' | 'profile' | 'role'>): void {
    try {
      const d = this.load()
      const p = projectOf(i.cwd, d.projects)
      if (p) p.lastUsedAt = this.now()
      d.last = { projectId: p?.id ?? null, kind: i.role === 'orchestrator' ? 'orchestrator' : 'chat', agent: i.agent, profiles: { ...d.last.profiles, [i.agent]: i.profile } }
      this.save(d)
    } catch {
      /* 다음에 다시 남는다 */
    }
  }

  /** 새 대화에 적용할 이 폴더의 기본 모델·지시문 */
  defaultsFor(cwd: string, agent: ChatAgent): ProjectModel & { instructions: string } {
    const p = projectOf(cwd, this.list())
    const m = p?.models?.[agent]
    // 없어진 모델이면 에이전트 기본값으로 연다
    return { ...((m && parseModelSpec(agent, m.model, m.effort)) || {}), instructions: p?.instructions ?? '' }
  }

  /** 새 대화를 열 폴더. 없어진 폴더면 홈으로 열리지 않게 거부한다 */
  folderFor(id: string | null): string {
    const p = id === null ? null : this.get(id)
    if (p === undefined) throw new Error('프로젝트를 찾을 수 없어요. 목록을 다시 열어 주세요')
    const dir = p ? p.path : this.baseDir()
    if (!isDir(dir)) throw new Error(p ? `"${p.name}" 프로젝트의 폴더가 없어졌어요. PC에서 확인해 주세요` : '기본 작업 폴더가 없어졌어요. PC에서 확인해 주세요')
    // 등록한 뒤 폴더가 다른 곳을 가리키는 링크로 바뀌었으면 쓰지 않는다
    if (p && realPath(dir) !== p.path) throw new Error(`"${p.name}" 프로젝트의 폴더 위치가 바뀌었어요. PC에서 뺐다가 다시 추가해 주세요`)
    return dir
  }
}
