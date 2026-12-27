import { stringify } from './base'
import type { GeminiAction } from './gemini-events'

/**
 * Antigravity CLI(agy) `--output-format stream-json`(NDJSON)를 Gemini 어댑터가 쓰는 동작(GeminiAction)으로 바꾼다.
 * 형식은 공식 문서(antigravity.google/docs/cli/headless) 기준이다: init, step_update(ACTIVE/DONE) 여러 개, result 순서.
 * 로그인 전에는 실제 출력을 볼 수 없어 필드 이름을 느슨하게 읽는다.
 * 스트림 상태(이미 시작한 도구, 이미 흘린 텍스트)가 있어 턴마다 새 인스턴스를 쓴다.
 */
const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : 0)

export class AgyEventParser {
  private started = new Set<string>()
  private sawText = false

  parse(m: any): GeminiAction[] {
    if (!m || typeof m !== 'object') return []
    switch (m.event) {
      case 'init':
        return typeof m.conversation_id === 'string' && m.conversation_id
          ? [{ k: 'session', id: m.conversation_id, model: typeof m.init?.model === 'string' ? m.init.model : undefined }]
          : []
      case 'step_update':
        return this.step(m.step_update)
      case 'result':
        return this.result(m.result)
      default:
        return []
    }
  }

  private step(s: any): GeminiAction[] {
    if (!s || typeof s !== 'object') return []
    if (s.step_type === 'agent_response') {
      if (typeof s.text_delta === 'string' && s.text_delta) {
        this.sawText = true
        return [{ k: 'text', text: s.text_delta }]
      }
      return []
    }
    if (s.step_type === 'subagent') return this.subagent(s)
    if (s.step_type !== 'tool') return []
    const id = String(s.step_index ?? s.tool_info?.name ?? s.tool_name ?? '')
    const out: GeminiAction[] = []
    if (!this.started.has(id)) {
      this.started.add(id)
      out.push({ k: 'tool', toolId: id, name: String(s.tool_info?.name ?? s.tool_name ?? '도구'), input: stringify(s.tool_info?.parameters ?? '') })
    }
    if (s.state === 'DONE') {
      const err = s.tool_info?.error
      const output = typeof s.tool_info?.output === 'string' ? s.tool_info.output : s.tool_info?.output != null ? stringify(s.tool_info.output) : ''
      out.push({ k: 'tool-result', toolId: id, status: err ? 'failed' : 'done', output: output || (err ? String(err.message ?? '도구 오류') : '') })
    }
    return out
  }

  /**
   * 하위 에이전트 호출 (agy 1.6.1 실측): step_type "subagent", tool_name "invoke_subagent",
   * subagent_info.subagents[{role, initial_prompt, conversation_id?(DONE에만), log_uri?}]. 도구 노드로 바꾸고,
   * 결과 글에 하위 대화 id를 남겨 이미지 한도 판단(agy-image-quota.subagentIds)이 하위 기록을 찾게 한다.
   */
  private subagent(s: any): GeminiAction[] {
    const subs: any[] = Array.isArray(s.subagent_info?.subagents) && s.subagent_info.subagents.length ? s.subagent_info.subagents : [{}]
    const name = String(s.tool_name ?? 'invoke_subagent')
    const out: GeminiAction[] = []
    subs.forEach((sub, k) => {
      const id = `${s.step_index ?? name}${k ? `.${k}` : ''}`
      if (!this.started.has(id)) {
        this.started.add(id)
        out.push({ k: 'tool', toolId: id, name, input: stringify({ Prompt: typeof sub?.initial_prompt === 'string' ? sub.initial_prompt : '', ...(sub?.role ? { Role: sub.role } : {}) }) })
      }
      if (s.state === 'DONE') {
        const cid = typeof sub?.conversation_id === 'string' ? sub.conversation_id : ''
        out.push({ k: 'tool-result', toolId: id, status: cid ? 'done' : 'failed', output: cid ? `Created the following subagent: ${JSON.stringify({ conversationId: cid, role: sub.role ?? '' })}` : '하위 에이전트를 만들지 못했습니다' })
      }
    })
    return out
  }

  private result(r: any): GeminiAction[] {
    if (!r || typeof r !== 'object') return []
    const out: GeminiAction[] = []
    const ok = r.status === 'SUCCESS'
    // 델타가 하나도 없었으면 최종 응답 본문으로 대신한다
    if (!this.sawText && typeof r.response === 'string' && r.response) out.push({ k: 'text', text: r.response })
    if (!ok && r.error) out.push({ k: 'error', message: String(r.error), fatal: true })
    const u = r.usage || {}
    out.push({ k: 'result', ok, inputTokens: num(u.input_tokens), outputTokens: num(u.output_tokens), cachedTokens: num(u.cache_read_tokens), totalTokens: num(u.total_tokens) })
    return out
  }
}

/** 로그인 전 agy가 내는 안내 (비대화형에서도 URL을 찍고 60초 기다린다) */
export function isAgyAuthError(text: string): boolean {
  return /Authentication required|not signed in|authentication failed or timed out|authentication interrupted/i.test(text)
}

/** 구독 계정 자격 확인 실패. 위치(국가) 문제와 계정 검증(VALIDATION_REQUIRED) 문제가 같은 문구로 나온다 */
export function isAgyEligibilityError(text: string): boolean {
  return /Eligibility check failed|VALIDATION_REQUIRED|not eligible for Antigravity/i.test(text)
}

export const AGY_ELIGIBILITY_HINT =
  'agy 계정 자격 확인에 실패했습니다 (Eligibility check failed). 문구에 location이 있으면 Google 계정의 국가 연결(policies.google.com/country-association-form)을 확인하고, "Verify your account"면 로그인 때 나온 검증 URL을 브라우저에서 완료한 뒤 다시 시도하세요. 알려진 이슈: github.com/google-antigravity/antigravity-cli #1521 #1595.'
