import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { PROFILES_DIR, ensureDir } from './paths'
import { loadState, saveState } from './state'
import type { AccountPick } from '@shared/account'
import { isProvider, type Provider } from '@shared/provider-switch'
import { geminiBackend } from './gemini-backend'
import type { ChatAgent, Profile, ProfilesState } from '@shared/types'
import { acpMap, isAcpAgent } from '@shared/acp-agents'

// 주의: 이 모듈은 프로필 폴더의 "이름"만 다룬다. 인증 파일 내용은 절대 읽지 않는다.

type Agent = ChatAgent

const NAME_RE = /^[A-Za-z0-9._-]{1,40}$/

/** 계정을 하나만 쓰는 에이전트: ACP, 그리고 맥 키링의 로그인 하나만 쓰는 agy(GEMINI_CLI_HOME을 따르지 않는다) */
export const oneAccount = (agent: Agent): boolean => isAcpAgent(agent) || (agent === 'gemini' && geminiBackend() === 'agy')

function listAgent(agent: Agent): Profile[] {
  const base = join(PROFILES_DIR, agent)
  const out: Profile[] = [{ agent, name: 'default', dir: null }]
  // ACP 에이전트는 CLI의 기본 로그인 하나만 쓴다
  if (!isAcpAgent(agent) && existsSync(base)) {
    for (const name of readdirSync(base).sort()) {
      const dir = join(base, name)
      if (name !== 'default' && NAME_RE.test(name) && statSync(dir).isDirectory()) {
        out.push({ agent, name, dir })
      }
    }
  }
  return out
}

export function listProfiles(): ProfilesState {
  const st = loadState()
  const claude = listAgent('claude')
  const codex = listAgent('codex')
  const gemini = listAgent('gemini')
  const active = {
    claude: claude.some((p) => p.name === st.active.claude) ? st.active.claude : 'default',
    codex: codex.some((p) => p.name === st.active.codex) ? st.active.codex : 'default',
    gemini: !oneAccount('gemini') && gemini.some((p) => p.name === st.active.gemini) ? st.active.gemini : 'default',
    ...acpMap(() => 'default')
  }
  return { claude, codex, gemini, ...acpMap((a) => listAgent(a.id as Agent)), active, ...(oneAccount('gemini') ? { geminiOne: true as const } : {}) }
}

export function addProfile(agent: Agent, name: string): ProfilesState {
  if (oneAccount(agent)) throw new Error('이 에이전트는 계정을 하나만 쓸 수 있습니다.')
  if (!NAME_RE.test(name) || name === 'default') {
    throw new Error('프로필 이름은 영문/숫자/._- 1~40자이고 default가 아니어야 합니다.')
  }
  ensureDir(join(PROFILES_DIR, agent, name))
  return listProfiles()
}

/** 쓸 계정을 고른다 (등록된 이름만) */
export function setActiveProfile(agent: Provider, name: string): ProfilesState {
  if (oneAccount(agent)) throw new Error('이 에이전트는 계정을 하나만 쓸 수 있습니다.')
  if (!listAgent(agent).some((p) => p.name === name)) throw new Error('등록되지 않은 계정입니다')
  const st = loadState()
  st.active[agent] = name
  // 같은 계정을 다시 골라도 새 고르기다: 옮기지 못한 대화가 다시 시도한다
  const pick = { id: randomUUID(), profile: name }
  if (agent === 'claude') st.claudePick = pick
  else st.accountPicks = { ...st.accountPicks, [agent]: pick }
  saveState(st)
  const r = listProfiles()
  if (r.active[agent] !== name) throw new Error('고른 계정을 저장하지 못했습니다')
  return r
}

/** 사용자가 고른 계정. 고른 적이 없거나 계정이 하나뿐인 AI면 null. 고른 계정이 지금 활성 계정이 아니면(없어진 계정 등) profile이 빈 글이다 */
export function accountPick(agent: ChatAgent): AccountPick | null {
  if (!isProvider(agent) || oneAccount(agent)) return null
  const st = loadState()
  const p = agent === 'claude' ? st.claudePick : st.accountPicks?.[agent]
  return p ? { id: p.id, profile: p.profile && listProfiles().active[agent] === p.profile ? p.profile : '' } : null
}
export const claudePick = (): AccountPick | null => accountPick('claude')

export function profileDir(agent: Agent, name: string): string | null {
  if (name === 'default') return null
  const p = listAgent(agent).find((x) => x.name === name)
  if (!p) throw new Error(`프로필을 찾을 수 없습니다: ${agent}/${name}`)
  return p.dir
}
