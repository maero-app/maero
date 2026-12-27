import { spawn } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { BIN } from '../paths'
import { geminiBackend } from '../gemini-backend'
import { guardSpawn } from '../shell-guard'
import { privatePaths } from '../private-paths'
import { attachDir, attachmentNote } from '../attachments'
import { addImageRoot, agyBrainRoot, checkImage, geminiImageRoots, mentionsImage } from '../gen-images'
import type { AttachmentRef, MessageSource } from '@shared/types'
import { sessionRulesUpdate } from '@shared/session-rules'
import { isAgyModel } from '@shared/models'
import { ChatSession } from './base'
import { type GeminiAction, isGeminiAuthError, parseGeminiEvent, parseGeminiQuotaError } from './gemini-events'

/** 장수 상한은 없다. Gemini가 결과를 스스로 검수하며 같은 그림을 다시 그려 한도를 소모하는 것만 막는다 */
const IMAGE_CAP_NOTE = '[이미지 규칙] 이미지는 사용자가 요청한 장수만큼만 생성한다. 만든 이미지를 스스로 검수해 같은 그림을 다시 그리거나 v2·v3 같은 변형본을 만들지 않는다. 고칠 점이 보이면 다시 그리지 말고 답변에 적는다. API 키를 직접 다루거나 REST로 직접 호출하지 않는다.\n\n'
import { AGY_ELIGIBILITY_HINT, AgyEventParser, isAgyAuthError, isAgyEligibilityError } from './agy-events'
import { type ImageJob, classifyAgyQuota, imageQuotaJobsFromTranscript, imageRequestKind, isImageToolName, isNoImageError, jobFromGenerateImage, quotaResetMs, subagentIds, subagentPrompt, textMentionsRefusal, textReportsImageQuota } from './agy-image-quota'

/** 턴이 끝났는데 하위 에이전트 기록이 덜 써졌을 때 다시 읽는 간격·횟수 (실측: 마지막 단계 뒤 약 3초에 파일이 갱신됨) */
const TRANSCRIPT_WAIT_MS = 1500
const TRANSCRIPT_RETRIES = 3

/** 한 턴 동안 이미지 한도 초과 판단에 쓰는 기록 */
interface ImageTurn {
  /** 사용자 원문과 첨부 이미지 (다른 프롬프트를 못 찾았을 때) */
  userText: string
  userRefs: string[]
  /** 도구 id → 이름·입력 */
  tools: Map<string, { name: string; input: string }>
  /** 이번 턴에 이미지 도구(generate_image·invoke_subagent)를 썼는지 */
  usedImageTool: boolean
  /** 하위 에이전트 id → 지시문 */
  subagents: Map<string, string>
  /** 직접 부른 generate_image가 한도 초과로 실패한 요청 */
  jobs: ImageJob[]
  /** 한도 초과 오류문 (초기화 시간 안내용) */
  error: string
  /** 그 오류를 받은 시각 (ms) */
  errorAt?: number
  /** 직접 부른 generate_image가 한도가 아닌 이유로 그림 없이 끝난 수 (내용 필터 등) */
  blocked?: number
  /** 이번 턴 답 글 */
  text: string
  /** 사용자 글이 이미지 요청인지 (도구 없이 말로만 한도 초과라고 끝난 턴을 알릴지 정한다) */
  request?: 'draw' | 'edit' | null
  /** 이번 턴에 메인 응답이 내용 필터로 막힌 적이 있는지 */
  filtered?: boolean
}

/** 턴 끝 이미지 판단 결과 */
export interface ImageTurnOutcome {
  /** 한도 초과로 못 그린 요청 */
  jobs: ImageJob[]
  error: string
  errorAt?: number
  /** 한도가 아닌 이유로 그림 없이 끝난 수 */
  blocked: number
  /** 아직 결과가 안 써진 하위 기록 (없는 기록 포함) */
  pending: number
}

