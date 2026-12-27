import { useState } from 'react'
import { DEFAULT_PROMPT_AGENTS, DEFAULT_PROMPT_MAX } from '@shared/default-prompt'
import type { DefaultPromptAgent, DefaultPromptSettings } from '@shared/default-prompt'
import { ipcMessage } from '../../lib/ipcMessage'
import { cn } from '../../lib/cn'
import { tr } from '../../lib/i18n'
import { dropRule, editRule, keepMine, ruleDraft } from '../../lib/ruleDrafts'
import { useDrafts } from '../../lib/settingsDrafts'
import { toast } from '../../lib/toast'
import { Button } from '../../ui/button'
import { Switch } from '../../ui/form'
import { Tab, TabContent, TabList, Tabs } from '../../ui/tabs'
import { Clash, Hint, Setting, type SectionProps } from './parts'

const editor =
  'block h-48 w-full resize-none rounded-md border border-line bg-panel px-3 py-2.5 text-sm leading-[1.6] text-fg transition-colors hover:border-line-strong focus-visible:border-accent focus-visible:outline-none'

const AGENT_TAB: Record<DefaultPromptAgent, string> = { claude: 'Claude', codex: 'GPT', gemini: 'Gemini' }
type Scope = 'common' | DefaultPromptAgent
const SCOPES: Scope[] = ['common', ...DEFAULT_PROMPT_AGENTS]

/** 기본 프롬프트 편집: 새 세션을 만들 때 세션 규칙 초기값으로 복사된다. 바꾼 내용은 그 뒤에 만드는 세션부터 적용된다 */
export default function DefaultPromptSection({ value, update }: { value: DefaultPromptSettings; update: SectionProps['update'] }) {
  const [scope, setScope] = useState<Scope>('common')
  const [busy, setBusy] = useState(false)
  useDrafts() // 쓰던 글이 바뀌면 다시 그린다
  // 저장된 글이 곧 버전이다: 쓰는 동안 폰에서 같은 칸을 바꾸면 고르게 한다
  const doc = (k: Scope) => {
    const text = k === 'common' ? value.text : (value.agents[k] ?? '')
    return { key: `defaultPrompt/${k}`, text, version: text }
  }
  const texts = Object.fromEntries(SCOPES.map((k) => [k, ruleDraft(doc(k))])) as Record<Scope, ReturnType<typeof ruleDraft>>
  const dirty = SCOPES.some((k) => texts[k].dirty)
  const stale = SCOPES.some((k) => texts[k].stale)
  const over = SCOPES.some((k) => texts[k].value.trim().length > DEFAULT_PROMPT_MAX)
  const cur = texts[scope]
  const n = cur.value.trim().length
  const discard = () => SCOPES.forEach((k) => dropRule(doc(k).key))

  const save = async (only?: Scope) => {
    const sent = SCOPES.filter((k) => texts[k].dirty && (!only || k === only))
    const next = (k: Scope) => (sent.includes(k) ? texts[k].value : doc(k).text)
    setBusy(true)
    try {
      await update({ defaultPrompt: { ...value, text: next('common'), agents: { ...value.agents, ...Object.fromEntries(DEFAULT_PROMPT_AGENTS.map((k) => [k, next(k)])) } } })
      sent.forEach((k) => dropRule(doc(k).key))
      toast.success(tr('defaultPromptSaved'), { description: tr('openSessionsDontChangeIt') })
    } catch (e) {
      toast.error(tr('couldntSaveTheDefaultPrompt'), { description: ipcMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Setting id="defaultPrompt" title={tr('defaultPrompt')}>
      <Hint>{tr('copiedOnceIntoANew')}</Hint>
      <Tabs value={scope} onValueChange={(v) => setScope(v as Scope)}>
        <TabList>
          {SCOPES.map((k) => (
            <Tab key={k} value={k}>
              {k === 'common' ? tr('shared') : AGENT_TAB[k]}
              {k !== 'common' && texts[k].value.trim() ? <span className="text-xs text-accent">{tr('override')}</span> : null}
            </Tab>
          ))}
        </TabList>
        {SCOPES.map((k) => (
          <TabContent key={k} value={k} className="pt-3">
            <textarea
              aria-label={k === 'common' ? tr('sharedDefaultPrompt') : tr('defaultPrompt2', { v: AGENT_TAB[k] })}
              className={editor}
              value={texts[k].value}
              placeholder={k === 'common' ? tr('exampleKeepAnswersShortOnly') : tr('leaveEmptyToUseThe', { v: AGENT_TAB[k] })}
              onChange={(e) => editRule(doc(k), e.target.value)}
            />
            {texts[k].stale && <Clash text={doc(k).text} onMine={() => (keepMine(doc(k)), void save(k))} onTheirs={() => dropRule(doc(k).key)} />}
          </TabContent>
        ))}
      </Tabs>
      <div className="flex items-center gap-2 pt-2">
        <span className={cn('text-xs', n > DEFAULT_PROMPT_MAX ? 'text-danger' : 'text-fg-faint')}>{tr('nDEFAULTPROMPTMAXText', { n, DEFAULTPROMPTMAX: DEFAULT_PROMPT_MAX })}</span>
        <span className="mr-auto text-xs text-warning">{stale ? tr('rulesChangedElsewhere') : dirty && tr('setUnsaved')}</span>
        {dirty && <Button onClick={discard}>{tr('setDiscard')}</Button>}
        <Button disabled={busy || !cur.value} onClick={() => editRule(doc(scope), '')}>
          {tr('clear')}
        </Button>
        <Button variant="primary" disabled={busy || over || !dirty || stale} onClick={() => void save()}>
          {tr('save')}
        </Button>
      </div>
      <Switch checked={value.applyToOrchestrator} onCheckedChange={(v) => void update({ defaultPrompt: { ...value, applyToOrchestrator: v } })} label={tr('alsoApplyToOrchestratorSessions')} />
      <Hint>{tr('byDefaultItsAddedOnly')}</Hint>
    </Setting>
  )
}
