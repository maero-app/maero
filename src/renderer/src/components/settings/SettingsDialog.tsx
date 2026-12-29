import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Dialog as D, Tabs as T } from 'radix-ui'
import { Settings, X } from 'lucide-react'
import { SETTINGS_SECTIONS, type SettingId, type SettingsSection } from '@shared/settings-map'
import type { Provider } from '@shared/provider-switch'
import type { RulesInfo } from '@shared/types'
import { cn } from '../../lib/cn'
import { tr } from '../../lib/i18n'
import { SECTION_LABEL } from '../../lib/settingLabels'
import { draftSections, useDrafts } from '../../lib/settingsDrafts'
import { ApprovalModeSection } from '../ApprovalModes'
import AdvancedSection from './AdvancedSection'
import AiSection, { type AccountProps } from './AiSection'
import GeneralSection from './GeneralSection'
import NotifySection from './NotifySection'
import RemoteSection from './RemoteSection'
import RulesSection from './RulesSection'
import ShortcutsSection from './ShortcutsSection'
import VoiceSection from './VoiceSection'
import { Hint, type SectionProps } from './parts'

interface Props extends SectionProps, AccountProps {
  section: SettingsSection
  onSection(s: SettingsSection): void
  /** 이 항목으로 바로 간다 (Cmd+K, 상태 막대, 다른 창의 편집 단추). n은 같은 항목을 다시 열 때도 알아보는 번호, agent는 계정 항목에서 펼칠 AI */
  target: { id: SettingId; n: number; agent?: Provider } | null
  onClose(): void
  onPickDir(): void
  onGuide(): void
  onRules(r: RulesInfo): void
}

/** 좁은 창(또는 크게 확대한 화면)에서는 분류를 위쪽 가로 줄로 둔다. styles의 md와 같은 폭 */
const narrow = window.matchMedia('(max-width: 767px)')
const useNarrow = () => useSyncExternalStore((f) => (narrow.addEventListener('change', f), () => narrow.removeEventListener('change', f)), () => narrow.matches)

/**
 * 설정 화면 하나. 왼쪽은 분류(화살표로 이동), 오른쪽은 내용이다.
 * 이 위에 창을 또 띄우지 않는다: 확인은 그 자리에서 묻고(useInlineConfirm), 쓰다 만 글은 settingsDrafts에 남는다.
 */
export default function SettingsDialog({ section, onSection, target, onClose, ...p }: Props) {
  const isNarrow = useNarrow()
  useDrafts() // 저장하지 않은 글의 점 표시가 바로 따라오게
  const unsaved = draftSections()
  const body = useRef<HTMLDivElement>(null)

  // 지정한 항목이 그려지면 보이는 곳으로 옮기고 첫 칸에 초점을 준다. 늦게 읽히는 항목(규칙 파일)은 잠깐 기다린다
  useEffect(() => {
    if (!target) return
    const find = () => {
      const el = body.current?.querySelector<HTMLElement>(`[data-setting="${target.id}"]`)
      if (!el) return false
      el.scrollIntoView({ block: 'start' })
      // 지금 누를 것이 없는 항목(원격 접속이 꺼진 폰 알림 등)은 항목 자체에, 고르는 항목이면 지금 고른 것에 초점을 준다
      ;(el.querySelector<HTMLElement>(':is([aria-pressed=true], [role=radio][data-state=checked]):not([disabled])') ?? el.querySelector<HTMLElement>(':is(button, input, textarea, [tabindex="0"]):not([disabled])') ?? el).focus({ preventScroll: true })
      return true
    }
    if (find()) return
    const seen = new MutationObserver(() => find() && seen.disconnect())
    if (body.current) seen.observe(body.current, { childList: true, subtree: true })
    const stop = setTimeout(() => seen.disconnect(), 3000)
    return () => (seen.disconnect(), clearTimeout(stop))
  }, [target])

  const content: Record<SettingsSection, () => React.ReactNode> = {
    approval: () => (
      <>
        <p className="pb-4 text-sm text-fg-muted">{tr('approvalRulesForWhenAgents')}</p>
        <ApprovalModeSection />
        <Hint>{tr('approveOnMacOrPhone')}</Hint>
        <Hint>{tr('thisPolicyCanOnlyBe')}</Hint>
      </>
    ),
    general: () => <GeneralSection settings={p.settings} update={p.update} onPickDir={p.onPickDir} onGuide={p.onGuide} />,
    rules: () => <RulesSection settings={p.settings} update={p.update} onPickDir={p.onPickDir} onSaved={p.onRules} />,
    notify: () => <NotifySection settings={p.settings} update={p.update} />,
    phone: () => <RemoteSection />,
    ai: () => <AiSection settings={p.settings} update={p.update} profiles={p.profiles} chats={p.chats} start={target} onProfiles={p.onProfiles} onLogin={p.onLogin} onGeminiLogin={p.onGeminiLogin} />,
    voice: () => <VoiceSection settings={p.settings} update={p.update} />,
    shortcuts: () => <ShortcutsSection settings={p.settings} update={p.update} />,
    advanced: () => <AdvancedSection settings={p.settings} update={p.update} />
  }

  return (
    <D.Root open onOpenChange={(v) => !v && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-app/70 data-[state=open]:animate-in" />
        <D.Content
          data-settings
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            if (!target) (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[role=tab][data-state=active]')?.focus()
          }}
          className="fixed top-1/2 left-1/2 z-50 flex h-[720px] max-h-[88vh] w-[960px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl bg-overlay shadow-overlay data-[state=open]:animate-in"
        >
          <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-line px-5">
            <Settings size={16} strokeWidth={1.5} className="text-fg-muted" aria-hidden />
            <D.Title className="flex-1 text-lg font-semibold">{tr('settings')}</D.Title>
            <D.Close aria-label={tr('close')} className="-mr-2 inline-flex size-7 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg">
              <X size={16} strokeWidth={1.5} />
            </D.Close>
          </div>
          <T.Root value={section} onValueChange={(v) => onSection(v as SettingsSection)} orientation={isNarrow ? 'horizontal' : 'vertical'} className="flex min-h-0 flex-1 max-md:flex-col">
            <T.List aria-label={tr('settings')} className="flex w-48 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line p-2 max-md:w-full max-md:flex-row max-md:overflow-x-auto max-md:border-r-0 max-md:border-b">
              {SETTINGS_SECTIONS.map((s) => {
                const { name, icon: I } = SECTION_LABEL[s]
                return (
                  <T.Trigger
                    key={s}
                    value={s}
                    className="flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2.5 text-left text-base whitespace-nowrap text-fg-muted transition-colors hover:bg-hover hover:text-fg data-[state=active]:bg-active data-[state=active]:text-fg"
                  >
                    <I size={16} strokeWidth={1.5} className="shrink-0" aria-hidden />
                    <span className="flex-1">{tr(name)}</span>
                    {unsaved.has(s) && <span role="img" aria-label={tr('setUnsaved')} title={tr('setUnsaved')} className="size-1.5 shrink-0 rounded-full bg-warning" />}
                  </T.Trigger>
                )
              })}
            </T.List>
            <div ref={body} className="flex min-h-0 min-w-0 flex-1">
              {SETTINGS_SECTIONS.map((s) => (
                <T.Content key={s} value={s} tabIndex={-1} className={cn('min-w-0 flex-1 overflow-y-auto px-6 py-5 break-keep outline-none', s !== section && 'hidden')}>
                  {s === section && content[s]()}
                </T.Content>
              ))}
            </div>
          </T.Root>
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}
