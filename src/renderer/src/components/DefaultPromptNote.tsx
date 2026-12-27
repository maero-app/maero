import { FilePlus2 } from 'lucide-react'
import { Button } from '../ui/button'
import { Switch } from '../ui/form'
import { tr } from '../lib/i18n'

/** 새 세션 화면: 이번 세션에 들어갈 기본 프롬프트 표시와 "이번만 빼기" */
export default function DefaultPromptNote({ text, orchestratorOff, skip, onSkip, onEdit }: { text: string; orchestratorOff: boolean; skip: boolean; onSkip(v: boolean): void; onEdit(): void }) {
  return (
    <div className="mt-2 flex flex-col gap-2 rounded-md border border-line-subtle bg-elevated px-3 py-2.5 text-sm">
      <div className="flex items-center gap-2">
        <FilePlus2 size={16} strokeWidth={1.5} className={text && !skip ? 'text-accent' : 'text-fg-faint'} />
        <span className="min-w-0 flex-1 truncate text-fg-muted" title={text || undefined}>
          {orchestratorOff ? tr('defaultPromptNotAddedTo') : !text ? tr('noDefaultPrompt') : skip ? tr('startingWithoutTheDefaultPrompt', { n: text.length }) : tr('defaultPromptOnCharacters', { n: text.length })}
        </span>
        <Button size="sm" variant="ghost" onClick={onEdit}>
          {tr('edit')}
        </Button>
      </div>
      {text && <Switch size="sm" checked={skip} onCheckedChange={onSkip} label={tr('skipThisTime')} />}
    </div>
  )
}
