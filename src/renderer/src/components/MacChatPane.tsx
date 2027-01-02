import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ArrowUp, CornerDownRight, Download, File as FileIcon, ImageOff, Monitor, Network, Paperclip, RotateCcw, Square, SquareX, Trash2 } from 'lucide-react'
import { formatSize } from '@shared/attachments'
import { macKey, threadOf, type MacQueueItem, type MacView } from '@shared/mac-remote'
import { isLocalCommand, slashScreen } from '@shared/slash-commands'
import { shownStatus } from '@shared/background'
import type { AttachmentRef, ChatInfo } from '@shared/types'
import { ipcMessage } from '../lib/ipcMessage'
import { cn } from '../lib/cn'
import { useComposer } from '../lib/dictation'
import { aiTypedText } from '@shared/message-source'
import { draftOf, setDraft, useDraft } from '../lib/drafts'
import { usePane } from '../lib/pane'
import { activityOf } from '../lib/progress'
import { toast } from '../lib/toast'
import { macData, useMacs } from '../lib/useMacs'
import { useViewPrefs } from '../lib/viewPrefs'
import { Button, IconButton } from '../ui/button'
import { StatusBadge } from '../ui/status'
import { AttachmentTray, useAttachments } from './Attachments'
import ChatMessages, { useTranscript, type TranscriptSource } from './ChatMessages'
import { MacOffline, MacWaiting } from './MacStatus'
import PaneHeader from './PaneHeader'
import { ProgressLine, ProgressStatus } from './ProgressLine'
import { useSlashMenu } from './SlashMenu'
import { tr, tw } from '../lib/i18n'

const saveFile = (mac: string, path: string, name: string) =>
  void window.api.macs.saveFile(mac, path, name).then((r) => r === 'failed' && toast.error(tr('macSaveFailed')), (e) => toast.error(tr('macSaveFailed'), { description: tw(ipcMessage(e)) }))

/** 보일 때 상대 맥에서 받아 오는 그림. null이면 받지 못했다 */
function useMacImage(mac: string, path: string) {
  const [src, setSrc] = useState<string | null | undefined>(path ? undefined : null)
  const ref = useCallback(
    (el: HTMLElement | null) => {
      if (!el || !path) return
      let live = true
      const io = new IntersectionObserver((l) => {
        if (!l.some((x) => x.isIntersecting)) return
        io.disconnect()
        window.api.macs.image(mac, path).then((u) => live && setSrc(u), () => live && setSrc(null))
      })
      io.observe(el)
      return () => {
        live = false
        io.disconnect()
      }
    },
    [mac, path]
  )
  return { src, ref }
}

function MacImage({ mac, path, name }: { mac: string; path: string; name: string }) {
  const { src, ref } = useMacImage(mac, path)
  return (
    <div ref={ref} className="min-h-16 px-1">
      {src ? (
        <img src={src} alt={name} className="max-h-96 max-w-full rounded-md border border-line-subtle object-contain" />
      ) : (
        <div className="flex h-10 items-center justify-center gap-1 text-xs text-fg-faint">
          {src === null && <ImageOff size={16} strokeWidth={1.5} aria-hidden />}
          {src === null ? tr('cantOpenTheImage', { name }) : tr('loadingImage')}
        </div>
      )}
      <div className="mt-1 flex items-center gap-1 text-xs text-fg-faint">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <Button size="sm" variant="ghost" icon={Download} disabled={!path} onClick={() => saveFile(mac, path, name)}>
          {tr('saveAsFile')}
        </Button>
      </div>
    </div>
  )
}

function MacAttachment({ mac, a }: { mac: string; a: AttachmentRef }) {
  const { src, ref } = useMacImage(mac, a.kind === 'image' ? a.path : '')
  return (
    <div ref={ref} className="flex h-12 max-w-56 items-center gap-2 rounded-md border border-line bg-panel pr-2 pl-1">
      {src ? (
        <img src={src} alt={a.name} className="size-10 shrink-0 rounded-sm object-cover" />
      ) : (
        <span className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-elevated text-fg-muted">
          <FileIcon size={16} strokeWidth={1.5} />
        </span>
      )}
      <div className="min-w-0 leading-tight">
        <div className="truncate text-sm text-fg">{a.name}</div>
        <div className="text-xs text-fg-faint">{formatSize(a.size)}</div>
      </div>
    </div>
  )
}

