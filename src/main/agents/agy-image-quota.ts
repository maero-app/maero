import { parseGeminiQuotaError } from './gemini-events'

/**
 * agy(Antigravity CLI) 이미지 생성 한도 초과 감지 (순수 함수: 프로세스 없이 테스트한다).
 *
 * 실제 사례 (~/.gemini/antigravity-cli/brain/<하위 에이전트 id>/.system_generated/logs/transcript.jsonl):
 *   메인 agy가 invoke_subagent(Prompt)로 이미지 하위 에이전트를 띄우고, 하위 에이전트가 generate_image(Prompt, ImagePaths, AspectRatio)를 부른다.
 *   한도가 차면 그 단계가 status ERROR, error =
 *   "image generation quota exceeded, try again later: transport error (ResourceExhausted, HTTP 429): You have exhausted your
 *    capacity on this model. Your quota will reset after 2h47m0s.: RESOURCE_EXHAUSTED (code 429): ..."
 *   메인 대화에는 하위 에이전트의 send_message 요약("RESOURCE_EXHAUSTED, HTTP 429 ...")과 최종 답 글만 남는다.
 * 일반(텍스트 모델) 한도 초과는 "image generation quota exceeded" 접두어 없이 RESOURCE_EXHAUSTED/429만 나온다.
 * 한도와 다른 실패: "image failed to generate: no image generated in response" (내용 필터 등)
 * 메인 stream-json에서 invoke_subagent는 step_type "tool"이 아니라 "subagent"로 온다 (agy-events.ts가 도구 노드로 바꾼다).
 */

/** 이미지 도구가 직접 내는 한도 초과 접두어 (가장 확실한 신호) */
const IMAGE_QUOTA_RE = /image generation quota exceeded/i
/** 한도 초과 표지 (모델이 풀어 쓴 글까지) */
const QUOTA_RE = /RESOURCE_EXHAUSTED|ResourceExhausted|HTTP 429|code 429|exhausted your capacity|quota (?:exceeded|exhausted)|할당량\s*(?:초과|제한|소진)|한도\s*(?:초과|소진)/i
/** 이미지 관련 표지 */
const IMAGE_RE = /generate_image|image|이미지|그림/i

export type QuotaKind = 'image' | 'text'

/** 한도가 아닌 이유로 그림이 안 나온 실패 (내용 필터 등) */
const NO_IMAGE_RE = /no image generated|image failed to generate/i

/** generate_image가 한도 초과가 아닌 이유로 그림 없이 끝났는지 (내용 필터 가능) */
export function isNoImageError(text: string): boolean {
  return !!text && NO_IMAGE_RE.test(text) && classifyAgyQuota(text) === null
}

/**
 * 오류·도구 출력 글이 한도 초과인지, 그렇다면 이미지 한도인지 텍스트(모델) 한도인지.
 * 한도 초과가 아니면 null. 이미지 접두어가 없으면 텍스트 한도로 본다 (오류문 자체에는 이미지 단어가 없다).
 */
export function classifyAgyQuota(text: string): QuotaKind | null {
  if (!text) return null
  if (IMAGE_QUOTA_RE.test(text)) return 'image'
  return parseGeminiQuotaError(text).exhausted || QUOTA_RE.test(text) ? 'text' : null
}

/**
 * 메인 agy의 답 글(하위 에이전트 보고를 옮겨 적은 글)이 이미지 한도 초과를 말하는지.
 * 글은 모델이 쓴 것이라 오탐 위험이 있으니, 이번 턴에 이미지 도구(하위 에이전트·generate_image)를 실제로 쓴 경우에만 호출한다.
 */
export function textReportsImageQuota(text: string): boolean {
  if (!text) return false
  if (IMAGE_QUOTA_RE.test(text)) return true
  return QUOTA_RE.test(text) && IMAGE_RE.test(text)
}

