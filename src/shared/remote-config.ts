import { REMOTE_PORT_DEFAULT } from './identity'

// 원격 접속(폰) 설정: 모드·포트·이름. 렌더러와 main이 함께 쓰는 순수 모듈

/**
 * 접속 모드. 새 모드는 이 목록과 REMOTE_MODES, main의 remote/modes.ts에 한 줄씩 더한다.
 * - tailscale: 기존 방식. Tailscale 주소와 127.0.0.1에만 HTTP, HTTPS는 Tailscale Serve가 맡는다 (공용 토큰 + 짝 맺은 기기)
 * - lan: 자체 HTTPS(로컬 CA). 같은 와이파이·Tailscale 주소에만 열고, 짝 맺은 기기만 받는다
 */
export type RemoteMode = 'tailscale' | 'lan'

export interface RemoteModeInfo {
  id: RemoteMode
  label: string
  description: string
  /** false면 설정에서 고를 수 없다 (준비 중) */
  available: boolean
}

export const REMOTE_MODES: RemoteModeInfo[] = [
  { id: 'tailscale', label: 'Tailscale', description: 'Tailscale Serve가 HTTPS를 맡습니다. 폰에도 Tailscale이 켜져 있어야 합니다. 같은 와이파이 주소로는 열지 않습니다.', available: true },
  { id: 'lan', label: '자체 (같은 와이파이)', description: '마에로가 만든 인증서로 HTTPS를 직접 엽니다. 같은 와이파이에서만 닿습니다.', available: true }
]

export interface RemoteConfig {
  mode: RemoteMode
  /** 자체 모드의 HTTPS 포트. CA 받기용 HTTP 페이지는 port+1 (LAN에서만) */
  port: number
  /** mDNS로 광고할 이름 (비우면 이 맥의 LocalHostName.local). 영문 소문자·숫자·하이픈 */
  mdnsName: string
}

export const DEFAULT_REMOTE_CONFIG: RemoteConfig = { mode: 'tailscale', port: REMOTE_PORT_DEFAULT, mdnsName: '' }

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/

export const isMdnsLabel = (n: string): boolean => LABEL.test(n)

/** 알려진 키만, 맞는 형식만 받는다. 틀린 값은 기존 값(base)을 유지한다 */
export function normalizeRemoteConfig(raw: unknown, base: RemoteConfig = DEFAULT_REMOTE_CONFIG): RemoteConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: RemoteConfig = { ...base }
  const mode = REMOTE_MODES.find((m) => m.id === r.mode)
  if (mode?.available) out.mode = mode.id
  if (typeof r.port === 'number' && Number.isInteger(r.port) && r.port >= 1024 && r.port <= 65534) out.port = r.port
  if (typeof r.mdnsName === 'string') {
    const v = r.mdnsName.trim().toLowerCase().replace(/\.local$/, '')
    if (v === '' || isMdnsLabel(v)) out.mdnsName = v
  }
  return out
}