/**
 * 턴이 끝났을 때 이미지 결과 판단. 직접 부른 generate_image 실패 → 하위 에이전트 대화 기록의 실패 →
 * (답 글이 한도 초과를 말할 때) 하위 에이전트 지시문 → 사용자 원문 순서로 프롬프트를 찾는다.
 * "no image generated"(내용 필터 등)는 blocked로 따로 센다. 판단할 것이 없으면 null.
 * readTranscript는 하위 대화 id로 brain/<id>/.system_generated/logs/transcript.jsonl을 읽는다 (인증 파일은 열지 않는다).
 */
export function imageQuotaJobs(t: ImageTurn, readTranscript: (id: string) => string | null): ImageTurnOutcome | null {
  const jobs = [...t.jobs]
  let error = t.error
  let errorAt = t.errorAt
  let blocked = t.blocked ?? 0
  let pending = 0
  // 하위 기록에서 generate_image 결과를 하나라도 읽었으면 답 글로 추측하지 않는다
  let sawResult = false
  for (const id of t.subagents.keys()) {
    const tr = readTranscript(id)
    if (!tr) {
      pending++
      continue
    }
    const r = imageQuotaJobsFromTranscript(tr)
    pending += r.pending
    blocked += r.blocked
    if (r.jobs.length || r.blocked || r.succeeded) sawResult = true
    if (r.jobs.length) {
      jobs.push(...r.jobs)
      if (!error) {
        error = r.error
        errorAt = r.errorAt
      }
    }
  }
  if (jobs.length || blocked) return { jobs, error, ...(errorAt !== undefined ? { errorAt } : {}), blocked, pending }
  // 도구를 부르지 않고 이전 한도만 보고 말로 답한 턴: 사용자 글이 이미지 요청이고 내용 거절이 아닐 때만 한도 초과로 본다
  const spoken = !t.usedImageTool && !!t.request && !t.filtered && !textMentionsRefusal(t.text)
  if (!(t.usedImageTool || spoken) || !textReportsImageQuota(t.text) || sawResult) return pending ? { jobs: [], error: '', blocked: 0, pending } : null
  // 기록을 못 읽었지만 답 글이 이미지 한도 초과를 말한다: 하위 에이전트 지시문, 없으면 사용자 원문 + 첨부 이미지
  const subs = [...t.subagents.values()].filter(Boolean).map((p): ImageJob => ({ prompt: p, refs: [], source: 'subagent' }))
  if (subs.length) return { jobs: subs, error: error || t.text, blocked: 0, pending }
  return t.userText.trim() ? { jobs: [{ prompt: t.userText, refs: t.userRefs, source: 'user' }], error: error || t.text, blocked: 0, pending } : null
}

/** 샌드박스 값과 승인 모드를 Gemini --approval-mode로 옮긴다. 셸 실행까지 풀려면 danger-full-access(yolo)가 필요하다. 비대화형이라 default가 물을 일은 거부된다 */
export function geminiApprovalMode(sandbox: string, manual = false): string {
  if (sandbox === 'read-only') return 'plan'
  if (sandbox === 'danger-full-access') return 'yolo'
  return manual ? 'default' : 'auto_edit'
}

/** 신뢰한 폴더에서 Gemini CLI가 스스로 읽어 실행·적용하는 프로젝트 설정. 있으면 그 경로 (.env는 CLI처럼 위 폴더로도 찾는다, 홈 자신은 사용자 설정이라 뺀다) */
export function geminiProjectConfig(cwd: string, home = homedir()): string | null {
  for (let d = cwd; d !== home && d !== dirname(d); d = dirname(d)) {
    const names = d === cwd ? ['.gemini', '.env'] : ['.gemini/.env', '.env']
    for (const n of names) if (existsSync(join(d, n))) return join(d, n)
  }
  return null
}

/** 신뢰하지 않은 폴더라 CLI가 시작하지 않았다 (FatalUntrustedWorkspaceError) */
export const isGeminiTrustError = (err: string): boolean => /not running in a trusted (directory|folder)|untrusted ?(workspace|folder)/i.test(err)

export { geminiBackend } from '../gemini-backend'