/** 그림을 새로 그려 달라는 요청 (동작까지 있어야 한다: "이미지 생성 한도"는 아니다) */
const DRAW_ACT_RE = /그려\s*(?:줘|주|봐|달라)|(?:이미지|사진|그림|일러스트|컷)[^\n.]{0,10}(?:생성해|만들어|뽑아)\s*(?:줘|주|봐|달라)|\b(?:draw|sketch)\b|\b(?:generate|create|make)\s+(?:[\w-]+\s+){0,5}(?:image|picture|photo|illustration)\b/i
/** 있는 그림을 고쳐 달라는 요청 */
const EDIT_ACT_RE = /(?:보정|수정|편집|리터치|합성)\s*(?:을|를|좀)?\s*해|(?:고쳐|바꿔|지워)\s*(?:줘|주)|\b(?:retouch|inpaint)\b|\b(?:edit|fix|change)\s+(?:[\w-]+\s+){0,5}(?:image|picture|photo|background)\b/i
/** 코드 작업 표지 (그림 관련 코드를 짜 달라는 말과 구분) */
const CODE_RE = /코드|함수|스크립트|구현|엔드포인트|클라이언트|\b(?:code|function|script|endpoint|sdk)\b/i
/** 한도·실패를 묻는 말 */
const ASK_WHY_RE = /왜(?!곡)|어떻게|얼마|언제|한도|할당량|쿼터|\b(?:why|quota)\b/i

/**
 * 에이전트가 도구를 부르지 않고 말로만 "한도 초과"라고 끝낸 턴에서, 사용자 글이 실제 이미지 요청이었는지.
 * 좁게 본다: 묻는 말·코드 이야기는 null. imageMode는 입력창의 이미지 생성 버튼.
 */
export function imageRequestKind(text: string, imageMode = false): 'draw' | 'edit' | null {
  const t = (text || '').trim()
  if (!t || ASK_WHY_RE.test(t.slice(0, 200)) || (!imageMode && CODE_RE.test(t))) return null
  if (DRAW_ACT_RE.test(t)) return 'draw'
  if (EDIT_ACT_RE.test(t)) return 'edit'
  return imageMode ? 'draw' : null
}

/** 답 글이 내용(안전 정책) 때문에 못 만든다고도 말하는지. 이런 턴은 말만 보고 한도 초과로 알리지 않는다 */
export function textMentionsRefusal(text: string): boolean {
  return /안전|정책|필터|거절|safety|policy|policies|prohibited/i.test(text)
}

/** 초기화까지 남은 ms (오류문에 "reset after 2h47m0s"가 있으면) */
export function quotaResetMs(text: string): number | null {
  return parseGeminiQuotaError(text).resetInMs
}

/** 한도 초과로 실패한 이미지 요청 하나 */
export interface ImageJob {
  prompt: string
  refs: string[]
  aspect?: string
  /** 프롬프트를 어디서 얻었는지: generate_image 인자 / invoke_subagent 지시문 / 사용자 원문 */
  source: 'generate_image' | 'subagent' | 'user'
}

