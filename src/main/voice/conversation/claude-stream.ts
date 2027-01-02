/**
 * 상주 claude CLI 세션.
 * `claude -p --input-format stream-json --output-format stream-json`를 한 번 띄워 두고 턴마다 user 메시지를 넣는다(매 턴 새 프로세스 금지).
 * 구독 인증을 그대로 쓴다: ANTHROPIC_API_KEY는 환경에서 뺀다. 모델은 호출하는 쪽이 설정에서 읽어 넘긴다.
 * - 기본: 도구 전부 끔(--tools ""), 사고(thinking) 끔, 설정·MCP 파일 무시, 세션 저장 안 함
 * - 모델별 조정(modelTuning): Haiku 5.5는 위 설정만으로는 사고가 꺼지지 않아 요청 본문으로 끈다. Opus 5.6은 --effort low로 띄운다.
 *   도구를 쓰는 세션(핸즈프리 실행 담당)은 어느 모델이든 --effort low로 띄운다(toolTuning).
 *   API나 CLI가 거부하면 조정 없이 한 번 더 띄운다
 * - 끊기: control_request interrupt (Agent SDK와 같은 방식). 턴을 지정하면 그 턴만: 아직 차례가 오지 않은 턴은 차례가 오는 즉시 끊는다
 *   (추측 초안이 앞 턴 뒤에 줄 서 있다가 끝까지 도는 비용을 막는다).
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import { tagProc } from '../../proc-tags'

export class Turn extends EventEmitter {
  text = ''
  /** result 메시지의 최종 답 (도구를 쓴 턴이면 마지막 답만) */
  result = ''
  sentAt = 0
  firstAt = 0
  /** 모델이 무엇이든(글·도구 인자) 처음 내보낸 시각 */
  beganAt = 0
  /** 끝난 뒤의 토큰 수 (CLI가 알려 줄 때만) */
  usage: { input: number; cached: number; output: number } | null = null
  finished = false
  interrupted = false
  isError = false
  constructor(readonly id: number) {
    super()
  }
}

/**
 * 도구 없는 세션(앞단·요약)의 모델별 조정. MAX_THINKING_TOKENS=0과 alwaysThinkingEnabled:false를 줘도 Haiku 5.5는 턴의 약 3/4에서
 * 적응형 사고를 먼저 한다(첫 토큰 중앙 727ms, p90 1254ms). 요청 본문의 thinking:disabled만 듣는다(564/635ms).
 * 다른 5.x 모델은 이 값을 400으로 거부하므로(2026-12-22 확인) Haiku 5.5에만 준다.
 * Opus 5.6은 effort low로 띄운다 (bench/voice/cfgs.ts의 opus56-low와 같은 인자).
 */
export function modelTuning(model: string): { env?: Record<string, string>; args?: string[] } | null {
  if (model.startsWith('claude-haiku-5-5')) return { env: { CLAUDE_CODE_EXTRA_BODY: JSON.stringify({ thinking: { type: 'disabled' } }) } }
  if (model.startsWith('claude-opus-5-6')) return { args: ['--effort', 'low'] }
  return null
}
/**
 * 도구를 쓰는 세션의 조정: 왕복마다 생각하는 시간을 줄이려고 effort만 낮춘다. 모델은 사용자가 고른 그대로다.
 * 사고를 끄면 도구 호출을 건너뛰거나 글로 적을 수 있어 Haiku의 사고도 여기서는 끄지 않는다.
 */
export function toolTuning(): { env?: Record<string, string>; args?: string[] } {
  return { args: ['--effort', 'low'] }
}
/** 조정을 거부당한 모델 (이 실행 동안 다시 시도하지 않는다). 도구를 쓰는 세션은 따로 센다 */
const untunable = new Set<string>()

export interface ClaudeStreamOpts {
  bin: string
  model: string
  system: string
  env: Record<string, string>
  cwd?: string
  /** 도구를 쓰는 세션(실행 담당): --mcp-config 등 추가 인자. 없으면 도구를 모두 끈다 */
  extraArgs?: string[]
  /** 준비 턴(첫 호출 지연을 미리 치른다). 기본 켬 */
  warm?: boolean
  log?: (m: Record<string, unknown>) => void
}

export class ClaudeStream {
  private p: ChildProcess | null = null
  private buf = ''
  private queue: Turn[] = []
  private nextId = 1
  private ready: Promise<void> | null = null
  /** 지금까지 보낸 턴 수 (준비 턴 포함). 많아지면 호출 쪽이 새로 띄운다 */
  turns = 0

  constructor(readonly opts: ClaudeStreamOpts) {}

  get alive(): boolean {
    return !!this.p && this.p.exitCode === null
  }