/** 샌드박스 값과 승인 모드를 agy 실행 인자로. 셸까지 풀려면 danger-full-access(--dangerously-skip-permissions)가 필요하다 */
export function agyPermissionArgs(sandbox: string, manual = false): string[] {
  if (sandbox === 'read-only') return ['--mode', 'plan']
  if (sandbox === 'danger-full-access') return ['--dangerously-skip-permissions']
  return ['--mode', manual ? 'accept-edits' : 'auto']
}

/** gemini CLI가 --include-directories로 받는 폴더 수 */
const GEMINI_MAX_DIRS = 5
/** 작업 공간에 더할 폴더. gemini CLI는 자기 설정이나 .env가 있는 폴더, 쉼표가 있는 경로(목록으로 나뉜다)를 넣지 않는다 */
export function geminiDirs(attach: string[], trusted: string[], agy: boolean): string[] {
  if (agy) return [...new Set([...attach, ...trusted])]
  return [...new Set([...attach, ...trusted.filter((d) => !d.includes(',') && !['.gemini', '.env'].some((n) => existsSync(join(d, n))))])].slice(0, GEMINI_MAX_DIRS)
}

/** agy 비대화형 호출 인자. 세션 이어가기는 --conversation, 첨부 폴더는 --add-dir */
export function agyArgs(prompt: string, o: { sandbox: string; manual?: boolean; sessionId?: string; model?: string; dirs: string[] }): string[] {
  const args = ['-p', prompt, '--output-format', 'stream-json', ...agyPermissionArgs(o.sandbox, o.manual)]
  if (o.sessionId) args.push('--conversation', o.sessionId)
  if (o.model && isAgyModel(o.model)) args.push('--model', o.model)
  for (const d of o.dirs) args.push('--add-dir', d)
  return args
}

/**
 * Gemini CLI 헤드리스 세션. 턴마다 gemini -p <프롬프트> --output-format stream-json 프로세스를 띄우고,
 * 두 번째 턴부터 --resume <session_id>로 이어 간다 (Codex와 같은 방식).
 * 절대 규칙은 CLI에 시스템 지시문 주입 옵션이 없어(GEMINI_SYSTEM_MD는 기본 프롬프트를 통째로 바꾼다) 세션 첫 메시지 앞에 붙인다.
 */
/**
 * 첨부 이미지를 Gemini가 직접 보게 한다. CLI는 프롬프트의 @<경로>를 읽어 이미지로 붙이는데, 작업 폴더(워크스페이스) 밖 파일은
 * "Path not in workspace"로 막는다. 첨부는 데이터 폴더의 attachments 아래라 그 폴더를 --include-directories로 열어야 한다.
 */
export function geminiAttachParts(attachments: AttachmentRef[]): { refs: string; dirs: string[] } {
  const imgs = attachments.filter((a) => a.kind === 'image')
  const esc = (p: string) => p.replace(/([\\ ])/g, '\\$1')
  return { refs: imgs.length ? imgs.map((a) => `@${esc(a.path)}`).join(' ') + ' ' : '', dirs: [...new Set(attachments.map((a) => dirname(a.path)))] }
}

export class GeminiSession extends ChatSession {
  private seg = 0
  /** 이 세션 안에서 Gemini에게 이미 알린 세션 규칙 (바뀌면 다음 메시지 앞에 갱신 블록을 붙인다) */
  private sentRules = ''
  /** 이번 CLI 턴의 이미지 한도 초과 판단 기록 */
  private imgTurn: ImageTurn | null = null
  /** 턴 끝에 하위 기록을 기다리는 중 (턴은 이게 끝나야 끝난다) */
  private checking: Promise<void> | null = null

  private get busy(): boolean {
    return (!!this.proc && this.proc.exitCode === null) || !!this.checking
  }

