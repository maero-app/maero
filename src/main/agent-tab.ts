import type { WebContents } from 'electron'
import { movingOn } from './browser-identity'
import type { BuiltinBrowser } from './browser'

/** 사용자가 브라우저를 넘겨받아 조작하는 중이라 에이전트가 할 수 없다. browser-agent가 돌려줄 때까지 기다린다 */
export class UserControlError extends Error {
  constructor(message = '사용자가 이 브라우저를 넘겨받아 조작하는 중입니다') {
    super(message)
    this.name = 'UserControlError'
  }
}

/** 동작하는 사이 보던 탭이 닫혔다 (스스로 닫히는 로그인 창 등). browser-agent가 남은 탭의 화면을 보여 준다 */
export class TabClosedError extends Error {
  constructor(message = '동작 중에 탭이 닫혔습니다') {
    super(message)
    this.name = 'TabClosedError'
  }
}

/** 대화가 연 탭 하나 (browser_tabs) */
export interface AgentTabInfo {
  id: string
  title: string
  url: string
  current: boolean
}

/**
 * 에이전트 브라우저 도구(browser-agent.ts)가 조작하는 탭.
 * 백엔드(내장 브라우저 또는 ego lite)가 무엇이든 CDP 명령과 몇 가지 탐색 동작만 있으면 된다.
 * 스냅샷·diff·ref·보안 검사는 모두 browser-agent.ts가 이 위에서 똑같이 처리한다.
 * 동작 중에 팝업으로 옮기거나 탭이 닫혀 원래 탭으로 돌아오면 같은 객체가 새 탭을 가리키고 key가 바뀐다.
 */
export interface AgentTab {
  /** 탭 상태(ref 번호, diff 기준)를 묶는 고유 키 */
  readonly key: string
  /** 백엔드가 페이지의 http/https/about 밖 이동을 스스로 막으면 true. 아니면 browser-agent가 매 동작마다 주소를 검사한다 */
  readonly guardsNavigation: boolean
  alive(): boolean
  /** Chrome DevTools Protocol 명령 (Runtime.evaluate, Input.dispatch*, Page.* 등) */
  cdp<T = any>(method: string, params?: Record<string, unknown>): Promise<T>
  /** 주소를 열고 load까지 기다린다. 리다이렉트 중단 같은 오류는 삼키고 상태로 판단한다 */
  goto(url: string): Promise<void>
  isLoading(): Promise<boolean>
  /** 뒤로. 기록이 없는 팝업이면 연 탭으로 돌아간다 */
  back(): Promise<void>
  url(): Promise<string>
  title(): Promise<string>
  /** 문서가 바뀔 때 알림 (격리 world 캐시를 버리는 데 쓴다). 없으면 eval 실패 시 새로 만든다 */
  onNavigate?(cb: () => void): void
  onClose?(cb: () => void): void
  /** 클릭·키 동작 뒤: 동작이 새 탭(팝업)을 열었으면 그 탭으로 옮기고 안내 문구를 돌려준다 */
  afterAction?(): Promise<string | null>
  /** 다른 프로세스에서 도는 iframe(OOPIF, 보통 다른 사이트의 iframe). 없으면 같은 프로세스 iframe만 다룬다 */
  readonly frames?: FrameTargets
  /** 쌓인 알림(대화상자·내려받기·닫힌 탭)을 꺼낸다. 페이지가 정한 글이 섞여 있어 신뢰하지 않는다 */
  notes?(): Promise<string[]>
  /** 렌더러가 죽거나 멈춰 탭을 바꿨으면 잃은 페이지의 주소 (한 번만) */
  lost?(): string | null
  /** 다음 confirm의 글이 이것과 같으면 확인을 누른다. null이면 거둔다 */
  expectDialog?(message: string | null): Promise<void>
  /** 페이지가 나가기를 막아도 한 번 나가도 된다 */
  allowLeave?(ok: boolean): Promise<void>
  tabs?(): Promise<AgentTabInfo[]>
  /** 없는 탭이면 false */
  selectTab?(id: string): Promise<boolean>
  closeTab?(id: string): Promise<boolean>
}