  start(): Promise<void> {
    if (this.ready) return this.ready
    const o = this.opts
    const tuneKey = o.extraArgs ? `${o.model} tools` : o.model
    const tuning = untunable.has(tuneKey) ? null : o.extraArgs ? toolTuning() : modelTuning(o.model)
    const args = [
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--model', o.model, '--system-prompt', o.system, '--no-session-persistence',
      '--setting-sources', '', '--strict-mcp-config', '--settings', JSON.stringify({ alwaysThinkingEnabled: false })
    ]
    args.push(...(o.extraArgs ?? ['--tools', '']), ...(tuning?.args ?? []))
    const env = { ...o.env, MAX_THINKING_TOKENS: '0', ...tuning?.env }
    delete (env as Record<string, string | undefined>).ANTHROPIC_API_KEY
    const p = spawn(o.bin, args, { stdio: ['pipe', 'pipe', 'pipe'], cwd: o.cwd ?? tmpdir(), env })
    this.p = p
    tagProc(p, 'voice')
    let stderr = ''
    let exited = false
    p.stderr!.on('data', (d) => {
      stderr = (stderr + String(d)).slice(-2000)
      o.log?.({ t: 'llm_stderr', model: o.model, s: String(d).slice(0, 300) })
    })
    p.stdout!.setEncoding('utf8')
    p.stdout!.on('data', (d: string) => this.onData(d))
    p.stdin!.on('error', (e) => o.log?.({ t: 'llm_stdin', model: o.model, message: e.message }))
    const ended = (): void => {
      if (this.p === p) {
        exited = true // stop()이 아니라 스스로 끝났다
        this.p = null
        this.ready = null
      }
      // 끝나지 않은 턴은 실패로 마무리한다 (기다리는 쪽이 멈추지 않게)
      for (const t of this.queue.splice(0)) {
        t.finished = true
        t.isError = true
        t.emit('done', { text: t.text, result: t.result || t.text, interrupted: t.interrupted, isError: true, ts: Date.now() })
      }
    }
    p.on('error', (e) => {
      o.log?.({ t: 'llm_error', model: o.model, message: e.message })
      if (p.pid === undefined) ended() // 실행 파일이 없으면 exit가 오지 않는다
    })
    p.on('exit', (code) => {
      o.log?.({ t: 'llm_exit', model: o.model, code })
      ended()
    })
    if (o.warm === false) {
      this.ready = Promise.resolve()
      return this.ready
    }
    // 첫 API 호출은 연결·캐시 준비로 느리다. 짧은 준비 턴을 한 번 돌린다
    this.ready = new Promise<void>((resolve, reject) => {
      const t = this.send('(연결 확인용 메시지야. "네"라고만 답해.)')
      t.on('done', (d: { isError: boolean; text: string; result: string }) => {
        if (!d.isError || d.text) return resolve()
        const fail = (): void => reject(new Error(`claude(${o.model}) 세션을 시작하지 못했습니다`))
        const retry = (why: string): void => {
          untunable.add(tuneKey)
          o.log?.({ t: 'llm_untuned', model: o.model, message: why.slice(0, 200) })
          this.start().then(resolve, reject)
        }
        // 조정한 요청을 API가 거부했다(400): 그 프로세스를 끝내고 조정 없이 다시 띄운다
        if (tuning && /\b400\b|thinking|effort/i.test(d.result) && this.p === p) {
          p.once('exit', () => retry(d.result))
          p.kill('SIGTERM')
          return
        }
        // CLI가 조정 인자를 모르면 답 없이 바로 끝난다("unknown option '--effort'"). stderr를 다 받은 뒤(close) 판단한다
        if (tuning?.args && exited) {
          p.once('close', () => (/effort/i.test(stderr) ? retry(stderr) : fail()))
          return
        }
        fail()
      })
    })
    return this.ready
  }

  send(text: string): Turn {
    const t = new Turn(this.nextId++)
    t.sentAt = Date.now()
    this.turns++
    if (!this.p?.stdin?.writable) {
      setImmediate(() => {
        t.finished = true
        t.isError = true
        t.emit('done', { text: '', result: '', interrupted: false, isError: true, ts: Date.now() })
      })
      return t
    }
    this.queue.push(t)
    this.p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n')
    return t
  }

  /** 진행 중인 턴(또는 지정한 턴)을 끊는다. 이미 받은 글자는 기록에 남는다 */
  interrupt(turn?: Turn): void {
    const cur = this.queue.find((t) => !t.finished)
    const t = turn ?? cur
    if (!t || t.finished || t.interrupted) return
    t.interrupted = true
    if (t === cur) this.sendInterrupt()
  }

  private sendInterrupt(): void {
    this.p?.stdin?.write(JSON.stringify({ type: 'control_request', request_id: `int-${Date.now()}`, request: { subtype: 'interrupt' } }) + '\n')
  }

  get busy(): boolean {
    return this.queue.some((t) => !t.finished)
  }

  private onData(s: string): void {
    this.buf += s
    let i: number
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i)
      this.buf = this.buf.slice(i + 1)
      if (!line.trim()) continue
      let m: any
      try {
        m = JSON.parse(line)
      } catch {
        continue
      }
      const cur = this.queue.find((t) => !t.finished)
      if (m.type === 'stream_event' && cur) {
        const ev = m.event
        if (ev?.type === 'content_block_delta' && !cur.beganAt) cur.beganAt = Date.now()
        if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
          if (!cur.firstAt) {
            cur.firstAt = Date.now()
            cur.emit('first', cur.firstAt)
          }
          cur.text += ev.delta.text
          if (!cur.interrupted) cur.emit('text', ev.delta.text)
        }
      } else if (m.type === 'assistant' && cur) {
        // 도구 호출 (실행 담당): 진행 표시용
        for (const c of m.message?.content ?? []) if (c?.type === 'tool_use') cur.emit('tool', { name: String(c.name ?? ''), input: c.input })
      } else if (m.type === 'result' && cur) {
        cur.finished = true
        cur.result = typeof m.result === 'string' ? m.result : cur.text
        cur.isError = m.is_error === true
        const u = m.usage
        if (u && typeof u === 'object') cur.usage = { input: (Number(u.input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0), cached: Number(u.cache_read_input_tokens) || 0, output: Number(u.output_tokens) || 0 }
        this.queue = this.queue.filter((t) => t !== cur)
        cur.emit('done', { text: cur.text, result: cur.result, interrupted: cur.interrupted, isError: cur.isError, ts: Date.now() })
        // 줄 서 있던 다음 턴이 이미 취소됐으면 시작하자마자 끊는다
        if (this.queue[0]?.interrupted) this.sendInterrupt()
      }
    }
  }

  stop(): void {
    this.p?.stdin?.end()
    this.p?.kill('SIGTERM')
    this.p = null
    this.ready = null
  }
}