  send(text: string, displayText = text, prepended = false, attachments: AttachmentRef[] = [], source?: MessageSource, sendId?: string): void {
    if (this.busy) {
      this.emit({ type: 'notice', text: '이전 턴이 아직 실행 중입니다. 끝난 뒤 다시 보내세요.' })
      return
    }
    this.turn++
    this.turnStartedAt = Date.now()
    this.seg = 0
    this.emit({ type: 'user', text: displayText, prepended, attachments: attachments.length ? attachments : undefined, ...(source ? { source } : {}), ...(sendId ? { sendId } : {}) })
    this.setStatus('running')
    const o = this.opts
    const sid = this.info.sessionId
    const cur = this.info.sessionRules ?? ''
    let rules = ''
    if (!sid) {
      // 첫 메시지: 절대 규칙·역할·세션 규칙을 한 번에 (CLI에 시스템 지시문 옵션이 없다)
      if (this.systemText) rules = `[절대 규칙 — 반드시 지킬 것]\n${this.systemText}\n[/절대 규칙]\n\n`
      this.sentRules = cur
    } else if (cur !== this.sentRules) {
      // 이미 시작된(또는 복원된) 세션: 바뀐 세션 규칙만 다음 메시지 앞에 알린다
      rules = sessionRulesUpdate(cur)
      this.sentRules = cur
    }
    const att = geminiAttachParts(attachments)
    const prompt = this.outgoing(rules + IMAGE_CAP_NOTE + att.refs + text + attachmentNote(attachments))
    const agy = geminiBackend() === 'agy'
    const parser = new AgyEventParser()
    // 한도 감지는 agy와 gemini CLI(nanobanana 확장) 둘 다. gemini CLI에는 하위 에이전트가 없어 도구 결과만 본다
    this.imgTurn = { userText: displayText, userRefs: attachments.filter((a) => a.kind === 'image').map((a) => a.path), tools: new Map(), usedImageTool: false, subagents: new Map(), jobs: [], error: '', text: '', request: imageRequestKind(displayText, text.includes('[이미지 생성 요청]')) }
    // 첨부 폴더에 이어 사용자가 신뢰한 폴더도 작업 공간에 넣는다. 읽기 금지(바깥 샌드박스)와 승인 방식은 그대로다
    // AI를 바꿔 이어 온 대화면 인계 파일이 있는 폴더도 읽게 한다 (handoff.ts)
    const own = attachDir(this.info.id)
    const dirs = geminiDirs(existsSync(join(own, 'handoff.md')) ? [own, ...att.dirs] : att.dirs, o.trustedDirs?.() ?? [], agy)
    let args: string[]
    const manual = this.mode === 'manual'
    if (agy) {
      args = agyArgs(prompt, { sandbox: this.sandbox, manual, sessionId: sid, model: o.info.model, dirs })
    } else {
      args = ['-p', prompt, '--output-format', 'stream-json', '--approval-mode', geminiApprovalMode(this.sandbox, manual)]
      // 폴더가 자기 설정(MCP 서버, 훅, .env)을 갖고 있으면 대신 믿어 주지 않는다: 사용자가 CLI에서 신뢰한 폴더만 돈다
      if (!geminiProjectConfig(this.info.cwd)) args.push('--skip-trust')
      if (sid) args.push('--resume', sid)
      if (o.info.model && !isAgyModel(o.info.model)) args.push('-m', o.info.model)
      for (const d of dirs) args.push(`--include-directories=${d}`)
    }
    for (const r of geminiImageRoots(this.info.cwd)) addImageRoot(r)
    const proc = spawn(...guardSpawn(agy ? BIN.agy : BIN.gemini, args, o.remotePort, privatePaths({ agent: 'gemini', cwd: this.info.cwd, ownDir: o.env.GEMINI_CLI_HOME })), { cwd: this.info.cwd, env: o.env, stdio: ['ignore', 'pipe', 'pipe'] })
    this.proc = proc
    let failed = false
    let buf = ''
    let sawResult = false
    const fail = (message: string) => {
      failed = true
      this.emit({ type: 'error', message })
    }
    const login = agy ? '프로필 창에서 Gemini 로그인을 열거나 터미널에서 agy login을 실행해 로그인하세요 (agy는 키체인에 로그인 정보를 저장합니다).' : '프로필 창에서 Gemini 로그인을 열거나 터미널에서 gemini를 한 번 실행해 로그인하세요.'
    const name = agy ? 'agy' : 'gemini'
    if (agy) {
      // 로그인 전 agy는 비대화형에서도 로그인 URL을 찍고 60초 기다린다. 안내가 보이면 바로 끝내고 로그인 오류로 처리한다
      let seen = ''
      proc.stdout?.on('data', (d) => {
        seen = (seen + d.toString()).slice(-2000)
        if (!failed && isAgyAuthError(seen)) {
          fail(`Gemini 로그인이 필요합니다. ${login}`)
          proc.kill('SIGTERM')
        }
      })
    }
    this.readLines(proc, (m) => this.handle(agy ? parser.parse(m) : parseGeminiEvent(m), fail, () => (sawResult = true)), (err) => {
      if (this.info.status === 'stopped') return
      buf = err
      if (agy && isAgyEligibilityError(err)) {
        this.emit({ type: 'error', message: AGY_ELIGIBILITY_HINT })
        failed = true
      } else if (agy ? isAgyAuthError(err) : isGeminiAuthError(err)) {
        this.emit({ type: 'error', message: `Gemini 로그인이 필요합니다. ${login}` })
        failed = true
      } else if (!agy && isGeminiTrustError(err)) {
        this.emit({ type: 'error', message: `이 폴더에는 Gemini가 자동으로 읽는 설정(${geminiProjectConfig(this.info.cwd) ?? '.gemini'})이 있습니다. 내용을 확인한 뒤 터미널에서 이 폴더로 가 gemini를 실행하고 "Trust folder"를 고르세요.` })
        failed = true
      } else if (failed || proc.exitCode) this.emit({ type: 'error', message: err.slice(-1500) })
      this.noteQuota(err)
    })
    proc.on('error', (e) => {
      this.emit({ type: 'error', message: `${name} 실행 실패: ${e.message}` })
      this.setStatus('failed')
    })
    proc.on('close', (code) => {
      if (this.proc === proc) this.proc = null
      if (this.info.status !== 'running') return
      this.scanNewImages(this.imageDirs(), `g${this.turn}`)
      if (!sawResult && !failed && code && !buf) this.emit({ type: 'error', message: `${name} 프로그램이 갑자기 끝났습니다 (코드 ${code})` })
      const end = () => {
        this.emit({ type: 'turn-done' })
        this.setStatus(failed || code ? 'failed' : 'done')
      }
      const t = this.imgTurn
      this.imgTurn = null
      if (!t) return end()
      // 하위 기록을 다 읽어야 턴이 끝난다 (그동안 새 메시지는 busy로 막힌다)
      this.checking = this.finishImageTurn(t)
        .catch((e) => console.error('[gemini-image]', (e as Error).message))
        .finally(() => {
          this.checking = null
          if (this.info.status === 'running') end()
        })
    })
  }

