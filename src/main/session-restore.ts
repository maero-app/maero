import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ChatAgent, SessionRecord } from '@shared/types'

/** 복원 가능 여부를 판단하는 데 필요한 바깥 사실. 테스트에서 바꿔 끼운다 */
export interface RestoreEnv {
  profileExists(agent: ChatAgent, name: string): boolean
  /** 프로필 폴더 경로 (기본 프로필은 null) */
  profileDir(agent: ChatAgent, name: string): string | null
  dirExists(path: string): boolean
  fileExists(path: string): boolean
  /** 설정에서 켠 에이전트인가 (ACP만 끌 수 있다). 없으면 켜진 것으로 본다 */
  enabled?(agent: ChatAgent): boolean
}

/** Claude CLI가 세션 파일을 두는 프로젝트 폴더 이름: 경로의 영숫자 아닌 글자를 -로 바꾼 것 */
export function claudeProjectDirName(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-')
}

/** 세션 파일 자리. 복원 판단에는 존재 여부만 쓴다 (본문은 transcript-import.ts가 옛 대화를 한 번 가져올 때만 읽는다) */
export function claudeSessionFile(cfgDir: string | null, cwd: string, sessionId: string): { dir: string; file: string } {
  const dir = join(cfgDir ?? join(homedir(), '.claude'), 'projects', claudeProjectDirName(cwd))
  return { dir, file: join(dir, `${sessionId}.jsonl`) }
}

export interface SessionTarget {
  agent: ChatAgent
  profile: string
  cwd: string
  sessionId?: string
}

/** 세션 하나(메인 또는 작업자)를 이어갈 수 없는 이유. 문제가 없으면 null */
export function sessionProblem(t: SessionTarget, env: RestoreEnv): string | null {
  if (env.enabled?.(t.agent) === false) return `꺼져 있는 에이전트입니다: ${t.agent} (설정에서 켜면 이어갈 수 있습니다)`
  if (!env.profileExists(t.agent, t.profile)) return `프로필이 없습니다: ${t.agent}/${t.profile}`
  if (!t.cwd || !env.dirExists(t.cwd)) return `작업 폴더가 없습니다: ${t.cwd || '(없음)'}`
  if (t.agent === 'claude' && t.sessionId) {
    const { dir, file } = claudeSessionFile(env.profileDir('claude', t.profile), t.cwd, t.sessionId)
    // 프로젝트 폴더는 있는데 세션 파일만 없을 때만 막는다 (폴더 이름 규칙이 달라 못 찾는 경우를 잘못 막지 않으려는 보수적 검사)
    if (env.dirExists(dir) && !env.fileExists(file)) return 'Claude 세션 파일이 삭제되어 이어갈 수 없습니다.'
  }
  return null
}

/** 오케스트레이션을 복원할 수 없는 이유를 한국어로. 문제가 없으면 null */
export function restoreProblem(rec: SessionRecord, env: RestoreEnv): string | null {
  // AI를 막 바꿔 새 세션이 아직 없는 대화는 저장된 대화로 이어 간다
  if (!rec.main.sessionId && !rec.main.ai?.handoff) return '첫 응답이 오기 전에 끝난 세션이라 이어갈 대화가 없습니다.'
  return sessionProblem({ ...rec.main, cwd: rec.cwd }, env)
}

export const realRestoreEnv = (profiles: Pick<RestoreEnv, 'profileExists' | 'profileDir' | 'enabled'>): RestoreEnv => ({
  ...profiles,
  dirExists: (p) => existsSync(p),
  fileExists: (p) => existsSync(p)
})
