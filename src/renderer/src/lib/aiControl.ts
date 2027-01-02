// AI가 computer_*로 마에로를 조작하는 동안 화면을 잠근다. 막는 일은 메인(main/self-guard.ts)이 하고, 여기는 화면을 거기에 맞춘다.
// - data-guard: 사용자만 눌러야 하는 부품. 그 안의 단추와 칸을 잠근다 (AI가 써 둔 글을 사용자가 모르고 저장하지 않게 하는 구실도 한다).
// - data-secret: 비밀값·연결 링크·짝 코드·QR. 접근성 트리와 스크린샷에서 빠지게 숨긴다 (styles.css).
import { useSyncExternalStore } from 'react'
import { toast } from './toast'

const CONTROLS = 'label, button, input, textarea, select, a[href], [role="menuitem"]'
/** 가려진 창은 그리기를 미루므로 이만큼만 기다린다 */
const DRAW_MS = 300

let locked = false
const held = new Set<HTMLElement>()
const subs = new Set<() => void>()
let watch: MutationObserver | undefined

/** 지금 AI가 마에로를 조작하는 중인가 */
export const aiHolding = (): boolean => locked
export const useAiHolding = (): boolean => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), aiHolding)

function sweep(): void {
  for (const box of document.querySelectorAll<HTMLElement>('[data-guard]'))
    for (const el of box.matches(CONTROLS) ? [box] : box.querySelectorAll<HTMLElement>(CONTROLS))
      if (!el.inert) {
        el.inert = true
        held.add(el)
      }
}

function set(on: boolean): void {
  if (locked === on) return
  locked = on
  document.documentElement.toggleAttribute('data-ai-holding', on)
  if (on) {
    sweep()
    watch = new MutationObserver(sweep)
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-guard'] })
  } else {
    watch?.disconnect()
    for (const el of held) el.inert = false
    held.clear()
  }
  subs.forEach((f) => f())
}

const drawn = (): Promise<boolean> =>
  new Promise((res) => {
    const t = setTimeout(() => res(false), DRAW_MS)
    requestAnimationFrame(() => requestAnimationFrame(() => (clearTimeout(t), res(true))))
  })

/** 앱이 뜰 때 한 번 부른다 */
export function startAiControl(): void {
  const { guard } = window.api
  guard.onLock((id) => {
    set(true)
    void drawn().then((ok) => guard.ack(id, ok))
  })
  guard.onSettle((id) => void setTimeout(() => guard.ack(id, true)))
  guard.onUnlock(() => set(false))
  guard.onRefused((_what, text) => {
    if (text) toast.warning(text, { id: 'ai-control' })
  })
}