  stop(): void {
    if (!this.checking || (this.proc && this.proc.exitCode === null)) return super.stop()
    this.emit({ type: 'notice', text: '사용자가 중지했습니다.' })
    this.setStatus('stopped')
  }

  async interrupt(): Promise<void> {
    const t = this.proc && this.proc.exitCode === null ? null : this.checking
    if (!t) return super.interrupt()
    this.stop()
    await Promise.race([t, new Promise((r) => setTimeout(r, 4000))])
  }

  /** 도구 결과로 이미지 한도 초과·하위 에이전트 생성을 기록한다 */
  private noteImageTool(toolId: string, status: 'done' | 'failed', output: string): void {
    const t = this.imgTurn
    const tool = t?.tools.get(toolId)
    if (!t || !tool) return
    if (tool.name === 'invoke_subagent') for (const id of subagentIds(output)) t.subagents.set(id, subagentPrompt(tool.input))
    const img = isImageToolName(tool.name)
    const job = img ? jobFromGenerateImage(tool.input) : null
    if (status === 'failed' && img && isNoImageError(output)) t.blocked = (t.blocked ?? 0) + 1
    // 그림 도구 자신의 출력이 한도 오류면 이미지 한도다. nanobanana 확장은 "image generation quota exceeded" 접두어 없이
    // RESOURCE_EXHAUSTED/429만 돌려주고, 도구 상태도 성공으로 올 수 있다 (오류를 글로 돌려줌)
    const kind = classifyAgyQuota(output)
    if ((status === 'failed' && kind === 'image') || (img && kind !== null)) {
      if (!t.error) {
        t.error = output
        t.errorAt = Date.now()
      }
      if (job) t.jobs.push(job)
    }
  }

