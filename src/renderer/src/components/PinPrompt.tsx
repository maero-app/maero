import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { LockKeyhole } from 'lucide-react'
import type { PinFrame, PinInfo, PinOpened } from '@shared/types'
import { Button } from '../ui/button'
import { cn } from '../lib/cn'
import { tr } from '../lib/i18n'

/**
 * 숫자 비밀번호 직접 누르기 카드 (browser_request_pin).
 * 숫자판 그림을 누르면 페이지의 같은 자리가 눌리고 새 그림이 온다. 그 전의 누름은 보내지 않고, 들어가지 않았다고 알린다.
 * 숫자와 그림은 이 컴포넌트의 상태에만 있고 닫히면 사라진다. 누른 자리는 이 창에만 잠깐(TAP_MS) 보이고 지워진다.
 */
export default function PinPrompt() {
  const [info, setInfo] = useState<PinInfo | null>(null)
  const [opened, setOpened] = useState<PinOpened | null>(null)
  const view = useRef('')
  /** 열린 카드의 id. 풀렸다고 다시 열어 누르던 것을 지우지 않는다 */
  const shown = useRef('')

  useEffect(() => {
    const show = (i: PinInfo) => {
      view.current = ''
      shown.current = ''
      setOpened(null)
      setInfo(i)
      window.api.pin.open(i.id).then(
        (o) => {
          view.current = o.view
          shown.current = i.id
          setOpened(o)
        },
        () => setInfo((c) => (c?.id === i.id ? null : c))
      )
    }
    const off = [
      window.api.pin.onRequest(show),
      window.api.pin.onClaimed((id, v) => v !== view.current && setInfo((c) => (c?.id === id ? null : c))),
      window.api.pin.onResolved((id) => setInfo((c) => (c?.id === id ? null : c)))
    ]
    const load = () => void window.api.pin.pending().then((l) => l[0] && l[0].id !== shown.current && show(l[0]))
    load()
    off.push(window.api.guard.onFree(load)) // AI가 화면을 조작하는 동안에는 열지 못한다
    return () => off.forEach((f) => f())
  }, [])

  if (!info || opened?.info.id !== info.id) return null
  return <Card key={info.id} o={opened} close={() => setInfo(null)} />
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del']
const MAX_DIGITS = 12
/** 눌렸다는 표시가 보이는 시간 */
const TAP_MS = 220
/** 새 그림이 뜬 뒤 이만큼은 받지 않는다: 두 번 눌린 것이 아직 보지 못한 배열의 숫자를 누르지 않게 */
const SEE_MS = 180

function Card({ o, close }: { o: PinOpened; close(): void }) {
  const { info, token } = o
  const pad = info.mode === 'pad'
  const [frame, setFrame] = useState<PinFrame | null>(o.frame)
  const [val, setVal] = useState('')
  const [busy, setBusy] = useState(false)
  // 두 번 누름이 다시 그리기 전에 겹치지 않게 바로 바뀌는 값으로도 막는다
  const lock = useRef(false)
  const seen = useRef(0)
  useEffect(() => {
    seen.current = performance.now()
  }, [frame])
  const [mine, setMine] = useState(false)
  const [note, setNote] = useState('')
  const [tap, setTap] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    if (!tap) return
    const t = setTimeout(() => setTap(null), TAP_MS)
    return () => clearTimeout(t)
  }, [tap])
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const left = Math.max(0, Math.ceil((info.expiresAt - now) / 1000))

  const press = async (e: MouseEvent<HTMLImageElement>) => {
    if (!frame) return
    if (lock.current || performance.now() - seen.current < SEE_MS) return setNote(tr('pinEarly'))
    const b = e.currentTarget.getBoundingClientRect()
    const at = (v: number) => Math.min(1, Math.max(0, v))
    lock.current = true
    setBusy(true)
    setNote('')
    const x = at((e.clientX - b.left) / b.width)
    const y = at((e.clientY - b.top) / b.height)
    setTap({ x, y })
    try {
      const r = await window.api.pin.press(info.id, token, frame.seq, x, y)
      if (r.state === 'ended') return close()
      if (r.frame) setFrame(r.frame)
      if (r.state === 'pressed') setMine(true)
      else setNote(tr('pinChanged'))
    } catch {
      return close()
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const key = (k: string) => {
    if (busy) return
    setVal((v) => (k === 'del' ? v.slice(0, -1) : v.length < (info.digits ?? MAX_DIGITS) ? v + k : v))
  }
  const onKey = (e: KeyboardEvent) => {
    if (pad || !(/^\d$/.test(e.key) || e.key === 'Backspace')) return
    e.preventDefault()
    e.stopPropagation()
    key(e.key === 'Backspace' ? 'del' : e.key)
  }
  const ready = !busy && (pad ? mine : info.digits ? val.length === info.digits : !!val)
  const submit = async () => {
    setBusy(true)
    const v = val
    setVal('')
    await (pad ? window.api.pin.done(info.id, token) : window.api.pin.digits(info.id, token, v)).catch(() => {})
    close()
  }

  return (
    <div
      role="dialog"
      aria-label={tr('pinTitle')}
      data-secret
      tabIndex={-1}
      onKeyDown={onKey}
      className="fixed right-(--over-right) bottom-10 z-40 max-h-[calc(100vh-80px)] w-[420px] max-w-[calc(100vw-32px)] overflow-auto rounded-lg border border-line bg-overlay p-3 shadow-overlay outline-none"
    >
      <div className="flex items-center gap-2 text-sm">
        <LockKeyhole size={16} strokeWidth={1.5} className="text-accent" />
        <span className="flex-1 font-semibold">{tr('pinTitle')}</span>
        <span className={cn('text-xs tabular-nums', left < 60 ? 'text-warning' : 'text-fg-faint')}>{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</span>
      </div>
      <div className="mt-2 font-mono text-sm break-all">{info.origin}</div>
      {info.frameOrigin && <div className="text-xs break-all text-fg-muted">{tr('pinFrame', { v: info.frameOrigin })}</div>}
      <p className="mt-1 text-sm break-words">
        <span className="text-xs text-fg-faint">{tr('pinWrittenByAi')} </span>
        {info.purpose}
        {info.digits ? ` · ${tr('pinDigits', { n: info.digits })}` : ''}
      </p>
      {pad
        ? frame && (
            <div className="mt-2 flex justify-center">
              <div className="relative">
                <img
                  src={frame.image}
                  alt={tr('pinPadAlt')}
                  draggable={false}
                  onClick={press}
                  style={{ width: frame.w }}
                  className={cn('block max-h-[55vh] max-w-full rounded-md border border-line select-none', busy ? 'opacity-40 transition-opacity delay-200' : 'cursor-pointer')}
                />
                {tap && <span aria-hidden className="pointer-events-none absolute size-10 -translate-1/2 rounded-full border-2 border-accent bg-accent/25" style={{ left: `${tap.x * 100}%`, top: `${tap.y * 100}%` }} />}
              </div>
            </div>
          )
        : (
          <>
            <div role="status" aria-label={tr('pinCount', { n: val.length })} className="mt-3 flex min-h-3 justify-center gap-3">
              {Array.from({ length: Math.max(info.digits ?? 0, val.length) }, (_, i) => (
                <span key={i} className={cn('size-3 rounded-full border border-line-strong', i < val.length && 'border-fg bg-fg')} />
              ))}
            </div>
            <div className="mx-auto mt-3 grid w-64 grid-cols-3 gap-2">
              {KEYS.map((k) =>
                k ? (
                  <button key={k} type="button" disabled={busy} onClick={() => key(k)} className={cn('h-10 rounded-md border border-line bg-elevated hover:border-line-strong active:bg-active disabled:opacity-40', k === 'del' ? 'text-sm' : 'text-lg')}>
                    {k === 'del' ? tr('pinDelete') : k}
                  </button>
                ) : (
                  <span key="blank" />
                )
              )}
            </div>
          </>
        )}
      <p className={cn('mt-2 min-h-4 text-xs', note ? 'text-warning' : 'text-fg-faint')} aria-live="polite">
        {note || (busy ? tr('pinReading') : tr(pad ? 'pinHintPad' : 'pinHintInput'))}
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <Button
          onClick={() => {
            void window.api.pin.cancel(info.id, token).catch(() => {})
            close()
          }}
        >
          {tr('cancel')}
        </Button>
        <Button variant="primary" disabled={!ready} onClick={() => void submit()}>
          {tr(pad ? 'pinDone' : 'pinEnter')}
        </Button>
      </div>
    </div>
  )
}
