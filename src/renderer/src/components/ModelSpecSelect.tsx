import { modelLabel } from '@shared/models'
import type { ModelSpec } from '@shared/models'
import type { ChatAgent } from '@shared/types'
import { useAgentModels } from '../lib/useAgentModels'
import { Select } from '../ui/form'
import { AGENT_NAME } from '../ui/status'
import { tr, tw } from '../lib/i18n'

/** 선택 상자는 빈 문자열을 값으로 쓸 수 없어 "기본값"에 붙이는 이름 */
const NONE = '_'

/** 한 AI의 모델과 추론 수준 고르기 (프로젝트 설정, 설정 › 계정·AI). 추론을 고를 수 없는 AI는 모델만 보인다. none: 고르지 않았을 때의 글 */
export function ModelSpecSelect({ agent, id, value, none, onChange }: { agent: ChatAgent; id: string; value: ModelSpec; none: { model: string; effort: string }; onChange(v: ModelSpec): void }) {
  const cat = useAgentModels()[agent]
  // 목록에 없는 지금 값도 항목으로 보여 무엇이 저장돼 있는지 드러나게 한다
  const options = (list: readonly { value: string; label: string }[], now: string | undefined, first: string, label: string) => [
    { value: NONE, label: first },
    ...list.filter((o) => o.value).map((o) => ({ value: o.value, label: tw(o.label) })),
    ...(now && !list.some((o) => o.value === now) ? [{ value: now, label }] : [])
  ]
  const set = (key: 'model' | 'effort', v: string) => {
    const next = { ...value, [key]: v === NONE ? undefined : v }
    onChange({ ...(next.model ? { model: next.model } : {}), ...(next.effort ? { effort: next.effort } : {}) })
  }
  return (
    <div className="grid grid-cols-2 gap-2">
      <Select id={id} ariaLabel={tr('defaultModel', { v: AGENT_NAME[agent] })} value={value.model ?? NONE} onValueChange={(v) => set('model', v)} options={options(cat.models, value.model, none.model, value.model ? tw(modelLabel(agent, value.model)) : '')} />
      {cat.efforts.length > 0 && (
        <Select id={`${id}-effort`} ariaLabel={tr('reasoningEffort2', { v: AGENT_NAME[agent] })} value={value.effort ?? NONE} onValueChange={(v) => set('effort', v)} options={options(cat.efforts, value.effort, none.effort, value.effort ?? '')} />
      )}
    </div>
  )
}
