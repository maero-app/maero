import { useEffect, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import type { RulesInfo } from '@shared/types'
import { tildify } from '../../lib/cn'
import { tr, tw } from '../../lib/i18n'
import { dropRule, editRule, keepMine, ruleDraft } from '../../lib/ruleDrafts'
import { useDrafts } from '../../lib/settingsDrafts'
import { toast } from '../../lib/toast'
import { Button } from '../../ui/button'
import { Switch } from '../../ui/form'
import { Tab, TabContent, TabList, Tabs } from '../../ui/tabs'
import DefaultPromptSection from './DefaultPromptSection'
import { Clash, Hint, Setting, type SectionProps } from './parts'

const editor =
  'block h-64 w-full resize-none rounded-md border border-line bg-panel px-3 py-2.5 font-mono text-sm leading-[1.6] text-fg transition-colors hover:border-line-strong focus-visible:border-accent focus-visible:outline-none'

type Scope = 'global' | 'project'

/** 설정 › 규칙: 절대 규칙, 메시지마다 규칙, 기본 프롬프트 */
export default function RulesSection({ settings, update, onPickDir, onSaved }: SectionProps & { onPickDir(): void; onSaved(r: RulesInfo): void }) {
  return (
    <>
      <AbsoluteRules projectDir={settings.defaultCwd} onPickDir={onPickDir} onSaved={onSaved} />
      <Setting id="prependRules" title={tr('rulesInEveryMessage')}>
        <Switch checked={settings.prependRules} onCheckedChange={(v) => void update({ prependRules: v })} label={tr('addsTheAbsoluteRulesBefore')} />
      </Setting>
      <DefaultPromptSection value={settings.defaultPrompt} update={update} />
    </>
  )
}

function AbsoluteRules({ projectDir, onPickDir, onSaved }: { projectDir: string; onPickDir(): void; onSaved(r: RulesInfo): void }) {
  const [info, setInfo] = useState<RulesInfo | null>(null)
  useDrafts() // 쓰던 글이 바뀌면 다시 그린다
  useEffect(() => {
    let live = true
    let last = 0
    const load = () => {
      const n = ++last
      void window.api.rules.get(projectDir).then((r) => live && n === last && setInfo(r))
    }
    load()
    // 폰에서 저장하면 다시 읽는다. 여기서 쓰던 글은 그대로 남는다
    const off = window.api.rules.onChanged(load)
    return () => {
      live = false
      off()
    }
  }, [projectDir])
  if (!info) return null
  // 프로젝트 규칙의 초안은 파일마다 따로 둔다: 폴더를 바꿔도 다른 폴더의 규칙에 섞이지 않는다
  const docs = { global: { key: 'absoluteRules/global', text: info.globalText, version: info.globalVersion }, project: { key: `absoluteRules/${info.projectPath}`, text: info.projectText, version: info.projectVersion } }
  const g = ruleDraft(docs.global)
  const p = ruleDraft(docs.project)
  const dirty = g.dirty || p.dirty
  const stale = g.stale || p.stale

  async function save(only?: Scope) {
    try {
      let saved = false
      for (const scope of ['global', 'project'] as const) {
        const d = ruleDraft(docs[scope])
        if (!d.dirty || (only && scope !== only)) continue
        const r = await window.api.rules.save(scope, projectDir, d.value, d.base)
        setInfo(r.info)
        onSaved(r.info)
        // 저장하는 사이에 더 쓴 글은 남긴다
        if (r.ok) {
          if (ruleDraft(docs[scope]).value === d.value) dropRule(docs[scope].key)
          else keepMine({ ...docs[scope], version: scope === 'global' ? r.info.globalVersion : r.info.projectVersion })
        }
        if (!r.ok) return void toast.error(tr('rulesNotSavedChanged'), { description: tr('rulesChangedElsewhere') })
        saved = true
      }
      if (saved) toast.success(tr('rulesSaved'), { description: tr('appliesToAgentPanesYou') })
    } catch (e) {
      toast.error(tr('setCouldntSave'), { description: tw(String((e as Error).message)) })
    }
  }
  const clash = (scope: Scope) => (
    <Clash
      text={docs[scope].text}
      onMine={() => {
        keepMine(docs[scope])
        void save(scope)
      }}
      onTheirs={() => dropRule(docs[scope].key)}
    />
  )

  return (
    <Setting id="absoluteRules" title={tr('absoluteRules')}>
      <Hint>
        {tr('asSystemInstructionsInEvery')}
      </Hint>
      <Tabs defaultValue="global">
        <TabList>
          <Tab value="global">{tr('global')}</Tab>
          <Tab value="project">{tr('project')}</Tab>
          <Tab value="preview">{tr('whatGetsIncluded')}</Tab>
        </TabList>
        <TabContent value="global" className="pt-3">
          <p className="mb-2 truncate font-mono text-xs text-fg-faint" title={info.globalPath}>
            {tildify(info.globalPath)}
          </p>
          <textarea aria-label={tr('globalRules')} className={editor} value={g.value} placeholder={tr('exampleNeverStoreSecretsIn')} onChange={(e) => editRule(docs.global, e.target.value)} />
          {g.stale && clash('global')}
        </TabContent>
        <TabContent value="project" className="pt-3">
          <div className="mb-2 flex items-center gap-2">
            <p className="min-w-0 truncate font-mono text-xs text-fg-faint" title={info.projectPath}>
              {tildify(info.projectPath)}
            </p>
            <Button size="sm" variant="ghost" icon={FolderOpen} onClick={onPickDir}>
              {tr('changeFolder')}
            </Button>
          </div>
          <textarea aria-label={tr('projectRules')} className={editor} value={p.value} placeholder={tr('rulesOnlyForThisProject')} onChange={(e) => editRule(docs.project, e.target.value)} />
          {p.stale && clash('project')}
        </TabContent>
        <TabContent value="preview" className="pt-3">
          <pre className={editor + ' overflow-auto whitespace-pre-wrap text-fg-muted'}>{info.combined || tr('theRulesAreEmptySo')}</pre>
        </TabContent>
      </Tabs>
      <div className="flex items-center justify-end gap-2 pt-2">
        {dirty && (
          <>
            <span className="mr-auto text-xs text-warning">{stale ? tr('rulesChangedElsewhere') : tr('setUnsaved')}</span>
            <Button onClick={() => (dropRule(docs.global.key), dropRule(docs.project.key))}>{tr('setDiscard')}</Button>
          </>
        )}
        <Button variant="primary" disabled={!dirty || stale} onClick={() => void save()}>
          {tr('save')}
        </Button>
      </div>
    </Setting>
  )
}
