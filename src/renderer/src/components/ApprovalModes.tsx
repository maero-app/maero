import { useState } from 'react'
import { Check, ChevronDown, ShieldAlert } from 'lucide-react'
import { ASK_TOGGLES, APPROVAL_MODES, type ApprovalMode, type AskToggle } from '@shared/approval-mode'
import type { ChatInfo } from '@shared/types'
import { cn } from '../lib/cn'
import { ipcMessage } from '../lib/ipcMessage'
import { tr, tw } from '../lib/i18n'
import { toast } from '../lib/toast'
import { useApprovalModes } from '../lib/useApprovalModes'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Setting } from './settings/parts'
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '../ui/menu'

export const MODE_NAME = { bypass: 'modeBypass', auto: 'modeAuto', manual: 'modeManual' } as const
const ABOUT = { bypass: 'modeBypassAbout', auto: 'modeAutoAbout', manual: 'modeManualAbout' } as const
const ASK = { pay: 'askPay', password: 'askPassword', send: 'askSend', push: 'askPush', delete: 'askDelete' } as const satisfies Record<AskToggle, string>

/** 모드를 바꾼다. 권한 무시로 바꿀 때는 한 번 확인한다. chatId가 null이면 기본 모드 */
function useModeChange(chatId: string | null, now: ApprovalMode | undefined) {
  const [asking, setAsking] = useState(false)
  const set = (m: ApprovalMode) => window.api.permissions.setMode(m, chatId).catch((e) => void toast.error(tr('couldntChangeMode'), { description: tw(ipcMessage(e)) }))
  const pick = (m: ApprovalMode) => {
    setAsking(m === 'bypass' && m !== now)
    if (m !== now && m !== 'bypass') void set(m)
  }
  return { pick, asking, cancel: () => setAsking(false), accept: () => (setAsking(false), void set('bypass')) }
}
type ModeChange = ReturnType<typeof useModeChange>

const BypassFacts = ({ scope }: { scope: string }) => (
  <ul className="list-disc space-y-1 pl-4 text-base text-fg-muted">
    <li>{tr('bypassConfirmSkips')}</li>
    <li>{tr('bypassConfirmStill')}</li>
    <li>{scope}</li>
  </ul>
)
const BypassButtons = ({ change, focus }: { change: ModeChange; focus?: boolean }) => (
  <>
    <Button data-autofocus autoFocus={focus} onClick={change.cancel}>{tr('cancel')}</Button>
    <Button variant="danger" data-guard data-mode-confirm onClick={change.accept}>{tr('bypassTurnOn')}</Button>
  </>
)

