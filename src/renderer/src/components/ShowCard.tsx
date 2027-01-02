import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, KeyRound, Smartphone, SquareTerminal } from 'lucide-react'
import type { ShowCopyWhat, ShowInfo, ShowOpened, ShowValue, ShowWhy } from '@shared/types'
import { Button } from '../ui/button'
import { cn } from '../lib/cn'
import { tr } from '../lib/i18n'

/**
 * 사용자 화면에만 보이는 카드 (짝 코드·키체인 값·명령 출력).
 * 값은 "보기"를 눌러야 이 컴포넌트의 상태로 오고, 닫히면 사라진다. 복사는 메인 프로세스가 한다.
 * 값은 글자 그대로만 그리고, 접근성 트리에는 넣지 않는다(다른 앱이 읽지 못하게).
 */
export default function ShowCard() {
  const [cards, setCards] = useState<ShowOpened[]>([])
  const [note, setNote] = useState('')
  const open = useRef(cards)
  open.current = cards

  useEffect(() => {
    let live = true
    const drop = (id: string) => setCards((l) => l.filter((c) => c.info.id !== id))
    const show = (i: ShowInfo) => {
      setNote('')
      window.api.show.open(i.id).then((o) => live && setCards((l) => [...l.filter((c) => c.info.id !== i.id), o]), () => {})
    }
    const off = [
      window.api.show.onRequest(show),
      // 다른 화면에서 봤으면 여기서는 치운다
      window.api.show.onSeen((id, view) => setCards((l) => l.filter((c) => c.info.id !== id || c.view === view))),
      window.api.show.onResolved((id, why) => {
        setCards((l) => {
          if (l.some((c) => c.info.id === id)) setNote(endNote(why))
          return l.filter((c) => c.info.id !== id)
        })
      })
    ]
    const load = () => void window.api.show.pending().then((l) => live && l.filter((i) => !open.current.some((c) => c.info.id === i.id)).forEach(show))
    load()
    off.push(window.api.guard.onFree(load)) // AI가 화면을 조작하는 동안에는 열지 못한다
    return () => {
      live = false
      off.forEach((f) => f())
      setCards([])
    }
  }, [])
  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(''), 5000)
    return () => clearTimeout(t)
  }, [note])

  const c = cards[0]
  if (c) return <Card key={c.token} o={c} close={() => setCards((l) => l.filter((x) => x !== c))} />
  return note ? (
    <div role="status" className="fixed right-(--over-right) bottom-10 z-40 rounded-lg border border-line bg-overlay px-3 py-2 text-sm shadow-overlay">
      {note}
    </div>
  ) : null
}

const endNote = (why: ShowWhy): string => (why === 'connected' ? tr('showConnected') : why === 'timeout' ? tr('showTimeout') : why === 'replaced' ? tr('showReplaced') : why === 'failed' ? tr('showFailed') : '')
const TITLE = { pair: 'showPair', secret: 'showSecret', output: 'showOutput' } as const
const ICON = { pair: Smartphone, secret: KeyRound, output: SquareTerminal }

