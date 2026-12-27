import { useEffect, useRef } from 'react'
import { toast } from './toast'
import { formatScale, scaleActionFor, snapScale, stepScale } from './chatScale'
import { tr } from './i18n'

/**
 * 채팅 글씨 배율 단축키: Cmd+Option+= 키우기, Cmd+Option+- 줄이기, Cmd+Option+0 기본.
 * 앱 전체 확대(Cmd +/-/0, main의 zoomFactor)와 겹치지 않는다 — main은 Option이 눌리면 그 처리를 건너뛴다.
 */
export function useChatScaleKeys(scale: number, set: (v: number) => void) {
  const cur = useRef(scale)
  cur.current = scale
  const setRef = useRef(set)
  setRef.current = set
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = scaleActionFor(e)
      if (!a) return
      // Option 조합이 입력창에 '≠' 같은 글자를 넣지 않게 막는다
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat && a === 'reset') return
      const next = a === 'reset' ? 1 : stepScale(cur.current, a === 'up' ? 1 : -1)
      applyChatScale(next, setRef.current, cur.current)
      cur.current = next
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}

/** 배율을 저장하고 짧게 알린다 (명령 팔레트에서도 같은 경로를 쓴다) */
export function applyChatScale(next: number, set: (v: number) => void, prev?: number) {
  const v = snapScale(next)
  set(v)
  const edge = prev !== undefined && v === snapScale(prev) && v !== 1
  toast(tr('chatText', { formatScale: formatScale(v), v: edge ? tr('limit') : '' }), { id: 'chat-scale', duration: 1200 })
}
