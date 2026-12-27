import type { ChatInfo, ChatStatus } from '@shared/types'
import type { DoneItem } from './worker-notify'

/**
 * 완료 알림의 판단. 폰(session-push.ts)과 맥(mac-notify.ts)이 함께 쓴다: 여기서 "사용자가 봐야 할 일"을 정하고, 두 쪽은 설정과 보는 중인지만 따로 본다.
 *
 * - 일반 채팅·작업자: 실행 중 → 완료·오류를 그대로 내보낸다.
 * - 지휘자: 턴이 끝날 때마다가 아니라, 맡긴 일까지 모두 끝나 잠깐(SETTLE_MS) 조용하면 한 번. 사용자 메시지 하나에 완료는 한 번뿐이다.
 * - 지휘자가 사용자의 답을 기다리면(questionIn) 작업자가 돌고 있어도 알린다. 사용자 메시지 하나에 한 번.
 * - 백그라운드 명령은 끝나지 않는 것(새 글 감시, 개발 서버)이 있어 시작한 지 COMMAND_WAIT_MS까지만 기다린다.
 * - 끝난 작업이 지휘자에게 전달되지 못하면(자동 전달 끔, 깨움 한도, 지휘자 멈춤) stuck을 붙여 알린다.
 * electron·시계·타이머에 기대지 않는다 (주입).
 */

/** 이만큼 조용해야 끝난 것으로 본다 */
export const SETTLE_MS = 5000
/** 백그라운드 명령이 끝나면 CLI가 스스로 답을 시작하기까지 시간이 걸린다 */
export const SETTLE_AFTER_COMMAND_MS = 20_000
/** 백그라운드 명령은 시작한 지 이 시간까지만 완료 알림을 붙잡는다 */
export const COMMAND_WAIT_MS = 10 * 60_000
/** 신호를 놓쳐도 다시 보는 간격 */
const POLL_MS = 15_000

export type DoneKind = 'chat' | 'orchestration' | 'worker' | 'failure'
export type DoneState = 'start' | 'done' | 'error' | 'ask'

export interface DoneEvent {
  /** 누르면 열 대화. 작업자 실패(failure)는 지휘자 */
  info: ChatInfo
  kind: DoneKind
  state: DoneState
  /** 첫 줄 요약의 재료 (가리지 않은 원문. 내보내는 쪽이 summarize로 가린다) */
  text: string
  /** 끝난 작업이 지휘자에게 전달되지 못한 채 멈췄다 */
  stuck?: true
}

/** 한 오케스트레이션의 지금 모습 (ChatManager.workState) */
export interface WorkState {
  info: ChatInfo
  /** 상태는 쉬는 중이어도 CLI가 스스로 답하는 중이거나 계정을 옮기는 중 */
  busy: boolean
  /** 도는 작업자와 서브에이전트 수 (작업자가 띄운 것 포함) */
  working: number
  /** 도는 백그라운드 명령이 시작한 시각 */
  commands: number[]
  /** 지휘자에게 아직 전달하지 못한 완료 */
  pending: Pick<DoneItem, 'key' | 'status' | 'report'>[]
  /** 그 완료가 사용자가 손대기 전에는 전달되지 않는다 */
  blocked: boolean
  /** 저절로 나갈 대기 메시지 수 */
  queue: number
}

export interface DoneJudgeDeps {
  view(rootId: string): WorkState | null
  /** 마지막 답 */
  report(id: string): string
  emit(ev: DoneEvent): void
  /** 사용자가 다시 말했거나 새 턴이 시작돼, 이 대화의 지난 알림이 필요 없어졌다 */
  fresh(id: string): void
  /** 따로 알리지 않을 대화 */
  skip?(id: string): boolean
  /** 전달이 이만큼 밀리면 막힌 것으로 본다 (설정 staleMinutes) */
  staleMs(): number
  now?(): number
  /** 타이머. 취소 함수를 돌려준다 */
  schedule?(fn: () => void, ms: number): () => void
}

/** 사용자 메시지 하나에서 이어진 일 */
interface Episode {
  /** 완료를 아직 알리지 않았다 */
  armed: boolean
  asked: boolean
  /** 질문으로 알린 답. 그대로 끝나면 완료를 또 알리지 않는다 */
  askedText: string
  /** 지휘자 자신의 실패를 아직 알리지 않았다 */
  failed: boolean
  /** 쉬는 동안 백그라운드 명령이 돌았다 */
  hadCommand: boolean
  /** 이미 알린 작업자 */
  alerted: Set<string>
  /** 조건마다 언제부터 이어졌는가 */
  since: Map<string, number>
  cancel?: () => void
}

export class DoneJudge {
  private prev = new Map<string, ChatStatus>()
  private episodes = new Map<string, Episode>()

  constructor(private d: DoneJudgeDeps) {}

  private now(): number {
    return (this.d.now ?? Date.now)()
  }

