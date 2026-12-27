import { useEffect, useState } from 'react'
import { ACP_AGENTS, acpAgent, type AcpAgentId, type AcpAgentSettings, type AcpIssue, type AcpStatus } from '@shared/acp-agents'
import { Setting } from './settings/parts'
import { Switch } from '../ui/form'
import { getLang, tr } from '../lib/i18n'

/** 설치·로그인·결제 안내. 앱은 알려 주기만 하고 대신 진행하지 않는다 */
function issueText(id: AcpAgentId, issue: AcpIssue): string {
  const { name, company, login } = acpAgent(id)
  if (issue === 'not-installed') return tr('acpNotInstalled', { name })
  return issue === 'payment-required' ? tr('acpPaymentRequired', { company, login }) : tr('acpLoginRequired', { login })
}

function useAcpStatus(): AcpStatus[] {
  const [list, setList] = useState<AcpStatus[]>([])
  useEffect(() => void window.api.acp.status().then(setList, () => {}), [])
  return list
}

/** 새로 만들기: 내용이 어느 회사로 가는지와 지금 막힌 이유 */
export function AcpNotice({ id }: { id: AcpAgentId }) {
  const issue = useAcpStatus().find((s) => s.id === id)?.issue
  const a = acpAgent(id)
  return (
    <div className="space-y-1 pb-2">
      <p className="text-sm text-fg-muted">{tr('acpContentGoesTo', { company: a.company, name: a.name })}</p>
      {!a.tested && <p className="text-sm text-warning">{tr('acpUntested')}</p>}
      {issue && <p className="text-sm text-warning">{issueText(id, issue)}</p>}
    </div>
  )
}

/** 설정: 다른 회사 AI 켜기. 모두 기본 꺼짐 */
export function AcpAgentsSection({ on, onChange }: { on: AcpAgentSettings; onChange(v: AcpAgentSettings): void }) {
  const status = useAcpStatus()
  return (
    <Setting id="otherAi" title={tr('acpSection')}>
      <p className="text-sm text-fg-faint">{tr('acpSectionNote')}</p>
      {ACP_AGENTS.map((a) => {
        const issue = status.find((s) => s.id === a.id)?.issue
        return (
          <div key={a.id} className="pt-1">
            <Switch
              checked={on[a.id]}
              onCheckedChange={(v) => onChange({ ...on, [a.id]: v })}
              label={`${a.name} (${a.company})${a.tested ? '' : ` · ${tr('acpUntestedShort')}`}`}
            />
            <p className="text-sm text-fg-faint">{a.good[getLang()]}</p>
            {issue && <p className="text-sm text-warning">{issueText(a.id, issue)}</p>}
          </div>
        )
      })}
    </Setting>
  )
}
