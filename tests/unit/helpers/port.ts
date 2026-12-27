// 시험용 포트. 무작위 숫자를 그냥 쓰면 이미 떠 있는 다른 서버의 답을 받을 수 있다 (RemoteServer.start는 포트를 못 열어도 던지지 않는다).
// 프로세스마다 다른 구간에서 실제로 열어 본 포트만 주고, openServer는 못 열었으면 바로 실패한다. 포트마다 바로 다음 번호도 비어 있다 (자체 도메인 모드의 CA 페이지).
import net from 'node:net'
import type { RemoteServer } from '../../../src/main/remote/server'

const SPAN = 96
/** 운영체제가 나가는 연결에 쓰는 49152 이상은 피한다 */
const base = 20000 + (process.pid % 300) * SPAN

const canOpen = (port: number, host: string) =>
  new Promise<boolean>((done) => {
    const s = net.createServer()
    s.once('error', () => done(false))
    s.listen(port, host, () => s.close(() => done(true)))
  })
/** macOS는 0.0.0.0과 127.0.0.1을 따로 열어 주므로 둘 다 본다 */
export const isFree = async (port: number): Promise<boolean> => (await canOpen(port, '127.0.0.1')) && (await canOpen(port, '0.0.0.0'))

const pool: number[] = []
for (let p = base; p < base + SPAN; p += 2) if ((await isFree(p)) && (await isFree(p + 1))) pool.push(p)

export function freePort(): number {
  const p = pool.shift()
  if (!p) throw new Error('시험용 빈 포트를 다 썼다')
  return p
}

export async function openServer(srv: Pick<RemoteServer, 'start' | 'stop' | 'status'>): Promise<void> {
  await srv.start()
  const { error } = srv.status()
  // 127.0.0.1을 주소로 준 시험은 Tailscale용 루프백을 한 번 더 열려다 실패한다. 첫 번째가 열렸으면 우리 서버가 답하므로 괜찮다
  const { servers, loopback } = srv as unknown as { servers: Map<string, unknown>; loopback?: unknown }
  if (!error || (!error.includes('이미 사용 중') && (servers.size || loopback))) return
  await srv.stop()
  throw new Error(`시험 서버를 열지 못했다: ${error}`)
}