/** 상대 맥에서 기다리는 메시지 (지우기만 한다) */
function MacQueue({ mac, chat, items }: { mac: string; chat: string; items: MacQueueItem[] }) {
  if (!items.length) return null
  return (
    <ul className="space-y-1 border-b border-line-subtle px-3 pt-2 pb-1.5" aria-label={tr('queue')}>
      {items.map((it) => (
        <li key={it.id} className="flex items-center gap-1 rounded-md bg-panel py-0.5 pr-1 pl-2">
          <span className="min-w-0 flex-1 truncate text-sm text-fg" title={it.text}>{it.text || tr('attachmentOnly')}</span>
          {it.sending && (
            <span className="inline-flex shrink-0 items-center gap-1 text-xs text-fg-faint">
              <CornerDownRight size={12} strokeWidth={1.5} />{tr('sending')}
            </span>
          )}
          <IconButton size="sm" icon={Trash2} label={tr('deleteWord3')} onClick={() => void window.api.macs.queueRemove(mac, chat, it.id).catch((e) => toast.error(tw(ipcMessage(e))))} />
        </li>
      ))}
    </ul>
  )
}

function useMacQueue(mac: string, chat: string, epoch: number): MacQueueItem[] {
  const [items, setItems] = useState<MacQueueItem[]>([])
  useEffect(() => {
    let live = true
    let fresh = false
    setItems([])
    const off = window.api.macs.onEvent((e) => {
      if (e.k !== 'queue' || e.id !== mac || e.chat !== chat) return
      fresh = true
      setItems(e.items)
    })
    window.api.macs.queue(mac, chat).then((l) => live && !fresh && setItems(l), () => {})
    return () => {
      live = false
      off()
    }
  }, [mac, chat, epoch])
  return items
}

interface Props {
  /** 칸과 초안의 열쇠 */
  id: string
  mac: MacView
  thread: string
  chat?: ChatInfo
  onShow(key: string): void
  onEnd(): void
}

/** 상대 맥의 대화 칸. 대화가 닫혀 있거나 아직 받지 못했으면 그 사정을 보인다 */
export default function MacChatPane(p: Props) {
  // 닫히거나 끊겨 목록에서 빠져도 보던 내용은 남긴다
  const last = useRef(p.chat)
  if (p.chat) last.current = p.chat
  if (p.mac.issue === 'revoked') last.current = undefined
  if (last.current) return <Open {...p} chat={last.current} gone={!p.chat} />
  return (
    <div data-chat-id={p.id} className="flex min-w-0 flex-1 flex-col bg-panel">
      <PaneHeader place={p.mac.name} agent="claude" bare actions={[]} more={[]} />
      <div className="m-auto flex w-full max-w-lg flex-col gap-3 p-6">
        <MacOffline mac={p.mac} />
        {p.mac.state === 'online' && <Closed {...p} />}
      </div>
    </div>
  )
}

function Closed({ mac, thread }: Pick<Props, 'mac' | 'thread'>) {
  const [busy, setBusy] = useState(false)
  async function reopen() {
    setBusy(true)
    try {
      await window.api.macs.open(mac.id, 'chat', thread).catch(() => window.api.macs.open(mac.id, 'orchestrator', thread))
    } catch (e) {
      toast.error(tr('macCantOpen'), { description: tw(ipcMessage(e)) })
    }
    setBusy(false)
  }
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-line bg-elevated px-3 py-2 text-sm">
      <span className="min-w-40 flex-1">{tr('macChatClosed')}</span>
      <Button size="sm" icon={RotateCcw} disabled={busy} onClick={() => void reopen()}>
        {tr('macReopen')}
      </Button>
    </div>
  )
}