/**
 * OOPIF는 최상위 탭과 다른 CDP 대상이라 명령을 따로 보내야 한다. 대상 id는 그 iframe 문서의 frameId와 같다.
 * 입력(Input.dispatch*)은 최상위 탭에 최상위 좌표로 보내면 브라우저가 iframe으로 보내 주므로 여기서는 읽기·스크립트 실행만 한다.
 */
export interface FrameTargets {
  /** 이 탭에 딸린 OOPIF 대상 id 목록 (중첩 포함) */
  list(): Promise<string[]>
  /** OOPIF 대상 하나에 CDP 명령 (Page.getFrameTree, Page.createIsolatedWorld, Runtime.evaluate, DOM.* 등) */
  cdp<T = any>(targetId: string, method: string, params?: Record<string, unknown>): Promise<T>
}

/** 행위자(채팅·작업자)마다 탭을 내주는 백엔드 */
export interface TabProvider {
  readonly name: 'ego' | 'builtin'
  /** 사용자가 넘겨받은 동안은 UserControlError를 던진다 */
  tab(actor: { id: string; title: string }): Promise<AgentTab>
  /** 사용자가 돌려줄 때까지 기다린다. 시간이 지나면 false */
  waitReleased?(actor: { id: string; title: string }, ms: number): Promise<boolean>
}

const CALL_MS = 30_000
const GOTO_MS = 45_000

/** 내장 브라우저(Electron webContents.debugger) 백엔드. 기본값이다 (설정 browserEngine='builtin') */
export function builtinProvider(getBrowser: () => BuiltinBrowser | null, callMs = CALL_MS): TabProvider {
  return {
    name: 'builtin',
    waitReleased: async (actor, ms) => (await getBrowser()?.waitReleased(actor.id, ms)) ?? true,
    async tab(actor) {
      const b = getBrowser()
      if (!b) throw new Error('브라우저 창이 없습니다')
      const id = actor.id
      const free = (): void => {
        if (b.isHeld(id)) throw new UserControlError()
      }
      free()
      await b.agentTab(actor)
      const cur = () => {
        const t = b.currentOf(id)
        if (!t) throw new Error('탭이 닫혔습니다. browser_navigate로 다시 여세요')
        return t
      }
      const stuck = () => {
        const t = b.currentOf(id)
        if (t) b.replaceLost(t)
      }
      return {
        ...builtinTab(() => cur().wc, { guard: free, stuck, callMs }),
        get key() {
          return `builtin:${b.currentOf(id)?.wc.id ?? 0}`
        },
        back: async () => {
          free()
          b.agentBack(id)
        },
        afterAction: async () => b.followPopup(id),
        notes: () => b.takeNotes(id),
        lost: () => b.takeLost(id),
        expectDialog: async (m) => b.expectDialog(id, m),
        allowLeave: async (ok) => b.setLeaveOk(id, ok),
        tabs: async () => b.agentTabs(id),
        selectTab: async (t) => b.selectAgentTab(id, t),
        closeTab: async (t) => b.closeAgentTab(id, t)
      }
    }
  }
}

/** webContents마다: iframe 대상(targetId) → 자식 세션 id */
const attachedTo = new WeakMap<WebContents, Map<string, string>>()

/**
 * webContents 하나를 AgentTab으로 감싼다 (Electron debugger).
 * - OOPIF는 Target.setAutoAttach(flatten)로 자식 세션을 받아 sendCommand의 sessionId로 보낸다. 중첩 OOPIF도 자식 세션에서 같은 설정을 건다.
 * - 포커스 에뮬레이션을 켜 창에 붙어 있지 않거나 가려진 탭도 그려지고 입력을 받게 한다. 실제 창 포커스는 바뀌지 않는다.
 * - 모든 명령에 시간 제한이 있고, 렌더러가 죽거나 탭이 닫히면 기다리던 명령을 바로 끝낸다.
 */
