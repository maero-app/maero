/**
 * 받아쓰기 상태와 입력창 연결 (렌더러 전용).
 *
 * - 채팅 입력창(ChatPane)은 useComposer로 자신을 등록한다. 마지막으로 포커스된 입력창이 받아쓰기 대상이다.
 * - main이 보내는 VoiceEvent를 handleVoiceEvent로 넘기면, 시작 시점의 입력 내용(base) 뒤에
 *   확정 구간(finals)과 진행 중 구간(partial)을 이어 붙여 대상 입력창 값을 바꾼다. 전송은 하지 않는다.
 */
import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react'
import type { DictationEngine, VoiceEvent } from '@shared/types'
import { setDraft } from './drafts'
import { tw } from './i18n'

interface Composer {
  get(): string
  set(v: string): void
  focus(): void
  /** 접어 둔 창 안에 있어 쓸 수 없는가 */
  folded(): boolean
}

export interface DictationState {
  /** idle: 꺼짐, starting: 헬퍼 준비 중(권한 팝업·모델 내려받기 포함), listening: 받아쓰는 중, stopping: 남은 음성 확정 중 */
  phase: 'idle' | 'starting' | 'listening' | 'stopping'
  target: string | null
  engine: Exclude<DictationEngine, 'apple'> | 'analyzer' | 'sfspeech' | null
  status: string | null
  /** 조각으로 인식하는 엔진: 말하는 중인지, 인식을 기다리는 조각 수 */
  speaking: boolean
  pending: number
}

const composers = new Map<string, Composer>()
let lastFocused: string | null = null
let state: DictationState = { phase: 'idle', target: null, engine: null, status: null, speaking: false, pending: 0 }
let session: { base: string; finals: string; partial: string } | null = null
const listeners = new Set<() => void>()