function Open({ id, mac, thread, chat: info, gone, onShow, onEnd }: Props & { chat: ChatInfo; gone: boolean }) {
  const macs = useMacs()
  const { chats, projects, perms } = macData(macs, mac.id)
  const epoch = macs.epoch[mac.id] ?? 0
  const online = mac.state === 'online' && !gone
  const can = (f: string) => mac.features.includes(f)
  const compact = !!usePane()?.compact
  const prefs = useViewPrefs()
  const input = useDraft(id).text
  const setInput = useCallback((text: string) => setDraft(id, { text }), [id])
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const dictation = useComposer(id, input, setInput, inputRef)
  const att = useAttachments(id)
  const [sending, setSending] = useState(false)
  const activity = online ? activityOf(info) : undefined
  // epoch: 다시 붙으면 새로 받는다. 끊긴 동안에는 받아 둔 것을 그대로 보인다
  const source = useMemo(
    (): TranscriptSource => ({
      page: (before) => window.api.macs.page(mac.id, info.id, before),
      onEvent: (cb) => window.api.macs.onEvent((e) => e.k === 'chat' && e.id === mac.id && e.chat === info.id && cb(e.ev, e.n))
    }),
    [mac.id, info.id, epoch]
  )
  const transcript = useTranscript(source, activity)
  const queue = useMacQueue(mac.id, info.id, epoch)
  const running = info.status === 'running' && online
  const workers = chats.filter((c) => c.parentId === info.id)
  const root = info.parentId ? chats.find((c) => c.id === info.parentId) : undefined
  const project = projects.find((x) => x.id === (root ?? info).projectId)
  const roleLabel = info.role === 'orchestrator' ? tr('orchestrator') : info.role === 'worker' ? tr('worker') : undefined

  const reuseInput = (text: string) => {
    setInput(text)
    requestAnimationFrame(() => {
      const el = inputRef.current
      el?.focus()
      el?.setSelectionRange(text.length, text.length)
    })
  }
  const slash = useSlashMenu(info, input, { screen: () => {}, fill: reuseInput, run: (text) => void send(text) }, () => (online && can('slash') ? window.api.macs.slash(mac.id, info.id) : Promise.resolve(null)))

  async function send(picked?: string) {
    const text = picked ?? input.trim()
    if (slashScreen(text)) return void toast(tr('macNoScreen'))
    const command = !!picked || (info.agent === 'claude' && isLocalCommand(text))
    if (!online || sending || (!text && !att.list.length) || (att.busy && !command)) return
    const files = command ? [] : att.list
    const ai = draftOf(id).ai
    setInput('')
    if (!command) att.clear()
    dictation.onSend()
    transcript.stick.current = true
    setSending(true)
    const uploads = files.map(({ name, mime, data }) => ({ name, mime, data }))
    const r = await window.api.macs.send(mac.id, info.id, ai && !command ? aiTypedText('', text) : text || tr('checkTheAttachedFiles'), uploads, running || queue.length > 0).catch((e) => ({ ok: false as const, why: 'error' as const, message: ipcMessage(e) }))
    setSending(false)
    if (r.ok) return
    // 보내지 못한 글은 입력창에 돌려놓는다. 그사이 새로 쓴 글이 있으면 그 앞에 붙인다
    const now = draftOf(id)
    setDraft(id, { text: [text, now.text].filter(Boolean).join('\n'), atts: [...files, ...now.atts] })
    if (r.why === 'unsure') toast.warning(tr('macSendUnsure'), { duration: 15000 })
    else if (r.why === 'offline') toast.error(tr('macSendOffline'))
    else toast.error(tr('couldntSend', { message: tw(r.message ?? '') }))
  }

  const stop = () => void window.api.macs.stop(mac.id, info.id).catch((e) => toast.error(tw(ipcMessage(e))))
  const scale = { '--chat-font-scale': prefs.chatScale } as CSSProperties
  return (
    <div data-chat-id={id} data-mac={mac.id} className="flex min-w-0 flex-1 flex-col bg-panel">
      <PaneHeader
        place={mac.name}
        agent={info.agent}
        role={roleLabel}
        sub={[info.title !== roleLabel && info.title, info.from && tr('macWorkFrom', { name: info.from }), project?.name].filter(Boolean).join(' · ')}
        subTitle={`${mac.name}\n${info.title}`}
        meta={online && <StatusBadge status={shownStatus(info, workers)} label={!compact} />}
        actions={[]}
        more={[
          { icon: Square, label: tr('stopReply'), disabled: !running, onSelect: stop },
          { icon: SquareX, label: tr('endChat'), danger: true, disabled: !online, onSelect: onEnd }
        ]}
      />
      {(root || workers.length > 0) && (
        <nav aria-label={tr('orchestration')} className="flex shrink-0 flex-wrap gap-1 border-b border-line-subtle px-3 py-1.5">
          {[...(root ? [root] : []), ...workers].map((w) => (
            <Button key={w.id} size="sm" variant="ghost" icon={w === root ? Network : undefined} onClick={() => onShow(macKey(mac.id, threadOf(w)))}>
              <span className="max-w-40 truncate">{w.title}</span>
              {w !== root && <StatusBadge status={shownStatus(w, [])} label={false} />}
            </Button>
          ))}
        </nav>
      )}
      <ChatMessages
        t={transcript}
        scale={scale}
        empty={tr('sendAMessageToStart')}
        permissionPending={perms.some((x) => x.chatId === info.id)}
        onReuse={reuseInput}
        remote={{
          attachments: (l) => (
            <div className="mb-2 flex flex-wrap gap-2">
              {l.map((a, i) => <MacAttachment key={i} mac={mac.id} a={a} />)}
            </div>
          ),
          image: (path, name) => <MacImage mac={mac.id} path={path} name={name} />,
          save: (path, name) => saveFile(mac.id, path, name)
        }}
      />
      <div className="chat-scope shrink-0 px-6 pb-3" style={scale}>
        {activity && !transcript.rowSeen && <ProgressLine activity={activity} className="mx-auto my-1.5 max-w-6xl px-1" />}
        <ProgressStatus activity={activity} />
        <div className="mx-auto mb-1.5 max-w-6xl space-y-1.5 empty:hidden">
          <MacOffline mac={mac} />
          <MacWaiting mac={mac} />
          {gone && mac.state === 'online' && <Closed mac={mac} thread={thread} />}
        </div>
        <div className={cn('relative mx-auto max-w-6xl rounded-lg border border-line bg-elevated transition-colors focus-within:border-line-strong', dictation.active && 'border-danger focus-within:border-danger', att.dragging && 'border-accent bg-accent-soft')} {...(can('attach') ? att.drop : {})}>
          {att.dragging && <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-accent-soft text-sm text-fg">{tr('dropHereToAttach')}</div>}
          {slash.menu}
          <p data-mac-target className="flex items-center gap-1.5 border-b border-line-subtle px-3 py-1 text-sm font-medium text-accent">
            <Monitor size={14} strokeWidth={1.5} className="shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{tr('macSendTo', { name: mac.name })}</span>
          </p>
          <MacQueue mac={mac.id} chat={info.id} items={queue} />
          <AttachmentTray list={att.list} busy={att.busy} onRemove={att.remove} />
          <textarea
            ref={inputRef}
            value={input}
            rows={2}
            aria-label={tr('macMessage', { name: mac.name })}
            placeholder={tr('macMessage', { name: mac.name })}
            {...slash.aria}
            className="block w-full resize-none bg-transparent px-3 pt-2.5 text-md leading-[1.5] outline-none"
            onFocus={dictation.onFocus}
            onPaste={can('attach') ? att.onPaste : undefined}
            onChange={(e) => {
              setInput(e.target.value)
              dictation.onUserChange(e.target.value)
            }}
            onKeyDown={(e) => {
              if (slash.onKey(e)) return
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send()
              } else if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                setInput('')
                dictation.onSend()
              }
            }}
          />
          <div className="flex items-center gap-2 px-2 pb-2">
            {can('attach') && <IconButton icon={Paperclip} label={tr('attachFilesOrImages')} onClick={() => void att.pick()} />}
            <span role="status" className="min-w-0 flex-1 truncate text-xs text-fg-faint">{sending ? tr('sending') : ''}</span>
            {running && (
              <Button variant="danger" size="sm" icon={Square} onClick={stop}>
                {tr('stop')}
              </Button>
            )}
            <IconButton
              icon={ArrowUp}
              label={running ? tr('addToQueue') : tr('macSendTo', { name: mac.name })}
              disabled={!online || sending || (!input.trim() && !att.list.length) || att.busy}
              className="shrink-0 bg-accent text-accent-fg hover:bg-accent hover:text-accent-fg hover:brightness-110"
              onClick={() => void send()}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
