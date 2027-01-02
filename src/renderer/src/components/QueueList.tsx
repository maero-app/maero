import { useEffect, useState } from 'react'
import { Bot, ChevronDown, ChevronUp, CornerDownRight, Paperclip, SendHorizontal, Trash2 } from 'lucide-react'
import type { ChatAgent, QueueItem } from '@shared/types'
import { messageSource, userDisplayText } from '@shared/message-source'
import { IconButton } from '../ui/button'
import { useViewPrefs } from '../lib/viewPrefs'
import { tr } from '../lib/i18n'

/** 대화별 대기 큐 상태. 메인이 주인이고 렌더러는 목록만 받아 보여 준다 */
export function useQueue(chatId: string): QueueItem[] {
  const [items, setItems] = useState<QueueItem[]>([])
  useEffect(() => {
    let alive = true
    setItems([])
    void window.api.chat.queue(chatId).then((l) => alive && setItems(l))
    const off = window.api.chat.onQueue((id, l) => id === chatId && setItems(l))
    return () => {
      alive = false
      off()
    }
  }, [chatId])
  return items
}

/** 입력창 위의 대기 큐: 항목마다 미리보기·지금 보내기·순서 변경·삭제 */
export default function QueueList({ chatId, items, running, agent }: { chatId: string; items: QueueItem[]; running: boolean; agent: ChatAgent }) {
  const prefs = useViewPrefs()
  if (!items.length) return null
  return (
    <div className="border-b border-line-subtle px-3 pt-2 pb-1.5" aria-label={tr('queue')}>
      <div className="mb-1 flex items-center gap-2 text-xs text-fg-faint">
        <span>{tr('waiting2', { n: items.length })}</span>
        <span className="flex-1" />
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-fg-muted">
          <input
            type="checkbox"
            checked={prefs.autoSendQueue}
            onChange={(e) => prefs.update({ autoSendQueue: e.target.checked })}
          />
          <span title={tr('claudeGetsMessagesInThe')}>{tr('sendAutomatically')}</span>
        </label>
      </div>
      <ul className="space-y-1">
        {items.map((it, i) => (
          <li key={it.id} className="flex items-center gap-1 rounded-md bg-panel py-0.5 pr-1 pl-2">
            <span className="w-4 shrink-0 text-xs text-fg-faint">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate text-sm text-fg" title={userDisplayText(it) ?? it.text}>
              {userDisplayText(it) || tr('attachmentOnly')}
            </span>
            {messageSource(it) === 'ai-typed' && (
              <span data-from-ai role="img" aria-label={tr('sentByAiHere')} title={tr('sentByAiHere')} className="inline-flex shrink-0 text-fg-faint">
                <Bot size={12} strokeWidth={1.5} />
              </span>
            )}
            {it.state === 'sending' && (
              <span className="inline-flex shrink-0 items-center gap-1 text-xs text-fg-faint" title={tr('deliveredWithoutInterruptingTheWork')}>
                <CornerDownRight size={12} strokeWidth={1.5} />{tr('sending')}
              </span>
            )}
            {it.attachments.length > 0 && (
              <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-fg-faint">
                <Paperclip size={12} strokeWidth={1.5} />
                {it.attachments.length}
              </span>
            )}
            <IconButton size="sm" icon={ChevronUp} label={tr('moveUp')} disabled={i === 0 || it.state === 'sending' || items[i - 1].state === 'sending'} onClick={() => window.api.chat.queueMove(chatId, it.id, -1)} />
            <IconButton size="sm" icon={ChevronDown} label={tr('moveDown')} disabled={i === items.length - 1 || it.state === 'sending'} onClick={() => window.api.chat.queueMove(chatId, it.id, 1)} />
            <IconButton
              size="sm"
              icon={SendHorizontal}
              label={!running ? tr('sendNow') : agent === 'claude' ? tr('sendNowMovesTheWork') : tr('sendNowStopsTheCurrent')}
              onClick={() => void window.api.chat.queueSendNow(chatId, it.id)}
            />
            <IconButton size="sm" icon={Trash2} label={tr('deleteWord3')} onClick={() => window.api.chat.queueRemove(chatId, it.id)} />
          </li>
        ))}
      </ul>
    </div>
  )
}
