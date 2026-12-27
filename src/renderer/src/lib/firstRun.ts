import { useEffect, useRef, useState } from 'react'
import { SETUP_TOOLS, type OptionalState, type SetupRow, type SetupTool } from '@shared/first-run'

export interface Setup {
  rows: Record<SetupTool, SetupRow>
  /** null이면 아직 모른다 */
  optional: OptionalState | null
  checkAll(): void
  login(t: SetupTool): void
  cancel(t: SetupTool): void
}

/** 도구의 설치·로그인 상태. 화면을 연 때, 창이 다시 앞으로 올 때, [다시 확인]을 누를 때 본다. 세 도구를 동시에 묻고 끝나는 줄부터 바꾼다 */
export function useSetup(): Setup {
  const [rows, setRows] = useState<Setup['rows']>({ claude: 'checking', codex: 'checking', gemini: 'checking' })
  const [optional, setOptional] = useState<Setup['optional']>(null)
  // 줄마다 마지막에 시작한 일의 번호. 늦게 온 옛 답은 버린다
  const turn = useRef({ claude: 0, codex: 0, gemini: 0 })
  const waiting = useRef(new Set<SetupTool>())
  const put = (t: SetupTool, r: SetupRow) => setRows((all) => ({ ...all, [t]: r }))

  const follow = async (t: SetupTool, job: Promise<SetupRow>) => {
    const n = ++turn.current[t]
    const r = await job.catch((): SetupRow => 'unknown')
    if (n !== turn.current[t]) return
    waiting.current.delete(t)
    put(t, r)
  }
  const refresh = (quiet: boolean) => {
    for (const t of SETUP_TOOLS) {
      if (waiting.current.has(t)) continue
      if (!quiet) put(t, 'checking')
      void follow(t, window.api.firstRun.check(t))
    }
    void window.api.firstRun.optional().then(setOptional, () => {})
  }
  useEffect(() => {
    refresh(false)
    const again = () => refresh(true)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- 화면을 열 때 한 번

  return {
    rows,
    optional,
    checkAll: () => refresh(false),
    login: (t) => {
      waiting.current.add(t)
      put(t, 'waiting')
      void follow(t, window.api.firstRun.login(t))
    },
    cancel: (t) => {
      waiting.current.delete(t)
      put(t, 'login')
      void follow(t, window.api.firstRun.cancelLogin(t).then(() => window.api.firstRun.check(t)))
    }
  }
}
