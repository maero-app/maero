import type { LogoAgent } from './agent-marks'
import { acpMap, type AcpAgentId } from './acp-agents'
// 첨부 파일 한도와 이름·형식 도우미. 렌더러와 메인이 같이 쓰는 말단 모듈.

export const MAX_ATTACHMENTS = 20
/** 파일 하나 최대 크기(원본). 이미지는 이보다 작아도 아래 이미지 한도를 넘으면 줄인다 */
export const MAX_FILE_BYTES = 25 * 1024 * 1024
/** 이미지는 이 크기를 넘으면 자동으로 줄인다 (Claude API는 base64 5MB 한도) */
export const MAX_IMAGE_BYTES = 3.5 * 1024 * 1024
export const MAX_IMAGE_EDGE = 2000
export const MAX_TOTAL_BYTES = 50 * 1024 * 1024
/** 한 메시지에 실리는 이미지 합계 목표. base64로 16MB라 Claude·Codex·Gemini 요청 크기 한도에 여유가 남는다 */
export const IMAGE_SEND_BUDGET = 12 * 1024 * 1024

export interface ImageLimit {
  /** 한 장 최대 크기 */
  bytes: number
  /** 줄일 때 긴 변 */
  edge: number
  /** 긴 변이 이보다 길면 크기와 상관없이 줄인다 */
  trigger: number
}

/** 함께 보내는 이미지가 n장일 때 한 장의 한도: 3장까지는 지금처럼, 많을수록 더 줄여 합계를 IMAGE_SEND_BUDGET 안에 둔다 */
export function imageLimit(n: number): ImageLimit {
  const bytes = Math.min(MAX_IMAGE_BYTES, Math.floor(IMAGE_SEND_BUDGET / Math.max(1, n)))
  return n > 5 ? { bytes, edge: 1568, trigger: MAX_IMAGE_EDGE } : { bytes, edge: MAX_IMAGE_EDGE, trigger: MAX_IMAGE_EDGE * 2 }
}

const IMAGE_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp'
}
/** 에이전트가 이미지로 직접 볼 수 있는 형식 */
export const IMAGE_MIMES = new Set(Object.values(IMAGE_EXT))

/** 에이전트별 이미지 입력: direct=CLI에 이미지로 직접 전달(모델이 본다), path=파일 경로 안내문만(이미지를 볼 수 있는지는 CLI에 달림) */
/** 메시지 단위 "이미지 생성" 옵션을 지원하는 에이전트 (Claude는 이미지 생성 도구가 없다) */
export const AGENT_IMAGE_GEN: Record<LogoAgent | AcpAgentId, boolean> = { claude: false, codex: true, gemini: true, ...acpMap(() => false) }

export type ImageInput = 'direct' | 'path'
export const AGENT_IMAGE_INPUT: Record<LogoAgent | AcpAgentId, ImageInput> = { claude: 'direct', codex: 'direct', gemini: 'direct', ...acpMap<ImageInput>(() => 'direct') }

export function extOf(name: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(name)
  return m ? m[1].toLowerCase() : ''
}

export function mimeFromName(name: string): string {
  const e = extOf(name)
  return IMAGE_EXT[e] ?? (e === 'pdf' ? 'application/pdf' : 'application/octet-stream')
}

export function isImageMime(mime: string): boolean {
  return IMAGE_MIMES.has(mime)
}

/** 파일 이름을 폴더 안전한 이름으로: 경로 구분자·제어문자 제거, 길이 제한, 확장자 유지 */
export function safeName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+/, '').trim()
  if (!base) return 'file'
  if (base.length <= 80) return base
  const e = extOf(base)
  return base.slice(0, 80 - (e ? e.length + 1 : 0)) + (e ? '.' + e : '')
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1).replace(/\.0$/, '')} GB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
