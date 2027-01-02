import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { toast } from '../lib/toast'
import type { ChatInfo } from '@shared/types'
import { AGENT_IMAGE_GEN } from '@shared/attachments'
import type { ChatMode } from '@shared/chat-mode'
import { ArrowLeftRight, ArrowUp, ImagePlus, Paperclip, LogIn, Mic, ScrollText, ShieldCheck, ShieldOff, Square, SquareTerminal, SquareX } from 'lucide-react'
import { cn, tildify } from '../lib/cn'
import { useProjects } from '../lib/useProjects'
import { profileLabel, shownProject } from '@shared/projects'
import { useComposer } from '../lib/dictation'
import { draftOf, hasDraft, setDraft, useDraft } from '../lib/drafts'
import { usePane } from '../lib/pane'
import { Button, IconButton } from '../ui/button'
import { Kbd, EnterKey } from '../ui/kbd'
import { StatusBadge } from '../ui/status'
import { ipcMessage } from '../lib/ipcMessage'
import { useViewPrefs } from '../lib/viewPrefs'
import { usePermissionPending } from './ToolGroup'
import { isProvider, limitAt } from '@shared/provider-switch'
import { shownStatus } from '@shared/background'
import ActivityBar from './ActivityBar'
import { ProgressLine, ProgressStatus } from './ProgressLine'
import { useActivity } from '../lib/useActivity'
import PaneHeader from './PaneHeader'
import { ApprovalModePicker, BypassBadge } from './ApprovalModes'
import AccountLabel from './AccountLabel'
import AccountMoveBar from './AccountMoveBar'
import ModelPicker from './ModelPicker'
import SessionRulesDialog from './SessionRulesDialog'
import { SnippetsButton } from './SnippetsDialog'
import QueueList, { useQueue } from './QueueList'
import { useSlashMenu } from './SlashMenu'
import ChatStatusDialog from './ChatStatusDialog'
import { openUsage } from '../lib/usageNav'
import { isLocalCommand, slashScreen, type SlashScreen } from '@shared/slash-commands'
import ChatMessages, { useTranscript, type TranscriptSource } from './ChatMessages'
import { AttachmentTray, useAttachments } from './Attachments'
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

export default function ChatPane({ info, root, workers, prependRules, embedded, onEnd, onOpenTerminal, onGeminiLogin }: Props) {
  const { projects } = useProjects()
  // 쓰던 글은 대화별 초안에 있다: 칸이 다른 대화로 바뀌었다 돌아와도 남는다
  const input = useDraft(info.id).text
  const setInput = useCallback((text: string) => setDraft(info.id, { text }), [info.id])
  const compact = !!usePane()?.compact
  /** AI·모델 고르기 메뉴 */
  const [picking, setPicking] = useState(false)
  const [showStatus, setShowStatus] = useState(false)
  const [showRules, setShowRules] = useState(false)
  const [editRules, setEditRules] = useState(false)
  const paneRef = useRef<HTMLDivElement>(null)
  const activity = useActivity(info)
  const source = useMemo((): TranscriptSource => ({ page: (before) => window.api.chat.page(info.id, before), onEvent: (cb) => window.api.chat.onEvent((id, ev, n) => id === info.id && cb(ev, n)) }), [info.id])
  const transcript = useTranscript(source, activity)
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

  // "/model"처럼 마에로에 이미 화면이 있는 명령은 보내지 않고 그 화면을 연다
  function openScreen(s: SlashScreen) {
    setInput('')
    dictation.onSend()
    if (s === 'model') setPicking(true)
    else if (s === 'usage') openUsage()
    else setShowStatus(true)
  }
  const slash = useSlashMenu(info, input, { screen: openScreen, fill: reuseInput, run: (text) => void send(text) })

  /** picked: 목록에서 고른 명령. CLI가 스스로 처리하는 명령이면 붙여 둔 첨부는 다음 말에 쓰도록 남긴다 */
  async function send(picked?: string) {
    const t = picked ?? input.trim()
    const command = !!picked || (info.agent === 'claude' && isLocalCommand(t))
    const screen = slashScreen(t)
    if (screen) return openScreen(screen)
    if ((!t && !att.list.length) || (att.busy && !command)) return
    const sending = command ? [] : att.list
    const ai = draftOf(info.id).ai
    setInput('')
    if (!command) att.clear()
    dictation.onSend()
    transcript.stick.current = true
    const sendMode: ChatMode | undefined = genImage && !command ? 'image' : undefined
    if (!command) setImageMode(false)
    try {
      const uploads = sending.map(({ name, mime, data, thumb }) => ({ name, mime, data, thumb }))
      const text = t || tr('checkTheAttachedFiles')
      // 실행 중이거나 대기 중인 메시지가 있으면 큐로(Claude는 메인이 지금 턴에 끼워 넣는다), 아니면 바로 보낸다
      if (info.status === 'running' || queue.length) await window.api.chat.enqueue(info.id, text, uploads, sendMode, ai)
      else await window.api.chat.send(info.id, text, uploads, sendMode, ai)
    } catch (e) {
      toast.error(tr('couldntSend', { message: tw(ipcMessage(e)) }))
    }
  }

  // 목록에서 보이는 프로젝트와 같은 이름을 보인다. 실제 작업 폴더는 머리글의 도움말(subTitle)에 있다
  const project = shownProject(root ?? info, projects)
  const running = info.status === 'running'
  const rulesOn = info.rulesInjected.length > 0
  const roleLabel = info.role === 'orchestrator' ? tr('orchestrator') : info.role === 'worker' ? tr('worker') : undefined
  const limited = isProvider(info.agent) ? limitAt(transcript.items, info.status === 'failed') : -1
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
        sub={[info.title !== roleLabel && info.title, info.from && tr('macWorkFrom', { name: info.from }), project?.name].filter(Boolean).join(' · ')}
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
      <ChatStatusDialog info={info} workers={workers} open={showStatus} onOpenChange={setShowStatus} />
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
      <ChatMessages
        t={transcript}
        scale={scaleStyle}
        empty={info.role === 'orchestrator' ? tr('sayWhatYouNeedIt') : tr('sendAMessageToStart')}
        permissionPending={permissionPending}
        onReuse={reuseInput}
        limited={limited}
        elsewhere={elsewhere}
        errorAction={(text) => (
          <>
                    {info.agent === 'gemini' && onGeminiLogin && /Gemini 로그인이 필요/.test(text) && (
                      <Button icon={LogIn} onClick={onGeminiLogin}>
                        {tr('signIn')}
                      </Button>
                    )}
          </>
        )}
      />
      <div className="chat-scope shrink-0 px-6 pb-3" style={scaleStyle}>
        {activity && !transcript.rowSeen && <ProgressLine activity={activity} className="mx-auto my-1.5 max-w-6xl px-1" />}
        <ProgressStatus activity={activity} />
        <ActivityBar key={info.id} info={info} workers={workers} />
        <AccountMoveBar key={`move-${info.id}`} info={info} />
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
          {slash.menu}
          <QueueList chatId={info.id} items={queue} running={running} agent={info.agent} />
          <AttachmentTray list={att.list} busy={att.busy} onRemove={att.remove} />
          <textarea
            ref={inputRef}
            value={input}
            onFocus={dictation.onFocus}
            onPaste={att.onPaste}
            rows={2}
            aria-label={tr('message')}
            {...slash.aria}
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
              if (slash.onKey(e)) return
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
              onClick={() => void send()}
            />
            </div>
          </div>
          </div>
        </div>
      </div>
    </div>
  )
}
