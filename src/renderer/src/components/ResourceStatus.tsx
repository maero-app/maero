import { Activity, Square, TriangleAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { formatCpu, formatDisk, formatMem, type ResourceLevel, type ResourcePoint, type ResourceSnapshot, type ResourceUse } from '@shared/resource'
import { cn } from '../lib/cn'
import { tr } from '../lib/i18n'
import { useResource } from '../lib/useResource'
import { IconButton } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { AgentMark } from '../ui/status'
import { Tip } from '../ui/tooltip'

const TEXT: Record<ResourceLevel, string> = { ok: '', warn: 'text-warning', danger: 'text-danger' }
const pressureText = (s: ResourceSnapshot): string => (s.mem.pressure === null ? tr('unavailable') : s.mem.pressure === 'normal' ? tr('resNormal') : s.mem.pressure === 'warn' ? tr('resWarn') : tr('resCritical'))
const cpuText = (n: number | null, measuring: boolean): string => (n !== null ? formatCpu(n) : measuring ? tr('resMeasuring') : tr('unavailable'))
const memText = (n: number | null): string => (n !== null ? formatMem(n) : tr('unavailable'))

const SPAN_MS = 5 * 60_000
const W = 320
const H = 40

/** 최근 5분의 선 하나 (0~100%). 재지 못한 곳은 잇지 않는다. 올리면 그때의 값을 읽는다 */
function Trend({ points, now, pick, label }: { points: ResourcePoint[]; now: number; pick(p: ResourcePoint): number | null; label: string }) {
  const [at, setAt] = useState<number | null>(null)
  const x = (p: ResourcePoint) => W - (Math.max(0, now - p.at) / SPAN_MS) * W
  const y = (v: number) => H - 1 - (v / 100) * (H - 2)
  let d = ''
  let pen = false
  let before = 0
  for (const p of points) {
    const v = pick(p)
    // 재지 않은 동안(창이 가려짐)도 잇지 않는다
    if (v === null || p.at - before > 25_000) pen = false
    before = p.at
    if (v === null) continue
    d += `${pen ? 'L' : 'M'}${x(p).toFixed(1)} ${y(v).toFixed(1)}`
    pen = true
  }
  const near = at === null ? null : points.reduce<ResourcePoint | null>((b, p) => (pick(p) !== null && (!b || Math.abs(x(p) - at) < Math.abs(x(b) - at)) ? p : b), null)
  const v = near && pick(near)
  return (
    <div className="mt-2">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="block h-10 w-full overflow-visible"
        role="img"
        aria-label={label}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setAt(((e.clientX - r.left) / r.width) * W)
        }}
        onPointerLeave={() => setAt(null)}
      >
        <rect width={W} height={H} fill="transparent" />
        <line x1={0} x2={W} y1={H} y2={H} className="stroke-line" vectorEffect="non-scaling-stroke" />
        <path d={d} fill="none" className="stroke-accent" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {near && <line x1={x(near)} x2={x(near)} y1={0} y2={H} className="stroke-fg-faint" vectorEffect="non-scaling-stroke" />}
      </svg>
      <p className="mt-1 text-xs tabular-nums text-fg-faint">{near && v !== null ? tr('resAt', { v: formatCpu(v), n: Math.round((now - near.at) / 1000) }) : tr('resLast5')}</p>
    </div>
  )
}

function Tile({ name, value, note, level, children }: { name: string; value: string; note?: ReactNode; level: ResourceLevel; children?: ReactNode }) {
  return (
    <section className="min-w-0 rounded-lg border border-line-subtle bg-panel p-3">
      <h3 className="text-sm text-fg-muted">{name}</h3>
      <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
        <span className="text-lg font-semibold tabular-nums">{value}</span>
        {note && (
          <span className={cn('inline-flex items-center gap-1 text-sm text-fg-muted', TEXT[level])}>
            {level !== 'ok' && <TriangleAlert size={14} strokeWidth={1.5} />}
            {note}
          </span>
        )}
      </p>
      {children}
    </section>
  )
}

function Row({ mark, name, sub, use, measuring, onOpen, onStop }: { mark?: ReactNode; name: string; sub?: string; use: ResourceUse; measuring: boolean; onOpen?(): void; onStop?(): void }) {
  const body = (
    <>
      {mark}
      <span className="min-w-0 truncate">{name}</span>
      {sub && <span className="min-w-0 shrink-[4] truncate text-xs text-fg-faint">{sub}</span>}
    </>
  )
  return (
    <li className="flex h-8 items-center gap-2 border-t border-line-subtle px-3 text-sm first:border-t-0">
      {onOpen ? (
        <button onClick={onOpen} title={tr('resOpenChat')} className="flex h-full min-w-0 flex-1 items-center gap-2 text-left hover:text-accent">
          {body}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2">{body}</span>
      )}
      <span className="w-20 shrink-0 text-right tabular-nums">{cpuText(use.cpu, measuring)}</span>
      <span className="w-20 shrink-0 text-right tabular-nums">{memText(use.mem)}</span>
      <span className="flex w-6 shrink-0 justify-center">{onStop && <IconButton size="sm" icon={Square} label={tr('resStop')} tipSide="top" onClick={onStop} />}</span>
    </li>
  )
}

