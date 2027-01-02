import type { AttachmentRef, ChatEvent, ChatMark } from '@shared/types'
import { messageSource, userDisplayText } from '@shared/message-source'
import { tr } from './lib/i18n'

export type Item =
  /** voice: 음성으로 전달한 메시지 (text는 사용자 원문 문장만). mac: 사용자가 아니라 다른 맥의 AI가 보낸 지시. steered: 작업 중인 턴에 끼워 넣어 전달됨 */
  | { kind: 'user'; text: string; prepended: boolean; attachments?: AttachmentRef[]; voice?: boolean; mac?: boolean; /** AI가 마에로를 조작해 보낸 글 */ ai?: boolean; steered?: boolean }
  /** 작업자 완료 자동 전달: 말풍선이 아니라 설정에 따라 숨기거나 작은 시스템 줄로 접는다. text는 전달 원문 */
  | { kind: 'delivery'; text: string; at?: number }
  | { kind: 'assistant'; key: string; msgId: string; text: string; streaming: boolean }
  | { kind: 'tool'; toolId: string; name: string; input: string; status: 'running' | 'done' | 'failed'; output?: string }
  | { kind: 'error'; text: string }
  /** mark: 새로 시작·요약한 자리 (얇은 선으로 그린다) */
  | { kind: 'notice'; text: string; mark?: ChatMark }
  | { kind: 'image'; id: string; name: string; path: string }

/** 채팅 이벤트를 화면 항목 목록으로 접는다 */
export function applyEvent(items: Item[], ev: ChatEvent): Item[] {
  switch (ev.type) {
    case 'user': {
      const src = messageSource(ev)
      if (src === 'auto-delivery') return [...items, { kind: 'delivery', text: ev.text, at: ev.at }]
      const text = userDisplayText(ev) ?? ev.text
      return [...items, { kind: 'user', text, prepended: ev.prepended, attachments: ev.attachments, ...(src === 'voice-handoff' ? { voice: true } : {}), ...(src === 'mac-work' ? { mac: true } : {}), ...(src === 'ai-typed' ? { ai: true } : {}), ...(ev.steered ? { steered: true } : {}) }]
    }
    case 'text-delta': {
      const i = items.findIndex((x) => x.kind === 'assistant' && x.key === ev.key)
      if (i >= 0) {
        const cur = items[i] as Extract<Item, { kind: 'assistant' }>
        const next = items.slice()
        next[i] = { ...cur, text: cur.text + ev.text }
        return next
      }
      return [...items, { kind: 'assistant', key: ev.key, msgId: ev.msgId, text: ev.text, streaming: true }]
    }
    case 'text': {
      const i = items.findIndex((x) => x.kind === 'assistant' && (x.key === ev.key || (x.msgId === ev.msgId && x.streaming)))
      const item: Item = { kind: 'assistant', key: ev.key, msgId: ev.msgId, text: ev.text, streaming: false }
      if (i >= 0) {
        const next = items.slice()
        next[i] = item
        return next
      }
      return [...items, item]
    }
    case 'tool': {
      const i = items.findIndex((x) => x.kind === 'tool' && x.toolId === ev.toolId)
      if (i >= 0) {
        const cur = items[i] as Extract<Item, { kind: 'tool' }>
        const next = items.slice()
        next[i] = { ...cur, status: ev.status, output: ev.output ?? cur.output, name: ev.name || cur.name, input: ev.input || cur.input }
        return next
      }
      return [...items, { kind: 'tool', toolId: ev.toolId, name: ev.name, input: ev.input, status: ev.status, output: ev.output }]
    }
    case 'image':
      return ev.path ? [...items, { kind: 'image', id: ev.id, name: ev.name, path: ev.path }] : [...items, { kind: 'notice', text: tr('createdAnImage', { name: ev.name }) }]
    case 'error':
      return [...items, { kind: 'error', text: ev.message }]
    case 'notice':
      return [...items, { kind: 'notice', text: ev.text, ...(ev.mark ? { mark: ev.mark } : {}) }]
    case 'turn-done':
      return items.map((x) => (x.kind === 'assistant' && x.streaming ? { ...x, streaming: false } : x))
  }
}

/** 이벤트 한 쪽을 화면 항목으로 */
export const foldEvents = (events: ChatEvent[]): Item[] => events.reduce<Item[]>(applyEvent, [])