  /**
   * 턴 끝 이미지 판단. 하위 기록이 아직 덜 써졌으면 잠깐 기다려 다시 읽고, 그림이 안 나온 이유(내용 필터·한도 초과)를 한 줄로 알린다.
   */
  private async finishImageTurn(t: ImageTurn): Promise<void> {
    // 첨부 없이 "보정해줘": 대화에 고칠 그림이 없으면 이미지 요청으로 보지 않는다
    if (!t.usedImageTool && t.request === 'edit' && !t.userRefs.length && !this.latestImage()) t.request = null
    let q = imageQuotaJobs(t, readAgyTranscript)
    for (let i = 0; q?.pending && i < TRANSCRIPT_RETRIES; i++) {
      await new Promise((r) => setTimeout(r, TRANSCRIPT_WAIT_MS))
      if (this.info.status !== 'running') return
      q = imageQuotaJobs(t, readAgyTranscript)
    }
    if (!q) return
    if (q.blocked) this.emit({ type: 'notice', text: q.blocked > 1 ? `이미지가 생성되지 않음(내용 필터 가능) · ${q.blocked}건` : '이미지가 생성되지 않음(내용 필터 가능)' })
    if (!q.jobs.length) return
    const reset = quotaResetMs(q.error)
    const shown = this.transcript.filter((e) => e.type === 'image' && e.id.startsWith(`g${this.turn}:`) && this.madeThisTurn(e.path)).length
    this.emit({ type: 'notice', text: `CLI 이미지 한도 초과${shown ? ` · 이번 턴에 그림 ${shown}장은 만들어짐` : ''}${reset ? ` · CLI 한도는 약 ${fmtDuration(reset)} 뒤 초기화` : ''}` })
  }

  /**
   * 이번 턴에 만들어진 그림 파일인지. 답 글이 예전 그림 경로를 적기만 해도 image 이벤트가 나오고(IDE를 다시 켠 뒤에는
   * "이미 보인 그림" 기억도 비어 있다), 그것을 새 그림으로 세지 않는다.
   */
  private madeThisTurn(path: string): boolean {
    try {
      return statSync(path).mtimeMs >= this.turnStartedAt - 1000
    } catch {
      return false
    }
  }

  /** 대화에 가장 최근에 나온 그림 (에이전트·IDE가 보인 그림이나 사용자 첨부) */
  private latestImage(): string | null {
    for (let i = this.transcript.length - 1; i >= 0; i--) {
      const e = this.transcript[i]
      const p = e.type === 'image' ? e.path : e.type === 'user' ? e.attachments?.filter((a) => a.kind === 'image').at(-1)?.path : undefined
      const real = p ? checkImage(p) : null
      if (real) return real
    }
    return null
  }

  private noteQuota(text: string): void {
    // 이미지 도구 한도는 모델(텍스트) 한도와 따로 센다: 남은 한도 표시는 텍스트 한도만
    if (classifyAgyQuota(text) === 'image') return
    const q = parseGeminiQuotaError(text)
    if (q.exhausted) this.opts.usage?.geminiQuota(text, q.resetInMs, this.info.profile)
  }