/** agy 도구 인자 값은 JSON 문자열로 한 번 더 싸여 올 때가 있다 ("\"3:4\"", "[\"/a.png\"]") */
function unwrap(v: unknown): unknown {
  if (typeof v !== 'string') return v
  const t = v.trim()
  if (!/^["[{]/.test(t)) return v
  try {
    return JSON.parse(t)
  } catch {
    return v
  }
}

function argsOf(input: unknown): Record<string, unknown> {
  let o = input
  if (typeof o === 'string') {
    try {
      o = JSON.parse(o)
    } catch {
      return {}
    }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return {}
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) out[k.toLowerCase()] = unwrap(v)
  return out
}

const ASPECTS = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'])

/**
 * agy의 transcript.jsonl은 긴 도구 인자를 잘라 "<truncated 270 bytes>"를 붙여 적는다 (원문은 transcript_full.jsonl).
 * 잘린 표지를 프롬프트에 그대로 넣지 않도록 떼어 낸다.
 */
const TRUNC_RE = /\s*<truncated \d+ (?:bytes|chars|characters)>\s*$/i
export const isTruncatedArg = (v: string): boolean => TRUNC_RE.test(v)
const untrunc = (v: string): string => v.replace(TRUNC_RE, '').trim()

/** 그림을 그리는 도구 이름: agy generate_image, gemini CLI nanobanana 확장(generate_image·edit_image·restore_image 등, mcp 접두어 포함) */
export function isImageToolName(name: string): boolean {
  return /(?:^|[_.:])(?:generate|edit|restore)_image$|nanobanana/i.test(name || '')
}

const absPaths = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).filter((p): p is string => typeof p === 'string' && p.startsWith('/'))

/** generate_image 도구 인자(Prompt, ImagePaths, AspectRatio; nanobanana는 prompt, file/files)를 작업으로. 프롬프트가 없으면 null */
export function jobFromGenerateImage(input: unknown): ImageJob | null {
  const a = argsOf(input)
  const prompt = typeof a.prompt === 'string' ? untrunc(a.prompt) : ''
  if (!prompt) return null
  const refs = [...new Set([...absPaths(a.imagepaths), ...absPaths(a.files), ...absPaths(a.file), ...absPaths(a.images)])]
  const aspect = typeof a.aspectratio === 'string' && ASPECTS.has(a.aspectratio) ? a.aspectratio : undefined
  return { prompt, refs, ...(aspect ? { aspect } : {}), source: 'generate_image' }
}

/** invoke_subagent 도구 인자의 지시문 (Prompt) */
export function subagentPrompt(input: unknown): string {
  const a = argsOf(input)
  return typeof a.prompt === 'string' ? a.prompt.trim() : ''
}

/** invoke_subagent 도구 출력 "Created the following subagent: { "conversationId": "..." }"에서 하위 대화 id (conversation_id 표기도) */
export function subagentIds(output: string): string[] {
  if (!output || !/subagent/i.test(output)) return []
  return [...new Set([...output.matchAll(/"conversation(?:Id|_id)"\s*:\s*"([\w-]{8,80})"/g)].map((m) => m[1]))]
}

/** 하위 에이전트 기록에서 읽은 이미지 결과 */
export interface TranscriptImageResult {
  /** 한도 초과로 실패한 요청 */
  jobs: ImageJob[]
  /** 한도 초과 오류문 */
  error: string
  /** 그 오류 단계의 시각 (ms, 기록의 created_at). 초기화 시각 계산용 */
  errorAt?: number
  succeeded: number
  /** 한도가 아닌 이유로 그림 없이 끝난 generate_image (내용 필터 등) */
  blocked: number
  /** 결과 단계가 아직 기록되지 않은 generate_image (기록이 늦게 써지는 중) */
  pending: number
}

/**
 * 하위 에이전트 대화 기록(transcript.jsonl)에서 generate_image 결과들.
 * 각 단계 줄: {step_index, type, status, created_at, tool_calls?:[{name,args}], error?}. 도구 호출 다음의 GENERIC 단계가 그 호출의 결과다
 * (첫 단계 SYSTEM_MESSAGE는 메인이 보낸 지시문이라 결과가 아니다). 한도 초과 오류 → jobs, "no image generated" → blocked,
 * 결과 단계가 아직 없으면 pending (턴 끝에 기록이 덜 써졌을 수 있다).
 */
export function imageQuotaJobsFromTranscript(jsonl: string): TranscriptImageResult {
  const jobs: ImageJob[] = []
  let pending: ImageJob[] = []
  let error = ''
  let errorAt: number | undefined
  let succeeded = 0
  let blocked = 0
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue
    let o: any
    try {
      o = JSON.parse(line)
    } catch {
      continue
    }
    if (!o || typeof o !== 'object') continue
    const tcs = Array.isArray(o.tool_calls) ? o.tool_calls : []
    const gens = tcs.filter((c: any) => c && c.name === 'generate_image')
    if (gens.length) {
      pending = gens.map((c: any) => jobFromGenerateImage(c.args)).filter((j: ImageJob | null): j is ImageJob => !!j)
      continue
    }
    if (!pending.length || o.source === 'SYSTEM' || o.type === 'PLANNER_RESPONSE') continue
    const err = typeof o.error === 'string' ? o.error : ''
    const job = pending.shift()!
    if (o.status === 'ERROR' && classifyAgyQuota(err) === 'image') {
      error = err
      const at = Date.parse(o.created_at)
      errorAt = isFinite(at) ? at : undefined
      jobs.push(job)
    } else if (o.status === 'ERROR' && isNoImageError(err)) blocked++
    else if (o.status === 'DONE') succeeded++
  }
  return { jobs, error, ...(errorAt !== undefined ? { errorAt } : {}), succeeded, blocked, pending: pending.length }
}
