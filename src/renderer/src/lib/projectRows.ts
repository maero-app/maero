import { shownStatus, type ShownStatus } from '@shared/background'
import { isPlaced, shownProject, sortProjects, type ProjectInfo } from '@shared/projects'
import type { ChatInfo, ChatLogSummary, SessionSummary } from '@shared/types'
import { tr } from './i18n'

/** 왼쪽 목록의 대화 한 줄 (채팅과 오케스트레이션을 같은 모양으로) */
export interface ConvRow {
  key: string
  kind: 'chat' | 'orchestrator'
  id: string
  updatedAt: number
  projectId?: string
  /** 사용자가 직접 옮긴 소속이다 */
  placed?: boolean
  title: string
  /** 이 일을 맡긴 다른 맥의 이름 */
  from?: string
  text: string
  agent: ChatInfo['agent']
  profile: string
  openChatId?: string
  /** 작업자의 일까지 본 상태 */
  status?: ShownStatus
  /** 즐겨찾기. 칸이 없으면 아직 기록이 없어 즐겨찾기할 수 없는 대화다 */
  favorite?: boolean
  chat?: ChatLogSummary
}

export interface ProjectGroup {
  project: ProjectInfo
  rows: ConvRow[]
  /** 즐겨찾기 구역으로 올라간 대화 수 */
  starred: number
}

export interface RowGroups {
  /** 즐겨찾기한 채팅과 오케스트레이션 (최근 활동 순). 아래 구역에는 다시 나오지 않는다 */
  favorites: ConvRow[]
  pinned: ProjectGroup[]
  recent: ProjectGroup[]
  general: ConvRow[]
  generalStarred: number
}

/** 채팅 기록 + 오케스트레이션 이력 + 아직 기록이 없는 열린 오케스트레이션. 최근 순 */
export function convRows(chats: ChatLogSummary[], orch: SessionSummary[], live: Record<string, ChatInfo>, projects: ProjectInfo[]): ConvRow[] {
  const all = Object.values(live)
  const rows: ConvRow[] = chats.map((c) => {
    const l = c.openChatId ? live[c.openChatId] : undefined
    return {
      key: `c:${c.id}`,
      kind: 'chat',
      id: c.id,
      updatedAt: c.updatedAt,
      projectId: c.projectId,
      placed: c.placed,
      title: c.count || c.named ? c.title : tr('newChat'),
      ...(c.from ? { from: c.from } : {}),
      text: c.lastText,
      agent: c.agent,
      profile: c.profile,
      openChatId: c.openChatId,
      status: l ? shownStatus(l, all) : c.status,
      ...(c.count || c.named ? { favorite: !!c.favorite } : {}),
      chat: c
    }
  })
  for (const s of orch) {
    const l = s.openChatId ? live[s.openChatId] : undefined
    rows.push({ key: `o:${s.id}`, kind: 'orchestrator', id: s.id, updatedAt: s.updatedAt, projectId: s.projectId, placed: s.placed, title: l?.title ?? s.title, text: s.lastMessage, agent: s.agent, profile: s.profile, openChatId: s.openChatId, status: l && shownStatus(l, all), favorite: s.pinned })
  }
  const shown = new Set(rows.map((r) => r.openChatId))
  for (const l of all)
    if (l.role === 'orchestrator' && !l.parentId && !shown.has(l.id)) {
      const projectId = shownProject(l, projects)?.id
      rows.push({ key: `o:${l.id}`, kind: 'orchestrator', id: l.id, updatedAt: Date.now(), projectId, placed: isPlaced(l.place, projectId), title: l.title, text: '', agent: l.agent, profile: l.profile, openChatId: l.id, status: shownStatus(l, all) })
    }
  return rows.sort((a, b) => b.updatedAt - a.updatedAt)
}

/**
 * 즐겨찾기를 맨 위로 빼고 나머지를 프로젝트별로 나눈다. 찾는 글이 있으면 이름이 맞는 프로젝트는 대화를 모두, 아니면 맞는 대화만 남긴다.
 * 목록에 없는 프로젝트의 대화는 버리지 않고 "일반"에 둔다.
 */
export function groupRows(rows: ConvRow[], projects: ProjectInfo[], query = ''): RowGroups {
  const q = query.normalize('NFC').trim().toLowerCase()
  const hit = (s: string) => s.normalize('NFC').toLowerCase().includes(q)
  const match = (r: ConvRow) => !q || hit(r.title) || hit(r.text)
  const by = new Map<string, ConvRow[]>(projects.map((p) => [p.id, []]))
  const general: ConvRow[] = []
  for (const r of rows) (by.get(r.projectId ?? '') ?? general).push(r)
  // 프로젝트 순서는 즐겨찾기한 대화까지 세어 정한다 (별을 붙여도 순서가 바뀌지 않게)
  const all = sortProjects(projects.map((p) => ({ ...p, lastUsedAt: Math.max(p.lastUsedAt, by.get(p.id)![0]?.updatedAt ?? 0) })))
  const favorites = new Set<ConvRow>()
  const groups = all
    .map((project) => {
      const named = hit(project.name)
      const mine = by.get(project.id)!
      const found = named ? mine : mine.filter(match)
      for (const r of found) if (r.favorite) favorites.add(r)
      return { named, group: { project, rows: found.filter((r) => !r.favorite), starred: mine.filter((r) => r.favorite).length } }
    })
    .filter((g) => !q || g.named || g.group.rows.length)
    .map((g) => g.group)
  const loose = general.filter(match)
  for (const r of loose) if (r.favorite) favorites.add(r)
  return {
    favorites: rows.filter((r) => favorites.has(r)),
    pinned: groups.filter((g) => g.project.pinned),
    recent: groups.filter((g) => !g.project.pinned),
    general: loose.filter((r) => !r.favorite),
    generalStarred: general.filter((r) => r.favorite).length
  }
}
