// AI가 computer_*로 마에로를 조작하는 동안 화면을 잠근다. 막는 일은 메인(main/self-guard.ts)이 하고, 여기는 화면을 거기에 맞춘다.
// - data-guard: 사용자만 눌러야 하는 부품. 그 안의 단추와 칸을 잠근다 (AI가 써 둔 글을 사용자가 모르고 저장하지 않게 하는 구실도 한다).
// - data-secret: 비밀값·연결 링크·짝 코드·QR. 접근성 트리와 스크린샷에서 빠지게 숨긴다 (styles.css).
import { useSyncExternalStore } from 'react'
import { toast } from './toast'

const CONTROLS = 'label, button, input, textarea, select, a[href], [role="menuitem"]'
/** 가려진 창은 그리기를 미루므로 이만큼만 기다린다 */
const DRAW_MS = 300
/** 비밀값이 숨기를 이만큼 기다린다. 그래도 안 되면 답하지 않는다 (메인은 1.5초 뒤 조작을 거부한다) */
const HIDE_MS = 1200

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
        // inert는 이미 있던 포커스를 다음 그리기 때에야 뺀다. 그사이(가려진 창이면 계속) Enter가 그 부품을 누르므로 여기서 바로 뺀다.
        // 메뉴는 열리면서 첫 항목에 포커스를 주므로, 여는 키와 고르는 키가 이어 오면 이 틈에 들어간다
        if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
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

/** 화면에 있는 비밀값 부품 가운데 아직 보이는 것이 있는가. 없으면 null */
function secrets(): 'hidden' | 'visible' | null {
  const all = [...document.querySelectorAll('[data-secret], [data-secret] *')]
  if (!all.length) return null
  return all.every((el) => getComputedStyle(el).visibility === 'hidden') ? 'hidden' : 'visible'
}

/**
 * 잠갔다고 답해도 되는가. 비밀값이 있으면 모두 숨은 것을 확인하고 그 화면을 실제로 그린 뒤에만 답한다.
 * 끝내 그러지 못하면 null: 답하지 않아 메인이 조작을 거부한다. 비밀값이 없으면 그리지 못했다는 것만 알린다 (스크린샷을 뺀다)
 */
async function ready(): Promise<boolean | null> {
  for (const end = performance.now() + HIDE_MS; locked; ) {
    const before = secrets()
    const ok = await drawn()
    const now = secrets()
    if (now === null && (before === null || ok)) return ok
    if (ok && before === 'hidden' && now === 'hidden') return true
    if (performance.now() > end) return null
  }
  return null
}

/** 앱이 뜰 때 한 번 부른다 */
export function startAiControl(): void {
  const { guard } = window.api
  guard.onLock((id) => {
    set(true)
    void ready().then((ok) => ok !== null && guard.ack(id, ok))
  })
  guard.onSettle((id) => void setTimeout(() => guard.ack(id, true)))
  guard.onUnlock(() => set(false))
  guard.onRefused((_what, text) => {
    if (text) toast.warning(text, { id: 'ai-control' })
  })
}
