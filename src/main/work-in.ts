// 다른 맥의 AI가 이 맥에 맡긴 일. 켜 준 기기만 여기까지 온다 (remote/server.ts가 권한을 본다).
// 맡긴 기기마다 자기 일만 보고, 이어 지시하고, 멈춘다. 승인 응답, 파일, 터미널, 설정, 다른 대화로 가는 길은 없다.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { macWorkText } from '@shared/message-source'
import { MAX_WORK_REPORT, MAX_WORK_RUNNING, MAX_WORK_TEXT, type WorkResult, type WorkState } from '@shared/mac-work'
import type { ChatAgent, ChatInfo } from '@shared/types'
import { redactSecrets } from './session-store'
import { canWrite } from './write-guard'

const KEY = /^[0-9a-f]{32}$/
const MAX_KEYS = 20
const MAX_ITEMS = 100
/** 끝난 맡은 대화를 이만큼만 열어 둔다 */
const MAX_IDLE = 10
const RATE = { max: 30, ms: 10 * 60_000 }

interface Item extends WorkState {
  device: string
}

export interface WorkInDeps {
  file: string
  now(): number
  /** 등록된 프로젝트인가 (폴더가 없어진 것은 뺀다) */
  hasProject(id: string): boolean
  /** 이 맥에서 쓸 수 있는 AI인가 */
  agentReady(agent: string): agent is ChatAgent
  list(): ChatInfo[]
  /** 열린 대화가 너무 많으면 까닭 */
  full(): string | null
  /** 새 대화를 연다. 계정, 모델, 등급은 이 맥의 기본값이다 */
  open(q: { agent: ChatAgent; project: string; title: string; from: string }): ChatInfo
  /** 닫힌 대화를 기록으로 다시 연다 */
  reopen(thread: string): ChatInfo
  send(chat: string, text: string): void
  stop(chat: string): void
  close(chat: string): void
  /** 이 맥의 사용자가 보고 있거나 쓰는 중인가 */
  inUse(chat: string): boolean
  /** 턴이 끝났어도 곧 이어 도는가 (대기열, AI·계정 바꾸기) */
  goingOn(chat: string): boolean
  report(chat: string): string
  /** 이 기기의 일이 바뀌었다 */
  changed(device: string): void
}

const bad = (): never => {
  throw new Error('bad argument')
}

export class WorkIn {
  private items: Item[]
  /** 보낸 쪽이 포기한 열쇠. 늦게 와도 시작하지 않는다 */
  private dead = new Set<string>()
  private calls = new Map<string, number[]>()

  constructor(private d: WorkInDeps) {
    this.items = this.read()
    // 지난번에 도는 채로 앱이 꺼졌다. 저절로 다시 시작하지 않는다
    for (const i of this.items) if (i.running) this.end(i, 'interrupted', '상대 맥의 마에로가 꺼져 일이 멈췄습니다. 이어서 하려면 다시 지시하세요.')
    this.save()
  }

  private read(): Item[] {
    try {
      if (!existsSync(this.d.file)) return []
      const j = JSON.parse(readFileSync(this.d.file, 'utf8'))
      return (Array.isArray(j?.items) ? (j.items as Item[]) : []).filter((i) => i && [i.id, i.device, i.thread, i.report].every((x) => typeof x === 'string') && Array.isArray(i.keys) && Number.isInteger(i.turn))
    } catch {
      return []
    }
  }

  /** must: 적지 못하면 던진다. 새 일은 적은 뒤에만 시작한다. 나머지는 대화 처리를 멈추지 않는다 */
  private save(must = false): void {
    if (this.items.length > MAX_ITEMS) {
      const old = this.items.filter((i) => !i.running).slice(0, this.items.length - MAX_ITEMS)
      this.items = this.items.filter((i) => !old.includes(i))
    }
    if (!canWrite()) return
    const tmp = this.d.file + '.tmp'
    try {
      writeFileSync(tmp, JSON.stringify({ items: this.items }), { mode: 0o600 })
      renameSync(tmp, this.d.file)
    } catch (e) {
      if (must) throw e
    }
  }

  /** 앱을 다시 켜면 대화 id가 바뀐다: 기록의 열쇠로 찾는다. 장부가 밖에서 바뀌었어도 맡은 대화만 다룬다 */
  private chatOf(i: Item): ChatInfo | undefined {
    return this.d.list().find((c) => c.from && (c.thread ?? c.id) === i.thread)
  }

