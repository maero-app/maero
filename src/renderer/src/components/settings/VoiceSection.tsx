import { FileText } from 'lucide-react'
import { hotkeyLabel, isHotkeyAccelerator, isVoiceModelName, parseHotkey } from '@shared/voice'
import { tr } from '../../lib/i18n'
import { useVoiceChat, voiceBlocked } from '../../lib/voiceChat'
import { Button } from '../../ui/button'
import { Select, Switch } from '../../ui/form'
import { VoiceModelAction, VoiceModelBody } from '../VoiceModel'
import { Hint, Setting, TextField, type SectionProps } from './parts'

/** Cmd+,는 설정 화면이 쓴다 */
function hotkeyProblem(v: string): string | null {
  if (!isHotkeyAccelerator(v)) return tr('setHotkeyBad')
  const h = parseHotkey(v)!
  return h.cmd && !h.alt && !h.shift && !h.ctrl && h.code === 'Comma' ? tr('setHotkeyTaken') : null
}
const modelProblem = (v: string) => (isVoiceModelName(v) ? null : tr('setModelBad'))

/** 설정 › 음성: 받아쓰기와 음성 대화. 항목을 더하면 shared/settings-map.ts에 등록한다 */
export default function VoiceSection({ settings, update }: SectionProps) {
  const voice = useVoiceChat()
  const blocked = voiceBlocked(voice?.support)
  return (
    <>
      <Setting id="dictationEngine" title={tr('setDictationEngine')}>
        <div className="max-w-60">
          <Select
            ariaLabel={tr('setDictationEngine')}
            value={settings.dictationEngine}
            onValueChange={(dictationEngine) => void update({ dictationEngine })}
            options={[
              { value: 'whisper', label: tr('localWhisper'), hint: tr('defaultWord') },
              { value: 'apple', label: tr('appleOnDevice') }
            ]}
          />
        </div>
      </Setting>
      <Setting id="dictationWords" title={tr('setDictationWords')}>
        <Hint>{tr('setDictationWordsHint')}</Hint>
        <Button icon={FileText} onClick={() => window.api.voice.openWords()}>
          {tr('setOpenWords')}
        </Button>
      </Setting>
      <Setting id="voiceChat" title={tr('voiceChat')}>
        {blocked && !settings.voiceChat ? (
          <Hint>{blocked}</Hint>
        ) : (
          <>
            <Switch checked={settings.voiceChat} onCheckedChange={(v) => void update({ voiceChat: v })} label={tr('setVoiceChatLabel')} />
            {blocked && <Hint>{blocked}</Hint>}
            <Hint>{tr('voiceKoreanOnly')}</Hint>
            <Hint>{tr('voiceWhereItGoes')}</Hint>
            {voice && !blocked && (
              <div className="space-y-3 pt-2">
                <VoiceModelBody model={voice.model} />
                <VoiceModelAction model={voice.model} />
                {voice.model.state === 'ready' && <Button onClick={() => void window.api.voiceChat.remove()}>{tr('voiceModelRemove')}</Button>}
              </div>
            )}
          </>
        )}
      </Setting>
      <Setting id="voiceProgress" title={tr('setProgress')}>
        <Switch checked={settings.voiceProgress} onCheckedChange={(v) => void update({ voiceProgress: v })} label={tr('setProgressLabel')} />
      </Setting>
      <Setting id="voicePhoneBarge" title={tr('setBarge')}>
        <Switch checked={settings.voicePhoneBarge} onCheckedChange={(v) => void update({ voicePhoneBarge: v })} label={tr('setBargeLabel')} />
      </Setting>
      <Setting id="voiceHotkey" title={tr('setHotkey')}>
        <TextField id="set-hotkey" draftKey="voiceHotkey/key" label={tr('setHotkeyNow', { key: hotkeyLabel(settings.voiceHotkey) })} hint={tr('setHotkeyHint')} value={settings.voiceHotkey} problem={hotkeyProblem} onSave={(v) => update({ voiceHotkey: v })} />
      </Setting>
      <Setting id="voiceModels" title={tr('setVoiceModels')}>
        <TextField id="set-front" draftKey="voiceModels/front" label={tr('setFrontModel')} hint={tr('setFrontModelHint')} value={settings.voiceFrontModel} problem={modelProblem} onSave={(v) => update({ voiceFrontModel: v })} />
      </Setting>
    </>
  )
}