  private handle(actions: GeminiAction[], fail: (msg: string) => void, markResult: () => void): void {
    for (const a of actions) {
      switch (a.k) {
        case 'session':
          this.setSessionId(a.id)
          break
        case 'text': {
          if (this.imgTurn) this.imgTurn.text += a.text
          const id = `g${this.turn}:${this.seg}`
          this.emit({ type: 'text-delta', msgId: id, key: id, text: a.text })
          // 스트리밍 중에도 경로가 완성되면 바로 그림을 낸다 (조각 경계에 걸친 확장자도 보이게 끝부분을 본다)
          const cur = this.transcript.find((e) => e.type === 'text-delta' && e.msgId === id)
          if (cur && cur.type === 'text-delta' && mentionsImage(cur.text.slice(-(a.text.length + 6)))) this.emitTextImages(cur.text, `g${this.turn}`)
          break
        }
        case 'tool':
          if (this.imgTurn) {
            this.imgTurn.tools.set(a.toolId, { name: a.name, input: a.input })
            if (isImageToolName(a.name) || a.name === 'invoke_subagent') this.imgTurn.usedImageTool = true
          }
          this.closeText()
          this.emit({ type: 'tool', toolId: `g${this.turn}:${a.toolId}`, name: a.name, input: a.input, status: 'running' })
          break
        case 'tool-result':
          this.noteImageTool(a.toolId, a.status, a.output)
          this.emit({ type: 'tool', toolId: `g${this.turn}:${a.toolId}`, name: '', input: '', status: a.status, output: a.output })
          this.emitTextImages(a.output, `g${this.turn}`)
          this.scanNewImages(this.imageDirs(), `g${this.turn}`)
          break
        case 'error':
          this.noteQuota(a.message)
          if (this.imgTurn && textMentionsRefusal(a.message)) this.imgTurn.filtered = true
          if (a.fatal) fail(a.message)
          else this.emit({ type: 'notice', text: a.message })
          break
        case 'result':
          markResult()
          this.closeText()
          this[geminiBackend() === 'agy' ? 'addTotal' : 'addUsage']({ inputTokens: a.inputTokens, outputTokens: a.outputTokens, cacheReadTokens: a.cachedTokens })
          if (!a.ok && !this.lastText()) fail('Gemini가 오류로 끝났습니다.')
          break
      }
    }
  }

  /** 지금까지 쌓인 스트리밍 조각을 확정 텍스트로 바꾸고 다음 조각 번호로 넘어간다 */
  private closeText(): void {
    const id = `g${this.turn}:${this.seg}`
    const cur = this.transcript.find((e) => e.type === 'text-delta' && e.msgId === id)
    if (cur && cur.type === 'text-delta') {
      this.emit({ type: 'text', msgId: id, key: id, text: cur.text })
      this.seg++
      this.emitTextImages(cur.text, `g${this.turn}`)
    }
  }

  /** 새 그림을 찾아볼 폴더: 작업 폴더의 이미지 확장 출력 폴더, agy면 이 대화의 brain/<id>/ (하위 에이전트가 여기에 저장한다) */
  private imageDirs(): string[] {
    const sid = this.info.sessionId
    return [...geminiImageRoots(this.info.cwd), ...(sid && /^[\w-]{1,80}$/.test(sid) ? [join(agyBrainRoot(), sid)] : [])]
  }
}

/**
 * agy 대화 기록 (brain 폴더 안, 인증 파일과 무관한 산출물 기록). 없거나 너무 크면 null.
 * transcript.jsonl은 긴 도구 인자를 "<truncated N bytes>"로 잘라 적으므로
 * 원문이 있는 transcript_full.jsonl을 먼저 읽는다.
 */
function readAgyTranscript(id: string): string | null {
  if (!/^[\w-]{8,80}$/.test(id)) return null
  const dir = join(agyBrainRoot(), id, '.system_generated', 'logs')
  for (const f of ['transcript_full.jsonl', 'transcript.jsonl']) {
    try {
      const s = readFileSync(join(dir, f), 'utf8')
      if (s.length <= 20 * 1024 * 1024) return s
    } catch {
      /* 다음 파일 */
    }
  }
  return null
}

function fmtDuration(ms: number): string {
  const m = Math.round(ms / 60000)
  return m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${Math.max(1, m)}분`
}