  private end(i: Item, status: WorkResult, report: string): void {
    i.running = false
    i.turn++
    i.status = status
    i.report = redactSecrets(report).slice(0, MAX_WORK_REPORT)
    i.endedAt = this.d.now()
  }

  /** peer.name은 기기 목록의 이름 */
  handle(peer: { device: string; name: string }, m: string, a: unknown[]): unknown {
    if (m === 'work.sync') return this.sync(peer.device, a[0])
    if (m === 'work.start') return this.start(peer, a[0])
    const i = this.items.find((x) => x.id === a[0] && x.device === peer.device)
    if (!i) throw new Error('맡긴 일을 찾을 수 없어요')
    if (m === 'work.send') return this.more(peer, i, a[1], a[2])
    const c = this.chatOf(i)
    if (m === 'work.stop') {
      if (c && i.running) this.d.stop(c.id)
      return true
    }
    if (m === 'work.close') {
      if (i.running) throw new Error('도는 중인 일은 닫을 수 없어요. 먼저 멈춰 주세요')
      if (c && c.status !== 'running' && !this.d.inUse(c.id)) this.d.close(c.id)
      return true
    }
    return bad()
  }

  private sync(device: string, keys: unknown): WorkState[] {
    if (!Array.isArray(keys) || keys.length > 50) return bad()
    const mine = this.items.filter((i) => i.device === device)
    for (const k of keys) {
      if (typeof k !== 'string' || !KEY.test(k)) return bad()
      if (!mine.some((i) => i.keys.includes(k))) this.dead.add(`${device}:${k}`)
    }
    if (this.dead.size > 1000) this.dead = new Set([...this.dead].slice(-500))
    return mine.map(view)
  }

  /** 열쇠와 글을 보고, 받을 수 없으면 던진다. self: 이어 지시할 일 (도는 수에서 뺀다) */
  private admit(device: string, key: unknown, text: unknown, self?: Item): string {
    if (typeof key !== 'string' || !KEY.test(key) || typeof text !== 'string' || !text.trim()) return bad()
    if (text.length > MAX_WORK_TEXT) throw new Error(`맡기는 글은 ${MAX_WORK_TEXT}자까지예요`)
    if (this.dead.has(`${device}:${key}`)) throw new Error('연결이 끊긴 사이 취소된 요청이에요')
    const now = this.d.now()
    const recent = (this.calls.get(device) ?? []).filter((t) => now - t < RATE.ms)
    if (recent.length >= RATE.max) throw new Error('짧은 시간에 너무 많이 맡겼어요. 잠시 뒤 다시 해 주세요')
    if (this.items.filter((i) => i !== self && i.device === device && i.running).length >= MAX_WORK_RUNNING) throw new Error(`한 맥이 동시에 맡길 수 있는 일은 ${MAX_WORK_RUNNING}개까지예요. 끝나길 기다려 주세요`)
    this.calls.set(device, [...recent, now])
    return key
  }

