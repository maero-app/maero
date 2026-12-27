import { AudioLines } from 'lucide-react'
import type { VoiceModelView } from '@shared/types'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { tr } from '../lib/i18n'
import { VoiceModelAction, VoiceModelBody } from './VoiceModel'

/** 음성 대화를 처음 켤 때: 조건에 동의하고 모델을 내려받은 뒤 시작한다. "나중에"는 아무것도 바꾸지 않는다 */
export default function VoiceSetupDialog({ open, model, onClose, onAgree, onStart }: { open: boolean; model: VoiceModelView; onClose(): void; onAgree(): void; onStart(): void }) {
  const asking = model.state === 'absent' || model.state === 'partial'
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && onClose()}
      icon={AudioLines}
      title={asking ? tr('voiceModelAsk') : tr('voiceChat')}
      footer={
        <>
          <Button onClick={onClose}>{asking ? tr('voiceLater') : tr('close')}</Button>
          <VoiceModelAction model={model} onAgree={onAgree} />
          {model.state === 'ready' && (
            <Button variant="primary" data-autofocus onClick={onStart}>
              {tr('voiceStartNow')}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3">
        <VoiceModelBody model={model} />
        <p className="text-sm text-fg-muted">{tr('voiceKoreanOnly')}</p>
        <p className="text-sm text-fg-faint">{tr('voiceWhereItGoes')}</p>
      </div>
    </Dialog>
  )
}
