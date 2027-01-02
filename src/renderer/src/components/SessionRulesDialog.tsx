import { useEffect, useState } from 'react'
import { BookMarked, BookmarkPlus, FilePlus2, ScrollText } from 'lucide-react'
import { toast } from '../lib/toast'
import { SESSION_RULES_MAX } from '@shared/session-rules'
import { defaultSnippetName, mergeRules } from '@shared/snippets'
import type { RulesMergeMode } from '@shared/snippets'
import type { ChatInfo } from '@shared/types'
import { cn } from '../lib/cn'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import SnippetsDialog from './SnippetsDialog'
import { openSettings } from '../lib/settingsNav'
import { tr } from '../lib/i18n'

const editor =
  'block h-56 w-full resize-none rounded-md border border-line bg-panel px-3 py-2.5 text-sm leading-[1.6] text-fg transition-colors hover:border-line-strong focus-visible:border-accent focus-visible:outline-none'

/** 이 세션에만 적용되는 규칙 편집. 저장하면 다음 턴부터 절대 규칙 뒤에 덧붙고, 절대 규칙보다 우선하지 않는다 */
export default function SessionRulesDialog({ info, open, onClose }: { info: ChatInfo; open: boolean; onClose(): void }) {
  const saved = info.sessionRules ?? ''
  const [text, setText] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [store, setStore] = useState<'pick' | 'save' | null>(null)
  // 기본 프롬프트를 고치러 설정에 간 동안 이 창을 비켜 둔다. 쓰던 글은 남고, 설정을 닫으면 돌아온다
  const [away, setAway] = useState(false)
  useEffect(() => {
    if (open) setText(info.sessionRules ?? '')
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps -- 열 때만 현재 값으로 채운다 (편집 중 갱신이 입력을 덮지 않게)
  const over = text.length > SESSION_RULES_MAX

  // 저장소 규칙을 편집 중인 글에 넣는다 (저장은 사용자가 "저장"을 눌러야 된다)
  const pick = (add: string, mode: RulesMergeMode) => {
    const next = mergeRules(text, add, mode)
    if (next === null) return void toast.error(tr('sessionRulesCanBeUp', { SESSIONRULESMAX: SESSION_RULES_MAX }), { description: tr('addingThisGoesOverThe') })
    setText(next)
    setStore(null)
  }

  const save = async (value: string) => {
    setBusy(true)
    try {
      const r = await window.api.chat.setSessionRules(info.id, value)
      if (!r.ok) return void toast.error(tr('couldntSaveSessionRules'), { description: r.reason })
      toast.success(value.trim() ? tr('sessionRulesSaved') : tr('sessionRulesCleared'), { description: r.pending ? tr('appliesAfterTheCurrentTurn') : tr('appliesFromTheNextMessage') })
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open && !away}
      onOpenChange={(v) => !v && onClose()}
      title={tr('sessionRules')}
      icon={ScrollText}
      description={tr('instructionsForThisSessionOnly')}
      footer={
        <>
          <span className={cn('mr-auto text-xs', over ? 'text-danger' : 'text-fg-faint')}>{tr('nSESSIONRULESMAXText', { n: text.length, SESSIONRULESMAX: SESSION_RULES_MAX })}</span>
          <Button data-guard disabled={busy || !saved} onClick={() => void save('')}>
            {tr('clear')}
          </Button>
          <Button data-guard variant="primary" disabled={busy || over || text.trim() === saved} onClick={() => void save(text)}>
            {tr('save')}
          </Button>
        </>
      }
    >
      <div data-guard className="mb-2 flex flex-wrap items-center justify-end gap-1">
        <Button size="sm" variant="ghost" icon={FilePlus2} className="mr-auto" disabled={busy} onClick={() => (setAway(true), openSettings('defaultPrompt', () => setAway(false)))}>
          {tr('defaultPromptForNewSessions')}
        </Button>
        <Button size="sm" variant="ghost" icon={BookMarked} disabled={busy} onClick={() => setStore('pick')}>
          {tr('insertFromLibrary')}
        </Button>
        <Button size="sm" variant="ghost" icon={BookmarkPlus} disabled={busy || !text.trim() || over} onClick={() => setStore('save')}>
          {tr('saveToLibrary')}
        </Button>
      </div>
      <SnippetsDialog
        open={store !== null}
        onClose={() => setStore(null)}
        kind="rule"
        onPickRule={store === 'pick' ? pick : undefined}
        draft={store === 'save' ? { kind: 'rule', name: defaultSnippetName(text), text: text.trim() } : undefined}
      />
      <textarea data-guard aria-label={tr('sessionRules')} className={editor} value={text} placeholder={tr('exampleAlwaysSummarizeAnswersIn')} onChange={(e) => setText(e.target.value)} />
    </Dialog>
  )
}