function setState(patch: Partial<DictationState>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

export function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const getState = (): DictationState => state

export function useDictation(): DictationState {
  return useSyncExternalStore(subscribe, getState)
}

/** 두 조각을 이을 때 사이에 공백 하나 (한쪽이 비었거나 이미 공백이면 생략) */
export function joinText(a: string, b: string): string {
  if (!a || !b) return a + b
  return /\s$/.test(a) || /^\s/.test(b) ? a + b : `${a} ${b}`
}

function compose(): string {
  if (!session) return ''
  return joinText(joinText(session.base, session.finals), session.partial)
}

function write() {
  const c = state.target ? composers.get(state.target) : undefined
  if (c && session) c.set(compose())
  // 칸이 다른 대화로 바뀌었다: 늦게 확정된 말도 쓰던 글에 남긴다
  else if (session && state.target) setDraft(state.target, { text: compose() })
}

/** 받아쓰기 대상: 마지막으로 포커스된 입력창, 없으면 가장 나중에 열린 입력창. 접어 둔 창은 뺀다 */
function pickTarget(): string | null {
  const ids = [...composers].filter(([, c]) => !c.folded()).map(([id]) => id)
  if (lastFocused && ids.includes(lastFocused)) return lastFocused
  return ids.length ? ids[ids.length - 1] : null
}

/** 받아쓰기 시작 준비. 대상 입력창 id를 돌려준다 (없으면 null) */
export function beginSession(): string | null {
  const target = pickTarget()
  if (!target) return null
  session = { base: composers.get(target)!.get(), finals: '', partial: '' }
  setState({ phase: 'starting', target, engine: null, status: null, speaking: false, pending: 0 })
  composers.get(target)?.focus()
  return target
}

export function markStopping() {
  if (state.phase !== 'idle') setState({ phase: 'stopping' })
}

export function endSession() {
  if (session && session.partial) {
    // 확정 못 받은 진행 중 구간은 그대로 남긴다
    session.finals = joinText(session.finals, session.partial)
    session.partial = ''
    write()
  }
  session = null
  setState({ phase: 'idle', target: null, engine: null, status: null, speaking: false, pending: 0 })
}

export function handleVoiceEvent(ev: VoiceEvent) {
  switch (ev.type) {
    case 'ready':
      setState({ phase: state.phase === 'stopping' ? 'stopping' : 'listening', engine: ev.engine, status: null })
      break
    case 'status':
      setState({ status: tw(ev.message) })
      break
    case 'activity':
      setState({ speaking: ev.speaking, pending: ev.pending })
      break
    case 'partial':
      if (!session) return
      session.partial = ev.text.trim()
      write()
      break
    case 'final':
      if (!session) return
      session.finals = joinText(session.finals, ev.text.trim())
      session.partial = ''
      write()
      break
    case 'stopped':
      endSession()
      break
    case 'error':
      // 오류 뒤에는 헬퍼가 stopped를 보낸다
      break
  }
}

/**
 * 채팅을 보낼 때: 이 입력창에 받아쓰는 중이면 멈추고, 아직 인식 중인 조각은 버린다.
 * 세션을 먼저 떼어 내서, 뒤늦게 오는 partial/final이 비운 입력창에 다시 들어가지 않는다.
 */
function stopForSend(id: string) {
  if (state.phase === 'idle' || state.target !== id) return
  session = null
  setState({ phase: 'stopping', speaking: false, pending: 0 })
  window.api.voice.stop({ discard: true })
}

/** 받아쓰는 중 사용자가 직접 고치면, 그 내용을 새 base로 삼는다 (진행 중 구간은 떼어 둔다) */
function userEdited(id: string, value: string) {
  if (!session || state.target !== id) return
  const tail = joinText(session.finals, session.partial)
  let base = value
  if (session.partial && value.endsWith(session.partial)) base = value.slice(0, -session.partial.length)
  else if (tail && value.endsWith(tail)) base = value.slice(0, -tail.length)
  session.base = base.replace(/\s+$/, base.trim() ? ' ' : '')
  session.finals = ''
  if (!value.endsWith(session.partial)) session.partial = ''
}

/**
 * 채팅 입력창을 받아쓰기 대상으로 등록한다.
 * 반환값: textarea에 붙일 onFocus, 사용자 입력을 알리는 onUserChange, 이 입력창이 지금 대상인지
 */
export function useComposer(id: string, value: string, setValue: (v: string) => void, ref: RefObject<HTMLTextAreaElement | null>) {
  const valueRef = useRef(value)
  valueRef.current = value
  const setRef = useRef(setValue)
  setRef.current = setValue
  useEffect(() => {
    composers.set(id, {
      get: () => valueRef.current,
      set: (v) => {
        valueRef.current = v
        setRef.current(v)
        // 글자가 늘면 커서와 스크롤을 끝으로
        requestAnimationFrame(() => {
          const el = ref.current
          if (el) {
            el.selectionStart = el.selectionEnd = el.value.length
            el.scrollTop = el.scrollHeight
          }
        })
      },
      focus: () => ref.current?.focus(),
      folded: () => !!ref.current?.closest('[inert]')
    })
    return () => {
      composers.delete(id)
      if (lastFocused === id) lastFocused = null
      // 보이지 않는 입력창에 계속 받아쓰지 않는다. 이미 말한 것은 끝까지 받아 초안에 둔다
      if (state.target === id && (state.phase === 'starting' || state.phase === 'listening')) {
        markStopping()
        window.api.voice.stop()
      }
    }
  }, [id])
  const st = useDictation()
  return {
    onFocus: () => {
      lastFocused = id
    },
    onUserChange: (v: string) => userEdited(id, v),
    /** 채팅을 보냈다: 받아쓰기를 멈추고 남은 조각을 버린다 */
    onSend: () => stopForSend(id),
    /** 받아쓰기가 이 입력창에 들어가는 중 */
    active: st.phase !== 'idle' && st.target === id
  }
}
