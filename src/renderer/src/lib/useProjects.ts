import { useEffect, useState } from 'react'
import type { ProjectsState } from '@shared/projects'

// 프로젝트 목록은 main이 정한다. 앱에서 한 번만 받아 오고, 바뀌었다는 알림이 오면 다시 읽어 쓰는 화면을 모두 다시 그린다
const EMPTY: ProjectsState = { projects: [], last: { projectId: null, kind: 'chat', agent: 'claude', profiles: {} } }
let state = EMPTY
const listeners = new Set<(s: ProjectsState) => void>()
let started = false

export async function refreshProjects(): Promise<ProjectsState> {
  try {
    state = await window.api.projects.list()
    for (const l of listeners) l(state)
  } catch {
    /* 다음 알림에서 다시 읽는다 */
  }
  return state
}

export function useProjects(): ProjectsState {
  const [s, setS] = useState(state)
  useEffect(() => {
    if (!started) {
      started = true
      void refreshProjects()
      window.api.projects.onChanged(() => void refreshProjects())
    }
    listeners.add(setS)
    setS(state)
    return () => {
      listeners.delete(setS)
    }
  }, [])
  return s
}
