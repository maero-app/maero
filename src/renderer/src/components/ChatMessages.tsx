import { Children, Fragment, isValidElement, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { toast } from '../lib/toast'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { AttachmentRef, ChatEvent, ChatPage, TurnActivity } from '@shared/types'
import { messageCopyText } from '@shared/copyText'
import { autoDeliveryLabel } from '@shared/message-source'
import { Bot, Check, ChevronRight, CircleAlert, Copy, CornerDownLeft, CornerDownRight, Download, File as FileIcon, LoaderCircle, Mic, Monitor, ShieldCheck } from 'lucide-react'
import { applyEvent, foldEvents, Item } from '../chatModel'
import { cn } from '../lib/cn'
import { Button, IconButton } from '../ui/button'
import { groupItems } from '../lib/toolGroups'
import { useViewPrefs } from '../lib/viewPrefs'
import { ToolCard, ToolGroup } from './ToolGroup'
import { ProgressLine } from './ProgressLine'
import GenImage from './GenImage'
import { AttachmentChips } from './Attachments'
import { tr, tw } from '../lib/i18n'

/** 코드 블록: 머리줄에 언어와 복사 버튼 */
function CodeBlock({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)
  const child = Children.toArray(children)[0]
  const cls = isValidElement<{ className?: string }>(child) ? child.props.className ?? '' : ''
  const lang = /language-([\w+-]+)/.exec(cls)?.[1] ?? ''
  return (
    <div className="my-2 overflow-hidden rounded-lg border border-line-subtle bg-app">
      <div className="flex h-7 items-center justify-between border-b border-line-subtle pr-1 pl-3">
        <span className="font-mono text-xs text-fg-faint">{lang || 'code'}</span>
        <IconButton
          size="sm"
          icon={copied ? Check : Copy}
          label={copied ? tr('copied') : tr('copy')}
          onClick={() => {
            navigator.clipboard.writeText(ref.current?.innerText ?? '')
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
        />
      </div>
      <pre ref={ref} className="overflow-x-auto px-3 py-2.5 font-mono text-sm leading-[1.55] [&_code]:bg-transparent [&_code]:p-0">
        {children}
      </pre>
    </div>
  )
}

/** 메시지 카드 오른쪽 위 동작: 복사(원문 전체), 사용자 메시지는 입력창에 다시 넣기. 마우스를 올리거나 포커스가 들어오면 보인다 */
function MessageActions({ item, onReuse }: { item: Extract<Item, { kind: 'user' | 'assistant' }>; onReuse?(text: string): void }) {
  const [copied, setCopied] = useState(false)
  const text = messageCopyText(item)
  if (!text) return null
  return (
    <div className="absolute top-1 right-1 flex items-center gap-0.5 rounded-md bg-overlay opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
      {onReuse && <IconButton size="sm" icon={CornerDownLeft} label={tr('putBackInTheMessage')} tipSide="top" onClick={() => onReuse(text)} />}
      <IconButton
        size="sm"
        icon={copied ? Check : Copy}
        label={copied ? tr('copied') : tr('copyMessage')}
        tipSide="top"
        onClick={() => {
          navigator.clipboard.writeText(text).then(
            () => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            },
            () => toast.error(tr('couldntCopy'))
          )
        }}
      />
    </div>
  )
}

/** 문단 안의 줄바꿈을 그대로 줄바꿈으로 보여 준다 (채팅 답변은 한 줄씩 쓰는 경우가 많다) */
function remarkSoftBreaks() {
  const walk = (node: any): void => {
    if (!Array.isArray(node.children)) return
    const out: any[] = []
    for (const c of node.children) {
      if (c.type === 'html' && /^<br\s*\/?>$/i.test(c.value)) {
        // 표 칸 안의 <br>만 줄바꿈으로 바꾼다 (그 밖의 HTML은 계속 렌더하지 않는다)
        out.push({ type: 'break' })
      } else if (c.type === 'text' && c.value.includes('\n')) {
        c.value.split('\n').forEach((part: string, i: number) => {
          if (i > 0) out.push({ type: 'break' })
          if (part) out.push({ type: 'text', value: part })
        })
      } else {
        walk(c)
        out.push(c)
      }
    }
    node.children = out
  }
  return (tree: any) => walk(tree)
}

const isLocalImageRef = (u: string): boolean => !/^(https?:|data:)/i.test(u) && /\.(png|jpe?g|webp|gif)$/i.test(u)

/** plain: 상대 맥의 글. 본문의 그림 주소는 불러오지 않고 설명 글만 보인다 */
export function Markdown({ text, plain }: { text: string; plain?: boolean }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkSoftBreaks]}
      components={{
        // 로컬 이미지 경로(![](/…png), [x.png](file://…))는 이름만 글로 둔다. 그림은 main이 허용 폴더를 검사한 뒤 답 아래 GenImage로 따로 보낸다
        a: ({ href, children }) =>
          href && isLocalImageRef(href) ? (
            <span>{children}</span>
          ) : (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
        img: ({ src, alt }) => (plain || (typeof src === 'string' && isLocalImageRef(src)) ? <span>{alt || String(src ?? '').split('/').pop()}</span> : <img src={typeof src === 'string' ? src : undefined} alt={alt} />),
        pre: ({ children }) => <CodeBlock>{children}</CodeBlock>
      }}
    >
      {text}
    </ReactMarkdown>
  )
}

