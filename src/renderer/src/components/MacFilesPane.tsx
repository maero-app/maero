import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, CornerLeftUp, Download, File as FileIcon, FileText, Folder, RefreshCw, X } from 'lucide-react'
import { formatSize } from '@shared/attachments'
import type { MacDir, MacFileView, MacView } from '@shared/mac-remote'
import { ipcMessage } from '../lib/ipcMessage'
import { cn } from '../lib/cn'
import { toast } from '../lib/toast'
import { useMacs } from '../lib/useMacs'
import { Button, IconButton } from '../ui/button'
import { Markdown } from './ChatMessages'
import { MacGrantOff, MacOffline } from './MacStatus'
import PaneHeader from './PaneHeader'
import { tr, tw, locale } from '../lib/i18n'

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)
const day = (t: number) => (t ? new Date(t).toLocaleDateString(locale(), { year: '2-digit', month: 'numeric', day: 'numeric' }) : '')

/** 상대 맥의 프로젝트 폴더를 본다 (읽기만). 내용은 글과 그림으로만 그리고, HTML과 SVG도 글로 보인다 */
export default function MacFilesPane({ mac, project, name }: { mac: MacView; project: string; name: string }) {
  const epoch = useMacs().epoch[mac.id] ?? 0
  const [dir, setDir] = useState('')
  const [list, setList] = useState<MacDir | null>(null)
  const [error, setError] = useState('')
  const [file, setFile] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const on = mac.state === 'online' && !!mac.grants?.files
  const rows = useRef<HTMLUListElement>(null)
  /** 폴더를 옮긴 뒤 첫 줄에 포커스를 둔다 (키보드로 옮겼을 때) */
  const refocus = useRef(false)

  useEffect(() => {
    if (!on) return
    let live = true
    setError('')
    window.api.macs.files(mac.id, project, dir).then(
      (l) => live && setList(l),
      (e) => live && (setList(null), setError(tw(ipcMessage(e))))
    )
    return () => void (live = false)
  }, [mac.id, project, dir, on, epoch, reload])
  // 권한을 끄거나 해제하면 받아 둔 내용도 화면에서 치운다
  const gone = mac.grants?.files === false || mac.issue === 'revoked'
  useEffect(() => {
    if (!gone) return
    setList(null)
    setFile(null)
  }, [gone])
  useEffect(() => {
    if (!list || !refocus.current) return
    refocus.current = false
    rows.current?.querySelector('button')?.focus()
  }, [list])

  const go = (to: string) => {
    if (to === dir) return
    refocus.current = !!rows.current?.contains(document.activeElement)
    setList(null)
    setDir(to)
  }
  const up = () => go(dir.split('/').slice(0, -1).join('/'))
  function keys(e: KeyboardEvent<HTMLUListElement>) {
    const all = [...e.currentTarget.querySelectorAll('button')]
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key]
    if (to !== undefined) {
      e.preventDefault()
      all[Math.max(0, Math.min(all.length - 1, to))]?.focus()
    } else if ((e.key === 'Backspace' || e.key === 'ArrowLeft') && dir) {
      e.preventDefault()
      up()
    }
  }
  const crumbs = dir ? dir.split('/') : []
  const row = 'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-base hover:bg-hover'
  return (
    <div data-mac-files={project} className="@container flex min-w-0 flex-1 flex-col bg-panel">
      <PaneHeader place={mac.name} bare agent="shell" role={tr('macFiles')} sub={name} actions={[]} more={[]} />
      <MacOffline mac={mac} className="m-2" />
      {mac.state === 'online' && !on && <MacGrantOff mac={mac} what="files" className="m-2" />}
      <div className="flex min-h-0 flex-1">
        <div className={cn('min-w-0 flex-1 flex-col @2xl:flex', file ? 'hidden @2xl:max-w-72 @2xl:border-r @2xl:border-line-subtle' : 'flex')}>
          <nav aria-label={tr('macPath')} className="flex min-h-9 shrink-0 flex-wrap items-center gap-0.5 border-b border-line-subtle px-2 py-1 text-sm">
            {[name, ...crumbs].map((c, i) => (
              <span key={i} className="flex min-w-0 items-center gap-0.5">
                {i > 0 && <ChevronRight size={14} strokeWidth={1.5} className="shrink-0 text-fg-faint" aria-hidden />}
                <button type="button" aria-current={i === crumbs.length ? 'location' : undefined} onClick={() => go(crumbs.slice(0, i).join('/'))} className="max-w-40 truncate rounded-sm px-1 py-0.5 text-fg-muted hover:bg-hover hover:text-fg aria-[current]:text-fg">
                  {c}
                </button>
              </span>
            ))}
            <span className="flex-1" />
            <IconButton icon={RefreshCw} label={tr('macReload')} size="sm" disabled={!on} onClick={() => setReload((n) => n + 1)} />
          </nav>
          <ul ref={rows} aria-label={tr('macFiles')} onKeyDown={keys} className="min-h-0 flex-1 overflow-auto p-1">
            {dir && (
              <li>
                <button type="button" onClick={up} className={cn(row, 'text-fg-muted')}>
                  <CornerLeftUp size={16} strokeWidth={1.5} className="shrink-0" aria-hidden />
                  {tr('macUp')}
                </button>
              </li>
            )}
            {list?.entries.map((e) => {
              const path = join(dir, e.name)
              const Icon = e.kind === 'dir' ? Folder : FileText
              return (
                <li key={e.name}>
                  <button type="button" data-file={path} aria-current={path === file ? 'true' : undefined} onClick={() => (e.kind === 'dir' ? go(path) : setFile(path))} className={cn(row, path === file && 'bg-active')} title={e.name}>
                    <Icon size={16} strokeWidth={1.5} className={cn('shrink-0', e.kind === 'dir' ? 'text-accent' : 'text-fg-faint')} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{e.name}</span>
                    {e.kind === 'file' && <span className="shrink-0 text-xs text-fg-faint tabular-nums">{formatSize(e.size)}</span>}
                    {!file && <span className="hidden w-20 shrink-0 text-right text-xs text-fg-faint tabular-nums @md:inline">{day(e.mtime)}</span>}
                  </button>
                </li>
              )
            })}
            {list && !list.entries.length && <li className="px-2 py-1.5 text-sm text-fg-faint">{tr('macEmptyFolder')}</li>}
            {!list && on && !error && <li className="px-2 py-1.5 text-sm text-fg-faint">{tr('loading')}</li>}
            {error && <li role="alert" className="px-2 py-1.5 text-sm text-danger">{error}</li>}
            {list && list.more > 0 && <li className="px-2 py-1.5 text-sm text-fg-faint">{tr('macMoreFiles', { n: list.more })}</li>}
            {list && list.hidden > 0 && <li data-hidden className="px-2 py-1.5 text-sm text-fg-faint">{tr('macHiddenFiles', { n: list.hidden })}</li>}
          </ul>
        </div>
        {file && <Viewer key={file} mac={mac} project={project} path={file} on={on} onClose={() => setFile(null)} />}
      </div>
    </div>
  )
}

