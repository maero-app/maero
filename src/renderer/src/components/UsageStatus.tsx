import { Gauge, LogIn, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentUsage, UsageAgent } from '@shared/types'
import { profileLabel } from '@shared/projects'
import { agentLevel, formatAge, formatReset, summarize, usageLevel } from '@shared/usage-format'
import type { UsageLevel } from '@shared/usage-format'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { AgentMark, AGENT_NAME } from '../ui/status'
import { Tip } from '../ui/tooltip'
import { cn } from '../lib/cn'
import { tr, tw } from '../lib/i18n'
import { useUsage } from '../lib/useUsage'
import { onOpenUsage } from '../lib/usageNav'

const AGENTS: UsageAgent[] = ['claude', 'codex', 'gemini']
const TEXT: Record<UsageLevel, string> = { ok: 'text-fg-muted', warn: 'text-warning', danger: 'text-danger', unknown: 'text-fg-faint' }
const FILL: Record<UsageLevel, string> = { ok: 'bg-success', warn: 'bg-warning', danger: 'bg-danger', unknown: 'bg-line' }

export function UsageRow({ u, onGeminiLogin }: { u: AgentUsage; onGeminiLogin?(): void }) {
  return (
    <section className="min-w-0 rounded-lg border border-line-subtle bg-panel p-3">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <AgentMark agent={u.agent} />
        {AGENT_NAME[u.agent]}
        {u.account && <span className="min-w-0 truncate font-normal text-fg-muted">{tw(profileLabel(u.account))}</span>}
        {u.plan && <span className="font-normal text-fg-faint">{u.plan}</span>}
        {u.limitReached && <span className="ml-auto text-xs font-medium text-danger">{tr('limitReached')}</span>}
      </h3>
      {u.windows.length === 0 && (
        <p className={cn('text-sm', u.state === 'login-required' ? 'text-warning' : 'text-fg-muted')}>
          {u.state === 'login-required' ? tr('signInNeeded') : u.state === 'pending' ? tr('checking') : tr('unavailable')}
        </p>
      )}
      {u.windows.map((w) => {
        const lv = usageLevel(w.usedPercent)
        return (
          <div key={w.id} className="mb-2.5 last:mb-0">
            <div className="flex items-baseline justify-between text-sm">
              <span>{tw(w.label)}</span>
              <span className={cn('tabular-nums', TEXT[lv])}>{w.usedPercent == null ? tr('usageUnknown') : tr('usedLeft', { n: Math.round(w.usedPercent), n2: Math.round(100 - w.usedPercent) })}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-elevated" role="progressbar" aria-valuenow={w.usedPercent ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-label={tr('usage', { v: AGENT_NAME[u.agent], label: w.label })}>
              <div className={cn('h-full rounded-full', FILL[lv])} style={{ width: `${w.usedPercent ?? 0}%` }} />
            </div>
            <div className="mt-0.5 text-xs text-fg-faint">{tw(formatReset(w.resetsAt))}</div>
          </div>
        )
      })}
      {/* 값이 없고 조회 중이면 위에 이미 "조회 중"이 있다 */}
      {u.note && !(u.state === 'pending' && !u.windows.length) && <p className="mt-2 text-xs text-fg-faint">{tw(u.note)}</p>}
      {u.agent === 'gemini' && u.state === 'login-required' && onGeminiLogin && (
        <div className="mt-2 space-y-1">
          <Button icon={LogIn} onClick={onGeminiLogin}>
            {tr('geminiSignIn')}
          </Button>
        </div>
      )}
      <p className="mt-2 text-xs text-fg-faint">
        {u.fetchedAt ? tr('checked', { formatAge: tw(formatAge(u.fetchedAt)) }) : tr('notCheckedYet')}
      </p>
      {!!u.others?.length && (
        <div className="mt-2 border-t border-line-subtle pt-2 text-xs text-fg-faint">
          <p>{tr('otherAccounts')}</p>
          {u.others.map((o) => (
            <p key={o.account} className="mt-1 flex flex-wrap gap-x-2">
              <span className="text-fg-muted">{tw(profileLabel(o.account))}</span>
              {o.limitReached && <span className="text-danger">{tr('limitReached')}</span>}
              {o.windows.filter((w) => w.usedPercent != null).map((w) => (
                <span key={w.id} className="tabular-nums">{tw(w.label)} {tr('percentLeft', { n: Math.round(100 - w.usedPercent!) })}</span>
              ))}
              <span>{tr('checked', { formatAge: tw(formatAge(o.fetchedAt)) })}</span>
            </p>
          ))}
        </div>
      )}
    </section>
  )
}

/** 상태 표시줄의 남은 한도 요약 + 자세히 보기 창 */
export default function UsageStatus({ onGeminiLogin }: { onGeminiLogin?(): void }) {
  const snap = useUsage()
  const [open, setOpen] = useState(false)
  useEffect(() => onOpenUsage(() => setOpen(true)), [])
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now())
  // 남은 시간 표시는 1분마다 다시 그린다
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  void now

  async function refresh() {
    setBusy(true)
    try {
      await window.api.usage.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Tip label={tr('usageLeftPerAgentClick')} side="top">
        <button onClick={() => setOpen(true)} className="inline-flex h-full shrink-0 items-center gap-2 px-2 text-fg-muted transition-colors hover:bg-hover hover:text-fg">
          <Gauge size={12} strokeWidth={1.75} />
          {snap
            ? AGENTS.map((a) => (
                <span key={a} className={cn('inline-flex items-center gap-1', TEXT[agentLevel(snap[a])])}>
                  <AgentMark agent={a} size={12} named />
                  {snap[a].account && <span className="max-w-24 truncate">{tw(profileLabel(snap[a].account))}</span>}
                  {tw(summarize(snap[a]))}
                </span>
              ))
            : tr('limits')}
        </button>
      </Tip>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={tr('usageLeft')}
        icon={Gauge}
        width="lg"
        description={tr('showsOnlyWhatEachCli')}
        footer={
          <>
            <p className="mr-auto text-xs text-fg-faint">{tr('codexAndGeminiAgyUpdate')}</p>
            <Button icon={RefreshCw} disabled={busy} onClick={() => void refresh()}>
              {busy ? tr('checking') : tr('reload')}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-3 gap-4">{snap ? AGENTS.map((a) => <UsageRow key={a} u={snap[a]} onGeminiLogin={onGeminiLogin ? () => { setOpen(false); onGeminiLogin() } : undefined} />) : <p className="text-sm text-fg-muted">{tr('loading2')}</p>}</div>
      </Dialog>
    </>
  )
}
