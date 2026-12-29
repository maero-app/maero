import { randomUUID } from 'node:crypto'
import { guardCall, summaryOf } from './permission-policy'
import { toEntry } from './perm-history'
import { agentNote, headline } from './perm-headline'
import { KIND_HEADLINE } from './user-approval'
import type { PermHistory } from './perm-history'
import type { PhoneApprovalState, PermissionDecision, PermissionRequest, PermResult, UserApprovalInfo } from '@shared/types'

export interface PermissionSink {
  request(req: PermissionRequest): void
  /** result: 서버가 직접 알려 주는 처리 결과. 폰이 시계 비교로 시간 초과를 추측하지 않게 한다 */
  resolved(requestId: string, result?: PermResult): void
}

interface Pending {
  req: PermissionRequest
  /** 요청이 들어온 시각 (내역용) */
  at: number
  /** 묶음 루트 (지휘자 대화 id) */
  root: string
  resolve(r: { allow: boolean; message?: string; channel?: ApprovalChannel; timedOut?: boolean }): void
  timer?: NodeJS.Timeout
}

/** 승인 응답이 온 곳 */
export type ApprovalChannel = 'desktop' | 'phone'
export const APPROVAL_TIMEOUT_MS = 2 * 60_000

/** 이 시간 안에 온 같은 묶음의 일반 요청은 카드 한 장에 모은다 */
export const GROUP_MS = 3000

/** 승인을 요청한 대화. root는 묶음 루트(지휘자 대화 id)로, 작업자면 부모의 id다 */
export interface PermChat {
  id: string
  title: string
  root?: string
}

/** 이미 떠 있는 카드에 합쳐지는 요청인가 (같은 대화이거나 같은 카드 묶음이면 푸시를 또 보내지 않는다) */
export const joinsPending = (r: PermissionRequest, pending: PermissionRequest[]): boolean => pending.some((p) => p.id !== r.id && (p.chatId === r.chatId || (!!r.groupId && p.groupId === r.groupId)))

/**
 * 승인 카드 중개. 카드가 뜨는 길은 둘뿐이다: CLI가 스스로 물은 것(decide)과 에이전트가 부른 request_user_approval(askUser).
 * 여기서는 명령이나 내용을 보고 물을지 정하지 않는다.
 */
export class PermissionBroker {
  private pending = new Map<string, Pending>()

  /** 승인 카드 하나가 닫힌 뒤 (chat.ts가 미뤄 둔 끼워 넣기를 다시 시도한다) */
  onSettled: ((chatId: string) => void) | null = null
  /** 승인 카드가 새로 떴다 (chat.ts가 진행 줄을 바꾼다) */
  onAsked: ((chatId: string) => void) | null = null
  /** 폰 승인 경로 상태 (index.ts가 원격 서비스에서 채운다). 카드에 "폰 미연결"을 보이는 데 쓴다 */
  phoneState?: () => PhoneApprovalState

  constructor(private sink: PermissionSink, private history?: PermHistory) {}

  /** 휴지통으로 옮긴 일은 카드 없이 내역에만 남긴다 */
  trashed(chat: { id: string; title: string }, summary: string): void {
    try {
      const now = Date.now()
      this.history?.record({ ...toEntry({ id: randomUUID(), chatId: chat.id, chatTitle: chat.title, tool: 'trash_files', summary }, 'allow', 'system', now, now), auto: 'trash' })
    } catch {
      /* 내역 실패가 휴지통 흐름을 막지 않는다 */
    }
  }

  /** 결과 지점 한 곳에서 내역에 남기고 resolved를 알린다 (기록이 먼저라 폰이 resolved를 받고 내역을 읽으면 이미 있다) */
  private finish(p: Pending, result: PermResult, channel: 'phone' | 'desktop' | 'system'): void {
    try {
      this.history?.record(toEntry(p.req, result, channel, p.at))
    } catch {
      /* 내역 실패가 승인 흐름을 막지 않는다 */
    }
    this.sink.resolved(p.req.id, result)
    this.onSettled?.(p.req.chatId)
  }

  pendingList(): PermissionRequest[] {
    return [...this.pending.values()].map((p) => p.req)
  }