const Head = ({ children, sum }: { children: ReactNode; sum?: string }) => (
  <div className="mb-1.5 mt-5 flex items-baseline gap-2 px-3 text-xs text-fg-faint">
    <h3 className="text-sm font-semibold text-fg">{children}</h3>
    {sum && <span className="tabular-nums text-fg-muted">{sum}</span>}
    <span className="ml-auto w-20 text-right">CPU</span>
    <span className="w-20 text-right">{tr('resMemory')}</span>
    <span className="w-6" />
  </div>
)
const LIST = 'rounded-lg border border-line-subtle bg-panel'

function Detail({ s, onOpenChat }: { s: ResourceSnapshot; onOpenChat(id: string): void }) {
  const d = s.detail
  const PART = { app: tr('resApp'), browser: tr('resBrowser'), voice: tr('resVoice'), terminal: tr('resTerminal'), computer: tr('resComputer') }
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Tile name="CPU" value={cpuText(s.cpu, s.measuring)} note={s.level.cpu !== 'ok' && tr('resBusy')} level={s.level.cpu}>
          <Trend points={s.points} now={s.at} pick={(p) => p.cpu} label={tr('resCpuTrend')} />
        </Tile>
        <Tile name={tr('resMemory')} value={`${memText(s.mem.used)} / ${formatMem(s.mem.total)}`} note={tr('resPressure', { v: pressureText(s) })} level={s.level.mem}>
          <Trend points={s.points} now={s.at} pick={(p) => p.mem} label={tr('resMemTrend')} />
        </Tile>
        <Tile name={tr('resSwap')} value={s.swap ? formatMem(s.swap.used) : tr('unavailable')} level="ok" />
        <Tile name={tr('resDisk')} value={s.disk ? tr('resFree', { v: formatDisk(s.disk.free) }) : tr('unavailable')} note={s.disk && tr('resOf', { v: formatDisk(s.disk.total) })} level={s.level.disk} />
      </div>
      {!d ? (
        <p className="mt-5 px-3 text-sm text-fg-muted">{s.measuring ? tr('resMeasuring') : tr('resNoProcs')}</p>
      ) : (
        <>
          <Head sum={`${cpuText(d.maero.cpu, d.measuring)} · ${memText(d.maero.mem)}`}>{tr('resMaero')}</Head>
          <ul className={LIST}>
            {d.chats.map((c) => (
              <Row
                key={c.id}
                mark={<AgentMark agent={c.agent} named />}
                name={c.title}
                sub={c.parentTitle ? tr('resWorkerOf', { v: c.parentTitle }) : undefined}
                use={c}
                measuring={d.measuring}
                onOpen={() => onOpenChat(c.id)}
                onStop={c.status === 'running' ? () => window.api.chat.stop(c.id) : undefined}
              />
            ))}
            {d.parts.map((p) => (
              <Row key={p.kind} name={PART[p.kind]} use={p} measuring={d.measuring} />
            ))}
          </ul>
          <Head>{tr('resOthers')}</Head>
          <ul className={LIST}>
            {d.others.map((o) => (
              <Row key={o.name} name={o.name} use={o} measuring={d.measuring} />
            ))}
          </ul>
        </>
      )}
    </>
  )
}

/** 상태 표시줄의 CPU·메모리 표시 + 자세한 칸. 자리가 모자라면 먼저 줄어든다: 넘친 말은 다음 줄로 밀려 가려지고 아이콘만 남는다 */
export default function ResourceStatus({ onOpenChat }: { onOpenChat(id: string): void }) {
  const [open, setOpen] = useState(false)
  const s = useResource(open)
  const level = !s ? 'ok' : s.level.mem !== 'ok' ? s.level.mem : s.level.cpu
  const cpu = `CPU ${s ? cpuText(s.cpu, s.measuring) : '…'}`
  const mem = s ? tr('resMemoryIs', { v: pressureText(s) }) : ''
  // 부족한 쪽을 앞에 둔다: 좁을 때 끝까지 남는다
  const words = s && s.level.mem !== 'ok' ? [mem, cpu] : [cpu, mem]
  return (
    <>
      <Tip label={tr('resTip', { v: `${cpu}${mem && ` · ${mem}`}` })} side="top">
        <button
          onClick={() => setOpen(true)}
          aria-label={tr('resTip', { v: `${cpu}${mem && ` · ${mem}`}` })}
          data-resource
          className={cn('flex h-full min-w-7 shrink-[9999] flex-wrap gap-x-1 overflow-hidden px-2 tabular-nums text-fg-muted transition-colors hover:bg-hover hover:text-fg', TEXT[level])}
        >
          <span className="flex h-6 items-center">{level === 'ok' ? <Activity size={12} strokeWidth={1.75} /> : <TriangleAlert size={12} strokeWidth={1.75} />}</span>
          {words.filter(Boolean).map((w, i) => (
            <span key={i} className="flex h-6 items-center">{i > 0 ? `· ${w}` : w}</span>
          ))}
        </button>
      </Tip>
      <Dialog open={open} onOpenChange={setOpen} title={tr('resTitle')} icon={Activity} width="lg" description={tr('resAbout')}>
        {s ? <Detail s={s} onOpenChat={(id) => { setOpen(false); onOpenChat(id) }} /> : <p className="text-sm text-fg-muted">{tr('resMeasuring')}</p>}
      </Dialog>
    </>
  )
}
