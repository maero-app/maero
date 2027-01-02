import { useEffect, useRef, useState } from 'react'
import type { Terminal } from '@xterm/xterm'
import { ArrowUp, Monitor, ShieldCheck, ShieldOff, SquareX } from 'lucide-react'
import type { SpawnResult, TermShare } from '@shared/types'
import { cn, tildify } from '../lib/cn'
import { Button } from '../ui/button'
import { CmdKey, EnterKey, Kbd } from '../ui/kbd'
import { usableTermSize } from '../lib/paneCollapse'
import { newTerm } from '../lib/term'
import PaneHeader from './PaneHeader'
import { tr } from '../lib/i18n'

interface Props {
  session: SpawnResult
  /** 끝났으면 종료 코드 */
  exit: number | null
  prependRules: boolean
  focused: boolean
  onEnd(): void
}

/** 다른 맥이 함께 보는 터미널들 (메인이 알린다) */
export function useTermShares(): TermShare[] {
  const [l, setL] = useState<TermShare[]>([])
  useEffect(() => {
    let live = true
    void window.api.pty.shared().then((x) => live && setL(x ?? []), () => {})
    const off = window.api.pty.onShared(setL)
    return () => {
      live = false
      off()
    }
  }, [])
  return l
}

export default function TerminalPane({ session, exit, prependRules, focused, onEnd }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const [input, setInput] = useState('')
  const [showRules, setShowRules] = useState(false)
  const share = useTermShares().find((s) => s.id === session.id)
  // 다른 맥이 창 크기를 정하는 동안은 이 칸에 맞추지 않고 그 크기로 본다
  const theirs = useRef<TermShare['size']>(undefined)
  const refit = useRef(() => {})
  useEffect(() => {
    theirs.current = share?.size
    refit.current()
  }, [share?.size?.cols, share?.size?.rows])

  useEffect(() => {
    const { term, fit, onFont } = newTerm(hostRef.current!)
    termRef.current = term
    const doFit = () => {
      try {
        const at = theirs.current
        if (at) return term.resize(at.cols, at.rows)
        if (!usableTermSize(fit.proposeDimensions())) return
        fit.fit()
        window.api.pty.resize(session.id, term.cols, term.rows)
      } catch {
        /* 숨김 상태 */
      }
    }
    refit.current = doFit
    requestAnimationFrame(doFit)
    onFont(doFit)
    const ro = new ResizeObserver(() => doFit())
    ro.observe(hostRef.current!)
    let alive = true
    // 화면을 새로고침한 뒤에도 앞의 출력이 보이게 최근 출력을 먼저 쓴다. 그사이 온 조각은 번호로 겹치지 않게 거른다
    let seq: number | null = null
    let early: { data: string; n: number }[] = []
    const off1 = window.api.pty.onData((id, data, n) => {
      if (id !== session.id) return
      if (seq === null) early.push({ data, n })
      else if (n > seq) term.write(data)
    })
    const off2 = window.api.pty.onExit((id, code) => id === session.id && term.write(tr('n90mProcessExited0m', { code })))
    // 키 입력은 옛 출력을 다 그린 뒤부터 보낸다: 옛 출력 속 물음(커서 위치 등)에 xterm이 다시 답해 셸에 글자가 찍히지 않게
    const connect = (tail: string, at: number) => {
      if (!alive) return
      seq = at
      term.write(tail, () => alive && term.onData((d) => window.api.pty.write(session.id, d)))
      for (const x of early) if (x.n > at) term.write(x.data)
      early = []
    }
    window.api.pty.screen(session.id).then((s) => connect(s?.tail ?? '', s?.seq ?? 0), () => connect('', 0))
    return () => {
      alive = false
      ro.disconnect()
      off1()
      off2()
      term.dispose()
    }
  }, [session.id])

  useEffect(() => {
    if (focused) termRef.current?.focus()
  }, [focused])

  async function send() {
    const msg = input.trim()
    if (!msg) return
    let text = msg
    if (prependRules && session.agent !== 'shell') {
      const r = await window.api.rules.get(session.cwd)
      if (r.combined) text = `[절대 규칙 — 반드시 지킬 것]\n${r.combined}\n[/절대 규칙]\n\n${msg}`
    }
    // 여러 줄이어도 한 메시지로 들어가도록 bracketed paste로 보낸 뒤 Enter
    window.api.pty.write(session.id, `\x1b[200~${text}\x1b[201~`)
    setTimeout(() => window.api.pty.write(session.id, '\r'), 400)
    setInput('')
    termRef.current?.focus()
  }

  const rulesOn = session.rulesInjected.length > 0
  const isAgent = session.agent !== 'shell'
  return (
    <div className="flex min-w-0 flex-1 flex-col bg-panel">
      <PaneHeader
        agent={session.agent}
        role={isAgent ? tr('terminal') : undefined}
        sub={tildify(session.cwd)}
        subTitle={session.cwd}
        meta={exit !== null ? <span className="shrink-0 text-sm text-warning">{tr('exited')}</span> : undefined}
        actions={
          isAgent
            ? [
                {
                  icon: rulesOn ? ShieldCheck : ShieldOff,
                  label: rulesOn ? tr('rulesIncludedCharactersDetails', { n: session.rulesInjected.length }) : tr('noRulesDetails'),
                  pressed: showRules,
                  className: rulesOn ? 'text-success hover:text-success' : undefined,
                  onSelect: () => setShowRules((v) => !v)
                }
              ]
            : []
        }
        more={[{ icon: SquareX, label: tr('endTerminal'), danger: true, onSelect: onEnd }]}
      />
      {showRules && (
        <div className="max-h-[40%] shrink-0 space-y-2 overflow-auto border-b border-line-subtle bg-elevated px-3 py-2.5 text-sm">
          <dl className="grid grid-cols-[72px_1fr] gap-x-3 gap-y-1">
            <dt className="text-fg-faint">{tr('profile')}</dt>
            <dd>{session.profile}</dd>
            <dt className="text-fg-faint">{tr('command2')}</dt>
            <dd className="font-mono break-all text-fg-muted">{session.commandLine}</dd>
          </dl>
          <pre className="rounded-md bg-app px-2.5 py-2 font-sans whitespace-pre-wrap text-fg-muted">{session.rulesInjected || tr('none2')}</pre>
        </div>
      )}
      {share && (
        <div role="status" data-term-share className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line-subtle bg-elevated px-3 py-1.5 text-sm text-fg-muted">
          <Monitor size={16} strokeWidth={1.5} className="shrink-0 text-accent" aria-hidden />
          <span className="min-w-0 flex-1">{share.size ? tr('termSharedSize', { name: share.size.mac }) : tr('termShared', { name: share.macs.join(', ') })}</span>
          {share.size && (
            <Button size="sm" onClick={() => window.api.pty.takeSize(session.id)}>
              {tr('termTakeSize')}
            </Button>
          )}
        </div>
      )}
      <div className={cn('min-h-0 flex-1 pt-2 pl-3', share?.size && 'overflow-auto')} ref={hostRef} />
      {isAgent && (
        <div className="shrink-0 border-t border-line-subtle p-2">
          <div className="flex items-end gap-2 rounded-lg border border-line bg-elevated p-1.5 pl-3 focus-within:border-line-strong">
            <textarea
              value={input}
              aria-label={tr('messageToSendToThe')}
              className="min-w-0 flex-1 resize-none bg-transparent py-1 text-base outline-none"
              placeholder={prependRules ? tr('messageSentWithTheAbsolute') : tr('messageYouCanAlsoType')}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  send()
                }
              }}
              rows={2}
            />
            <div className={cn('flex shrink-0 items-center gap-2')}>
              <Kbd>
                <CmdKey />
                <EnterKey />
              </Kbd>
              <Button variant="primary" size="sm" icon={ArrowUp} onClick={send}>
                {prependRules ? tr('sendWithRules') : tr('send3')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
