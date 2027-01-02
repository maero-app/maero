import { FileText } from 'lucide-react'
import { isVoiceModelName } from '@shared/voice'
import { useConversation } from '../../lib/conversation'
import { tr, tw } from '../../lib/i18n'
import { useVoiceChat, voiceBlocked } from '../../lib/voiceChat'
import { Button } from '../../ui/button'
import { Switch } from '../../ui/form'
import DictationEngines from './DictationEngines'
import { ShortcutRow, useGlobalTrouble } from './ShortcutsSection'
import { VoiceModelAction, VoiceModelBody } from '../VoiceModel'
import { Hint, Setting, TextField, type SectionProps } from './parts'

const modelProblem = (v: string) => (isVoiceModelName(v) ? null : tr('setModelBad'))

/** 설정 › 음성: 받아쓰기와 음성 대화. 항목을 더하면 shared/settings-map.ts에 등록한다 */
export default function VoiceSection({ settings, update }: SectionProps) {
  const trouble = useGlobalTrouble()
  const voice = useVoiceChat()
  const conv = useConversation().state
  const blocked = voiceBlocked(voice?.support)
  return (
    <>
      <Setting id="dictationEngine" title={tr('setDictationEngine')}>
        <DictationEngines value={settings.dictationEngine} onChange={(dictationEngine) => void update({ dictationEngine })} />
        <Hint>{tr('setDictationEngineHint')}</Hint>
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
      <Setting id="handsFree" title={tr('handsFree')}>
        <Switch checked={conv.handsFree} onCheckedChange={(v) => void window.api.conversation.setHandsFree(v)} label={tr('setHandsFreeLabel')} />
        <Hint>{tr('handsFreeHint')}</Hint>
        {conv.handsFreeNeed && (
          <p className="text-xs text-warning" role="status">
            {tw(conv.handsFreeNeed)}
          </p>
        )}
      </Setting>
      <Setting id="voiceHotkey" title={tr('setHotkey')}>
        <Hint>{tr('setHotkeyHint')}</Hint>
        <ShortcutRow id="voice" settings={settings} update={update} trouble={trouble('voice')} />
      </Setting>
      <Setting id="voiceModels" title={tr('setVoiceModels')}>
        <TextField id="set-front" draftKey="voiceModels/front" label={tr('setFrontModel')} hint={tr('setFrontModelHint')} value={settings.voiceFrontModel} problem={modelProblem} onSave={(v) => update({ voiceFrontModel: v })} />
        <TextField id="set-exec" draftKey="voiceModels/exec" label={tr('setExecModel')} value={settings.voiceExecModel} problem={modelProblem} onSave={(v) => update({ voiceExecModel: v })} />
      </Setting>
    </>
  )
}
