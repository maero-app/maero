import { randomUUID } from 'node:crypto'
import type { AttachmentRef, MessageSource, QueueItem } from '@shared/types'
import type { ChatMode } from '@shared/chat-mode'

/** 대화별 대기 큐 (순수 자료구조). 첨부는 이미 저장된 경로로 들고 있다 */
export class MessageQueue {
  private q = new Map<string, QueueItem[]>()

  list(chatId: string): QueueItem[] {
    return (this.q.get(chatId) ?? []).map((i) => ({ ...i }))
  }

  add(chatId: string, text: string, attachments: AttachmentRef[], mode?: ChatMode, source?: MessageSource, id: string = randomUUID(), by?: string[]): QueueItem {
    const item: QueueItem = { id, text, attachments, ...(mode ? { mode } : {}), ...(source ? { source } : {}), ...(by?.length ? { by } : {}) }
    this.q.set(chatId, [...(this.q.get(chatId) ?? []), item])
    return item
  }

  take(chatId: string, itemId: string): QueueItem | undefined {
    const cur = this.q.get(chatId) ?? []
    const i = cur.findIndex((x) => x.id === itemId)
    if (i < 0) return undefined
    const [it] = cur.splice(i, 1)
    return it
  }

  remove(chatId: string, itemId: string): void {
    this.take(chatId, itemId)
  }

  /** 맨 앞 항목을 꺼낸다. 끼워 넣는 중(sending)이면 꺼내지 않는다 (두 번 보내지 않게) */
  shift(chatId: string): QueueItem | undefined {
    const cur = this.q.get(chatId)
    return cur?.[0]?.state === 'sending' ? undefined : cur?.shift()
  }

  /** 맨 앞에 되돌려 넣는다 ("지금 보내기") */
  unshift(chatId: string, item: QueueItem): void {
    const { state: _s, ...rest } = item
    this.q.set(chatId, [rest, ...(this.q.get(chatId) ?? [])])
  }

  /** 맨 앞으로 옮긴다. 끼워 넣는 중 표시는 그대로 둔다 */
  front(chatId: string, itemId: string): void {
    const it = this.take(chatId, itemId)
    if (it) this.q.get(chatId)!.unshift(it)
  }

  /** 끼워 넣는 중 표시를 켜고 끈다. 항목이 없으면 false */
  setSending(chatId: string, itemId: string, on: boolean): boolean {
    const it = this.q.get(chatId)?.find((x) => x.id === itemId)
    if (!it) return false
    if (on) it.state = 'sending'
    else delete it.state
    return true
  }

  isSending(chatId: string, itemId?: string): boolean {
    return !!this.q.get(chatId)?.some((x) => x.state === 'sending' && (itemId === undefined || x.id === itemId))
  }

  move(chatId: string, itemId: string, delta: -1 | 1): void {
    const cur = this.q.get(chatId) ?? []
    const i = cur.findIndex((x) => x.id === itemId)
    const j = i + delta
    if (i < 0 || j < 0 || j >= cur.length) return
    // 이미 CLI에 쓴 항목은 순서를 바꿀 수 없다
    if (cur[i].state === 'sending' || cur[j].state === 'sending') return
    ;[cur[i], cur[j]] = [cur[j], cur[i]]
  }

  clear(chatId: string): void {
    this.q.delete(chatId)
  }
}
