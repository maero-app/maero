import { SESSION_RULES_MAX, parseSessionRules } from './session-rules'
import type { LogoAgent } from './agent-marks'
import { isAcpAgent, type AcpAgentId } from './acp-agents'

type ChatAgent = LogoAgent | AcpAgentId // types.ts가 이 파일을 쓰므로 같은 뜻의 말단 타입을 쓴다

/**
 * 프로젝트: 폴더 하나 = 프로젝트 하나. 대화가 어느 프로젝트에 속하는지는 그 대화의 작업 폴더로 계산한다.
 * 그래서 프로젝트를 추가·빼도 대화 기록은 바뀌지 않고, 이 기능이 없는 옛 버전으로 돌아가도 대화가 그대로 남는다.
 * 사용자가 "프로젝트로 옮기기"로 정한 소속(place)만 기록에 남는다. 목록에 보이는 자리일 뿐이고, 신뢰 폴더·지시문·기본 모델은 늘 작업 폴더로 정한다.
 */
export const PROJECT_NAME_MAX = 60
export const PROJECT_INSTRUCTIONS_MAX = 4000
export const MAX_PROJECTS = 200
/** 프로젝트 하나가 신뢰하는 폴더 수 */
export const MAX_TRUSTED = 50
/** 폴더 없는 대화가 보이는 자리 */
export const GENERAL_NAME = '일반'

export type ChatKind = 'chat' | 'orchestrator'

export interface ProjectModel {
  model?: string
  effort?: string
}

/** 저장 형식 (데이터 폴더의 projects.json). 경로는 맥 안에서만 쓴다 */
export interface ProjectRecord {
  id: string
  name: string
  path: string
  pinned?: true
  addedAt: number
  lastUsedAt: number
  /** 에이전트별 기본 모델 (새 대화에만) */
  models?: Partial<Record<ChatAgent, ProjectModel>>
  /** 새 대화의 세션 규칙에 붙는 지시문 */
  instructions?: string
  /** 작업 폴더처럼 다루는 다른 폴더의 실제 경로. 설정 화면에서만 는다 */
  trusted?: string[]
}

/** 마지막으로 새 대화를 만들 때 고른 것 */
export interface ProjectLast {
  projectId: string | null
  kind: ChatKind
  agent: ChatAgent
  profiles: Partial<Record<ChatAgent, string>>
}

export interface ProjectInfo extends ProjectRecord {
  /** 폴더가 없어졌거나 읽을 수 없다 */
  missing: boolean
  /** 신뢰하는 폴더와, 지금은 신뢰하지 않는 이유 */
  trustedDirs: { path: string; problem?: string }[]
}

export interface ProjectsState {
  projects: ProjectInfo[]
  last: ProjectLast
  /** 목록 파일이 앱 밖에서 바뀌어 쓰지 않는 중이면 그 안내 */
  problem?: string
}

export type ProjectResult = { ok: true; id: string; state: ProjectsState } | { ok: false; reason: string }

export interface ProjectPatch {
  name?: string
  pinned?: boolean
  models?: Partial<Record<ChatAgent, ProjectModel>>
  instructions?: string
}

/** 폰에 보내는 것: 경로·지시문 없음 */
export interface PhoneProject {
  id: string
  name: string
  pinned: boolean
  missing: boolean
  lastUsedAt: number
}
export interface PhoneProjects {
  projects: PhoneProject[]
  last: ProjectLast
}
/** 폰에 보내는 계정 프로필: id와 이름뿐 (폴더·로그인 정보 없음) */
export type PhoneProfiles = Record<ChatAgent, { active: string; items: { id: string; name: string }[]; /** 계정을 하나만 쓴다 (agy) */ one?: true }>

/** 새로 만들기 (폰). 폴더는 받지 않고 프로젝트 id만 받는다 */
export interface NewChatRequest {
  projectId: string | null
  kind: ChatKind
  agent: ChatAgent
  profile: string
  useDefaultPrompt: boolean
}

const clean = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p).normalize('NFC')
const within = (p: string, dir: string) => p === dir || p.startsWith(dir === '/' ? '/' : dir + '/')

/** 이 폴더가 속한 프로젝트: 폴더 자신이거나 위에 있는 것 중 가장 가까운 것 */
export function projectOf<T extends Pick<ProjectRecord, 'id' | 'path'>>(cwd: string, projects: readonly T[]): T | undefined {
  const c = clean(cwd || '')
  let best: T | undefined
  if (c) for (const p of projects) if (within(c, clean(p.path)) && (!best || clean(p.path).length > clean(best.path).length)) best = p
  return best
}

/** 정한 소속이 "일반"일 때의 값. 그 밖에는 프로젝트 id다 */
export const GENERAL_PLACE = 'general'

/** 저장되거나 화면에서 온 소속 값 검사. 틀리면 undefined */
export const parsePlace = (v: unknown): string | undefined => (v === GENERAL_PLACE || isProjectId(v) ? v : undefined)

/**
 * 목록에서 이 대화가 보이는 프로젝트: 사용자가 정한 소속, 없거나 그 프로젝트가 목록에서 빠졌으면 작업 폴더로 계산한다 (undefined = "일반").
 * 보이는 자리에만 쓴다. 권한·지시문·모델처럼 작업에 영향을 주는 것은 projectOf(cwd)를 쓴다.
 */
export function shownProject<T extends Pick<ProjectRecord, 'id' | 'path'>>(c: { cwd: string; place?: string }, projects: readonly T[]): T | undefined {
  if (c.place === GENERAL_PLACE) return undefined
  return (c.place && projects.find((p) => p.id === c.place)) || projectOf(c.cwd, projects)
}

