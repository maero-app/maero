import type { RemoteMode } from '@shared/remote-config'

/** 모드마다 서버가 어떻게 열리고 누구를 받는지. 새 모드는 여기에 한 줄 더한다 */
export interface ModePolicy {
  /** 이 서버가 HTTPS를 직접 연다 (로컬 CA 인증서) */
  tls: boolean
  /** tailscale=Tailscale 주소만(암호화는 Tailscale이 맡는다), ifaces=Tailscale·사설 LAN 주소마다. 모든 주소(0.0.0.0)에 여는 모드는 없다 */
  bind: 'tailscale' | 'ifaces'
  /** 공용 접속 토큰(QR #t=) 로그인 허용. 자체 모드는 짝 맺은 기기만 받는다 */
  legacyToken: boolean
  /** Tailscale Serve용 127.0.0.1 리스너 (MagicDNS Host만) */
  tailscaleServe: boolean
  /** Bonjour로 _https._tcp 서비스와 <이름>.local 광고 */
  mdns: boolean
  /** CA 받기 페이지(HTTP, port+1)를 LAN 주소에만 연다 */
  bootstrap: boolean
}

const POLICIES: Record<RemoteMode, ModePolicy> = {
  // HTTP라서 일반 LAN에는 열지 않는다. 같은 와이파이 접속은 HTTPS인 lan 모드로
  tailscale: { tls: false, bind: 'tailscale', legacyToken: true, tailscaleServe: true, mdns: false, bootstrap: false },
  lan: { tls: true, bind: 'ifaces', legacyToken: false, tailscaleServe: false, mdns: true, bootstrap: true }
}

export const modePolicy = (m: RemoteMode): ModePolicy => POLICIES[m] ?? POLICIES.tailscale
