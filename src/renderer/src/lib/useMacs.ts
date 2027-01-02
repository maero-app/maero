import { useSyncExternalStore } from 'react'
import { parseMacPane, threadOf, type MacIssue, type MacPerm, type MacSnapshot, type MacTermInfo, type MacView } from '@shared/mac-remote'
import type { MacWork } from '@shared/mac-work'
import type { ChatInfo } from '@shared/types'
import type { PlainKey } from './i18n'
import { setPermCardHidden } from './pendingPerms'

/** 연결한 다른 맥들. 이 맥의 대화(chats)와 섞지 않고 따로 둔다 */
export interface Macs {
  views: MacView[]
  data: Record<string, MacSnapshot>
  /** 다시 붙은 횟수. 바뀌면 대화 내용을 처음부터 다시 받는다 (끊긴 동안 놓친 것이 들어온다) */
  epoch: Record<string, number>
  /** 상대 맥에 열린 터미널들 (켜 준 맥만) */
  terms: Record<string, MacTermInfo[]>
  /** 이 맥의 지휘자들이 상대 맥에 맡긴 일 */
  work: MacWork[]
}

const NONE: MacSnapshot = { chats: [], projects: [], perms: [] }
let state: Macs = { views: [], data: {}, epoch: {}, terms: {}, work: [] }
let started = false
const subs = new Set<() => void>()

function set(next: Macs): void {
  state = next
  for (const s of subs) s()
}

function putViews(views: MacView[]): void {
  const epoch: Macs['epoch'] = {}
  const data: Macs['data'] = {}
  const terms: Macs['terms'] = {}
  const ask: string[] = []
  for (const v of views) {
    const was = state.views.find((x) => x.id === v.id)
    epoch[v.id] = (state.epoch[v.id] ?? 0) + (v.state === 'online' && was?.state !== 'online' ? 1 : 0)
    // 끊긴 동안에는 알던 목록을 그대로 둔다 (못 누른다). 권한을 끄면 지운다
    if (v.grants?.terminal !== false && state.terms[v.id]) terms[v.id] = state.terms[v.id]
    if (v.state === 'online' && v.grants?.terminal && !(was?.state === 'online' && was.grants?.terminal)) ask.push(v.id)
    if (state.data[v.id]) data[v.id] = state.data[v.id]
    else void window.api.macs.data(v.id).then((d) => d && !state.data[v.id] && putData(v.id, d))
  }
  set({ ...state, views, data, epoch, terms })
  ask.forEach(loadTerms)
}

function loadTerms(id: string): void {
  void window.api.macs.terms(id).then(
    (l) => state.views.some((v) => v.id === id && v.grants?.terminal) && set({ ...state, terms: { ...state.terms, [id]: l } }),
    () => {} // 끊겼으면 다시 붙을 때 받는다
  )
}

function putData(id: string, data: MacSnapshot): void {
  if (!state.views.some((v) => v.id === id)) return
  const had = new Set(state.data[id]?.perms.map((p) => p.id))
  set({ ...state, data: { ...state.data, [id]: data } })
  if (data.perms.some((p) => !had.has(p.id))) setPermCardHidden(false)
}

function start(): void {
  if (started) return
  started = true
  let live = false
  let worked = false
  window.api.macs.onEvent((e) => {
    if (e.k === 'views') {
      live = true
      putViews(e.views)
    } else if (e.k === 'data') putData(e.id, e.data)
    else if (e.k === 'terms') loadTerms(e.id)
    else if (e.k === 'work') {
      worked = true
      set({ ...state, work: e.work })
    }
  })
  void window.api.macs.work().then((work) => !worked && set({ ...state, work }))
  void window.api.macs.views().then((v) => !live && putViews(v))
}

const subscribe = (cb: () => void): (() => void) => {
  start()
  subs.add(cb)
  return () => subs.delete(cb)
}
export const useMacs = (): Macs => useSyncExternalStore(subscribe, () => state)

export const macData = (m: Macs, id: string): MacSnapshot => m.data[id] ?? NONE

/** 칸 열쇠가 가리키는 맥과 대화. 대화는 닫혀 있거나 아직 받지 못했으면 없다 */
export function findMacChat(m: Macs, key: string): { mac: MacView; thread: string; chat?: ChatInfo } | null {
  const k = parseMacPane(key)
  const mac = k?.kind === 'chat' && m.views.find((v) => v.id === k.id)
  if (!k || !mac) return null
  const chat = macData(m, k.id).chats.find((c) => threadOf(c) === k.ref || c.id === k.ref)
  return { mac, thread: k.ref, ...(chat ? { chat } : {}) }
}

/** 같은 폴더의 터미널이 여럿이면 번호를 붙인다 */
export function macTermName(all: MacTermInfo[], t: MacTermInfo): string {
  const n = all.filter((x) => x.folder === t.folder && x.agent === t.agent).findIndex((x) => x.id === t.id)
  return n > 0 ? `${t.folder} ${n + 1}` : t.folder
}

/** 칸 열쇠가 가리키는 상대 맥의 터미널이나 파일 */
export function findMacTool(m: Macs, key: string): { mac: MacView; kind: 'term' | 'files'; ref: string; term?: MacTermInfo; name: string } | null {
  const k = parseMacPane(key)
  const mac = k && m.views.find((v) => v.id === k.id)
  if (!k || !mac || k.kind === 'chat') return null
  if (k.kind === 'files') return { mac, kind: k.kind, ref: k.ref, name: macData(m, mac.id).projects.find((p) => p.id === k.ref)?.name ?? '' }
  const term = m.terms[mac.id]?.find((t) => t.id === k.ref)
  return { mac, kind: k.kind, ref: k.ref, ...(term ? { term } : {}), name: term ? macTermName(m.terms[mac.id], term) : '' }
}

/** 지금 답할 수 있는 상대 맥들의 승인. 끊긴 맥의 것은 이미 처리됐을 수 있어 보이지 않는다 */
export const macPerms = (m: Macs): { mac: MacView; perm: MacPerm }[] => m.views.filter((v) => v.state === 'online').flatMap((mac) => macData(m, mac.id).perms.map((perm) => ({ mac, perm })))

export const MAC_ISSUE: Record<MacIssue, PlainKey> = {
  'tailscale-off': 'macIssueTailscale',
  'mac-off': 'macIssueOff',
  'app-off': 'macIssueApp',
  revoked: 'macIssueRevoked',
  'update-here': 'macIssueUpdate',
  cert: 'macIssueCert',
  'same-mac': 'macIssueSame',
  busy: 'macIssueBusy',
  refused: 'macIssueRefused',
  vault: 'macIssueVault'
}