function Card({ o, close }: { o: ShowOpened; close(): void }) {
  const { info, token } = o
  const [val, setVal] = useState<ShowValue | null>(null)
  const [hide, setHide] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [errOpen, setErrOpen] = useState(false)
  const [now, setNow] = useState(Date.now())
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      alive.current = false
      clearInterval(t)
    }
  }, [])
  const left = Math.max(0, Math.ceil(((val?.expiresAt ?? info.expiresAt) - now) / 1000))
  const pair = info.kind === 'pair'
  const Icon = ICON[info.kind]
  const shown = val && !hide

  const act = async (fn: () => Promise<void>) => {
    setBusy(true)
    setNote('')
    try {
      await fn()
    } catch {
      if (alive.current) setNote(tr('showGone'))
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  const reveal = () =>
    act(async () => {
      if (!val) {
        const v = await window.api.show.reveal(info.id, token)
        if (alive.current) setVal(v)
      }
      setHide(false)
    })
  const copy = (what: ShowCopyWhat) =>
    act(async () => {
      const r = await window.api.show.copy(info.id, token, what)
      if (alive.current) setNote(tr(r.ok ? 'showCopied' : 'couldntCopy'))
    })

  return (
    <div role="dialog" aria-label={tr(TITLE[info.kind])} data-secret className="fixed right-(--over-right) bottom-10 z-40 flex max-h-[calc(100vh-80px)] w-[460px] max-w-[calc(100vw-32px)] flex-col gap-2 overflow-auto rounded-lg border border-line bg-overlay p-3 shadow-overlay">
      <div className="flex items-center gap-2 text-sm">
        <Icon size={16} strokeWidth={1.5} className="text-accent" />
        <span className="flex-1 font-semibold">{tr(TITLE[info.kind])}</span>
        <span className={cn('text-xs tabular-nums', left < 60 ? 'text-warning' : 'text-fg-faint')}>{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</span>
      </div>
      {info.title && (
        <p className="text-sm break-words">
          <span className="text-xs text-fg-faint">{tr('pinWrittenByAi')} </span>
          {info.title}
        </p>
      )}
      {info.source && (
        <p className="max-h-16 overflow-auto text-sm break-all">
          <span className="text-xs text-fg-faint">{tr(info.kind === 'secret' ? 'showName' : 'showCommand')} </span>
          <span className="font-mono">{info.source}</span>
        </p>
      )}
      {!!info.exit && <p className="text-sm text-warning">{tr('showExit', { n: info.exit })}</p>}
      {pair && <p className="text-sm">{tr(info.via === 'tailscale' ? 'showViaTailscale' : 'showViaLan')}</p>}

      {!shown ? (
        <p className="rounded-md border border-line-subtle bg-elevated p-3 text-sm text-fg-muted">{tr(pair ? 'showMaskedCode' : 'showMaskedValue')}</p>
      ) : val.pair ? (
        <div className="flex gap-3 rounded-md border border-line-subtle bg-elevated p-3">
          {val.pair.qrSvg && <img alt={tr('qrCodeForConnectingA')} className="size-36 shrink-0 rounded-md bg-fg" src={`data:image/svg+xml;base64,${btoa(val.pair.qrSvg)}`} />}
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xs text-fg-faint">{tr('showBase')}</p>
            <p aria-hidden className="font-mono text-sm break-all">{val.pair.base}</p>
            <p className="pt-1 text-xs text-fg-faint">{tr('showCode')}</p>
            <p aria-hidden className="font-mono text-md font-semibold whitespace-nowrap">{val.pair.code}</p>
          </div>
        </div>
      ) : (
        <>
          <Output label={tr(info.kind === 'secret' ? 'showValueLabel' : 'showOutLabel')} t={val.text} />
          {val.err && (
            <div className="flex flex-col gap-1">
              <button type="button" aria-expanded={errOpen} onClick={() => setErrOpen(!errOpen)} className="flex items-center gap-1 self-start rounded-sm text-sm text-fg-muted hover:text-fg">
                {errOpen ? <ChevronDown size={16} strokeWidth={1.5} /> : <ChevronRight size={16} strokeWidth={1.5} />}
                {tr('showErrLabel')}
              </button>
              {errOpen && <Output label="" t={val.err} />}
              {errOpen && (
                <Button size="sm" className="self-start" disabled={busy} onClick={() => void copy('err')}>
                  {tr('showCopyErr')}
                </Button>
              )}
            </div>
          )}
        </>
      )}
      {pair && <p className="text-xs text-fg-muted">{`${tr('showPairHow')} ${tr('showPairQr')}`}</p>}
      <p className="min-h-4 text-xs text-fg-faint" aria-live="polite">
        {note || tr('showOnlyYou')}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          onClick={() => {
            void window.api.show.close(info.id, token).catch(() => {})
            close()
          }}
        >
          {tr('close')}
        </Button>
        {pair && (
          <Button disabled={busy} onClick={() => void copy('code')}>
            {tr('showCopyCode')}
          </Button>
        )}
        <Button disabled={busy || (!!val && !pair && !val.text?.body)} onClick={() => void copy(pair ? 'link' : 'text')}>
          {tr(pair ? 'showCopyLink' : 'copy')}
        </Button>
        <Button variant={shown ? 'secondary' : 'primary'} disabled={busy} onClick={() => (shown ? setHide(true) : void reveal())}>
          {tr(shown ? 'showHide' : pair ? 'showRevealCode' : 'showReveal')}
        </Button>
      </div>
    </div>
  )
}

/** 출력 영역: 마에로의 글과 헷갈리지 않게 테두리와 이름표로 나누고, 글자 그대로만 그린다 */
function Output({ label, t }: { label: string; t: ShowValue['text'] }) {
  return (
    <div className="rounded-md border border-dashed border-line-strong bg-app">
      {label && <p className="border-b border-dashed border-line-strong px-2 py-1 text-xs text-fg-faint">{label}</p>}
      <pre aria-hidden className="max-h-[40vh] overflow-auto p-2 font-mono text-sm break-all whitespace-pre-wrap select-text">
        {t?.body || tr('showEmpty')}
      </pre>
      {t?.cut && <p className="border-t border-dashed border-line-strong px-2 py-1 text-xs text-warning">{tr('showCut')}</p>}
    </div>
  )
}
