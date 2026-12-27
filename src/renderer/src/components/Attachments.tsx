import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import { toast } from '../lib/toast'
import { File as FileIcon, X } from 'lucide-react'
import { formatSize } from '@shared/attachments'
import type { AttachmentRef } from '@shared/types'
import { addFiles, base64ToFile, type Draft, type Source } from '../lib/attachments'
import { draftOf, setDraft, useDraft } from '../lib/drafts'
import { clipboardFiles } from '../lib/clipboardFiles'
import { cn } from '../lib/cn'
import { tr } from '../lib/i18n'

/** 대화마다 첨부를 차례로 처리하는 줄 */
const lines = new Map<string, Promise<void>>()

/** 채팅 입력창의 첨부 상태: 붙여넣기·드롭·파일 선택을 모두 같은 경로로 처리한다. 목록은 대화별 초안(lib/drafts.ts)에 있어 칸이 바뀌어도 남는다 */
export function useAttachments(chatId: string) {
  const { atts: list, busy: waiting } = useDraft(chatId)
  const busy = waiting > 0
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)

  // 연달아 넣어도 앞의 것이 끝난 뒤 차례로 더한다 (동시에 돌면 나중 결과가 앞의 것을 덮는다)
  const add = useCallback((files: Source[]): Promise<void> => {
    if (!files.length) return Promise.resolve()
    setDraft(chatId, { busy: draftOf(chatId).busy + 1 })
    const next = (lines.get(chatId) ?? Promise.resolve()).then(async () => {
      try {
        const before = draftOf(chatId).atts
        const r = await addFiles(before, files)
        // 처리하는 사이 사용자가 뺀 첨부는 되살리지 않는다
        const now = new Set(draftOf(chatId).atts.map((d) => d.id))
        const gone = new Set(before.filter((d) => !now.has(d.id)).map((d) => d.id))
        setDraft(chatId, { atts: r.list.filter((d) => !gone.has(d.id)) })
        r.errors.forEach((m) => toast.error(m))
        r.notes.forEach((m) => toast(m))
      } finally {
        setDraft(chatId, { busy: Math.max(0, draftOf(chatId).busy - 1) })
      }
    })
    lines.set(chatId, next)
    void next.finally(() => lines.get(chatId) === next && lines.delete(chatId))
    return next
  }, [chatId])

  const pick = useCallback(async () => {
    const picked = await window.api.dialog.pickFiles()
    const files: File[] = []
    for (const p of picked) {
      if (p.data === null) toast.error(tr('tooLarge', { name: p.name, formatSize: formatSize(p.size) }))
      else files.push(base64ToFile(p.name, p.data))
    }
    await add(files)
  }, [add])

  const onPaste = (e: ClipboardEvent) => {
    const files = clipboardFiles(e.clipboardData)
    if (!files.length) return // 글자 붙여넣기는 그대로 둔다
    e.preventDefault()
    void add(files)
  }

  const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes('Files')
  const drop = {
    onDragEnter: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth.current++
      setDragging(true)
    },
    onDragOver: (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    },
    onDragLeave: (e: DragEvent) => {
      if (!hasFiles(e)) return
      if (--depth.current <= 0) (depth.current = 0), setDragging(false)
    },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth.current = 0
      setDragging(false)
      void add([...e.dataTransfer.files])
    }
  }

  // 창 어디에 놓아도 파일이 열리며 앱이 이동하지 않게 한다
  useEffect(() => {
    const stop = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    }
    window.addEventListener('dragover', stop)
    window.addEventListener('drop', stop)
    return () => {
      window.removeEventListener('dragover', stop)
      window.removeEventListener('drop', stop)
    }
  }, [])

  return {
    list,
    busy,
    dragging,
    drop,
    onPaste,
    add,
    pick,
    remove: (id: string) => setDraft(chatId, { atts: draftOf(chatId).atts.filter((d) => d.id !== id) }),
    clear: () => setDraft(chatId, { atts: [] })
  }
}

/** 입력창 위의 미리보기 칩: 이미지는 썸네일, 파일은 아이콘+이름·크기 */
export function AttachmentTray({ list, busy, onRemove }: { list: Draft[]; busy: boolean; onRemove(id: string): void }) {
  if (!list.length && !busy) return null
  return (
    <div className="flex flex-wrap gap-2 px-3 pt-2.5" aria-label={tr('attachments')}>
      {list.map((d) => (
        <div key={d.id} className="group relative flex h-12 max-w-56 items-center gap-2 rounded-md border border-line bg-panel pr-2 pl-1">
          <Thumb a={d} />
          <div className="min-w-0 leading-tight">
            <div className="truncate text-sm text-fg">{d.name}</div>
            <div className="text-xs text-fg-faint">{formatSize(d.size)}{d.resizedFrom ? tr('resized') : ''}</div>
          </div>
          <button
            aria-label={tr('removeAttachment', { name: d.name })}
            className="absolute -top-1.5 -right-1.5 hidden size-5 items-center justify-center rounded-full border border-line bg-elevated text-fg-muted group-hover:flex hover:text-fg focus-visible:flex"
            onClick={() => onRemove(d.id)}
          >
            <X size={12} strokeWidth={1.5} />
          </button>
        </div>
      ))}
      {busy && <div className="flex h-12 items-center px-2 text-xs text-fg-faint">{tr('processing')}</div>}
    </div>
  )
}

function Thumb({ a }: { a: { kind: 'image' | 'file'; thumb?: string; name: string } }) {
  return a.kind === 'image' && a.thumb ? (
    <img src={a.thumb} alt={a.name} className="size-10 shrink-0 rounded-sm object-cover" />
  ) : (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-elevated text-fg-muted">
      <FileIcon size={16} strokeWidth={1.5} />
    </span>
  )
}

/** 대화 기록의 사용자 메시지에 붙는 첨부 표시 */
export function AttachmentChips({ items, className }: { items: AttachmentRef[]; className?: string }) {
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      {items.map((a, i) => (
        <div key={i} title={a.path} className="flex h-12 max-w-56 items-center gap-2 rounded-md border border-line bg-panel pr-2 pl-1">
          <Thumb a={a} />
          <div className="min-w-0 leading-tight">
            <div className="truncate text-sm text-fg">{a.name}</div>
            <div className="text-xs text-fg-faint">{formatSize(a.size)}</div>
          </div>
        </div>
      ))}
    </div>
  )
}
