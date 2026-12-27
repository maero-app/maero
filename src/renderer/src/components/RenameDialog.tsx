import { useState } from 'react'
import { CHAT_TITLE_MAX, parseChatTitle, type ChatRenameResult } from '@shared/chat-title'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Input } from '../ui/form'
import { tr, tw } from '../lib/i18n'

interface Props {
  name: string
  onSave(title: string): Promise<ChatRenameResult>
  onClose(): void
}

/** 채팅·지휘자·작업자 이름 바꾸기 (열 때 마운트한다). 결과는 main이 chat:info로 모든 화면에 알린다 */
export function RenameDialog({ name, onSave, onClose }: Props) {
  const [text, setText] = useState(name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const p = parseChatTitle(text)

  async function save() {
    if (busy || !p.ok) return
    setBusy(true)
    try {
      const r = await onSave(p.title)
      if (r.ok) return onClose()
      setError(r.reason)
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={tr('rename')}
      footer={
        <>
          <Button onClick={onClose}>{tr('cancel')}</Button>
          <Button variant="primary" disabled={busy || !p.ok} onClick={() => void save()}>
            {tr('save')}
          </Button>
        </>
      }
    >
      <Input
        value={text}
        maxLength={CHAT_TITLE_MAX}
        aria-label={tr('name')}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          setText(e.target.value)
          setError('')
        }}
        onKeyDown={(e) => {
          // 한글 조합 중의 Enter는 글자를 끝내는 키다
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            void save()
          }
        }}
      />
      <p role="status" className="mt-1.5 min-h-5 text-sm text-danger">
        {tw(error || (p.ok ? '' : p.reason))}
      </p>
    </Dialog>
  )
}
