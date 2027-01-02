import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { SettingId } from '@shared/settings-map'
import type { AppSettings, ChatAgent, ProfilesState } from '@shared/types'
import { useDrafts } from '../../lib/settingsDrafts'
import { tr } from '../../lib/i18n'
import { Button } from '../../ui/button'
import { Field, Input } from '../../ui/form'

/** 분류 화면이 받는 값. update는 저장하고 App의 설정도 함께 바꾼다 */
export interface SectionProps {
  settings: AppSettings
  update(patch: Partial<AppSettings>): Promise<void>
}

/** 계정을 고르고 더하는 항목이 받는 값 */
export interface ProfileProps {
  profiles: ProfilesState
  onChange(p: ProfilesState): void
  onLogin(agent: ChatAgent, name: string): void
}

/** AI가 마에로를 조작하는 동안에도 바꿀 수 있는 항목 (main/self-guard.ts의 FREE_SETTINGS). 나머지는 모두 잠근다 */
const FREE = new Set<SettingId>(['zoom', 'chatText', 'toolDisplay', 'language', 'autoSend', 'autoClose', 'voiceProgress', 'voicePhoneBarge', 'dictationEngine'])

/** 설정 항목 하나. Cmd+K와 다른 화면이 id로 찾아온다 */
export function Setting({ id, title, children }: { id: SettingId; title?: string; children: ReactNode }) {
  return (
    <section data-setting={id} data-guard={FREE.has(id) ? undefined : ''} tabIndex={-1} aria-label={title} className="scroll-mt-5 outline-none space-y-1 border-t border-line py-4 first:border-t-0 first:pt-0">
      {title && <h3 className="text-sm font-semibold">{title}</h3>}
      {children}
    </section>
  )
}

export const Hint = ({ children }: { children: ReactNode }) => <p className="text-sm text-fg-faint">{children}</p>

/** 숫자 칸. 다 쓰고 나갈 때(다른 칸, Enter, 창 닫기) 범위 안으로 맞춰 저장한다. 쓰는 도중의 값은 저장하지 않는다 */
export function NumberField({ id, label, hint, value, min, max, step, onSave }: { id: string; label: string; hint?: ReactNode; value: number; min: number; max: number; step?: number; onSave(v: number): void }) {
  const [text, setText] = useState<string | null>(null)
  const latest = useRef({ text, value, onSave })
  latest.current = { text, value, onSave }
  const commit = () => {
    const l = latest.current
    if (l.text === null) return
    const n = Number(l.text)
    if (l.text.trim() !== '' && Number.isFinite(n)) {
      const v = Math.min(max, Math.max(min, step ? n : Math.round(n)))
      if (v !== l.value) l.onSave(v)
    }
    latest.current = { ...l, text: null }
  }
  useEffect(() => commit, []) // eslint-disable-line react-hooks/exhaustive-deps -- 창이 닫혀 사라질 때 한 번
  return (
    <Field label={label} hint={hint} htmlFor={id}>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        className="max-w-40"
        value={text ?? value}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => (commit(), setText(null))}
        onKeyDown={(e) => e.key === 'Enter' && (commit(), setText(null))}
      />
    </Field>
  )
}

/** 저장 단추가 있는 한 줄 글 칸. 틀린 모양이면 저장하지 않고 이유를 보인다 */
export function TextField({ id, draftKey, label, hint, value, problem, onSave }: { id: string; draftKey: string; label: string; hint?: ReactNode; value: string; problem(v: string): string | null; onSave(v: string): Promise<void> }) {
  const d = useDrafts()(draftKey, value)
  const bad = d.dirty ? problem(d.value.trim()) : null
  const save = async () => {
    if (!d.dirty || bad) return
    await onSave(d.value.trim())
    d.clear()
  }
  return (
    <Field label={label} htmlFor={id} hint={bad ? <span className="text-danger">{bad}</span> : hint}>
      <div className="flex max-w-md gap-2">
        <Input id={id} className="font-mono" aria-invalid={!!bad} value={d.value} onChange={(e) => d.set(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
        {d.dirty && (
          <Button size="lg" variant="primary" disabled={!!bad} onClick={() => void save()}>
            {tr('save')}
          </Button>
        )}
      </div>
    </Field>
  )
}

/** 창 안 확인: 설정 위에 창을 또 띄우지 않고 그 자리에서 묻는다. 묻는 동안 그릴 것과 묻는 함수를 돌려준다 */
export function useInlineConfirm(): [ReactNode, (text: string, action: string) => Promise<boolean>] {
  const [q, setQ] = useState<{ text: string; action: string; from: HTMLElement | null; done(ok: boolean): void } | null>(null)
  const ask = (text: string, action: string) =>
    new Promise<boolean>((done) => {
      q?.done(false)
      setQ({ text, action, from: document.activeElement as HTMLElement | null, done })
    })
  const answer = (ok: boolean) => {
    q?.done(ok)
    setQ(null)
    q?.from?.focus()
  }
  const node = q && (
    <div role="group" aria-label={q.action} className="space-y-3 rounded-lg border border-line-strong bg-elevated p-3">
      <p role="alert" className="text-sm whitespace-pre-line text-fg">
        {q.text}
      </p>
      <div className="flex justify-end gap-2">
        <Button autoFocus onClick={() => answer(false)}>
          {tr('cancel')}
        </Button>
        <Button variant="danger" data-inline-confirm onClick={() => answer(true)}>
          {q.action}
        </Button>
      </div>
    </div>
  )
  return [node, ask]
}

/** 쓰는 동안 폰에서 규칙이 바뀌었다: 저장된 글을 보여 주고 어느 글을 남길지 고르게 한다 */
export function Clash({ text, onMine, onTheirs }: { text: string; onMine(): void; onTheirs(): void }) {
  return (
    <div role="alert" className="mt-2 space-y-2 rounded-md border border-warning px-3 py-2.5">
      <p className="text-sm">{tr('chooseWhichRulesToKeep')}</p>
      <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-sm bg-panel px-2 py-1.5 font-mono text-xs text-fg-muted">{text || tr('theRulesAreEmptySo')}</pre>
      <div className="flex justify-end gap-2">
        <Button size="sm" onClick={onTheirs}>{tr('useSavedRules')}</Button>
        <Button size="sm" onClick={onMine}>{tr('keepMyRules')}</Button>
      </div>
    </div>
  )
}
