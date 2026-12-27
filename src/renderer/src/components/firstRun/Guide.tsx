import { useEffect, useRef, useState } from 'react'
import { Dialog as D } from 'radix-ui'
import { cn } from '../../lib/cn'
import { tr, type PlainKey } from '../../lib/i18n'
import { Button } from '../../ui/button'
import GuidePic, { type PicId } from './GuidePic'

/** 사용법 카드. 순서나 내용을 바꾸면 shared/first-run.ts의 GUIDE_VERSION을 올린다 */
export const GUIDE: { pic: PicId; title: PlainKey; text: PlainKey }[] = [
  { pic: 'chat', title: 'frChat', text: 'frChatText' },
  { pic: 'split', title: 'frSplit', text: 'frSplitText' },
  { pic: 'ask', title: 'frAsk', text: 'frAskText' },
  { pic: 'rules', title: 'frRules', text: 'frRulesText' },
  { pic: 'remote', title: 'frRemote', text: 'frRemoteText' },
  { pic: 'browser', title: 'frBrowser', text: 'frBrowserText' },
  { pic: 'voice', title: 'frVoice', text: 'frVoiceText' }
]
const LAST = GUIDE.length - 1

/** 단추나 링크, 글 칸에서 누른 Enter는 그 자리의 일이다 */
export const plainKey = (e: KeyboardEvent): boolean => !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.isComposing
export const onControl = (e: KeyboardEvent): boolean => !!(e.target as HTMLElement | null)?.closest?.('button, a, code, textarea')

interface Props {
  card: number
  onCard(i: number): void
  /** 첫 카드에서 [이전]. 없으면 첫 카드에 [이전]이 없다 */
  onBack?(): void
  onEnd(): void
  /** 다시 보는 중: [건너뛰기] 대신 [닫기], [시작하기] 대신 [완료] */
  again?: boolean
}

export function Guide({ card, onCard, onBack, onEnd, again }: Props) {
  const title = useRef<HTMLHeadingElement>(null)
  const byDot = useRef(false)
  const c = GUIDE[card]
  const next = () => (card < LAST ? onCard(card + 1) : onEnd())
  const back = () => (card > 0 ? onCard(card - 1) : onBack?.())
  // 카드가 바뀌면 제목부터 읽는다. 점을 눌렀으면 초점은 점에 둔다
  useEffect(() => {
    if (!byDot.current) title.current?.focus({ preventScroll: true })
    byDot.current = false
  }, [card])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!plainKey(e)) return
      if (e.key === 'ArrowRight' && card < LAST) next()
      else if (e.key === 'ArrowLeft' && card > 0) back()
      else if (e.key === 'Enter' && !onControl(e)) next()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return (
    <>
      <main className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto py-4', again ? 'px-6' : 'px-8')}>
        <div className={cn('m-auto grid w-full items-center gap-8 md:grid-cols-[480px_minmax(0,1fr)]', again ? 'max-w-213' : 'max-w-213 min-[1000px]:max-w-235 min-[1000px]:gap-12')}>
          <GuidePic id={c.pic} label={tr('frPicAlt', { title: tr(c.title) })} />
          <div>
            <span className="text-xs text-fg-muted tabular-nums">
              {card + 1} / {GUIDE.length}
            </span>
            <h1 ref={title} tabIndex={-1} className="mt-1 text-xl font-semibold break-keep outline-none">
              {tr(c.title)}
            </h1>
            <p className="mt-3 text-md break-keep text-fg-muted">{tr(c.text)}</p>
            {card === LAST && !again && <p className="mt-4 border-t border-line-subtle pt-3 text-sm break-keep text-fg-muted">{tr('frSeeAgain')}</p>}
          </div>
        </div>
      </main>
      <footer className="flex h-14 shrink-0 items-center gap-2 border-t border-line-subtle px-5">
        <div className="flex w-50">
          {(card > 0 || onBack) && (
            <Button size="lg" variant="ghost" onClick={back}>
              {tr('frBack')}
            </Button>
          )}
        </div>
        <div className="mx-auto flex">
          {GUIDE.map((g, i) => (
            <button
              key={g.pic}
              type="button"
              aria-label={tr('frCardN', { n: i + 1, title: tr(g.title) })}
              aria-current={i === card || undefined}
              onClick={() => {
                byDot.current = i !== card
                onCard(i)
              }}
              className="grid h-7 w-6 place-items-center rounded-sm hover:bg-hover"
            >
              <span className={cn('size-1.75 rounded-full', i === card ? 'bg-accent' : 'bg-line-strong')} />
            </button>
          ))}
        </div>
        <div className="flex w-50 justify-end gap-2">
          {card < LAST && (
            <Button size="lg" variant="ghost" onClick={onEnd}>
              {again ? tr('close') : tr('frSkip')}
            </Button>
          )}
          <Button size="lg" variant="primary" onClick={next}>
            {card < LAST ? tr('next') : again ? tr('done') : tr('frStart')}
          </Button>
        </div>
      </footer>
    </>
  )
}

/** 앱 위에 뜨는 "사용법 다시 보기" */
export function GuideDialog({ onClose }: { onClose(): void }) {
  const [card, setCard] = useState(0)
  return (
    <D.Root open onOpenChange={(v) => !v && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-app/70 data-[state=open]:animate-in" />
        <D.Content
          data-guide
          data-dialog-body
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            ;(e.currentTarget as HTMLElement).querySelector('h1')?.focus()
          }}
          className="fixed top-1/2 left-1/2 z-50 flex h-113 max-h-[calc(100vh-24px)] w-217 max-w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl bg-overlay shadow-overlay data-[state=open]:animate-in"
        >
          <D.Title className="sr-only">{tr('frGuide')}</D.Title>
          <Guide again card={card} onCard={setCard} onEnd={onClose} />
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}