/** 설정 › 승인: 기본 모드와, 에이전트에게 알리는 승인 규칙 한 줄에 넣을 일. 권한 무시 확인은 창 안에서 한다 */
export function ApprovalModeSection() {
  const st = useApprovalModes()
  const change = useModeChange(null, st?.default)
  if (!st) return null
  const ask = (w: AskToggle, on: boolean) => window.api.permissions.setAsk(w, on).catch((e) => void toast.error(tr('couldntChangeMode'), { description: ipcMessage(e) }))
  return (
    <>
      <Setting id="approvalMode" title={tr('approvalMode')}>
        <div role="radiogroup" aria-label={tr('approvalMode')} className="grid grid-cols-3 gap-1 rounded-lg bg-panel p-1">
          {APPROVAL_MODES.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={st.default === m}
              onClick={() => change.pick(m)}
              className={cn('h-8 rounded-md text-base text-fg-muted hover:bg-hover hover:text-fg', st.default === m && (m === 'bypass' ? 'bg-active font-medium text-danger hover:text-danger' : 'bg-active font-medium text-fg'))}
            >
              {tr(MODE_NAME[m])}
            </button>
          ))}
        </div>
        {change.asking && (
          <div role="group" aria-label={tr('bypassConfirmTitle')} className="space-y-3 rounded-lg border border-danger bg-elevated p-3">
            <p role="alert" className="flex items-center gap-2 text-base font-semibold">
              <ShieldAlert size={16} strokeWidth={1.5} className="text-danger" aria-hidden />
              {tr('bypassConfirmTitle')}
            </p>
            <BypassFacts scope={tr('bypassConfirmDefault')} />
            <div className="flex justify-end gap-2">
              <BypassButtons change={change} focus />
            </div>
          </div>
        )}
        <dl className="space-y-1 pt-1 text-sm">
          {APPROVAL_MODES.map((m) => (
            <div key={m} className="flex gap-2">
              <dt className="w-16 shrink-0 font-medium">{tr(MODE_NAME[m])}</dt>
              <dd className="text-fg-muted">{tr(ABOUT[m])}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-fg-faint">{tr('modeScopeNote')}</p>
        <p className="text-sm text-fg-faint">{tr('modeSandboxNote')}</p>
      </Setting>
      <Setting id="askRule" title={tr('askRule')}>
        <p className="text-sm text-fg-faint">{tr('askRuleAbout')}</p>
        {ASK_TOGGLES.map((w) => (
          <label key={w} data-ask={w} className="flex w-fit cursor-pointer items-center gap-2 text-base">
            <input type="checkbox" checked={st.asks[w]} onChange={(e) => void ask(w, e.target.checked)} />
            {tr(ASK[w])}
          </label>
        ))}
      </Setting>
    </>
  )
}

/** 입력창 곁: 이 대화의 모드. Claude는 바로, 나머지는 다음 메시지부터 적용된다. 작업자 창에서 바꾸면 지휘자와 함께 바뀐다 */
export function ApprovalModePicker({ info }: { info: ChatInfo }) {
  const st = useApprovalModes(info.id)
  const mode = st ? (st.chats[info.id] ?? st.default) : undefined
  const change = useModeChange(info.id, mode)
  if (!mode) return null
  return (
    <>
      <Menu>
        <MenuTrigger
          aria-label={tr('modeOfThisChat', { mode: tr(MODE_NAME[mode]) })}
          data-approval-mode={mode}
          className={cn(
            'inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs whitespace-nowrap outline-none hover:bg-hover data-[state=open]:bg-hover',
            mode === 'bypass' ? 'font-medium text-danger' : 'text-fg-muted hover:text-fg'
          )}
        >
          {mode === 'bypass' && <ShieldAlert size={12} strokeWidth={1.5} className="shrink-0" aria-hidden />}
          <span>{tr(MODE_NAME[mode])}</span>
          <ChevronDown size={12} strokeWidth={1.5} className="shrink-0" aria-hidden />
        </MenuTrigger>
        <MenuContent align="end">
          <MenuLabel>{info.parentId ? tr('modeMenuWorker') : tr('modeMenuChat')}</MenuLabel>
          {APPROVAL_MODES.map((m) => (
            <MenuItem key={m} data-guard icon={Check} iconClass={m === mode ? 'text-accent' : 'text-transparent'} onSelect={() => change.pick(m)}>
              {tr(MODE_NAME[m])}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
      {change.asking && (
        <Dialog open onOpenChange={(o) => !o && change.cancel()} title={tr('bypassConfirmTitle')} icon={ShieldAlert} footer={<BypassButtons change={change} />}>
          <BypassFacts scope={tr('bypassConfirmChat')} />
        </Dialog>
      )}
    </>
  )
}

/** 권한 무시가 켜진 동안 창 머리줄에 두는 표시 */
export function BypassBadge({ chatId, compact }: { chatId: string; compact?: boolean }) {
  const st = useApprovalModes(chatId)
  if (!st || (st.chats[chatId] ?? st.default) !== 'bypass') return null
  return (
    <span data-bypass-badge title={tr('modeBypassAbout')} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-danger px-1.5 text-xs leading-5 font-medium whitespace-nowrap text-danger">
      <ShieldAlert size={12} strokeWidth={1.5} aria-hidden />
      <span className={compact ? 'sr-only' : undefined}>{tr('modeBypass')}</span>
    </span>
  )
}
