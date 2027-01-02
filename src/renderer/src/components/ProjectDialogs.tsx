import { useEffect, useState } from 'react'
import { Check, Folder, FolderInput, FolderPlus, FolderX, MessagesSquare, Settings2, Undo2, X, type LucideIcon } from 'lucide-react'
import { GENERAL_NAME, GENERAL_PLACE, PROJECT_INSTRUCTIONS_MAX, PROJECT_NAME_MAX, parseFolderName, parseInstructions, parseProjectName, type MoveResult, type ProjectInfo, type ProjectModel, type ProjectResult } from '@shared/projects'
import { modelDefaultOf, modelLabel } from '@shared/models'
import type { ChatAgent, ModelDefaults } from '@shared/types'
import { cn, tildify } from '../lib/cn'
import { useAgentModels } from '../lib/useAgentModels'
import { useProjects } from '../lib/useProjects'
import { Button, IconButton } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Field, Input } from '../ui/form'
import { AGENT_NAME } from '../ui/status'
import { ModelSpecSelect } from './ModelSpecSelect'
import { tr, tw } from '../lib/i18n'

const AGENTS: ChatAgent[] = ['claude', 'codex', 'gemini']

/** 이름만 받아 기본 작업 폴더 아래에 새 폴더를 만든다 (열 때 마운트한다) */
export function NewProjectDialog({ baseDir, onCreated, onClose }: { baseDir: string; onCreated(id: string): void; onClose(): void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const p = parseFolderName(name)
  async function save() {
    if (busy || !p.ok) return
    setBusy(true)
    const r = await window.api.projects.create(p.value).catch((e: Error): ProjectResult => ({ ok: false, reason: e.message }))
    setBusy(false)
    if (!r.ok) return setError(tw(r.reason))
    onCreated(r.id)
    onClose()
  }
  const why = error || (name.trim() && !p.ok ? tw(p.reason) : '')
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={tr('newProject')}
      icon={FolderPlus}
      footer={
        <>
          <Button onClick={onClose}>{tr('cancel')}</Button>
          <Button variant="primary" disabled={busy || !p.ok} onClick={() => void save()}>
            {tr('create')}
          </Button>
        </>
      }
    >
      <Field label={tr('name')} htmlFor="np-name" hint={tr('createsAFolderWithThis', { tildify: tildify(baseDir) })}>
        <Input
          id="np-name"
          value={name}
          maxLength={PROJECT_NAME_MAX}
          onChange={(e) => {
            setName(e.target.value)
            setError('')
          }}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void save()}
        />
      </Field>
      {why && (
        <p role="alert" className="text-sm text-danger">
          {why}
        </p>
      )}
    </Dialog>
  )
}

/**
 * 대화를 다른 프로젝트로 옮긴다 (열 때 마운트한다). 목록에서 보이는 자리만 바뀐다.
 * current: 지금 보이는 곳 (프로젝트 id나 GENERAL_PLACE). placed: 직접 옮긴 적이 있어 되돌릴 수 있다
 */
