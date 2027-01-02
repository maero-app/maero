import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { isExact, slashItems, slashQuery, type SlashItem, type SlashList, type SlashScreen } from '@shared/slash-commands'
import type { ChatInfo } from '@shared/types'
import { cn } from '../lib/cn'
import { tr } from '../lib/i18n'

interface Act {
  /** 마에로에 있는 화면을 연다 */
  screen(s: SlashScreen): void
  /** 바로 보낸다 */
  run(text: string): void
  /** 입력창에 적어 두고 덧붙일 말을 기다린다 */
  fill(text: string): void
}

/** 목록의 높이 (px): 보통은 여덟 줄 남짓, 칸이 낮아도 두 줄은 보인다 */
const MAX_H = 300
const MIN_H = 80
const SCREENS: readonly string[] = ['model', 'usage', 'status'] satisfies SlashScreen[]

/**
 * 입력창 맨 앞이 "/"일 때 뜨는 명령 목록. 무엇이 보이고 어떤 차례인지는 shared/slash-commands.ts가 정한다.
 * 초점은 입력창에 남는다: 방향키로 고르고 Enter로 실행, Tab으로 입력창에 넣기, Esc로 닫기.
 * far: 상대 맥의 대화면 그 맥에서 목록을 받는 함수. 이 맥의 화면을 여는 명령은 뺀다.
 */
export function useSlashMenu(info: ChatInfo, input: string, act: Act, far?: () => Promise<SlashList | null>): { menu: ReactNode; aria: object; onKey(e: KeyboardEvent): boolean } {
  const id = useId()
  const query = slashQuery(input)
  const asking = query !== null
  const [list, setList] = useState<SlashList | null>(null)
  const [closed, setClosed] = useState(false)
  const [at, setAt] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  // 목록을 열 때마다 다시 받는다 (첫 메시지 뒤나 AI를 바꾼 뒤에는 달라진다)
  useEffect(() => {
    setClosed(false)
    if (!asking) return
    let live = true
    void (far ? far() : window.api.chat.slash(info.id)).then((l) => live && setList(l)).catch(() => {})
    return () => void (live = false)
  }, [asking, info.id, info.agent])
  useEffect(() => setAt(0), [query])
  const items = useMemo(() => (list && query !== null ? slashItems(list, query, tr).filter((c) => !far || !SCREENS.includes(c.name)) : []), [list, query, !far])
  const open = asking && !closed && items.length > 0
  const now = Math.min(at, items.length - 1)
  useEffect(() => {
    if (open) box.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [open, now])

  // 대화 칸이 낮으면(나눈 칸, 그래프 아래) 목록 위쪽이 칸 밖으로 잘리지 않게 남은 높이에 맞춘다
  const [room, setRoom] = useState(MAX_H)
  useLayoutEffect(() => {
    const pane = box.current?.closest('[data-chat-id]')
    if (open && box.current && pane) setRoom(Math.max(MIN_H, Math.min(MAX_H, box.current.getBoundingClientRect().bottom - pane.getBoundingClientRect().top - 8)))
  }, [open, query])

  const pick = (c: SlashItem, enter: boolean) => {
    if (enter && SCREENS.includes(c.name)) act.screen(c.name as SlashScreen)
    else if (enter && c.now) act.run(`/${c.name}`)
    else act.fill(`/${c.name} `)
  }
  const onKey = (e: KeyboardEvent): boolean => {
    // 한글을 조합하는 중의 Enter·방향키는 글자를 끝내는 키다
    if (!open || e.nativeEvent.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false
    if (e.key === 'ArrowDown') setAt((now + 1) % items.length)
    else if (e.key === 'ArrowUp') setAt((now + items.length - 1) % items.length)
    else if (e.key === 'Enter') {
      if (!items[now].now && isExact(items[now], query ?? '')) return false // 이름을 끝까지 적었다: 보통 글처럼 (첨부와 함께) 보낸다
      pick(items[now], true)
    }
    else if (e.key === 'Tab') pick(items[now], false)
    else if (e.key === 'Escape') setClosed(true)
    else return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }
  const menu = open && (
    <div className="absolute inset-x-0 bottom-full z-20 mb-1.5 animate-in overflow-hidden rounded-lg bg-overlay shadow-overlay" onMouseDown={(e) => e.preventDefault()}>
      <div ref={box} id={id} role="listbox" aria-label={tr('slashMenu')} style={{ maxHeight: room }} className="@container overflow-y-auto p-1">
        {items.map((c, i) => (
          <div
            key={c.name}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === now}
            data-slash={c.name}
            title={c.description}
            onMouseMove={() => i !== now && setAt(i)}
            onClick={() => pick(c, true)}
            className={cn('flex cursor-default flex-col rounded-md px-2 py-1.5 select-none @min-[480px]:flex-row @min-[480px]:items-baseline @min-[480px]:gap-3', i === now && 'bg-active')}
          >
            <span className="min-w-0 truncate font-mono text-sm text-fg @min-[480px]:w-52 @min-[480px]:shrink-0">/{c.name}</span>
            <span className="min-w-0 truncate text-sm text-fg-muted">{c.description}</span>
          </div>
        ))}
      </div>
      <p className="truncate border-t border-line-subtle px-3 py-1.5 text-xs text-fg-faint">{list?.cli && !list.known ? tr('slashUnknown') : tr('slashKeys')}</p>
    </div>
  )
  return { menu, onKey, aria: open ? { 'aria-controls': id, 'aria-activedescendant': `${id}-${now}`, 'aria-autocomplete': 'list' as const } : {} }
}
