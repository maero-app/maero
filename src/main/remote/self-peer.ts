import { execFile } from 'node:child_process'
import { networkInterfaces } from 'node:os'
import type { IncomingMessage } from 'node:http'
import type { Socket } from 'node:net'
import { normalizeIp } from './net'

/**
 * 폰 화면에 붙은 상대가 이 맥에서 도는 프로그램인가. 원격 토큰을 손에 넣은 셸이 폰인 척 승인하는 길을 막는 데 쓴다.
 * - 출발지가 이 맥의 LAN·Tailscale 주소면 self.
 * - 127.0.0.1이면 연결의 반대쪽 주인을 lsof로 본다. 같은 사용자의 프로그램이면 self.
 *   Tailscale Serve(root로 도는 tailscaled)는 lsof에 우리 쪽 소켓만 보인다. 이때는 other.
 * - 확실하지 않으면 unknown: 부르는 쪽이 승인만 거부한다.
 * 등록된 폰의 토큰이나 접속 방식은 바꾸지 않는다.
 */
export type Peer = 'self' | 'other' | 'unknown'

const TAILSCALE = '=anchor apple generic and certificate leaf[subject.OU] = "W5364U7YZB"'

const run = (cmd: string, args: string[]): Promise<{ code: number | string; out: string }> =>
  new Promise((r) => execFile(cmd, args, { timeout: 5000, maxBuffer: 1024 * 1024 }, (e, out) => r({ code: e ? (e.code ?? 'killed') : 0, out: String(out) })))

/** lsof -FpnT 출력에서 우리 소켓의 상태와 반대쪽 프로세스 (못 보면 peer 없음) */
export function parseLsof(out: string, local: string, remote: string, self: number): { ours: string | null; peer: number | null } {
  let pid = 0
  let name = ''
  let ours: string | null = null
  let peer: number | null = null
  for (const l of out.split('\n')) {
    if (l[0] === 'p') pid = Number(l.slice(1))
    else if (l[0] === 'f') name = ''
    else if (l[0] === 'n') name = l.slice(1)
    if (l[0] === 'n' && name === `${remote}->${local}`) peer = pid
    if (l.startsWith('TST=') && pid === self) ours = ours === 'ESTABLISHED' ? ours : l.slice(4)
  }
  return { ours, peer }
}

export async function loopbackPeer(s: Pick<Socket, 'localPort' | 'remotePort'>, exec = run): Promise<Peer> {
  const local = `127.0.0.1:${s.localPort}`
  const remote = `127.0.0.1:${s.remotePort}`
  for (let i = 0; i < 2; i++) {
    const r = await exec('/usr/sbin/lsof', ['-nP', '-a', `-iTCP@127.0.0.1:${s.remotePort}`, '-FpfnT'])
    const { ours, peer } = parseLsof(r.out, local, remote, process.pid)
    if (peer) return (await exec('/usr/bin/codesign', ['-v', `-R${TAILSCALE}`, String(peer)])).code === 0 ? 'other' : 'self'
    // 반대쪽이 이미 끊고 사라졌으면 우리 소켓이 ESTABLISHED가 아니다: 다른 사용자의 연결로 착각하지 않는다
    if (ours === 'ESTABLISHED') return 'other'
  }
  return 'unknown'
}

const cache = new WeakMap<Socket, Promise<Peer>>()

export function selfPeer(req: IncomingMessage): Promise<Peer> {
  const mine = new Set(Object.values(networkInterfaces()).flatMap((l) => (l ?? []).filter((a) => !a.internal).map((a) => a.address)))
  // Serve를 거쳐 자기 자신에게 돌아온 요청
  const via = String(req.headers['x-forwarded-for'] ?? '').split(',').map((x) => normalizeIp(x.trim()))
  const ip = normalizeIp(req.socket.remoteAddress)
  if (mine.has(ip) || via.some((x) => mine.has(x))) return Promise.resolve('self')
  if (ip !== '127.0.0.1') return Promise.resolve(ip ? 'other' : 'unknown')
  let p = cache.get(req.socket)
  if (!p) cache.set(req.socket, (p = loopbackPeer(req.socket).catch(() => 'unknown' as const)))
  return p
}

/** 이 맥에서 연 폰 화면이 부를 수 있는 것: 보기와 거부뿐. 새 RPC는 저절로 막힌다 */
const SELF_OK = new Set([
  'chat.list', 'chat.history', 'chat.page', 'chat.queue', 'chat.slash', 'history.list', 'chats.list', 'usage.get', 'resource.get', 'perm.pending', 'perm.modes', 'models.list', 'agents.list',
  'ui.prefs', 'ui.metrics', 'ui.visible', 'session.unread', 'snippets.list', 'secret.pending',
  'lock.state', 'lock.use', 'lock.leave', 'lock.lock'
])
export const SELF_MESSAGE = '이 맥에서 연 폰 화면으로는 승인하거나 보낼 수 없어요. 마에로 창에서 해 주세요'
export const UNSURE_MESSAGE = '어디서 온 연결인지 확인하지 못해 승인하지 않았어요. 앱을 다시 열거나 마에로 창에서 해 주세요'

/** 승인이거나 승인 방식·절대 규칙을 바꾸거나 지난 대화를 다른 계정이나 AI로 보내거나 앱을 다시 시작하는 요청인가 (거부·취소는 아니다) */
export const isApproval = (method: string, args: unknown[]): boolean => (method === 'perm.respond' && args[1] !== 'deny') || method === 'secret.submit' || (method.startsWith('pin.') && method !== 'pin.pending' && method !== 'pin.cancel') || method === 'show.open' || method === 'show.reveal' || method === 'perm.setMode' || method === 'perm.setAsk' || method === 'rules.save' || method === 'rules.setEvery' || method === 'account.switch' || method === 'chat.switchAgent' || method === 'chat.moveNow' || method === 'app.restart'

/** 막을 이유. null이면 통과 */
export async function peerBlock(peer: Promise<Peer>, method: string, args: unknown[]): Promise<string | null> {
  if (SELF_OK.has(method) || (method === 'perm.respond' && args[1] === 'deny')) return null
  const p = await peer
  return p === 'self' ? SELF_MESSAGE : p === 'unknown' && isApproval(method, args) ? UNSURE_MESSAGE : null
}
