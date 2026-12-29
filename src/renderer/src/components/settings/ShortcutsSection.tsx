import { RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { FIXED_SHORTCUTS, SHORTCUTS, acceleratorOf, checkShortcuts, sameKey, shortcutsIn, withShortcut, type FixedShortcut, type ShortcutId, type ShortcutSettings } from '@shared/shortcuts'
import { DEFAULT_VOICE_HOTKEY } from '@shared/voice'
import type { GlobalShortcutStatus } from '@shared/types'
import { ipcMessage } from '../../lib/ipcMessage'
import { cn } from '../../lib/cn'
import { tr, tw } from '../../lib/i18n'
import { FIXED_NAME, SHORTCUT_NAME } from '../../lib/settingLabels'
import { setRecording, useShortcuts } from '../../lib/shortcuts'
import { Button, IconButton } from '../../ui/button'
import { Switch } from '../../ui/form'
import { EnterKey, HotkeyKeys, Kbd, ShiftKey, CmdKey } from '../../ui/kbd'
import { Hint, Setting, useInlineConfirm, type SectionProps } from './parts'

const keysOf = (s: SectionProps['settings']): ShortcutSettings => ({ shortcuts: s.shortcuts ?? {}, voiceHotkey: s.voiceHotkey ?? DEFAULT_VOICE_HOTKEY })

/** 바꾼 값을 쓸 수 없으면 까닭, 쓸 수 있으면 null */
export function changeProblem(s: ShortcutSettings, next: ShortcutSettings): string | null {
  const r = checkShortcuts(s, next)
  if (r.ok) return null
  if (r.problem === 'taken') return tr('scTaken', { name: tr(SHORTCUT_NAME[r.other!]) })
  return tr(({ shape: 'scNeedMod', types: 'scTypes', editing: 'scEditing', mac: 'scMac', apps: 'scApps' } as const)[r.problem])
}

/** 단축키 한 줄: 이름, 지금 키, 바꾸기, 기본값. 설정 › 음성의 음성 대화 단축키도 이것을 쓴다 */
export function ShortcutRow({ id, settings, update, trouble, children }: SectionProps & { id: ShortcutId; trouble?: string | null; children?: React.ReactNode }) {
  const key = useShortcuts()[id]
  const [listening, setListening] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const latest = useRef({ settings, update })
  latest.current = { settings, update }

  const save = async (to: string | null) => {
    const now = keysOf(latest.current.settings)
    const next = withShortcut(now, id, to)
    const bad = changeProblem(now, next)
    setProblem(bad)
    if (!bad) await latest.current.update({ shortcuts: next.shortcuts, voiceHotkey: next.voiceHotkey }).catch((e) => setProblem(tw(ipcMessage(e))))
    return !bad
  }
  const saveRef = useRef(save)
  saveRef.current = save

  useEffect(() => {
    if (!listening) return
    setRecording(true)
    const stop = () => setListening(false)
    const onKey = (e: KeyboardEvent) => {
      const bare = !e.metaKey && !e.ctrlKey && !e.altKey
      if (bare && e.code === 'Tab') return stop()
      // 설정 창을 닫는 Esc나 단추를 누르는 Space로 가지 않게 여기서 끝낸다
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.repeat) return
      if (bare && e.code === 'Escape') return stop()
      if (/^(Meta|Control|Alt|Shift|CapsLock|Fn)/.test(e.code)) return
      const next = acceleratorOf(e)
      if (!next) return setProblem(tr('scNeedMod'))
      void saveRef.current(next).then((ok) => ok && stop())
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', stop)
    return () => {
      setRecording(false)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', stop)
    }
  }, [listening])

  const name = tr(SHORTCUT_NAME[id])
  const warn = problem ?? (listening ? null : trouble)
  return (
    <div data-shortcut={id} className="py-1">
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-40 flex-1 text-base">{name}</span>
        {children}
        {!sameKey(key, SHORTCUTS[id].key) && !listening && <IconButton icon={RotateCcw} size="sm" label={tr('scResetOne', { name })} onClick={() => void save(null)} />}
        <button
          ref={button}
          type="button"
          aria-label={listening ? tr('scPress') : tr('scChange', { name })}
          aria-pressed={listening}
          onClick={() => (setProblem(null), setListening((v) => !v))}
          onBlur={() => setListening(false)}
          className={cn(
            'inline-flex h-7 min-w-28 items-center justify-center rounded-md border px-2.5 text-sm transition-colors',
            listening ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-elevated text-fg hover:border-line-strong hover:bg-hover'
          )}
        >
          {listening ? tr('scPress') : <span className="inline-flex items-center gap-0.5"><HotkeyKeys accelerator={key} /></span>}
        </button>
      </div>
      {warn && (
        <p role="alert" className={cn('text-sm', problem ? 'text-danger' : 'text-warning')}>
          {warn}
        </p>
      )}
    </div>
  )
}

/** 어디서나 쓰는 단축키를 등록하지 못했으면 그 까닭 */
export function useGlobalTrouble(): (id: 'summon' | 'voice') => string | null {
  const [st, setSt] = useState<GlobalShortcutStatus | null>(null)
  useEffect(() => {
    void window.api.shortcuts.status().then(setSt, () => {})
    return window.api.shortcuts.onStatus(setSt)
  }, [])
  return (id) => {
    const s = st?.[id]
    return s && s.accelerator && !s.registered ? tr('scNotRegistered', { why: tw(s.message ?? '') }) : null
  }
}

const Fixed = ({ k }: { k: string }) => (
  <Kbd>{k === 'Enter' ? <EnterKey /> : k === 'Shift+Enter' ? <><ShiftKey /><EnterKey /></> : k === 'Command+Enter' ? <><CmdKey /><EnterKey /></> : <HotkeyKeys accelerator={k} />}</Kbd>
)

/** 설정 › 단축키. 목록은 모두 shared/shortcuts.ts에서 온다 */
export default function ShortcutsSection({ settings, update }: SectionProps) {
  const trouble = useGlobalTrouble()
  const [confirm, ask] = useInlineConfirm()
  const row = (id: ShortcutId) => <ShortcutRow key={id} id={id} settings={settings} update={update} />
  const changed = Object.keys(settings.shortcuts ?? {}).length > 0 || !sameKey(settings.voiceHotkey, DEFAULT_VOICE_HOTKEY)
  const resetAll = async () => {
    if (await ask(tr('scResetAllAsk'), tr('scResetAll'))) await update({ shortcuts: {}, voiceHotkey: DEFAULT_VOICE_HOTKEY })
  }
  return (
    <>
      <Setting id="globalShortcuts" title={tr('scGlobal')}>
        <Hint>{tr('scGlobalHint')}</Hint>
        <ShortcutRow id="summon" settings={settings} update={update} trouble={trouble('summon')}>
          <Switch size="sm" checked={settings.summonOn !== false} onCheckedChange={(v) => void update({ summonOn: v })} label={tr('scUse')} />
        </ShortcutRow>
        <ShortcutRow id="voice" settings={settings} update={update} trouble={trouble('voice')} />
        <Hint>{tr('scNoAnswer')}</Hint>
      </Setting>
      <Setting id="appShortcuts" title={tr('scApp')}>
        <Hint>{tr('scAppHint')}</Hint>
        {shortcutsIn('app').map(row)}
      </Setting>
      <Setting id="browserShortcuts" title={tr('scBrowser')}>
        <Hint>{tr('scBrowserHint')}</Hint>
        {shortcutsIn('browser').map(row)}
      </Setting>
      <Setting id="fixedShortcuts" title={tr('scFixed')}>
        <Hint>{tr('scFixedHint')}</Hint>
        {(Object.keys(FIXED_SHORTCUTS) as FixedShortcut[]).map((id) => (
          <div key={id} className="flex min-h-7 items-center gap-3">
            <span className="flex-1 text-base text-fg-muted">{tr(FIXED_NAME[id])}</span>
            <span className="flex flex-wrap justify-end gap-1">
              {FIXED_SHORTCUTS[id].map((k) => (
                <Fixed key={k} k={k} />
              ))}
            </span>
          </div>
        ))}
      </Setting>
      <div className="space-y-2 border-t border-line py-4">
        {confirm || (
          <Button icon={RotateCcw} disabled={!changed} onClick={() => void resetAll()}>
            {tr('scResetAll')}
          </Button>
        )}
      </div>
    </>
  )
}
