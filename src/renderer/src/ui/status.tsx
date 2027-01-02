import { acpMap } from '@shared/acp-agents'
import type { ShownStatus } from '@shared/background'
import type { AgentKind, ChatAgent, SpawnResult } from '@shared/types'
import type { ComponentType } from 'react'
import { Check, CircleAlert, CircleDashed, LoaderCircle, Square } from 'lucide-react'
import { AGENT_MARK, agentLogo, type LogoAgent } from '@shared/agent-marks'
import { cn } from '../lib/cn'
import { tr } from '../lib/i18n'

export type Status = ShownStatus
export const STATUS_LABEL: Record<Status, string> = { get idle() { return tr('idle') }, get running() { return tr('running2') }, get background() { return tr('inBackground') }, get done() { return tr('done') }, get failed() { return tr('failed2') }, get stopped() { return tr('stopped2') } }
/** 그래프 선 색처럼 CSS 변수가 필요한 곳에서 쓴다 */
export const STATUS_VAR: Record<Status, string> = {
  idle: 'var(--color-fg-faint)',
  running: 'var(--color-accent)',
  background: 'var(--color-accent)',
  done: 'var(--color-success)',
  failed: 'var(--color-danger)',
  stopped: 'var(--color-warning)'
}

/** 상태: 아이콘 + 색 (+ 글자). 실행 중은 회전 로더, 답은 끝나고 뒤에서만 도는 중은 멈춘 점선 원, 완료는 체크, 실패는 경고, 중지는 사각형 */
export function StatusBadge({ status, label = true, className }: { status: Status; label?: boolean; className?: string }) {
  const cls = {
    idle: 'text-fg-faint',
    running: 'text-accent',
    background: 'text-accent',
    done: 'text-success',
    failed: 'text-danger',
    stopped: 'text-warning'
  }[status]
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 text-sm', cls, className)} title={label ? undefined : STATUS_LABEL[status]}>
      {status === 'running' ? (
        <LoaderCircle size={14} strokeWidth={1.75} className="animate-spin" />
      ) : status === 'background' ? (
        <CircleDashed size={14} strokeWidth={1.75} />
      ) : status === 'done' ? (
        <Check size={14} strokeWidth={1.75} />
      ) : status === 'failed' ? (
        <CircleAlert size={14} strokeWidth={1.75} />
      ) : status === 'stopped' ? (
        <Square size={11} strokeWidth={2} />
      ) : (
        <span className="size-1.5 rounded-full bg-current" />
      )}
      {label && STATUS_LABEL[status]}
    </span>
  )
}

export type AgentId = AgentKind
export const AGENT_NAME: Record<AgentId, string> = { claude: 'Claude', codex: 'GPT', gemini: 'Gemini', ...acpMap((a) => a.name), get shell() { return tr('terminal') } }

/** 터미널의 이름: 종류 · 폴더 */
export const terminalTitle = (s: SpawnResult): string => `${s.agent === 'shell' ? AGENT_NAME.shell : `${AGENT_NAME[s.agent]} ${tr('terminal')}`} · ${s.cwd.split('/').pop() || '/'}`

/** 아이콘 자리에 lucide 아이콘이나 에이전트 표시를 넣을 수 있는 모양 (메뉴·명령 팔레트) */
export type IconType = ComponentType<{ size?: number | string; strokeWidth?: number | string; className?: string }>

/** 로고가 없는 에이전트를 나타내는 글자 (shared/acp-agents.ts). 로고를 끄면 모두 글자다 (shared/agent-marks.ts) */
const letterIcon = (mark: string): IconType =>
  function Letter({ size = 16, className }) {
    return (
      <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden className={cn('shrink-0', className)}>
        <text x="12" y={mark.length > 1 ? 17 : 18.5} textAnchor="middle" fontSize={mark.length > 1 ? 14 : 18} fontWeight="700">
          {mark}
        </text>
      </svg>
    )
  }
const agentIcon = (agent: LogoAgent): IconType => {
  const d = agentLogo(agent)
  if (!d) return letterIcon(AGENT_MARK[agent])
  return function Logo({ size = 16, className }) {
    return (
      <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" fillRule="evenodd" aria-hidden className={cn('shrink-0', className)}>
        <path d={d} />
      </svg>
    )
  }
}
export const AGENT_LOGO: Record<ChatAgent, IconType> = { claude: agentIcon('claude'), codex: agentIcon('codex'), gemini: agentIcon('gemini'), ...acpMap((a) => letterIcon(a.mark)) }
export const AGENT_TEXT: Record<ChatAgent, string> = { claude: 'text-claude', codex: 'text-codex', gemini: 'text-gemini', ...acpMap(() => 'text-fg-muted') }

/** 에이전트 식별 표시: 로고나 글자, 셸은 회색 점. named: 옆에 AI 이름이 글로 없는 자리에서 화면 읽기에 이름을 알린다 */
export function AgentMark({ agent, size = 14, named }: { agent: AgentId; size?: number; named?: boolean }) {
  if (agent === 'shell') return <span aria-hidden className="inline-block size-2 shrink-0 rounded-full bg-shell" />
  const Logo = AGENT_LOGO[agent]
  const logo = <Logo size={size} className={AGENT_TEXT[agent]} />
  return named ? <span role="img" aria-label={AGENT_NAME[agent]} className="inline-flex shrink-0">{logo}</span> : logo
}