  private begin(id: string, alerted = new Set<string>()): Episode {
    this.episodes.get(id)?.cancel?.()
    const e: Episode = { armed: true, asked: false, askedText: '', failed: false, hadCommand: false, alerted, since: new Map() }
    this.episodes.set(id, e)
    return e
  }

  /** 사용자가 지휘자에게 말했다 (자동 전달은 아니다) */
  userSent(rootId: string): void {
    this.begin(rootId, this.episodes.get(rootId)?.alerted)
    this.d.fresh(rootId)
  }

  /** ChatManager.onStatus에서 부른다 */
  observe(info: ChatInfo): void {
    const prev = this.prev.get(info.id)
    this.prev.set(info.id, info.status)
    if (info.role === 'orchestrator') return this.conductor(info, prev)
    if (prev === info.status) return
    if (info.status === 'running') {
      this.d.fresh(info.id)
      if (info.parentId) this.episodes.get(info.parentId)?.alerted.delete(info.id) // 다시 시킨 일의 결과는 새것이다
    }
    const state = info.status === 'running' ? 'start' : prev === 'running' && info.status === 'done' ? 'done' : info.status === 'failed' && prev !== undefined ? 'error' : null
    if (state && !this.d.skip?.(info.id)) this.d.emit({ info, kind: info.role === 'worker' ? 'worker' : 'chat', state, text: state === 'start' ? '' : this.d.report(info.id) })
    if (info.parentId) this.poke(info.parentId)
  }

  private conductor(info: ChatInfo, prev: ChatStatus | undefined): void {
    if (info.status === 'running') {
      // 사용자 메시지 없이 도는 첫 턴은 재시작 뒤 밀린 완료를 전달받은 것이다: 그 결과도 한 번은 알린다
      const e = this.episodes.get(info.id) ?? this.begin(info.id)
      e.failed = e.hadCommand = false
      e.since.clear()
      e.cancel?.()
      return
    }
    const e = this.episodes.get(info.id)
    if (e && info.status === 'failed' && prev !== 'failed') e.failed = true
    this.poke(info.id)
  }

  /** 맡긴 일·전달 상태가 바뀌었다: 다시 본다 */
  poke(rootId: string): void {
    const e = this.episodes.get(rootId)
    if (!e) return
    e.cancel?.()
    e.cancel = undefined
    const v = this.d.view(rootId)
    if (!v) return this.forget(rootId)
    const wait = this.look(rootId, e, v)
    if (wait === null) return
    const run = () => this.poke(rootId)
    if (this.d.schedule) e.cancel = this.d.schedule(run, wait)
    else {
      const t = setTimeout(run, wait)
      t.unref?.()
      e.cancel = () => clearTimeout(t)
    }
  }

  /** 지금 알릴 것이 있으면 알린다. 다시 볼 때까지의 시간, 더 볼 것이 없으면 null */
  private look(id: string, e: Episode, v: WorkState): number | null {
    const { status } = v.info
    if (status === 'running' || status === 'idle') return null // 턴이 끝나면 observe가 다시 부른다
    if (v.busy) {
      e.since.clear()
      e.hadCommand = false
      return POLL_MS
    }
    const t = this.now()
    let next = POLL_MS
    /** 조건이 ms 동안 이어졌는가 */
    const lasted = (key: string, on: boolean, ms: number): boolean => {
      if (!on) {
        e.since.delete(key)
        return false
      }
      if (!e.since.has(key)) e.since.set(key, t)
      const left = e.since.get(key)! + ms - t
      if (left > 0) next = Math.min(next, left)
      return left <= 0
    }
    if (v.commands.length) e.hadCommand = true
    const settle = e.hadCommand ? SETTLE_AFTER_COMMAND_MS : SETTLE_MS
    const halted = status === 'stopped' || status === 'failed'
    /** 맡긴 일이 하나도 돌지 않는다 */
    const clear = v.working === 0 && !v.commands.some((at) => t - at < COMMAND_WAIT_MS)
    /** 전달되지 못한 완료 중 사용자가 모르는 것 (사용자가 멈춘 것과 이미 알린 것은 뺀다) */
    const news = v.pending.filter((p) => p.status !== 'interrupted' && !e.alerted.has(p.key))
    const text = this.d.report(id)

    if (lasted('failed', e.failed, SETTLE_MS)) {
      e.failed = false
      for (const p of v.pending) e.alerted.add(p.key)
      this.d.emit({ info: v.info, kind: 'orchestration', state: 'error', text })
      if (clear) e.armed = false
      return e.armed ? next : null
    }

    const coming = v.pending.length > 0 && !v.blocked // 곧 자동 전달로 다시 돈다
    const question = status === 'done' && !e.asked && !coming && !v.queue ? questionIn(text) : ''
    if (lasted('ask', !!question, SETTLE_MS)) {
      e.asked = true
      e.askedText = text
      if (clear && !news.length) e.armed = false
      this.d.emit({ info: v.info, kind: 'orchestration', state: 'ask', text: question })
    }

    const done = (stuck: boolean) => {
      e.armed = false
      for (const p of v.pending) e.alerted.add(p.key)
      if (!stuck) {
        if (text !== e.askedText || !e.asked) this.d.emit({ info: v.info, kind: 'orchestration', state: 'done', text })
        return
      }
      const bad = news.filter((p) => p.status === 'error')
      this.d.emit({ info: v.info, kind: 'orchestration', state: bad.length ? 'error' : 'done', text: (bad.at(-1) ?? news.at(-1))?.report || text, stuck: true })
    }
    if (e.armed) {
      const blocked = v.pending.length > 0 && (v.blocked || halted)
      if (lasted('finished', status === 'done' && clear && !v.queue && !v.pending.length, settle)) done(false)
      else if (lasted('stuck', clear && blocked && news.length > 0, settle)) done(true)
      // 보낼 수 있는데도 오래 못 보냈다 (쓰다 만 글이 있거나 대기열이 막힘)
      else if (lasted('late', status === 'done' && clear && !blocked && (v.queue > 0 || v.pending.length > 0), this.d.staleMs())) done(news.length > 0)
      // 사용자가 멈췄거나 이미 알린 것뿐이다
      else if (lasted('over', clear && !news.length && (halted ? !e.failed : blocked), settle)) e.armed = false
    }
    return e.armed || e.failed || (!!question && !e.asked) ? next : null
  }