export function MoveDialog({ title, projects, current, placed, onMove, onClose }: { title: string; projects: ProjectInfo[]; current: string; placed: boolean; onMove(place: string | null): Promise<MoveResult>; onClose(): void }) {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const q = query.normalize('NFC').trim().toLowerCase()
  const hit = (name: string) => name.normalize('NFC').toLowerCase().includes(q)
  const general = tw(GENERAL_NAME)
  const list = projects.filter((p) => hit(p.name))
  async function go(place: string | null) {
    if (busy) return
    if (place === current) return onClose()
    setBusy(true)
    const r = await onMove(place)
    setBusy(false)
    if (r.ok) onClose()
    else setError(tw(r.reason))
  }
  const row = (id: string, name: string, Icon: LucideIcon, hint?: string) => {
    const on = id === current
    return (
      <li key={id}>
        <button type="button" disabled={busy} aria-current={on ? 'true' : undefined} onClick={() => void go(id)} className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-base transition-colors hover:bg-hover', on && 'bg-active')}>
          <Icon size={16} strokeWidth={1.5} className="shrink-0 text-fg-muted" />
          <span className="min-w-0 flex-1 truncate">{name}</span>
          {hint && <span className="shrink-0 text-sm text-warning">{hint}</span>}
          {on && (
            <span className="inline-flex shrink-0 items-center gap-1 text-sm text-accent">
              <Check size={16} strokeWidth={1.5} aria-hidden />
              {tr('currentProject')}
            </span>
          )}
        </button>
      </li>
    )
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={tr('moveToProject')}
      icon={FolderInput}
      description={title}
      footer={
        <>
          {placed && (
            <Button icon={Undo2} disabled={busy} className="mr-auto" onClick={() => void go(null)}>
              {tr('moveBackToFolder')}
            </Button>
          )}
          <Button onClick={onClose}>{tr('cancel')}</Button>
        </>
      }
    >
      <p className="mb-2 text-sm text-fg-muted">{tr('moveKeepsFolder')}</p>
      {projects.length > 7 && <Input className="mb-2" aria-label={tr('findAProject')} placeholder={tr('findAProject')} value={query} onChange={(e) => setQuery(e.target.value)} />}
      <ul>
        {list.map((p) => row(p.id, p.name, p.missing ? FolderX : Folder, p.missing ? tr('folderMissing') : undefined))}
        {hit(general) && row(GENERAL_PLACE, general, MessagesSquare)}
        {!list.length && !hit(general) && <li className="px-2 py-1.5 text-sm text-fg-faint">{tr('noMatchingProjects')}</li>}
      </ul>
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {tr('couldntMove')}: {error}
        </p>
      )}
    </Dialog>
  )
}