const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(1)} MB`)

/** 대화 내용이 오는 곳: 이 맥이면 chat IPC, 상대 맥이면 macs. 바뀌면(다른 대화, 다시 연결) 처음부터 다시 받는다 */
export interface TranscriptSource {
  page(before?: number): Promise<ChatPage | null>
  /** n: 이벤트 차례. ChatPage.seq와 견준다 */
  onEvent(cb: (ev: ChatEvent, n: number) => void): () => void
}

/** 대화 목록의 상태: 받기, 이어 붙이기, 앞쪽 더 받기, 맨 아래 지키기 */
export function useTranscript(source: TranscriptSource, activity: TurnActivity | undefined) {
  const [items, setItems] = useState<Item[]>([])
  const listRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  // 맨 아래를 보고 있었으면 목록 높이가 바뀌어도(실행 중 줄 펼침, 창 접었다 펴기) 맨 아래를 지킨다
  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const keepEnd = useCallback(() => {
    if (stick.current && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight
  }, [])
  // 진행 표시는 한 번에 하나: 대화 안의 줄이 보이면 그것만, 위로 올려 읽는 중이면 입력창 위의 줄만
  const [rowSeen, setRowSeen] = useState(true)
  const rowRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const io = new IntersectionObserver((l) => setRowSeen(l[l.length - 1].isIntersecting), { root: listRef.current })
    io.observe(el)
    return () => {
      io.disconnect()
      setRowSeen(true)
    }
  }, [])
  const [load, setLoad] = useState<'loading' | 'ok' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  /** 앞쪽 대화: 더 있음·받는 중·실패·처음까지 다 받음 */
  const [older, setOlder] = useState<'none' | 'more' | 'loading' | 'error'>('none')
  const cursor = useRef<number | null>(null)
  const fromBottom = useRef<number | null>(null)

  useEffect(() => {
    let alive = true
    // 응답과 실시간 이벤트의 도착 순서는 정해져 있지 않다 (이벤트가 몰리면 응답이 앞지른다). 번호로 이미 받은 것을 거른다
    let seq: number | null = null
    let early: { ev: ChatEvent; n: number }[] = []
    const off = source.onEvent((ev, n) => {
      if (seq === null) early.push({ ev, n })
      else if (n > seq) setItems((cur) => applyEvent(cur, ev))
    })
    setLoad('loading')
    // 최근 쪽만 먼저 받는다. 다시 켜기 전의 대화도 여기에 들어 있다 (앞쪽은 위로 올리면 loadOlder가 받는다)
    source
      .page()
      .then((p) => {
        if (!alive) return
        if (!p) return setLoad('error')
        seq = p.seq
        setItems(foldEvents([...p.events, ...early.filter((x) => x.n > p.seq).map((x) => x.ev)]))
        early = []
        cursor.current = p.cursor
        setOlder(p.cursor ? 'more' : 'none')
        setLoad('ok')
      })
      .catch(() => alive && setLoad('error'))
    return () => {
      alive = false
      off()
    }
  }, [source, attempt])

  async function loadOlder() {
    const at = cursor.current
    if (!at || older === 'loading' || older === 'none') return
    setOlder('loading')
    try {
      const p = await source.page(at)
      if (cursor.current !== at) return
      if (!p) return setOlder('error')
      const el = listRef.current
      if (el && !stick.current) fromBottom.current = el.scrollHeight - el.scrollTop
      cursor.current = p.cursor
      setItems((cur) => [...foldEvents(p.events), ...cur])
      setOlder(p.cursor ? 'more' : 'none')
    } catch {
      setOlder('error')
    }
  }

  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    // 앞쪽을 끼워 넣었으면 읽던 자리를 아래에서 잰 거리로 지킨다
    if (fromBottom.current !== null) el.scrollTop = el.scrollHeight - fromBottom.current
    else if (stick.current) el.scrollTop = el.scrollHeight
    fromBottom.current = null
    // 받은 쪽이 화면을 채우지 못하면 이어서 받는다
    if (older === 'more' && el.clientHeight > 0 && el.scrollHeight <= el.clientHeight + 40) void loadOlder()
  }, [items, older, !activity])

  return { items, load, older, listRef, stick, rowRef, rowSeen, keepEnd, activity, loadOlder: () => void loadOlder(), retry: () => setAttempt((n) => n + 1) }
}
export type Transcript = ReturnType<typeof useTranscript>

interface Props {
  t: Transcript
  scale: CSSProperties
  /** 아직 아무 말도 없을 때의 안내 */
  empty: ReactNode
  permissionPending: boolean
  onReuse(text: string): void
  /** 한도에 닿은 메시지의 자리와, 거기에 붙일 버튼 */
  limited?: number
  elsewhere?: ReactNode
  errorAction?(text: string): ReactNode
  /** 상대 맥의 대화: 첨부·그림·파일을 그 맥에서 받아 온다. 글 속의 그림 주소는 불러오지 않는다 */
  remote?: { attachments(items: AttachmentRef[]): ReactNode; image(path: string, name: string): ReactNode; save(path: string, name: string): void }
}

/** 대화 내용 (이 맥과 상대 맥의 칸이 함께 쓴다) */
export default function ChatMessages({ t, scale, empty, permissionPending, onReuse, limited = -1, elsewhere, errorAction, remote }: Props) {
  const { items, load, older, loadOlder, activity } = t
  const prefs = useViewPrefs()
  // 접힌 도구 그룹의 펼침 상태: 그룹 키(첫 도구 id)별로 기억한다
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())
  const toggleGroup = (k: string) =>
    setOpenGroups((cur) => {
      const n = new Set(cur)
      if (!n.delete(k)) n.add(k)
      return n
    })
  return (
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        ref={t.listRef}
        onScroll={(e) => {
          const el = e.currentTarget
          t.stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
          if (el.scrollTop < 400 && older === 'more') loadOlder()
        }}
      >
        <div className="chat-scope mx-auto flex max-w-6xl flex-col gap-3 px-6 py-4" style={scale}>
          {older !== 'none' && (
            <div role="status" className="flex min-h-8 items-center justify-center gap-2 text-sm text-fg-muted">
              {older === 'loading' ? (
                <>
                  <LoaderCircle size={16} strokeWidth={1.5} className="animate-spin" />
                  {tr('loadingEarlierMessages')}
                </>
              ) : (
                <>
                  {older === 'error' && tr('couldntLoadEarlierMessages')}
                  <Button size="sm" onClick={() => loadOlder()}>
                    {older === 'error' ? tr('tryLoadingAgain') : tr('showEarlierMessages')}
                  </Button>
                </>
              )}
            </div>
          )}
          {load === 'loading' && items.length === 0 && (
            <p role="status" className="mt-10 flex items-center justify-center gap-2 text-base text-fg-faint">
              <LoaderCircle size={16} strokeWidth={1.5} className="animate-spin" />
              {tr('loadingTheConversation')}
            </p>
          )}
          {load === 'error' && (
            <div role="alert" className="mt-10 flex flex-col items-center gap-3 text-base text-fg-muted">
              {tr('couldntLoadTheConversation')}
              <Button onClick={t.retry}>{tr('tryLoadingAgain')}</Button>
            </div>
          )}
          {load === 'ok' && items.length === 0 && (
            <p className="mt-10 text-center text-base text-fg-faint">
              {empty}
            </p>
          )}
          {groupItems(items).map((b) => {
            if (b.kind === 'tools') {
              if (prefs.toolDisplay === 'group')
                return <ToolGroup key={b.key} id={b.key} tools={b.tools} open={openGroups.has(b.key)} onToggle={() => toggleGroup(b.key)} permissionPending={permissionPending} />
              return (
                <div key={b.key} className="flex flex-col gap-1.5">
                  {b.tools.map((t, j) => (
                    <ToolCard key={t.toolId || j} item={t} defaultOpen={prefs.toolDisplay === 'open'} />
                  ))}
                </div>
              )
            }
            const it = b.item
            const i = b.index
            switch (it.kind) {
              case 'user':
                return (
                  <div key={i} className="flex max-w-[85%] flex-col items-end self-end">
                    <div className="group relative min-w-0 rounded-xl rounded-tr-sm border border-accent/30 bg-accent-soft px-3 py-2 pr-16 text-md leading-[1.6] break-words whitespace-pre-wrap">
                      {it.attachments && (remote ? remote.attachments(it.attachments) : <AttachmentChips items={it.attachments} className="mb-2" />)}
                      {it.text}
                      <MessageActions item={it} onReuse={onReuse} />
                    </div>
                    {it.prepended && (
                      <div className="mt-1 flex items-center gap-1 text-xs text-fg-faint">
                        <ShieldCheck size={12} strokeWidth={1.5} />{tr('sentWithAbsoluteRulesIn')}
                      </div>
                    )}
                    {it.voice && (
                      <div className="mt-1 flex items-center gap-1 text-xs text-fg-faint">
                        <Mic size={12} strokeWidth={1.5} />{tr('sentByVoiceChat')}
                      </div>
                    )}
                    {it.mac && (
                      <div data-from-mac className="mt-1 flex items-center gap-1 text-xs text-fg-faint">
                        <Monitor size={12} strokeWidth={1.5} />{tr('sentByMacAi')}
                      </div>
                    )}
                    {it.ai && (
                      <div data-from-ai className="mt-1 flex items-center gap-1 text-xs text-fg-faint">
                        <Bot size={12} strokeWidth={1.5} />{tr('sentByAiHere')}
                      </div>
                    )}
                    {it.steered && (
                      <div className="mt-1 flex items-center gap-1 text-xs text-fg-faint">
                        <CornerDownRight size={12} strokeWidth={1.5} />{tr('sentDuringWork')}
                      </div>
                    )}
                  </div>
                )
              case 'delivery':
                // 자동 전달 원문은 모델에만 간다. 기본은 숨김, 설정에서 "접힌 줄"을 고르면 작은 시스템 줄로 보인다
                return prefs.autoDeliveryDisplay === 'collapsed' ? <DeliveryLine key={i} text={it.text} at={it.at} /> : null
              case 'assistant':
                return (
                  <div key={i} className="group relative rounded-xl rounded-tl-sm border border-line-subtle bg-elevated px-3.5 py-2.5 pr-10">
                    <div className="prose-chat text-md">
                      <Markdown text={it.text} plain={!!remote} />
                    </div>
                    {!it.streaming && <MessageActions item={it} />}
                    {limited === i && elsewhere}
                  </div>
                )
              case 'tool':
                return null
              case 'error':
                return (
                  <div key={i} className="flex gap-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm whitespace-pre-wrap text-fg">
                    <CircleAlert size={16} strokeWidth={1.5} className="mt-px shrink-0 text-danger" />
                    <span className="min-w-0 flex-1">{tw(it.text)}</span>
                    {limited === i && elsewhere}
                    {errorAction?.(it.text)}
                  </div>
                )
              case 'image':
                return remote ? <Fragment key={i}>{remote.image(it.path, it.name)}</Fragment> : <GenImage key={i} path={it.path} name={it.name} />
              case 'notice':
                if (it.mark)
                  return (
                    <div key={i} data-mark={it.mark} className="my-1 flex items-center gap-3 text-xs text-fg-muted">
                      <span className="h-px min-w-4 flex-1 bg-line" aria-hidden />
                      <span className="min-w-0 text-center">{tw(it.text)}</span>
                      <span className="h-px min-w-4 flex-1 bg-line" aria-hidden />
                    </div>
                  )
                return (
                  <div key={i} className="text-center text-xs text-fg-faint">
                    {tw(it.text)}
                  </div>
                )
            }
          })}
          {activity && <ProgressLine ref={t.rowRef} activity={activity} onResize={t.keepEnd} />}
        </div>
      </div>
  )
}

/** 작업자 완료 자동 전달: 작은 회색 시스템 줄 하나. 누르면 전달 원문을 펼친다 */
function DeliveryLine({ text, at }: { text: string; at?: number }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs text-fg-faint hover:bg-hover hover:text-fg-muted"
      >
        <ChevronRight size={12} strokeWidth={1.5} className={cn('transition-transform', open && 'rotate-90')} aria-hidden />
        {tw(autoDeliveryLabel(text, at))}
      </button>
      {open && <pre className="mt-1 max-h-80 w-full overflow-auto rounded-md border border-line-subtle bg-elevated px-3 py-2 font-mono text-xs whitespace-pre-wrap break-words text-fg-muted">{text}</pre>}
    </div>
  )
}