/** 정한 소속이 지금 쓰이고 있는가 (projectId는 shownProject의 결과). 빠진 프로젝트를 가리키면 아니다 */
export const isPlaced = (place: string | undefined, projectId: string | undefined): boolean => place === GENERAL_PLACE || (!!place && place === projectId)

/** 옮기기 결과: 지금 보이는 프로젝트 (없으면 "일반")와, 직접 정한 소속인지 */
export type MoveResult = { ok: true; projectId?: string; placed?: true } | { ok: false; reason: string }

/** 고정 먼저, 그 안에서는 최근에 쓴 순 */
export function sortProjects<T extends { name: string; pinned?: boolean; lastUsedAt: number }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.lastUsedAt - a.lastUsedAt || a.name.localeCompare(b.name, 'ko'))
}

/** 화면에 보이는 이름 (폴더 이름과 달라도 된다) */
export function parseProjectName(v: unknown): { ok: true; value: string } | { ok: false; reason: string } {
  if (typeof v !== 'string') return { ok: false, reason: '이름은 글이어야 합니다' }
  const value = v.normalize('NFC').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim()
  if (!value) return { ok: false, reason: '이름을 적어 주세요' }
  if ([...value].length > PROJECT_NAME_MAX) return { ok: false, reason: `이름은 ${PROJECT_NAME_MAX}자까지입니다` }
  return { ok: true, value }
}

/** 새 폴더로 만들 이름. 경로가 될 수 있는 글자는 고치지 않고 거부한다 */
export function parseFolderName(v: unknown): { ok: true; value: string } | { ok: false; reason: string } {
  if (typeof v !== 'string') return { ok: false, reason: '이름은 글이어야 합니다' }
  const value = v.normalize('NFC').trim()
  if (!value) return { ok: false, reason: '이름을 적어 주세요' }
  if (/[/\\:]/.test(value)) return { ok: false, reason: '이름에 / \\ : 는 쓸 수 없습니다' }
  if (/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(value)) return { ok: false, reason: '이름에 보이지 않는 글자가 있습니다' }
  if (value.startsWith('.')) return { ok: false, reason: '점(.)으로 시작하는 이름은 쓸 수 없습니다' }
  if (value.startsWith('~') || value.startsWith('-')) return { ok: false, reason: '~나 -로 시작하는 이름은 쓸 수 없습니다' }
  if ([...value].length > PROJECT_NAME_MAX || new TextEncoder().encode(value).length > 240) return { ok: false, reason: `이름은 ${PROJECT_NAME_MAX}자까지입니다` }
  return { ok: true, value }
}

export function parseInstructions(v: unknown): { ok: true; value: string } | { ok: false; reason: string } {
  const r = parseSessionRules(v)
  if (!r.ok) return { ok: false, reason: '지시문이 너무 길거나 글이 아닙니다' }
  return r.value.length > PROJECT_INSTRUCTIONS_MAX ? { ok: false, reason: `지시문은 ${PROJECT_INSTRUCTIONS_MAX}자까지입니다 (지금 ${r.value.length}자)` } : r
}

/** 새 대화의 세션 규칙: 기본 프롬프트 뒤에 프로젝트 지시문. 합이 상한을 넘으면 지시문은 두고 기본 프롬프트 끝을 줄인다 */
export function joinRules(defaultPrompt: string, instructions: string): string {
  if (!instructions) return defaultPrompt
  const head = defaultPrompt.slice(0, SESSION_RULES_MAX - instructions.length - 2).trimEnd()
  return head ? `${head}\n\n${instructions}` : instructions
}

const NEW_KEYS = new Set(['projectId', 'kind', 'agent', 'profile', 'useDefaultPrompt'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const isProjectId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

/** 폰 요청 검사. 정해진 칸 말고 다른 것(cwd, path 등)이 있으면 거부한다 */
export function parseNewChat(v: unknown): NewChatRequest {
  const o = v as Record<string, unknown> | null
  if (!o || typeof o !== 'object' || Array.isArray(o) || Object.keys(o).some((k) => !NEW_KEYS.has(k))) throw new Error('bad argument')
  if (o.projectId !== null && !isProjectId(o.projectId)) throw new Error('bad project')
  if (o.kind !== 'chat' && o.kind !== 'orchestrator') throw new Error('bad kind')
  if (o.agent !== 'claude' && o.agent !== 'codex' && o.agent !== 'gemini' && !isAcpAgent(o.agent)) throw new Error('bad agent')
  if (typeof o.profile !== 'string' || !/^[A-Za-z0-9._-]{1,40}$/.test(o.profile)) throw new Error('bad profile')
  if (o.useDefaultPrompt !== undefined && typeof o.useDefaultPrompt !== 'boolean') throw new Error('bad argument')
  if (o.kind === 'orchestrator' && o.agent === 'gemini') throw new Error('Gemini로는 오케스트레이션을 만들 수 없어요')
  if (o.kind === 'orchestrator' && isAcpAgent(o.agent)) throw new Error('이 에이전트로는 오케스트레이션을 만들 수 없어요')
  return { projectId: o.projectId as string | null, kind: o.kind, agent: o.agent, profile: o.profile, useDefaultPrompt: o.useDefaultPrompt !== false }
}

/** 계정 프로필을 화면에 보이는 이름으로 */
export const profileLabel = (name: string): string => (name === 'default' ? '기본 계정' : name)
