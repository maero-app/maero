import { Children, isValidElement, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { toast } from '../lib/toast'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { ChatEvent, ChatInfo } from '@shared/types'
import type { ChatMode } from '@shared/chat-mode'
import { AGENT_IMAGE_GEN } from '@shared/attachments'
import { messageCopyText } from '@shared/copyText'
import { autoDeliveryLabel } from '@shared/message-source'
import { ArrowLeftRight, ArrowUp, Check, ChevronRight, CornerDownLeft, CornerDownRight, ImagePlus, Paperclip, CircleAlert, Copy, LoaderCircle, LogIn, Mic, ScrollText, ShieldCheck, ShieldOff, Square, SquareTerminal, SquareX } from 'lucide-react'
import { applyEvent, foldEvents, Item } from '../chatModel'
import { cn, tildify } from '../lib/cn'
import { useProjects } from '../lib/useProjects'
import { profileLabel, shownProject } from '@shared/projects'
import { useComposer } from '../lib/dictation'
import { hasDraft, setDraft, useDraft } from '../lib/drafts'
import { usePane } from '../lib/pane'
import { Button, IconButton } from '../ui/button'
import { Kbd, EnterKey } from '../ui/kbd'
import { StatusBadge } from '../ui/status'
import { ipcMessage } from '../lib/ipcMessage'
import { groupItems } from '../lib/toolGroups'
import { useViewPrefs } from '../lib/viewPrefs'
import { ToolCard, ToolGroup, usePermissionPending } from './ToolGroup'
import { isProvider, limitAt } from '@shared/provider-switch'
import { shownStatus } from '@shared/background'
import ActivityBar from './ActivityBar'
import { ProgressLine, ProgressStatus } from './ProgressLine'
import { useActivity } from '../lib/useActivity'
import PaneHeader from './PaneHeader'
import { ApprovalModePicker, BypassBadge } from './ApprovalModes'
import AccountLabel from './AccountLabel'
import ModelPicker from './ModelPicker'
import SessionRulesDialog from './SessionRulesDialog'
import { SnippetsButton } from './SnippetsDialog'
import QueueList, { useQueue } from './QueueList'
import GenImage from './GenImage'
import { AttachmentChips, AttachmentTray, useAttachments } from './Attachments'
import { tr, tw } from '../lib/i18n'

interface Props {
  info: ChatInfo
  /** 작업자면 그 오케스트레이터 (프로젝트 이름은 오케스트레이터를 따른다) */
  root?: ChatInfo
  /** 이 대화 아래의 작업자들 (실행 중 표시용) */
  workers?: ChatInfo[]
  prependRules: boolean
  embedded?: boolean
  /** 대화를 끝낸다 (칸을 닫는 것과 다르다) */
  onEnd?(): void
  onOpenTerminal?(info: ChatInfo): void
  onGeminiLogin?(): void
}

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

export function Markdown({ text }: { text: string }) {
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
        img: ({ src, alt }) => (typeof src === 'string' && isLocalImageRef(src) ? <span>{alt || src.split('/').pop()}</span> : <img src={typeof src === 'string' ? src : undefined} alt={alt} />),
        pre: ({ children }) => <CodeBlock>{children}</CodeBlock>
      }}
    >
      {text}
    </ReactMarkdown>
  )
}


