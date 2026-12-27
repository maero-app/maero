import { useEffect, useState } from 'react'
import { agentModels, setAgentModels, type AgentModelCatalog } from '@shared/models'

// 모델 선택지는 main이 정한다 (Gemini는 백엔드별, agy면 `agy models` 목록). 앱에서 한 번만 받아 오고 바뀌면 다시 그린다
const listeners = new Set<(c: AgentModelCatalog) => void>()
let started = false

function start(): void {
  if (started) return
  started = true
  const apply = (c: AgentModelCatalog) => {
    setAgentModels(c)
    for (const l of listeners) l(c)
  }
  void window.api.models.list().then(apply).catch(() => {})
  window.api.models.onChanged(apply)
}

/** 지금 쓰는 모델 선택지. specLabel 등 shared/models 함수도 같은 목록을 본다 */
export function useAgentModels(): AgentModelCatalog {
  const [cat, setCat] = useState(agentModels)
  useEffect(() => {
    start()
    listeners.add(setCat)
    setCat(agentModels())
    return () => {
      listeners.delete(setCat)
    }
  }, [])
  return cat
}