  /** 도구가 실행되기 전 훅. 보호 파일만 조용히 거부하고(guardCall) 나머지는 CLI의 권한 흐름에 맡긴다 */
  guard(cwd: string, tool: string, input: unknown): { kind: 'pass' } | { kind: 'deny'; message: string } {
    const no = guardCall(tool, input, cwd)
    return no ? { kind: 'deny', message: no } : { kind: 'pass' }
  }

  /** CLI가 스스로 물은 것을 그대로 카드로 전한다. gone이 울리면(CLI가 물음을 거둠) 그 카드만 닫는다 */
  decide(chat: PermChat, tool: string, input: unknown, gone?: AbortSignal): Promise<{ allow: boolean; message?: string }> {
    const root = chat.root ?? chat.id
    const near = [...this.pending.values()].find((p) => p.root === root && p.req.groupId === p.req.id && Date.now() - p.at < GROUP_MS)
    const id = randomUUID()
    const req: PermissionRequest = { id, chatId: chat.id, chatTitle: chat.title, tool, summary: summaryOf(tool, input), headline: headline(tool, input), agentNote: agentNote(input), groupId: near?.req.id ?? id }
    return new Promise((resolve) => {
      this.pending.set(id, { req, at: Date.now(), root, resolve })
      gone?.addEventListener('abort', () => this.cancelWhere((r) => r.id === id), { once: true })
      this.sink.request(req)
      this.onAsked?.(req.chatId)
    })
  }

  /**
   * 에이전트가 request_user_approval로 부른 카드 (user-approval.ts). 선택지는 이번만 허용/거부뿐이다.
   * 시간이 지나면 자동 거부한다. 데스크톱과 폰 중 먼저 응답한 쪽이 이기고(respond가 pending을 지움) 나머지 카드는 resolved로 닫힌다.
   */
  askUser(chat: PermChat, req: { summary: string; approval: UserApprovalInfo }, timeoutMs = APPROVAL_TIMEOUT_MS): Promise<{ allow: boolean; message?: string; channel?: ApprovalChannel; timedOut?: boolean }> {
    const full: PermissionRequest = { id: randomUUID(), chatId: chat.id, chatTitle: chat.title, tool: 'request_user_approval', headline: KIND_HEADLINE[req.approval.kind], ...req, expiresAt: Date.now() + timeoutMs, phone: this.phoneState?.() }
    return new Promise((resolve) => {
      const p: Pending = { req: full, at: Date.now(), root: chat.root ?? chat.id, resolve }
      p.timer = setTimeout(() => {
        if (!this.pending.delete(full.id)) return
        resolve({ allow: false, message: `승인 시간(${Math.round(timeoutMs / 1000)}초)이 지나 자동 거부되었습니다`, timedOut: true })
        this.finish(p, 'timeout', 'system')
      }, timeoutMs)
      p.timer.unref?.()
      this.pending.set(full.id, p)
      this.sink.request(full)
      this.onAsked?.(full.chatId)
    })
  }

  /**
   * 카드의 답. 맥과 폰 중 먼저 온 답만 인정하고, 늦은 답은 요청이 이미 지워져 아무 일도 하지 않는다.
   * 부르는 곳은 둘뿐이다: 앱 창의 perm:respond(fromMain)와 폰의 perm.respond(channel 'phone'). 에이전트 도구에는 이 길이 없다.
   */
  respond(requestId: string, decision: PermissionDecision, channel: ApprovalChannel = 'desktop'): void {
    const p = this.pending.get(requestId)
    if (!p) return
    this.pending.delete(requestId)
    if (p.timer) clearTimeout(p.timer)
    p.resolve(decision === 'once' ? { allow: true, channel } : { allow: false, message: '사용자가 거부했습니다', channel })
    this.finish(p, decision === 'once' ? 'allow' : 'deny', channel)
  }

  /** 대화가 중지·종료되면 그 대화의 대기 요청을 거부로 닫는다 */
  cancelChat(chatId: string): void {
    this.cancelWhere((r) => r.chatId === chatId)
  }

  private cancelWhere(match: (r: PermissionRequest) => boolean): void {
    for (const [id, p] of [...this.pending]) {
      if (!match(p.req)) continue
      this.pending.delete(id)
      if (p.timer) clearTimeout(p.timer)
      p.resolve({ allow: false, message: '대화가 중지되어 요청이 취소되었습니다' })
      this.finish(p, 'deny', 'system')
    }
  }
}
