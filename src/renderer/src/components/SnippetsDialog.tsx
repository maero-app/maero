import { useEffect, useState } from 'react'
import { ArrowDownToLine, BookMarked, Check, Copy, CornerDownLeft, Pencil, Plus, Replace, Trash2 } from 'lucide-react'
import { toast } from '../lib/toast'
import { SNIPPET_KIND_LABEL, SNIPPET_NAME_MAX, SNIPPET_SECRET_NOTE, SNIPPET_TEXT_MAX } from '@shared/snippets'
import type { RulesMergeMode, Snippet, SnippetKind } from '@shared/snippets'
import { cn } from '../lib/cn'
import { Button, IconButton } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Input } from '../ui/form'
import { Tab, TabList, Tabs } from '../ui/tabs'
import { tr, tw } from '../lib/i18n'

const editor =
  'block h-48 w-full resize-none rounded-md border border-line bg-panel px-3 py-2.5 text-sm leading-[1.6] text-fg transition-colors hover:border-line-strong focus-visible:border-accent focus-visible:outline-none'

/** 저장소 목록. 데스크톱이나 폰에서 바뀌면 다시 읽는다 */
function useSnippets(open: boolean): Snippet[] {
  const [list, setList] = useState<Snippet[]>([])
  useEffect(() => {
    if (!open) return
    let alive = true
    const load = () => void window.api.snippets.list().then((l) => alive && setList(l))
    load()
    const off = window.api.snippets.onChanged(load)
    return () => {
      alive = false
      off()
    }
  }, [open])
  return list
}

type Draft = { id?: string; kind: SnippetKind; name: string; text: string }

interface Props {
  open: boolean
  onClose(): void
  /** 처음 보일 탭 */
  kind?: SnippetKind
  /** 프롬프트 "입력창에 넣기" (없으면 버튼을 숨긴다) */
  onInsert?(text: string): void
  /** 세션 규칙 편집에서 열었을 때: 규칙만 보이고 덧붙이기·바꾸기 버튼이 생긴다 */
  onPickRule?(text: string, mode: RulesMergeMode): void
  /** 열자마자 이 내용으로 새 항목 편집 (세션 규칙의 "저장소에 저장") */
  draft?: { kind: SnippetKind; name: string; text: string }
}

