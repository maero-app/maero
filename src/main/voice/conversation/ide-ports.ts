/**
 * 음성 대화를 앱에 잇는 부분: 활성 세션(ChatManager)·핸즈프리 호출 검사·claude 환경.
 * service.ts는 이 Port들만 알고, 테스트·벤치는 가짜 Port로 같은 경로를 돈다.
 */
import { randomUUID } from 'node:crypto'
import type { ChatManager } from '../../chat'
import { baseEnv } from '../../env'
import { listProfiles, profileDir } from '../../profiles'
import { callApps, checkHandsFreeCall } from './hands-free'
import { readProgress } from './progress'
import type { SessionPort } from './service'

/** 활성 Claude 프로필로 구독 인증을 쓰는 환경 (API 키는 ClaudeStream이 뺀다) */
export function voiceClaudeEnv(): Record<string, string> {
  const env = baseEnv()
  const dir = profileDir('claude', listProfiles().active.claude)
  if (dir) env.CLAUDE_CONFIG_DIR = dir
  return env
}

/** 세션 고르기: 렌더러가 알려 준 세션이 살아 있으면 그것, 아니면 가장 최근 오케스트레이터, 없으면 가장 최근 최상위 채팅 */
export function pickSession(list: { id: string; title: string; parentId?: string; role?: string }[], target: string | null, exact = false): { id: string; title: string } | null {
  if (exact) {
    // 폰: 지금 연 채팅에만 넘긴다. 닫혔으면 다른 세션으로 대신하지 않는다
    const c = list.find((x) => x.id === target)
    return c ? { id: c.id, title: c.title } : null
  }
  const roots = list.filter((c) => !c.parentId)
  const hit = target ? roots.find((c) => c.id === target) : undefined
  const pick = hit ?? [...roots].reverse().find((c) => c.role === 'orchestrator') ?? roots[roots.length - 1]
  return pick ? { id: pick.id, title: pick.title } : null
}

/** 결과를 기다리는 음성 요청 하나 */
interface Watch {
  sendId: string
  /** 모델에 전달된 순서 (0=아직 전달 전) */
  seen: number
  end(fn: () => void): void
  cb: Parameters<SessionPort['send']>[2]
}

/**
 * 음성 요청을 세션에 넘기고 그 답을 지켜본다.
 * - 자기 메시지는 sendId로 알아본다(user 이벤트 = 모델에 전달됨). 그 전에 끝난 턴은 앞 요청의 것이라 보지 않는다.
 * - 한 턴에 여러 요청이 합쳐지면(실행 중 끼워 넣기) 마지막 요청만 답을 받고, 앞 요청들은 merged로 끝난다. 답은 한 번만 읽힌다.
 * - 턴이 중지되면 실패가 아니라 stopped로 끝난다 ("지금 보내기"로 앞 턴을 끊은 경우 포함).
 */