export default function ChatPane({ info, root, workers, prependRules, embedded, onEnd, onOpenTerminal, onGeminiLogin }: Props) {
  const [items, setItems] = useState<Item[]>([])
  const { projects } = useProjects()
  // 쓰던 글은 대화별 초안에 있다: 칸이 다른 대화로 바뀌었다 돌아와도 남는다
  const input = useDraft(info.id).text
  const setInput = useCallback((text: string) => setDraft(info.id, { text }), [info.id])
  const compact = !!usePane()?.compact
  /** AI·모델 고르기 메뉴 */
  const [picking, setPicking] = useState(false)
  const [showRules, setShowRules] = useState(false)
  const [editRules, setEditRules] = useState(false)
  const paneRef = useRef<HTMLDivElement>(null)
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
  const activity = useActivity(info)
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
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const dictation = useComposer(info.id, input, setInput, inputRef)
  const att = useAttachments(info.id)
  const canGen = AGENT_IMAGE_GEN[info.agent]
  // 이미지 생성 모드 (다음 메시지 한 번에만 적용)
  const [imageMode, setImageMode] = useState(false)
  const genImage = canGen && imageMode
  const queue = useQueue(info.id)
  const prefs = useViewPrefs()
  const permissionPending = usePermissionPending(info.id)
  // 접힌 도구 그룹의 펼침 상태: 그룹 키(첫 도구 id)별로 기억한다
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())
  const toggleGroup = (k: string) =>
    setOpenGroups((cur) => {
      const n = new Set(cur)
      if (!n.delete(k)) n.add(k)
      return n
    })
  // 보낸 메시지를 입력창에 다시 넣고 끝에 커서를 둔다
  const reuseInput = (text: string) => {
    setInput(text)
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(text.length, text.length)
    })
  }
  const scaleStyle = { '--chat-font-scale': prefs.chatScale } as CSSProperties

  useEffect(() => {
    let alive = true
    // 응답과 실시간 이벤트의 도착 순서는 정해져 있지 않다 (이벤트가 몰리면 응답이 앞지른다). 번호로 이미 받은 것을 거른다
    let seq: number | null = null
    let early: { ev: ChatEvent; n: number }[] = []
    const off = window.api.chat.onEvent((id, ev, n) => {
      if (id !== info.id) return
      if (seq === null) early.push({ ev, n })
      else if (n > seq) setItems((cur) => applyEvent(cur, ev))
    })
    setLoad('loading')
    // 최근 쪽만 먼저 받는다. 다시 켜기 전의 대화도 여기에 들어 있다 (앞쪽은 위로 올리면 loadOlder가 받는다)
    window.api.chat
      .page(info.id)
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
  }, [info.id, attempt])

  async function loadOlder() {
    const at = cursor.current
    if (!at || older === 'loading' || older === 'none') return
    setOlder('loading')
    try {
      const p = await window.api.chat.page(info.id, at)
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

  // 자동 닫기가 사용 중인 탭을 닫지 않도록: 이 대화가 화면에 있는 동안 보는 중, 입력창에 글이 있으면 쓰는 중으로 알린다
  const drafting = input.trim().length > 0 || att.list.length > 0
  useEffect(() => {
    window.api.chat.presence(info.id, { viewing: true })
    // 접은 창과 화면 밖으로 밀린 창은 보이는 것이 아니다 (완료 알림을 거를 때 쓴다)
    const io = new IntersectionObserver(([e]) => window.api.chat.presence(info.id, { visible: e.intersectionRatio >= 0.5 }), { threshold: [0, 0.5] })
    if (paneRef.current) io.observe(paneRef.current)
    return () => {
      io.disconnect()
      // 작업자의 쓰던 글은 칸에서 내려가도 남으므로 자동 닫기를 막아 둔다. 지휘자의 것은 완료 전달을 붙잡지 않게 푼다
      window.api.chat.presence(info.id, { viewing: false, draft: !!info.parentId && hasDraft(info.id), visible: false })
    }
  }, [info.id])
  useEffect(() => {
    window.api.chat.presence(info.id, { draft: drafting })
  }, [info.id, drafting])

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

  async function send() {
    const t = input.trim()
    if ((!t && !att.list.length) || att.busy) return
    const sending = att.list
    setInput('')
    att.clear()
    dictation.onSend()
    stick.current = true
    const sendMode: ChatMode | undefined = genImage ? 'image' : undefined
    setImageMode(false)
    try {
      const uploads = sending.map(({ name, mime, data, thumb }) => ({ name, mime, data, thumb }))
      const text = t || tr('checkTheAttachedFiles')
      // 실행 중이거나 대기 중인 메시지가 있으면 큐로(Claude는 메인이 지금 턴에 끼워 넣는다), 아니면 바로 보낸다
      if (info.status === 'running' || queue.length) await window.api.chat.enqueue(info.id, text, uploads, sendMode)
      else await window.api.chat.send(info.id, text, uploads, sendMode)
    } catch (e) {
      toast.error(tr('couldntSend', { message: tw(ipcMessage(e)) }))
    }
  }

  // 목록에서 보이는 프로젝트와 같은 이름을 보인다. 실제 작업 폴더는 머리글의 도움말(subTitle)에 있다
  const project = shownProject(root ?? info, projects)
  const running = info.status === 'running'
  const rulesOn = info.rulesInjected.length > 0
  const roleLabel = info.role === 'orchestrator' ? tr('orchestrator') : info.role === 'worker' ? tr('worker') : undefined
  const limited = isProvider(info.agent) ? limitAt(items, info.status === 'failed') : -1
  // 고르는 메뉴를 열 뿐, 저절로 바뀌지 않는다
  const elsewhere = (
    <Button size="sm" icon={ArrowLeftRight} className="mt-1 shrink-0" onClick={() => setPicking(true)}>
      {tr('aiContinueElsewhere')}
    </Button>
  )
  return (
    <div ref={paneRef} data-chat-id={info.id} className={cn('flex min-w-0 flex-1 flex-col bg-panel', embedded && 'min-h-0')}>
      <PaneHeader
        agent={info.agent}
        role={roleLabel}
        // 한 칸에서 대화를 바꿔 보므로 어느 대화인지가 먼저다
        sub={[info.title !== roleLabel && info.title, project?.name].filter(Boolean).join(' · ')}
        subTitle={`${info.title}\n${tildify(info.cwd)}`}
        account={tw(profileLabel(info.profile))}
        meta={
          <>
            <StatusBadge status={shownStatus(info, workers ?? [])} label={!compact} />
            <BypassBadge chatId={info.id} compact={compact} />
          </>
        }
        actions={[
          {
            icon: rulesOn ? ShieldCheck : ShieldOff,
            label: rulesOn ? tr('rulesIncludedCharactersDetails', { n: info.rulesInjected.length }) : tr('noRulesDetails'),
            pressed: showRules,
            className: rulesOn ? 'text-success hover:text-success' : undefined,
            onSelect: () => setShowRules((v) => !v)
          },
          {
            icon: ScrollText,
            label: info.sessionRules ? tr('editSessionRulesCharacters', { n: info.sessionRules.length }) : tr('addSessionRules'),
            className: info.sessionRules ? 'text-accent hover:text-accent' : undefined,
            onSelect: () => setEditRules(true)
          },
          ...(onOpenTerminal ? [{ icon: SquareTerminal, label: tr('continueThisSessionInA'), disabled: !info.sessionId, onSelect: () => onOpenTerminal(info) }] : [])
        ]}
        more={[
          { icon: Square, label: tr('stopReply'), disabled: !running, onSelect: () => window.api.chat.stop(info.id) },
          ...(onEnd ? [{ icon: SquareX, label: tr('endChat'), danger: true, onSelect: onEnd }] : [])
        ]}
      />
      <SessionRulesDialog info={info} open={editRules} onClose={() => setEditRules(false)} />
      {showRules && (
        <div className="max-h-[40%] shrink-0 space-y-2 overflow-auto border-b border-line-subtle bg-elevated px-3 py-2.5 text-sm">
          <dl className="grid grid-cols-[72px_1fr] gap-x-3 gap-y-1">
            <dt className="text-fg-faint">{tr('account')}</dt>
            <dd>{tw(profileLabel(info.profile))}</dd>
            <dt className="text-fg-faint">{tr('command2')}</dt>
            <dd className="font-mono break-all text-fg-muted">{info.commandLine}</dd>
            {info.sessionId && (
              <>
                <dt className="text-fg-faint">{tr('sessionId')}</dt>
                <dd className="font-mono text-fg-muted">{info.sessionId}</dd>
              </>
            )}
          </dl>
          <div>
            <div className="mb-1 text-xs font-medium text-fg-faint">{tr('includedAbsoluteRules')}</div>
            <pre className="rounded-md bg-app px-2.5 py-2 font-sans whitespace-pre-wrap text-fg-muted">{info.rulesInjected || tr('noRules')}</pre>
          </div>
        </div>
      )}
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
          if (el.scrollTop < 400 && older === 'more') void loadOlder()
        }}
      >
        <div className="chat-scope mx-auto flex max-w-6xl flex-col gap-3 px-6 py-4" style={scaleStyle}>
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
                  <Button size="sm" onClick={() => void loadOlder()}>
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
              <Button onClick={() => setAttempt((n) => n + 1)}>{tr('tryLoadingAgain')}</Button>
            </div>
          )}
          {load === 'ok' && items.length === 0 && (
            <p className="mt-10 text-center text-base text-fg-faint">
              {info.role === 'orchestrator' ? tr('sayWhatYouNeedIt') : tr('sendAMessageToStart')}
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
                      {it.attachments && <AttachmentChips items={it.attachments} className="mb-2" />}
                      {it.text}
                      <MessageActions item={it} onReuse={reuseInput} />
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
                      <Markdown text={it.text} />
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
                    {info.agent === 'gemini' && onGeminiLogin && /Gemini 로그인이 필요/.test(it.text) && (
                      <Button icon={LogIn} onClick={onGeminiLogin}>
                        {tr('signIn')}
                      </Button>
                    )}
                  </div>
                )
              case 'image':
                return <GenImage key={i} path={it.path} name={it.name} />
              case 'notice':
                return (
                  <div key={i} className="text-center text-xs text-fg-faint">
                    {tw(it.text)}
                  </div>
                )
            }
          })}
          {activity && <ProgressLine ref={rowRef} activity={activity} onResize={keepEnd} />}
        </div>
      </div>
      <div className="chat-scope shrink-0 px-6 pb-3" style={scaleStyle}>
        {activity && !rowSeen && <ProgressLine activity={activity} className="mx-auto my-1.5 max-w-6xl px-1" />}
        <ProgressStatus activity={activity} />
        <ActivityBar key={info.id} info={info} workers={workers} />
        <div
          className={cn(
            'relative mx-auto max-w-6xl rounded-lg border border-line bg-elevated transition-colors focus-within:border-line-strong',
            dictation.active && 'border-danger focus-within:border-danger',
            att.dragging && 'border-accent bg-accent-soft'
          )}
          {...att.drop}
        >
          {att.dragging && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-accent-soft text-sm text-fg">
              {tr('dropHereToAttach')}
            </div>
          )}
          <QueueList chatId={info.id} items={queue} running={running} agent={info.agent} />
          <AttachmentTray list={att.list} busy={att.busy} onRemove={att.remove} />
          <textarea
            ref={inputRef}
            value={input}
            onFocus={dictation.onFocus}
            onPaste={att.onPaste}
            rows={2}
            aria-label={tr('message')}
            className="block w-full resize-none bg-transparent px-3 pt-2.5 text-md leading-[1.5] outline-none"
            placeholder={
              genImage
                ? tr('describeTheImageYouWant')
                : info.role === 'orchestrator'
                  ? tr('tellTheOrchestratorWhatTo')
                  : tr('typeAMessage')
            }
            onChange={(e) => {
              setInput(e.target.value)
              dictation.onUserChange(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              } else if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                setInput('')
                dictation.onSend()
              }
            }}
          />
          {/* 창이 좁으면 안내 글부터 숨기고, 더 좁으면 왼쪽 도구가 두 줄이 된다. 보내기 버튼은 늘 오른쪽 안에 남는다 */}
          <div className="@container">
          <div className="flex items-end gap-2 px-2 pb-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-y-1 @min-[420px]:gap-x-2">
            <IconButton icon={Paperclip} label={tr('attachFilesOrImages')} onClick={() => void att.pick()} />
            <SnippetsButton onInsert={(t) => reuseInput(input.trim() ? `${input.replace(/\s+$/, '')}\n${t}` : t)} />
            {canGen && <IconButton icon={ImagePlus} label={genImage ? tr('createImageIsOnNext') : tr('createImage')} aria-pressed={genImage} onClick={() => setImageMode((v) => !v)} />}
            {prependRules && (
              <span className="inline-flex items-center gap-1 text-xs text-success">
                <ShieldCheck size={12} strokeWidth={1.5} className="shrink-0" aria-label={tr('sentWithRulesInFront')} />
                <span className="hidden whitespace-nowrap @min-[720px]:inline">{tr('sentWithRulesInFront')}</span>
              </span>
            )}
            {dictation.active && (
              <span className="inline-flex items-center gap-1 text-xs text-danger">
                <Mic size={12} strokeWidth={1.5} className="shrink-0 animate-blink" aria-label={tr('dictating')} />
                <span className="hidden whitespace-nowrap @min-[480px]:inline">{tr('dictating')}</span>
              </span>
            )}
            {/* 좁으면 도구 아랫줄로 내려가 이름이 잘리지 않는다 */}
            <AccountLabel info={info} />
            <span className="hidden items-center gap-1 text-xs whitespace-nowrap text-fg-faint @min-[560px]:inline-flex">
              <Kbd><EnterKey /></Kbd>{tr('send2')}<Kbd>Shift</Kbd><Kbd><EnterKey /></Kbd>{tr('newLine')}
            </span>
            </div>
            <div className="flex max-w-[70%] min-w-0 shrink-0 items-center gap-1 @min-[420px]:gap-2">
            <ApprovalModePicker info={info} />
            <ModelPicker info={info} open={picking} onOpenChange={setPicking} />
            {running && (
              <Button variant="danger" size="sm" icon={Square} onClick={() => window.api.chat.stop(info.id)}>
                {tr('stop')}
              </Button>
            )}
            <IconButton
              icon={ArrowUp}
              label={running ? tr('addToQueue') : tr('send')}
              disabled={(!input.trim() && !att.list.length) || att.busy}
              className="shrink-0 bg-accent-solid text-accent-fg hover:bg-accent-solid-hover hover:text-accent-fg active:bg-accent-solid-hover"
              onClick={send}
            />
            </div>
          </div>
          </div>
        </div>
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