/** 글 조각 저장소(규칙·프롬프트). 프롬프트는 누르면 복사, 규칙은 세션 규칙에 가져온다. 저장은 데이터 폴더의 snippets.json */
export default function SnippetsDialog({ open, onClose, kind = 'prompt', onInsert, onPickRule, draft }: Props) {
  const list = useSnippets(open)
  const [tab, setTab] = useState<SnippetKind>(kind)
  const [edit, setEdit] = useState<Draft | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setTab(onPickRule ? 'rule' : (draft?.kind ?? kind))
    setEdit(draft ? { ...draft } : null)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps -- 열 때만 초기화한다

  const shown = list.filter((s) => s.kind === tab)
  const touch = (s: Snippet) => void window.api.snippets.touch(s.id)

  const copy = (s: Snippet) => {
    navigator.clipboard.writeText(s.text).then(
      () => {
        touch(s)
        setCopied(s.id)
        setTimeout(() => setCopied((c) => (c === s.id ? null : c)), 1500)
      },
      () => toast.error(tr('couldntCopy'))
    )
  }

  const remove = async (s: Snippet) => {
    if (!window.confirm(tr('deleteFromTheLibraryThis', { name: s.name }))) return
    if (await window.api.snippets.remove(s.id)) toast.success(tr('deletedFromTheLibrary'))
  }

  const save = async () => {
    if (!edit) return
    setBusy(true)
    try {
      const r = await window.api.snippets.save(edit)
      if (!r.ok) return void toast.error(tr('couldntSave'), { description: r.reason })
      toast.success(edit.id ? tr('libraryItemUpdated') : tr('savedToTheLibrary'))
      setTab(r.item.kind)
      // 세션 규칙에서 바로 저장하러 온 경우는 저장 후 닫는다
      if (draft && !edit.id) onClose()
      else setEdit(null)
    } finally {
      setBusy(false)
    }
  }

  const title = onPickRule ? tr('insertFromRuleLibrary') : tr('snippetLibrary')
  const over = !!edit && edit.text.trim().length > SNIPPET_TEXT_MAX

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && onClose()}
      title={edit ? (edit.id ? tr('editLibraryItem') : tr('save3', { v: tw(SNIPPET_KIND_LABEL[edit.kind]) })) : title}
      icon={BookMarked}
      width="lg"
      description={tw(SNIPPET_SECRET_NOTE)}
      footer={
        edit ? (
          <>
            <span className={cn('mr-auto text-xs', over ? 'text-danger' : 'text-fg-faint')}>
              {tr('nSNIPPETTEXTMAXText', { n: edit.text.trim().length, SNIPPETTEXTMAX: SNIPPET_TEXT_MAX })}
            </span>
            <Button disabled={busy} onClick={() => (draft && !edit.id ? onClose() : setEdit(null))}>
              {tr('cancel')}
            </Button>
            <Button variant="primary" disabled={busy || over || !edit.name.trim() || !edit.text.trim()} onClick={() => void save()}>
              {tr('save')}
            </Button>
          </>
        ) : (
          <Button variant="primary" icon={Plus} onClick={() => setEdit({ kind: tab, name: '', text: '' })}>
            {tr('newWord2', { v: tw(SNIPPET_KIND_LABEL[tab]) })}
          </Button>
        )
      }
    >
      {edit ? (
        <div className="flex flex-col gap-2">
          <label className="text-sm font-medium text-fg-muted" htmlFor="snippet-name">
            {tr('name')}
          </label>
          <Input id="snippet-name" value={edit.name} maxLength={SNIPPET_NAME_MAX} placeholder={tr('exampleReportFormat')} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          <label className="mt-1 text-sm font-medium text-fg-muted" htmlFor="snippet-text">
            {tr('content')}
          </label>
          <textarea id="snippet-text" className={editor} value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} />
        </div>
      ) : (
        <>
          {!onPickRule && (
            <Tabs value={tab} onValueChange={(v) => setTab(v as SnippetKind)}>
              <TabList className="mb-2">
                <Tab value="prompt">{tr('prompt')}</Tab>
                <Tab value="rule">{tr('rules')}</Tab>
              </TabList>
            </Tabs>
          )}
          {shown.length === 0 ? (
            <p className="py-8 text-center text-sm text-fg-faint">
              {tr('nothingSavedYetAddOne', { v: tw(SNIPPET_KIND_LABEL[tab]), v2: tab === 'rule' ? tr('useSaveToLibraryIn') : '', v3: tw(SNIPPET_KIND_LABEL[tab]) })}
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5" aria-label={tr('listRecentlyUsedFirst', { v: tw(SNIPPET_KIND_LABEL[tab]) })}>
              {shown.map((s) => (
                <li key={s.id} className="group flex items-start gap-2 rounded-lg border border-line-subtle bg-elevated px-3 py-2 hover:border-line">
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    title={onPickRule ? tr('addAfterTheCurrentRules') : tr('clickToCopy')}
                    onClick={() => {
                      if (onPickRule) {
                        touch(s)
                        onPickRule(s.text, 'append')
                      } else copy(s)
                    }}
                  >
                    <div className="flex items-center gap-1.5 text-base font-medium text-fg">
                      <span className="truncate">{s.name}</span>
                      {copied === s.id && (
                        <span className="inline-flex items-center gap-0.5 text-xs text-success">
                          <Check size={12} strokeWidth={1.5} />{tr('copied3')}
                        </span>
                      )}
                    </div>
                    <p className="line-clamp-2 text-sm whitespace-pre-wrap text-fg-muted">{s.text}</p>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {onPickRule ? (
                      <>
                        <Button size="sm" icon={ArrowDownToLine} onClick={() => (touch(s), onPickRule(s.text, 'append'))}>
                          {tr('add2')}
                        </Button>
                        <Button size="sm" icon={Replace} onClick={() => (touch(s), onPickRule(s.text, 'replace'))}>
                          {tr('replace')}
                        </Button>
                      </>
                    ) : (
                      <>
                        <IconButton size="sm" icon={copied === s.id ? Check : Copy} label={tr('copy')} onClick={() => copy(s)} />
                        {onInsert && s.kind === 'prompt' && (
                          <IconButton
                            size="sm"
                            icon={CornerDownLeft}
                            label={tr('putInTheMessageBox')}
                            onClick={() => {
                              touch(s)
                              onInsert(s.text)
                              onClose()
                            }}
                          />
                        )}
                      </>
                    )}
                    <IconButton size="sm" icon={Pencil} label={tr('edit2')} onClick={() => setEdit({ id: s.id, kind: s.kind, name: s.name, text: s.text })} />
                    <IconButton size="sm" icon={Trash2} label={tr('deleteWord4')} className="hover:text-danger" onClick={() => void remove(s)} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Dialog>
  )
}

/** 채팅 입력 영역의 저장소 버튼 (입력창 코드와 분리: 버튼과 대화상자를 함께 가진다) */
export function SnippetsButton({ onInsert }: { onInsert(text: string): void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <IconButton icon={BookMarked} label={tr('snippetLibraryPromptsAndRules')} onClick={() => setOpen(true)} />
      <SnippetsDialog open={open} onClose={() => setOpen(false)} kind="prompt" onInsert={onInsert} />
    </>
  )
}
