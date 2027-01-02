import { useEffect, useRef, useState } from 'react'
import type { Terminal } from '@xterm/xterm'
import { Info, Maximize2, SquareX } from 'lucide-react'
import type { MacTermEvent, MacTermInfo, MacView } from '@shared/mac-remote'
import { cn } from '../lib/cn'
import { usableTermSize } from '../lib/paneCollapse'
import { guardTerm, newTerm } from '../lib/term'
import { Button } from '../ui/button'
import { MacGrantOff, MacOffline } from './MacStatus'
import PaneHeader from './PaneHeader'
import { tr } from '../lib/i18n'

type Off = 'lost' | 'grant' | 'gone' | 'flood'

/** 상대 맥의 터미널. 프로그램은 상대 맥에서 돌고, 이 칸을 닫거나 끊겨도 그대로 있다 */
export default function MacTermPane({ mac, term: id, info, name, focused, onEnd }: { mac: MacView; term: string; info?: MacTermInfo; name: string; focused: boolean; onEnd(): void }) {
  const host = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const [off, setOff] = useState<Off | null>(null)
  const [exit, setExit] = useState<number | null>(null)
  /** 창 크기를 이 칸이 정하는가 */
  const [mine, setMine] = useState(true)
  const [note, setNote] = useState<'dropped' | 'late' | 'skipped' | null>(null)
  const [tries, setTries] = useState(0)
  const take = useRef(() => {})

  useEffect(() => {
    const { term, fit, onFont } = newTerm(host.current!)
    guardTerm(term)
    termRef.current = term
    let alive = true
    let ready = false
    let own = false
    let sent = ''
    const doFit = (force = false) => {
      if ((!own && !force) || !alive) return
      const d = fit.proposeDimensions()
      if (!usableTermSize(d)) return
      const at = `${d!.cols}x${d!.rows}`
      if (at === sent && !force) return
      sent = at
      term.resize(d!.cols, d!.rows)
      void window.api.macs.termSize(mac.id, id, d!.cols, d!.rows)
    }
    take.current = () => doFit(true)
    const size = (cols: number, rows: number, me: boolean) => {
      own = me
      setMine(me)
      if (!me) {
        sent = ''
        term.resize(cols, rows)
      } else doFit()
    }
    const drawn = (n: number) => n > 0 && void window.api.macs.termDrawn(mac.id, id, n)
    const on: { [K in MacTermEvent['t']]: (e: Extract<MacTermEvent, { t: K }>) => void } = {
      screen: ({ screen: s, skipped }) => {
        // 옛 출력 속 물음(커서 위치 등)에 xterm이 다시 답해 상대 셸에 글자가 찍히지 않게, 다 그린 뒤부터 입력을 보낸다
        ready = false
        term.reset()
        sent = ''
        term.resize(s.cols, s.rows)
        term.write(s.tail, () => {
          if (!alive) return
          ready = true
          drawn(s.tail.length)
          size(s.cols, s.rows, s.mine)
        })
        setOff(null)
        if (skipped) setNote('skipped')
      },
      data: ({ data }) => term.write(data, () => alive && drawn(data.length)),
      size: (e) => size(e.cols, e.rows, e.mine),
      exit: (e) => {
        ready = false
        setExit(e.code)
      },
      off: (e) => {
        ready = true // 친 글자를 버렸다고 알릴 수 있게 받는다
        setOff(e.why)
      },
      late: () => setNote('late')
    }
    const stop = window.api.macs.onEvent((e) => {
      if (e.k === 'term' && e.id === mac.id && e.term === id) (on[e.ev.t] as (x: MacTermEvent) => void)(e.ev)
    })
    term.onData((d) => {
      if (ready) void window.api.macs.termWrite(mac.id, id, d).then((ok) => !ok && alive && setNote('dropped'), () => alive && setNote('dropped'))
    })
    onFont(() => doFit())
    const ro = new ResizeObserver(() => doFit())
    ro.observe(host.current!)
    void window.api.macs.termShow(mac.id, id).catch(() => setOff('lost'))
    return () => {
      alive = false
      stop()
      ro.disconnect()
      void window.api.macs.termHide(mac.id, id).catch(() => {})
      term.dispose()
    }
  }, [mac.id, id, tries])

  useEffect(() => {
    if (focused) termRef.current?.focus()
  }, [focused, tries])
  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(null), 8000)
    return () => clearTimeout(t)
  }, [note])

  const live = !off && exit === null && mac.state === 'online'
  return (
    <div data-mac-term={id} className="flex min-w-0 flex-1 flex-col bg-panel">
      <PaneHeader
        place={mac.name}
        agent={info?.agent ?? 'shell'}
        role={info && info.agent !== 'shell' ? tr('terminal') : undefined}
        sub={name || undefined}
        meta={exit !== null ? <span className="shrink-0 text-sm text-warning">{tr('exited')}</span> : undefined}
        actions={live && !mine ? [{ icon: Maximize2, label: tr('termTakeSize'), onSelect: () => take.current() }] : []}
        more={[{ icon: SquareX, label: tr('endTerminal'), danger: true, disabled: !live && exit === null && off !== 'gone', onSelect: onEnd }]}
      />
      <MacOffline mac={mac} className="m-2 mb-0" />
      {mac.state === 'online' && off === 'grant' && <MacGrantOff mac={mac} what="terminal" className="m-2 mb-0" />}
      {off === 'gone' && <Bar>{tr('macTermGone')}</Bar>}
      {off === 'flood' && (
        <Bar>
          <span className="min-w-0 flex-1">{tr('macTermFlood')}</span>
          <Button size="sm" onClick={() => setTries((n) => n + 1)}>{tr('macRetry')}</Button>
        </Bar>
      )}
      {live && !mine && (
        <Bar>
          <span className="min-w-0 flex-1">{tr('macTermTheirSize', { name: mac.name })}</span>
          <Button size="sm" onClick={() => take.current()}>{tr('termTakeSize')}</Button>
        </Bar>
      )}
      {note && <Bar>{tr(note === 'skipped' ? 'macTermSkipped' : note === 'late' ? 'macTermLate' : 'macTermDropped')}</Bar>}
      <div data-term-screen className={cn('min-h-0 flex-1 pt-2 pl-3', !mine && 'overflow-auto', !live && 'opacity-60')} ref={host} />
    </div>
  )
}

const Bar = ({ children }: { children: React.ReactNode }) => (
  <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line-subtle bg-elevated px-3 py-1.5 text-sm text-fg-muted">
    <Info size={16} strokeWidth={1.5} className="shrink-0" aria-hidden />
    {children}
  </div>
)
