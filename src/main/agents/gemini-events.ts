import { stringify } from './base'

/** Gemini CLI `--output-format stream-json`의 줄 하나를 IDE가 쓰는 동작으로 바꾼다 (순수 함수: 프로세스 없이 테스트한다) */
export type GeminiAction =
  | { k: 'session'; id: string; model?: string }
  | { k: 'text'; text: string }
  | { k: 'tool'; toolId: string; name: string; input: string }
  | { k: 'tool-result'; toolId: string; status: 'done' | 'failed'; output: string }
  | { k: 'error'; message: string; fatal: boolean }
  | { k: 'result'; ok: boolean; inputTokens: number; outputTokens: number; cachedTokens: number; totalTokens: number }

const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : 0)

export function parseGeminiEvent(m: any): GeminiAction[] {
  if (!m || typeof m !== 'object') return []
  switch (m.type) {
    case 'init':
      return typeof m.session_id === 'string' ? [{ k: 'session', id: m.session_id, model: typeof m.model === 'string' ? m.model : undefined }] : []
    case 'message':
      // 사용자 메시지는 에코일 뿐이다. 어시스턴트 조각만 쓴다
      return m.role === 'assistant' && typeof m.content === 'string' && m.content ? [{ k: 'text', text: m.content }] : []
    case 'tool_use':
      return [{ k: 'tool', toolId: String(m.tool_id ?? ''), name: String(m.tool_name ?? '도구'), input: stringify(m.parameters ?? '') }]
    case 'tool_result': {
      const failed = m.status === 'error'
      const out = typeof m.output === 'string' && m.output ? m.output : failed ? String(m.error?.message ?? '도구 오류') : ''
      return [{ k: 'tool-result', toolId: String(m.tool_id ?? ''), status: failed ? 'failed' : 'done', output: out }]
    }
    case 'error':
      // severity가 warning이면 턴을 막지 않는 알림이다
      return [{ k: 'error', message: String(m.message ?? stringify(m)), fatal: m.severity !== 'warning' }]
    case 'result': {
      const s = m.stats || {}
      return [{ k: 'result', ok: m.status !== 'error', inputTokens: num(s.input_tokens), outputTokens: num(s.output_tokens), cachedTokens: num(s.cached), totalTokens: num(s.total_tokens) }]
    }
    default:
      return []
  }
}

/** 로그인 전 CLI가 내는 안내인지 */
export function isGeminiAuthError(text: string): boolean {
  return /Please set an Auth method|GEMINI_API_KEY|GOOGLE_GENAI_USE|Failed to login|not authenticated|authentication (is )?required/i.test(text)
}

/** 쿼터 소진 오류인지, 그리고 오류문에 초기화까지 남은 시간이 있으면 그 ms */
export function parseGeminiQuotaError(text: string): { exhausted: boolean; resetInMs: number | null } {
  const exhausted = /RESOURCE_EXHAUSTED|exhausted your (capacity|quota|daily)|quota (exceeded|exhausted)|\b429\b/i.test(text)
  if (!exhausted) return { exhausted: false, resetInMs: null }
  // 예: "Your quota will reset after 12h3m5s" / "reset after 45s"
  const m = /reset(?:s)? (?:in|after) ((?:\d+h)?(?:\d+m)?(?:\d+(?:\.\d+)?s)?)/i.exec(text)
  if (!m || !m[1]) return { exhausted: true, resetInMs: null }
  const h = /(\d+)h/.exec(m[1])
  const mi = /(\d+)m/.exec(m[1])
  const s = /(\d+(?:\.\d+)?)s/.exec(m[1])
  const ms = ((h ? +h[1] : 0) * 3600 + (mi ? +mi[1] : 0) * 60 + (s ? +s[1] : 0)) * 1000
  return { exhausted: true, resetInMs: ms > 0 ? ms : null }
}