let jobs = 0
function Viewer({ mac, project, path, on, onClose }: { mac: MacView; project: string; path: string; on: boolean; onClose(): void }) {
  const [view, setView] = useState<MacFileView | null>(null)
  const [error, setError] = useState('')
  const [raw, setRaw] = useState(false)
  const [save, setSave] = useState<{ job: string; done: number; total: number } | null>(null)
  const job = useRef('')
  const name = path.split('/').pop()!
  const load = (big: boolean) => {
    setError('')
    setView(null)
    window.api.macs.fileOpen(mac.id, project, path, big).then(setView, (e) => setError(tw(ipcMessage(e))))
  }
  useEffect(() => {
    if (on && !view) load(false)
  }, [on])
  useEffect(() => window.api.macs.onEvent((e) => e.k === 'save' && e.job === job.current && setSave(e)), [])
  useEffect(() => () => void (job.current && window.api.macs.fileCancel(job.current)), [])

  async function download() {
    if (job.current) return
    job.current = `save-${Date.now().toString(36)}-${++jobs}`
    try {
      if ((await window.api.macs.fileSave(mac.id, project, path, job.current)) === 'saved') toast.success(tr('macSaved', { name }))
    } catch (e) {
      toast.error(tr('macDownloadFailed'), { description: tw(ipcMessage(e)) })
    }
    job.current = ''
    setSave(null)
  }
  return (
    <section aria-label={name} data-viewer={view?.as ?? ''} className="flex min-w-0 flex-[2] flex-col">
      <div className="flex min-h-9 shrink-0 items-center gap-1 border-b border-line-subtle px-2">
        <IconButton icon={ArrowLeft} label={tr('macBackToList')} size="sm" className="@2xl:hidden" onClick={onClose} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium" title={path}>{name}</span>
        {view && <span className="shrink-0 text-xs text-fg-faint tabular-nums">{formatSize(view.size)}</span>}
        {view?.as === 'text' && view.markdown && (
          <Button size="sm" variant="ghost" aria-pressed={raw} onClick={() => setRaw(!raw)}>{tr('macRaw')}</Button>
        )}
        <IconButton icon={Download} label={tr('macDownload')} size="sm" disabled={!on || !!save} onClick={() => void download()} />
        <IconButton icon={X} label={tr('macCloseFile')} size="sm" className="hidden @2xl:inline-flex" onClick={onClose} />
      </div>
      {save && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line-subtle bg-elevated px-3 py-1.5 text-sm">
          <progress className="h-1.5 min-w-0 flex-1 accent-accent" max={save.total || 1} value={save.done} aria-label={tr('macDownload')} />
          <span className="shrink-0 text-fg-muted tabular-nums">{formatSize(save.done)} / {formatSize(save.total)}</span>
          <Button size="sm" onClick={() => void window.api.macs.fileCancel(save.job)}>{tr('cancel')}</Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto" tabIndex={0}>
        {error && <p role="alert" className="p-4 text-sm text-danger">{error}</p>}
        {!view && !error && <p className="p-4 text-sm text-fg-faint">{tr('loading')}</p>}
        {view?.as === 'text' && (
          <>
            {view.cut && <p role="status" className="border-b border-line-subtle bg-elevated px-3 py-1.5 text-sm text-fg-muted">{tr('macTextCut')}</p>}
            {view.markdown && !raw ? <div className="prose-chat max-w-3xl px-4 py-3"><Markdown text={view.text} plain /></div> : <pre className="px-4 py-3 font-mono text-sm leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere]">{view.text}</pre>}
          </>
        )}
        {view?.as === 'image' && <img src={view.url} alt={name} className="mx-auto max-w-full p-4" />}
        {view?.as === 'pdf' && <Pdf mac={mac.id} project={project} path={path} pages={view.pages} />}
        {(view?.as === 'big' || view?.as === 'none') && (
          <div className="flex flex-col items-center gap-3 p-8 text-center">
            <FileIcon size={16} strokeWidth={1.5} className="text-fg-faint" aria-hidden />
            <p className="text-sm text-fg-muted">{view.as === 'big' ? tr('macBigFile', { size: formatSize(view.size) }) : tr('macCantShow', { size: formatSize(view.size) })}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {view.as === 'big' && <Button disabled={!on} onClick={() => load(true)}>{tr('macShowAnyway')}</Button>}
              <Button icon={Download} disabled={!on || !!save} onClick={() => void download()}>{tr('macDownload')}</Button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

function Pdf({ mac, project, path, pages }: { mac: string; project: string; path: string; pages: number }) {
  const [page, setPage] = useState(1)
  const [src, setSrc] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    setSrc(undefined)
    window.api.macs.pdfPage(mac, project, path, page).then((s) => live && setSrc(s), () => live && setSrc(null))
    return () => void (live = false)
  }, [mac, project, path, page])
  return (
    <div className="space-y-2 p-3">
      <div className="sticky top-0 mx-auto flex w-fit items-center gap-1 rounded-md bg-overlay px-1">
        <IconButton icon={ChevronLeft} label={tr('macPrevPage')} size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)} />
        <span role="status" className="text-sm text-fg-muted tabular-nums">{page} / {pages}</span>
        <IconButton icon={ChevronRight} label={tr('macNextPage')} size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)} />
      </div>
      {src ? <img src={src} alt={tr('macPageAlt', { n: page })} className="mx-auto max-w-full border border-line-subtle bg-fg" /> : <p className="p-4 text-center text-sm text-fg-faint">{src === null ? tr('macPageFailed') : tr('loading')}</p>}
    </div>
  )
}
