import { BookOpen, FolderOpen, Minus, Plus } from 'lucide-react'
import { LANGUAGE_SETTINGS } from '@shared/i18n/core'
import type { LanguageSetting } from '@shared/i18n/core'
import type { RestoreSettings } from '@shared/types'
import { CHAT_SCALE_STEPS, formatScale, snapScale } from '../../lib/chatScale'
import { tildify } from '../../lib/cn'
import { tr } from '../../lib/i18n'
import { TOOL_DISPLAY_LABEL, type ToolDisplay } from '../../lib/toolGroups'
import { ShortcutKeys } from '../../ui/kbd'
import { Button, IconButton } from '../../ui/button'
import { Select, Switch } from '../../ui/form'
import { Hint, Setting, type SectionProps } from './parts'
import UpdateStatus from './UpdateStatus'

/** 언어 이름은 어느 화면에서든 그 언어로 적는다 (모르는 언어 화면에서도 찾을 수 있게) */
const LANGUAGE_NAME: Record<LanguageSetting, string> = {
  get system() {
    return tr('matchSystem')
  },
  ko: '한국어',
  en: 'English'
}

/** 설정 › 일반 */
export default function GeneralSection({ settings, update, onPickDir, onGuide }: SectionProps & { onPickDir(): void; onGuide(): void }) {
  const rs = settings.restore
  const setR = (p: Partial<RestoreSettings>) => void update({ restore: { ...rs, ...p } })
  return (
    <>
      <Setting id="language" title={tr('language')}>
        <div className="max-w-60">
          <Select ariaLabel={tr('language')} value={settings.language} onValueChange={(language) => void update({ language })} options={LANGUAGE_SETTINGS.map((v) => ({ value: v, label: LANGUAGE_NAME[v] }))} />
        </div>
        <Hint>{tr('changesRightAwayChooseThe')}</Hint>
      </Setting>
      <Setting id="update" title={tr('update')}>
        <UpdateStatus />
        <Switch checked={settings.autoUpdateCheck} onCheckedChange={(v) => void update({ autoUpdateCheck: v })} label={tr('updateAuto')} />
        <Hint>{tr('updateAutoHint')}</Hint>
      </Setting>
      <Setting id="zoom" title={tr('setZoom')}>
        <div className="flex items-center gap-1">
          <IconButton icon={Minus} label={tr('zoomOutCmd')} shortcut={<ShortcutKeys id="zoomOut" />} onClick={() => void update({ zoomFactor: settings.zoomFactor - 0.1 })} />
          <span className="w-12 text-center text-base">{Math.round(settings.zoomFactor * 100)}%</span>
          <IconButton icon={Plus} label={tr('zoomInCmd')} shortcut={<ShortcutKeys id="zoomIn" />} onClick={() => void update({ zoomFactor: settings.zoomFactor + 0.1 })} />
          <Button variant="ghost" onClick={() => void update({ zoomFactor: 1 })}>
            {tr('resetZoomTo100Cmd')}
          </Button>
        </div>
      </Setting>
      <Setting id="chatText" title={tr('setChatText')}>
        <div className="max-w-60">
          <Select ariaLabel={tr('setChatText')} value={String(snapScale(settings.chatScale))} onValueChange={(v) => void update({ chatScale: Number(v) })} options={CHAT_SCALE_STEPS.map((v) => ({ value: String(v), label: formatScale(v), hint: v === 1 ? tr('defaultWord') : undefined }))} />
        </div>
      </Setting>
      <Setting id="toolDisplay" title={tr('setToolDisplay')}>
        <div className="max-w-60">
          <Select ariaLabel={tr('setToolDisplay')} value={settings.toolDisplay} onValueChange={(toolDisplay) => void update({ toolDisplay })} options={(['group', 'lines', 'open'] as ToolDisplay[]).map((v) => ({ value: v, label: TOOL_DISPLAY_LABEL[v] }))} />
        </div>
      </Setting>
      <Setting id="defaultFolder" title={tr('setDefaultFolder')}>
        <div className="flex items-center gap-2">
          <span className="min-w-0 truncate font-mono text-sm text-fg-muted" title={settings.defaultCwd}>
            {tildify(settings.defaultCwd)}
          </span>
          <Button icon={FolderOpen} onClick={onPickDir}>
            {tr('changeFolder')}
          </Button>
        </div>
        <Hint>{tr('setDefaultFolderHint')}</Hint>
      </Setting>
      <Setting id="restore" title={tr('restoreAtStartup')}>
        <Switch checked={rs.restoreLastOrchestration} onCheckedChange={(v) => setR({ restoreLastOrchestration: v })} label={tr('restoreTheMostRecentOrchestration')} />
        <Hint>{tr('theMainSessionAppearsIdle')}</Hint>
        <Switch checked={rs.restoreWorkers} onCheckedChange={(v) => setR({ restoreWorkers: v })} label={tr('alsoRestoreWorkerTabsAnd')} />
        <Hint>{tr('whenOffWorkersStayAs')}</Hint>
      </Setting>
      <Setting id="guide" title={tr('frGuide')}>
        <Button icon={BookOpen} onClick={onGuide}>
          {tr('frGuideShow')}
        </Button>
      </Setting>
    </>
  )
}