  private start(peer: { device: string; name: string }, q: unknown): WorkState {
    const o = (q ?? {}) as Record<string, unknown>
    const again = this.items.find((i) => i.device === peer.device && typeof o.key === 'string' && i.keys.includes(o.key))
    if (again) return view(again)
    const key = this.admit(peer.device, o.key, o.text)
    if (typeof o.project !== 'string' || !this.d.hasProject(o.project)) throw new Error('상대 맥에 등록되지 않은 프로젝트예요')
    if (typeof o.agent !== 'string' || !this.d.agentReady(o.agent)) throw new Error('상대 맥에서 쓸 수 없는 AI예요')
    const full = this.d.full()
    if (full) throw new Error(full)
    this.tidy(peer.device)
    const title = (typeof o.title === 'string' ? o.title : '').replace(/[\p{Cc}\p{Cf}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || '맡은 일'
    const from = macLabel(peer.name)
    const c = this.d.open({ agent: o.agent, project: o.project, title, from })
    const i: Item = { id: randomBytes(8).toString('hex'), device: peer.device, keys: [key], thread: c.thread ?? c.id, running: true, turn: 0, status: 'done', report: '', endedAt: 0 }
    // 보내기 전에 적는다: 보내다 앱이 꺼져도 같은 열쇠로 또 시작하지 않는다
    this.items.push(i)
    try {
      this.save(true)
    } catch {
      this.items = this.items.filter((x) => x !== i)
      this.d.close(c.id)
      throw new Error('상대 맥이 맡긴 일을 적지 못해 시작하지 않았어요')
    }
    this.say(i, c.id, macWorkText(from, o.text as string))
    return view(i)
  }

  private more(peer: { device: string; name: string }, i: Item, k: unknown, text: unknown): WorkState {
    if (typeof k === 'string' && i.keys.includes(k)) return view(i)
    const key = this.admit(peer.device, k, text, i)
    const c = this.chatOf(i) ?? this.again(i)
    i.keys = [...i.keys, key].slice(-MAX_KEYS)
    i.running = true
    this.save()
    this.say(i, c.id, macWorkText(macLabel(peer.name), text as string))
    return view(i)
  }

  private again(i: Item): ChatInfo {
    const full = this.d.full()
    if (full) throw new Error(full)
    this.tidy(i.device)
    const c = this.d.reopen(i.thread)
    if (c.from) return c
    this.d.close(c.id)
    throw new Error('맡긴 일을 찾을 수 없어요')
  }

  private say(i: Item, chat: string, text: string): void {
    try {
      this.d.send(chat, text)
    } catch (e) {
      this.end(i, 'error', `일을 시작하지 못했습니다: ${(e as Error).message}`)
      this.save()
    }
  }

  /** 끝난 맡은 대화가 쌓이지 않게 오래된 것부터 닫는다. 기록은 남는다 */
  private tidy(device: string): void {
    const idle = this.items.filter((i) => i.device === device && !i.running).map((i) => this.chatOf(i)).filter((c): c is ChatInfo => !!c && c.status !== 'running' && !this.d.inUse(c.id))
    for (const c of idle.slice(0, Math.max(0, idle.length - MAX_IDLE + 1))) this.d.close(c.id)
  }

  /** 대화 상태가 바뀔 때마다. 맡긴 지시의 턴이 끝났으면 결과를 적는다 */
  observe(c: ChatInfo): void {
    if (!c.from || (c.status !== 'done' && c.status !== 'failed' && c.status !== 'stopped')) return
    const i = this.items.find((x) => x.running && x.thread === (c.thread ?? c.id))
    if (!i) return
    // 대기열의 다음 말이 곧 나가면 아직 끝이 아니다: 이 알림이 끝난 뒤에 본다
    setImmediate(() => {
      const now = this.chatOf(i)
      if (!i.running || !now || now.status === 'running' || (now.status !== 'stopped' && this.d.goingOn(now.id))) return
      this.end(i, now.status === 'done' ? 'done' : now.status === 'failed' ? 'error' : 'interrupted', this.d.report(now.id) || (now.status === 'stopped' ? '상대 맥에서 멈췄습니다.' : ''))
      this.save()
      this.d.changed(i.device)
    })
  }

  /** 대화를 닫았다 */
  closed(c: ChatInfo): void {
    const i = this.items.find((x) => x.running && x.thread === (c.thread ?? c.id))
    if (!i) return
    this.end(i, 'interrupted', '상대 맥에서 대화를 닫아 멈췄습니다.')
    this.save()
    this.d.changed(i.device)
  }

  /** 일 받기를 껐거나 기기를 해제했다: 그 기기가 맡긴 일을 멈춘다. 멈춘 수를 준다 */
  revoke(device: string): number {
    const mine = this.items.filter((i) => i.device === device && i.running)
    for (const i of mine) {
      this.end(i, 'interrupted', '상대 맥에서 일 받기를 꺼서 멈췄습니다.')
      const c = this.chatOf(i)
      if (c) this.d.stop(c.id)
    }
    if (mine.length) this.save()
    return mine.length
  }

  /** 도는 맡은 일의 수 (끄기 전에 알린다) */
  runningOf(device: string): number {
    return this.items.filter((i) => i.device === device && i.running).length
  }
}

const view = ({ device: _d, ...i }: Item): WorkState => i

/** 지시문과 화면에 적을 맥 이름. 다른 뜻으로 읽힐 글자를 뺀다 */
export const macLabel = (name: string): string => name.replace(/[\p{Cc}\p{Cf}"'`<>[\](){}·]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || '다른 맥'