export function chatSessionPort(chats: ChatManager, o: { /** 이 대화의 승인 카드가 떠 있나 */ asking?: (id: string) => boolean } = {}): SessionPort {
  const watches = new Map<string, Watch[]>()
  let order = 0
  /** 이 대화에서 전달된 요청들을 끝낸다: 앞의 것은 merged, 마지막은 last로 */
  const settle = (id: string, last: (w: Watch) => void) => {
    const seen = (watches.get(id) ?? []).filter((w) => w.seen).sort((a, b) => a.seen - b.seen)
    seen.forEach((w, i) => w.end(() => (i < seen.length - 1 && w.cb.merged ? w.cb.merged() : last(w))))
  }
  return {
    resolve: (target, exact) => pickSession(chats.list(), target, exact),
    send(id, text, cb) {
      const s = chats.get(id)
      if (!s) {
        setImmediate(() => cb.fail('세션을 찾을 수 없습니다'))
        return () => {}
      }
      let ended = false
      const me: Watch = {
        sendId: randomUUID(),
        seen: 0,
        cb,
        end: (fn) => {
          if (ended) return
          ended = true
          off()
          offInfo()
          watches.set(id, (watches.get(id) ?? []).filter((w) => w !== me))
          fn()
        }
      }
      const off = s.onEvent((ev) => {
        if (ev.type === 'user' && ev.sendId === me.sendId) {
          me.seen = ++order
          cb.delivered?.()
        }
        else if (me.seen && ev.type === 'turn-done') settle(id, (w) => (ev.cut && w.cb.stopped ? w.cb.stopped() : w.cb.done(s.lastText())))
      })
      const offInfo = s.onInfo((i) => {
        if (!me.seen || i.status === 'running') return
        // 중지: 뒤이어 오는 turn-done의 쓰다 만 글을 답으로 읽지 않게 바로 끝낸다
        if (i.status === 'stopped') return settle(id, (w) => (w.cb.stopped ? w.cb.stopped() : w.cb.fail(`세션 상태: ${i.status}`)))
        // 턴이 오류로 끝나 turn-done 없이 멈추는 경우를 위해 상태도 본다
        const at = me.seen
        setTimeout(() => !ended && me.seen === at && s.info.status !== 'running' && settle(id, (w) => (s.lastText() ? w.cb.done(s.lastText()) : w.cb.fail(`세션 상태: ${i.status}`))), 50)
      })
      watches.set(id, [...(watches.get(id) ?? []), me])
      try {
        chats.enqueue(id, text, [], undefined, 'voice-handoff', me.sendId)
      } catch (e) {
        me.end(() => cb.fail((e as Error).message))
      }
      return () => {
        if (ended) return
        const waiting = !me.seen
        me.end(() => {})
        // "멈춰": 아직 전달되지 않은 요청이 나중에 되살아나 실행되지 않게 큐에서도 지운다
        if (waiting) chats.queueRemove(id, me.sendId)
      }
    },
    progress(id) {
      const s = chats.get(id)
      if (!s || s.info.status !== 'running') return null
      const p = readProgress(s.transcript)
      return o.asking?.(id) ? { ...p, asking: true } : p
    },
    interrupt(id) {
      void chats.get(id)?.interrupt()
    }
  }
}

export type HandsFreeGuard = (method: string, args: Record<string, unknown>, idle?: boolean) => Promise<string | null>

/** Orchestrator가 핸즈프리의 computer_* 호출마다 부르는 검사. 시킨 일이 없거나 금지한 앱이면 거부 이유를 돌려준다. resolve는 앱 이름을 실제 번들 ID로 푼다.
 *  idle(말하는 동안의 미리 읽기)은 읽기 두 가지만 된다. stale은 미리 읽은 화면이 바뀌었을 때의 거부 이유 */
export function makeHandsFreeGuard(o: { acting(): boolean; resolve(app: string): Promise<string[]>; stale?(tool: string, args: Record<string, unknown>, bundles: string[]): Promise<string | null>; log(m: Record<string, unknown>): void }): HandsFreeGuard {
  return async (method, args, idle = false) => {
    const tool = method.replace(/^computer_/, '')
    const bundles = (await Promise.all(callApps(args).map((a) => o.resolve(a).catch(() => [])))).flat()
    let no = checkHandsFreeCall(tool, args, bundles)
    if (!no && idle) no = tool === 'get_app_state' || tool === 'list_windows' ? null : '시킨 일이 없을 때는 읽기만 할 수 있습니다'
    else if (!no) no = (o.acting() ? await o.stale?.(tool, args, bundles) : null) ?? (o.acting() ? null : '사용자가 멈췄거나 시킨 일이 끝났습니다. 더 조작하지 마세요')
    o.log({ t: 'hands_free_call', ...(idle ? { idle } : {}), tool, app: args.app ?? null, decision: no ? 'deny' : 'allow', ...(no ? { reason: no } : {}) })
    return no
  }
}
