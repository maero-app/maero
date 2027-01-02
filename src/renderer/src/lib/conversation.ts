/**
 * 음성 대화 모드 상태 (렌더러 전용). main이 보내는 ConvEvent를 받아 단계와 최근 주고받은 말을 모아 둔다.
 * 오디오·모델은 모두 main이 하고, 여기서는 보여 주기만 한다.
 */
import { useSyncExternalStore } from 'react'
import type { ConvEndReason, ConvEvent, ConvState } from '@shared/types'
import { tr, tw } from './i18n'

export type ConvEntry =
  | { kind: 'user'; id: number; text: string; at: number }
  | { kind: 'reply'; id: number; text: string; route: string; at: number }
  | { kind: 'result'; id: number; source: string; ok: boolean; full: string; summary: string; at: number }
  | { kind: 'notice'; text: string; at: number }
  | { kind: 'error'; text: string; at: number }

export interface ConvView {
  state: ConvState
  entries: ConvEntry[]
}

const MAX = 40
let view: ConvView = { state: { phase: 'off', handsFree: false, targetChatId: null, running: 0 }, entries: [] }
const listeners = new Set<() => void>()

function set(next: ConvView) {
  view = next
  listeners.forEach((l) => l())
}

function push(e: ConvEntry) {
  set({ ...view, entries: [...view.entries, e].slice(-MAX) })
}

export function handleConvEvent(ev: ConvEvent) {
  const at = Date.now()
  switch (ev.type) {
    case 'state':
      set({ ...view, state: ev.state })
      break
    case 'user':
      push({ kind: 'user', id: ev.id, text: ev.text, at })
      break
    case 'reply':
      if (ev.text) push({ kind: 'reply', id: ev.id, text: ev.text, route: ev.route, at })
      break
    case 'result':
      push({ kind: 'result', id: ev.id, source: ev.source, ok: ev.ok, full: ev.full, summary: ev.summary, at })
      break
    case 'notice':
      push({ kind: 'notice', text: ev.message, at })
      break
    case 'error':
      push({ kind: 'error', text: ev.message, at })
      break
  }
}

export function setConvState(state: ConvState) {
  set({ ...view, state })
}

export function clearConvEntries() {
  set({ ...view, entries: [] })
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const getConv = () => view

export function useConversation(): ConvView {
  return useSyncExternalStore(subscribe, getConv)
}

/** 꺼진 뒤 띠에 보일 내용. 사용자가 끈 정상 종료는 중립, 오류·마이크 끊김·시간 초과는 이유와 다시 켜기 */
export interface ConvEndedView {
  tone: 'neutral' | 'danger'
  title: string
  detail?: string
  /** 지금도 계속 도는 세션 작업 수 */
  continuing: number
  canRestart: boolean
  /** 진행 중인 작업이 없고 정상 종료면 잠시 뒤 저절로 닫는다 */
  autoHideMs?: number
}

const END_TITLE: Record<ConvEndReason, string> = {
  get user() { return tr('voiceChatEnded') },
  get audio() { return tr('voiceChatOffMicrophoneDisconnected') },
  get timeout() { return tr('voiceChatOffTookToo') },
  get error() { return tr('voiceChatOffError') }
}

function hhmm(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function endedView(state: ConvState): ConvEndedView | null {
  if (state.phase !== 'off' || !state.ended) return null
  const e = state.ended
  const user = e.reason === 'user'
  return {
    tone: user ? 'neutral' : 'danger',
    title: `${END_TITLE[e.reason]} · ${hhmm(e.at)}`,
    detail: user ? undefined : tw(e.message),
    continuing: state.running,
    canRestart: !user,
    autoHideMs: user && state.running === 0 ? 6000 : undefined
  }
}