/** 프로젝트 설정: 이름, 에이전트별 기본 모델, 지시문. 새로 만드는 대화에만 적용된다 (열 때 마운트한다) */
export function ProjectSettingsDialog({ project, onClose }: { project: ProjectInfo; onClose(): void }) {
  useAgentModels() // 모델 목록이 바뀌면 이름을 다시 그린다
  const [defaults, setDefaults] = useState<ModelDefaults>({})
  useEffect(() => void window.api.settings.get().then((s) => setDefaults(s.modelDefaults)).catch(() => {}), [])
  const [name, setName] = useState(project.name)
  const [models, setModels] = useState<Partial<Record<ChatAgent, ProjectModel>>>(project.models ?? {})
  const [text, setText] = useState(project.instructions ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const n = parseProjectName(name)
  const t = parseInstructions(text)
  const why = error || (!n.ok ? tw(n.reason) : !t.ok ? tw(t.reason) : '')

  async function save() {
    if (busy || !n.ok || !t.ok) return
    setBusy(true)
    // 고치지 않은 모델은 보내지 않는다: 목록에서 없어진 모델이 저장돼 있어도 이름·지시문은 바꿀 수 있다
    const same = JSON.stringify(models) === JSON.stringify(project.models ?? {})
    const r = await window.api.projects.update(project.id, { name: n.value, instructions: t.value, ...(same ? {} : { models }) }).catch((e: Error): ProjectResult => ({ ok: false, reason: e.message }))
    setBusy(false)
    if (r.ok) onClose()
    else setError(tw(r.reason))
  }
  const set = (a: ChatAgent, spec: ProjectModel) => {
    setError('')
    setModels((m) => {
      const { [a]: _, ...rest } = m
      return spec.model || spec.effort ? { ...rest, [a]: spec } : rest
    })
  }
  /** 고르지 않은 칸은 전체 기본값을 따른다. 모델을 여기서 정했으면 전체 기본값의 추론 수준은 섞이지 않는다 */
  const none = (a: ChatAgent) => {
    const all = modelDefaultOf(a, defaults)
    return {
      model: all.model ? tr('overallDefaultIs', { v: tw(modelLabel(a, all.model)) }) : tr('overallDefault'),
      effort: models[a]?.model ? tr('defaultEffort') : all.effort ? tr('overallEffortIs', { v: all.effort }) : tr('overallEffort')
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={tr('projectSettings')}
      icon={Settings2}
      description={tr('theDefaultModelAndInstructions')}
      footer={
        <>
          <Button onClick={onClose}>{tr('cancel')}</Button>
          <Button variant="primary" disabled={busy || !n.ok || !t.ok} onClick={() => void save()}>
            {tr('save')}
          </Button>
        </>
      }
    >
      <Field label={tr('name')} htmlFor="ps-name" hint={<span className="font-mono text-xs break-all">{tildify(project.path)}</span>}>
        <Input
          id="ps-name"
          value={name}
          maxLength={PROJECT_NAME_MAX}
          onChange={(e) => {
            setName(e.target.value)
            setError('')
          }}
        />
      </Field>
      {AGENTS.map((a) => (
        <Field key={a} label={tr('defaultModel', { v: AGENT_NAME[a] })} htmlFor={`ps-${a}`}>
          <ModelSpecSelect agent={a} id={`ps-${a}`} value={models[a] ?? {}} none={none(a)} onChange={(v) => set(a, v)} />
        </Field>
      ))}
      <Field label={tr('instructions')} htmlFor="ps-text" hint={tr('addedToTheSessionRules', { n: text.length, PROJECTINSTRUCTIONSMAX: PROJECT_INSTRUCTIONS_MAX })}>
        <textarea
          id="ps-text"
          data-guard
          value={text}
          placeholder={tr('exampleUseAFormalTone')}
          onChange={(e) => {
            setText(e.target.value)
            setError('')
          }}
          className="h-28 w-full resize-y rounded-md border border-line bg-panel px-2.5 py-2 text-base text-fg transition-colors hover:border-line-strong focus-visible:border-accent focus-visible:outline-none"
        />
      </Field>
      <TrustedDirs id={project.id} />
      {why && (
        <p role="alert" className="text-sm text-danger">
          {why}
        </p>
      )}
    </Dialog>
  )
}

/** 이 프로젝트가 신뢰하는 폴더. 저장 버튼을 기다리지 않고 바로 바뀐다. 목록은 main이 알려 주는 지금 값을 쓴다 */
function TrustedDirs({ id }: { id: string }) {
  const project = useProjects().projects.find((p) => p.id === id)
  const dirs = project?.trustedDirs ?? []
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(f: () => Promise<ProjectResult | null>) {
    if (busy) return
    setBusy(true)
    const r = await f().catch((e: Error): ProjectResult => ({ ok: false, reason: e.message }))
    setBusy(false)
    setError(r && !r.ok ? tw(r.reason) : '')
  }
  return (
    <section data-guard aria-label={tr('trustedFolders')} className="space-y-1.5">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-sm font-medium text-fg-muted">{tr('trustedFolders')}</h3>
        <Button size="sm" disabled={busy} onClick={() => void run(() => window.api.projects.trustPick(id))}>
          <FolderPlus size={16} strokeWidth={1.5} />
          {tr('addTrustedFolder')}
        </Button>
      </div>
      {dirs.length === 0 ? (
        <p className="text-sm text-fg-faint">{tr('noTrustedFolders')}</p>
      ) : (
        <ul className="max-h-40 space-y-1 overflow-auto">
          {dirs.map((d) => (
            <li key={d.path} className="flex items-center gap-2 rounded-md bg-panel py-1 pr-1 pl-2.5">
              <div className="min-w-0 flex-1">
                <div className={`font-mono text-sm break-all ${d.problem ? 'text-fg-faint' : ''}`}>{d.path}</div>
                {d.problem && <div className="text-xs text-warning">{tr('notTrustedNow', { why: tw(d.problem) })}</div>}
              </div>
              <IconButton size="sm" icon={X} label={tr('removeTrustedFolder')} disabled={busy} onClick={() => void run(() => window.api.projects.untrust(id, d.path))} />
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-fg-faint">{tr('trustedFoldersHint')}</p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  )
}
