// 연결한 다른 맥(기기 종류 mac)이 이 맥에서 할 수 있는 일. 폰보다 좁다: 대화, 멈춤, 첨부, 이번만 허용과 거부.
// 허용 목록이라 새 RPC·경로·이벤트는 저절로 막힌다. 파일 보기, 터미널, 일 받기(GRANTED)는 이 맥의 사용자가 그 기기에 켜 준 동안만 열린다.
// 일 받기(work.*)로 온 것은 work-in.ts가 자기가 맡긴 일만 다룬다. 승인 응답, 파일, 터미널은 그 묶음에 없다.
import type { MacGrants, ServerInfo } from '@shared/mac-remote'
import type { MacGrant, PermissionRequest } from '@shared/types'

/** 이 맥이 할 수 있는 것. 클라이언트는 여기 없는 기능을 숨긴다 */
export const FEATURES = ['chat', 'new', 'open', 'attach', 'approve', 'slash', 'queue', 'orchestrator'] as const

/** 말이 바뀌면 올린다. min: 이 맥에 붙을 수 있는 가장 낮은 판 */
export const PROTO = 1
export const PROTO_MIN = 1

/** grants: 붙은 맥에 켜 준 것. 폰에는 없다 */
export const serverInfo = (name: string, version: string, grants?: MacGrants): ServerInfo => ({ app: 'maero', version, name, proto: PROTO, min: PROTO_MIN, features: [...FEATURES], ...(grants ? { grants } : {}) })

const RPC = new Set([
  'server.info', 'projects.list', 'profiles.list', 'agents.list',
  'chat.list', 'chat.history', 'chat.page', 'chat.slash', 'chat.new', 'chat.send', 'chat.enqueue', 'chat.stop', 'chat.close',
  'chat.queue', 'chat.queueRemove', 'chat.queueSendNow', 'chats.list', 'chats.open', 'history.list', 'history.open', 'perm.pending',
  'device.leave'
])
/** 따로 켜 준 동안만 받는 것 */
const GRANTED: Record<string, MacGrant> = {
  'files.list': 'files', 'files.read': 'files',
  'term.list': 'terminal', 'term.open': 'terminal', 'term.attach': 'terminal', 'term.detach': 'terminal', 'term.write': 'terminal', 'term.ack': 'terminal', 'term.size': 'terminal', 'term.end': 'terminal',
  'work.start': 'work', 'work.send': 'work', 'work.sync': 'work', 'work.stop': 'work', 'work.close': 'work'
}
export const grantOf = (method: string): MacGrant | null => (Object.hasOwn(GRANTED, method) ? GRANTED[method] : null)
/** 비밀값·숫자 비밀번호·보여 주기 카드: 있다는 것만 알린다. 내용은 이 맥이나 폰에서만 본다 */
const COUNT_ONLY = new Set(['secret.pending', 'pin.pending', 'show.pending'])
const EVENTS = new Set(['chat:event', 'chat:info', 'chat:activity', 'chat:closed', 'chat:queue', 'perm:request', 'perm:resolved'])
/** 바뀌었다는 것만 알리는 이벤트 */
const BARE = new Set(['chats:changed', 'projects:changed', 'history:changed', 'profiles:changed', 'secret:request', 'secret:resolved', 'pin:request', 'pin:claimed', 'pin:resolved', 'show:request', 'show:resolved'])

export class MacScopeError extends Error {
  readonly code = 'mac-scope'
  constructor() {
    super('연결한 다른 맥에서는 할 수 없는 일이에요. 이 맥이나 폰에서 해 주세요')
  }
}

/** 켜 주지 않았거나 그사이 껐다 */
export class MacGrantError extends Error {
  readonly code = 'mac-grant'
  constructor() {
    super('상대 맥에서 이 기능을 켜 주지 않았어요')
  }
}

/** 위험한 승인을 켜 주지 않은 맥에서 온 허용 */
export class MacApproveError extends Error {
  readonly code = 'mac-approve'
  constructor() {
    super('위험한 승인은 그 맥이나 폰에서 허용해 주세요')
  }
}

/** 받지 않는 요청이면 던진다. can: 지금 켜져 있는가 */
export function checkMacRpc(method: string, args: unknown[], can: (what: MacGrant) => boolean = () => false): void {
  const g = grantOf(method)
  if (g) {
    if (!can(g)) throw new MacGrantError()
    return
  }
  if (RPC.has(method) || COUNT_ONLY.has(method)) return
  if (method === 'perm.respond' && (args[1] === 'once' || args[1] === 'deny')) return
  throw new MacScopeError()
}

/** risk: 이 맥이 본 위험. 보내는 쪽은 이것으로 버튼을 막아 보일 뿐이고, 막는 것은 server.ts다 */
export type MacRisk = (p: PermissionRequest) => boolean
const mark = (p: PermissionRequest, risk: MacRisk) => ({ ...p, risk: risk(p) })

export const macResult = (method: string, r: unknown, risk: MacRisk = () => true): unknown => (method === 'perm.pending' && Array.isArray(r) ? r.map((p) => mark(p, risk)) : COUNT_ONLY.has(method) ? (Array.isArray(r) ? r.map(() => ({})) : []) : r)

/** 보내지 않을 이벤트면 null */
export const macEvent = (channel: string, args: unknown[], risk: MacRisk = () => true): unknown[] | null => (channel === 'perm:request' ? [mark(args[0] as PermissionRequest, risk)] : EVENTS.has(channel) ? args : BARE.has(channel) ? [] : null)

export const macHttp = (method: string, path: string): boolean =>
  (method === 'GET' && (path === '/api/status' || path.startsWith('/api/image/') || path.startsWith('/api/file/') || path.startsWith('/api/attach/'))) ||
  ((method === 'POST' || method === 'DELETE') && path === '/api/attach') ||
  (method === 'POST' && path === '/api/logout')