  /** 지휘자가 처리하지 못한 작업자 실패·미처리 (WorkerNotifier가 부른다). 전체 완료 알림이 곧 나갈 일이면 거기에 맡긴다 */
  failure(it: Pick<DoneItem, 'key' | 'rootId' | 'title' | 'report'>): void {
    const v = this.d.view(it.rootId)
    if (!v) return
    const e = this.episodes.get(it.rootId)
    if (e?.alerted.has(it.key)) return
    if (e?.armed && v.info.status !== 'running' && !v.busy && !v.working) return this.poke(it.rootId)
    e?.alerted.add(it.key)
    this.d.emit({ info: v.info, kind: 'failure', state: 'error', text: it.report || it.title })
  }

  forget(id: string): void {
    this.prev.delete(id)
    this.episodes.get(id)?.cancel?.()
    this.episodes.delete(id)
  }
}

// ── 답을 기다리는 질문인가 ──

/** 인사치레: 답이 없어도 되는 물음 */
const COURTESY = /도와\s?드릴까요|(더|또|다른|추가로|그\s?밖에).*(필요|궁금|있으신가요|있으세요|있을까요|있나요)|anything else|can i help|need anything/i
/** 고르거나 정해 달라는 부탁 */
const REQUEST = /(알려|골라|선택해|정해|결정해|답해|말씀해)\s?(주세요|주십시오|주시겠어요)[.!]?$|\b(let me know|tell me|choose|pick|confirm)\s+(which|whether|what|how)\b/i
/** 조건을 붙인 부탁은 답을 기다리는 것이 아니다 ("필요하면 말씀해 주세요") */
const CONDITIONAL = /면(\s|,)|언제든|\bif\b|feel free/i

/**
 * 답의 끝이 사용자에게 묻는 말이면 그 문장, 아니면 빈 글. AI를 부르지 않고 글 모양만 본다.
 * 마지막 문장이 물음표로 끝나거나, 정해 달라는 부탁이거나, 그런 문장 바로 뒤에 선택지 목록만 있을 때다.
 * 확실하지 않으면(중간에 나온 물음, 인용, 코드, 인사치레) 묻지 않은 것으로 본다.
 */
export function questionIn(text: string): string {
  const lines: string[] = []
  let fence = false
  for (const raw of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) {
      fence = !fence
      lines.push('```')
    } else if (!fence && raw.trim()) lines.push(raw.trim())
  }
  if (fence) return ''
  const item = /^([-*+]|\d+[.)])\s+/
  const last = lines.at(-1)
  if (!last) return ''
  const hit = asks(last.replace(item, ''))
  if (hit || !item.test(last)) return hit
  while (lines.length && item.test(lines.at(-1)!)) lines.pop()
  return lines.length ? asks(lines.at(-1)!) : ''
}

function asks(line: string): string {
  if (/^(>|\||```)/.test(line)) return ''
  const s = line
    .replace(/[*_`]+/g, '')
    .replace(/\s*\([^()]*\)\s*[.:]?$/, '')
    .replace(/[:\s]+$/, '')
  const sentence = s.split(/(?<=[.!?？。])\s+/).at(-1) ?? ''
  if (/[?？]$/.test(sentence)) return COURTESY.test(sentence) || /https?:\/\/\S+$/.test(sentence) ? '' : sentence
  return REQUEST.test(sentence) && !CONDITIONAL.test(sentence) ? sentence : ''
}