export function builtinTab(get: () => WebContents, o: { guard?: () => void; stuck?: () => void; callMs?: number } = {}): AgentTab {
  const attach = async (wc: WebContents): Promise<Map<string, string>> => {
    const d = wc.debugger
    const known = attachedTo.get(wc)
    if (d.isAttached() && known) return known
    if (!d.isAttached()) d.attach('1.3')
    const sessions = new Map<string, string>()
    attachedTo.set(wc, sessions)
    const auto = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }
    const onMessage = (_e: unknown, method: string, params: any): void => {
      if (method === 'Target.attachedToTarget' && params?.targetInfo?.type === 'iframe') {
        sessions.set(params.targetInfo.targetId, params.sessionId)
        d.sendCommand('Target.setAutoAttach', auto, params.sessionId).catch(() => {})
      } else if (method === 'Target.detachedFromTarget') {
        for (const [t, s] of sessions) if (s === params?.sessionId || t === params?.targetId) sessions.delete(t)
      }
    }
    d.on('message', onMessage)
    d.once('detach', () => {
      d.removeListener('message', onMessage)
      if (attachedTo.get(wc) === sessions) attachedTo.delete(wc)
    })
    await limited(wc, d.sendCommand('Target.setAutoAttach', auto), 3000).catch(() => {})
    await limited(wc, d.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }), 3000).catch(() => {})
    return sessions
  }
  /** 시간 제한 + 렌더러 종료·탭 닫힘이면 바로 끝 */
  const limited = <T>(wc: WebContents, p: Promise<T>, ms: number, onTimeout?: () => void): Promise<T> =>
    new Promise<T>((res, rej) => {
      const end = (): void => {
        clearTimeout(timer)
        wc.off('render-process-gone', crashed)
        wc.off('destroyed', closed)
      }
      const fail = (e: string | Error) => (end(), rej(typeof e === 'string' ? new Error(e) : e))
      const crashed = () => fail('페이지 프로세스가 중단됐습니다. browser_navigate로 다시 여세요')
      const closed = () => fail(new TabClosedError())
      const timer = setTimeout(() => (fail(`페이지가 ${Math.round(ms / 1000)}초 동안 답하지 않습니다 (시간 초과)`), onTimeout?.()), ms)
      wc.once('render-process-gone', crashed)
      wc.once('destroyed', closed)
      p.then((v) => (end(), res(v)), (e) => (end(), rej(e)))
    })
  const send = async <T>(method: string, params: Record<string, unknown>, target?: string): Promise<T> => {
    o.guard?.()
    const wc = get()
    if (wc.isDestroyed()) throw new TabClosedError()
    const a = await attach(wc)
    const s = target === undefined ? undefined : a.get(target)
    if (target !== undefined && !s) throw new Error('iframe 대상이 없습니다 (이동했거나 닫힘)')
    return limited(wc, wc.debugger.sendCommand(method, params, s) as Promise<T>, o.callMs ?? CALL_MS, o.stuck)
  }
  return {
    get key() {
      return `builtin:${get().id}`
    },
    guardsNavigation: true,
    alive: () => {
      try {
        return !get().isDestroyed()
      } catch {
        return false
      }
    },
    cdp: (method, params = {}) => send(method, params),
    goto: async (url) => {
      o.guard?.()
      const wc = get()
      const open = async () => {
        await wc.loadURL(url).catch(() => {})
        for (let m = movingOn(wc); m; m = movingOn(wc)) await m
      }
      await limited(wc, open(), GOTO_MS).catch((e: Error) => {
        if (wc.isDestroyed() || /중단/.test(e.message)) throw e
        wc.stop() // 끝없이 불러오는 쪽: 여기까지 읽은 것으로 판단한다
      })
    },
    isLoading: async () => get().isLoading() || !!movingOn(get()),
    back: async () => {
      o.guard?.()
      const h = get().navigationHistory
      if (h.canGoBack()) h.goBack()
    },
    url: async () => get().getURL(),
    title: async () => get().getTitle(),
    onNavigate: (cb) => get().on('did-navigate', cb),
    onClose: (cb) => get().once('destroyed', cb),
    frames: {
      list: async () => [...(await attach(get())).keys()],
      cdp: (target, method, params = {}) => send(method, params, target)
    }
  }
}
