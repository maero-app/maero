import { spawn } from 'node:child_process'
import { BIN } from '../paths'
import { bridgeOpen, guardSpawn } from '../shell-guard'
import { codexEnforces, codexPermissionArgs } from '../codex-permissions'
import { privatePaths } from '../private-paths'
import { tomlString } from '../env'
import { join } from 'node:path'
import { attachmentNote } from '../attachments'
import { addImageRoot, codexImageRoot } from '../gen-images'
import type { AttachmentRef, MessageSource } from '@shared/types'
import { ChatSession, contentText, stringify } from './base'

/**
 * Codex 헤드리스 세션. 턴마다 codex exec --json 프로세스를 띄우고,
 * 두 번째 턴부터 codex exec resume <thread_id> --json 으로 이어 간다.
 */
export class CodexSession extends ChatSession {
  /** 읽기 금지를 걸 수 없는 Codex라는 안내를 이미 보였는가 */
  private toldOpen = false

  /** 샌드박스 인자: 민감 폴더 읽기 금지를 더한 권한 프로필. 옛 버전이라 못 걸면 예전처럼 sandbox_mode로 돌아가고 한 번 알린다 */
  private sandboxArgs(): string[] {
    const { env } = this.opts
    const { sandbox } = this
    const args = (trusted?: string[]) => codexPermissionArgs({ sandbox, cwd: this.info.cwd, codexHome: env.CODEX_HOME, trusted })
    const trusted = this.opts.trustedDirs?.() ?? []
    // 신뢰한 폴더까지 넣어 걸리지 않으면 폴더를 빼고 건다: 폴더를 넓히느라 읽기 금지를 잃지 않게
    const wide = trusted.length ? args(trusted) : null
    if (wide && codexEnforces(BIN.codex, wide, env)) return wide
    const deny = args()
    if (deny && codexEnforces(BIN.codex, deny, env)) return deny
    if (deny && !this.toldOpen) {
      this.toldOpen = true
      this.emit({ type: 'notice', text: '이 Codex 버전에서는 SSH 키 같은 민감 폴더의 읽기 차단을 걸지 못했습니다. Codex를 업데이트하세요 (폴더 밖 쓰기 차단은 그대로입니다).' })
    }
    return ['-c', `sandbox_mode=${tomlString(sandbox)}`]
  }

  private configArgs(): string[] {
    const o = this.opts
    // exec는 비대화형이라 승인 요청을 띄울 수 없다: 샌드박스 밖 명령은 묻지 않고 거부되게 명시한다 (권한을 넓히지 않음)
    const c: string[] = [...this.sandboxArgs(), '-c', 'approval_policy="never"']
    // 모델·추론 수준은 턴마다 새 프로세스에 넘기므로 바꾸면 다음 턴부터 반영된다 (resume에서도 -m, -c가 유효하다)
    if (o.info.model) c.push('-m', o.info.model)
    if (o.info.effort) c.push('-c', `model_reasoning_effort=${tomlString(o.info.effort)}`)
    // 세션 규칙과 승인 규칙도 여기 들어 있고, 턴마다 새 프로세스라 바꾸면 다음 턴부터 반영된다
    c.push('-c', `developer_instructions=${tomlString(this.systemPrompt)}`)
    if (o.mcp) {
      const k = `mcp_servers.${o.mcp.name}`
      const env = '{' + Object.entries(o.mcp.env).map(([a, b]) => `${a}=${tomlString(b)}`).join(',') + '}'
      c.push(
        '-c', `${k}.command=${tomlString(o.mcp.command)}`,
        '-c', `${k}.args=[${o.mcp.args.map(tomlString).join(',')}]`,
        '-c', `${k}.env=${env}`,
        '-c', `${k}.startup_timeout_sec=30`,
        '-c', `${k}.tool_timeout_sec=3600`,
        // 이 서버는 IDE 자신의 브리지이므로 도구 호출을 자동 승인한다 (exec 모드엔 승인 창이 없다)
        '-c', `${k}.default_tools_approval_mode="approve"`
      )
    }
    return c
  }

  send(text: string, displayText = text, prepended = false, attachments: AttachmentRef[] = [], source?: MessageSource, sendId?: string): void {
    if (this.proc && this.proc.exitCode === null) {
      this.emit({ type: 'notice', text: '이전 턴이 아직 실행 중입니다. 끝난 뒤 다시 보내세요.' })
      return
    }
    this.turn++
    this.turnStartedAt = Date.now()
    addImageRoot(codexImageRoot(this.opts.env))
    this.emit({ type: 'user', text: displayText, prepended, attachments: attachments.length ? attachments : undefined, ...(source ? { source } : {}), ...(sendId ? { sendId } : {}) })
    this.setStatus('running')
    const sid = this.info.sessionId
    // 이미지는 --image(-i)로, 모든 첨부는 경로도 프롬프트에 적는다. -i는 값을 여러 개 받으므로 반드시 --json 앞에 둔다
    const imgs = attachments.filter((a) => a.kind === 'image').flatMap((a) => ['--image', a.path])
    const args = sid
      ? ['exec', 'resume', sid, ...imgs, '--json', '--skip-git-repo-check', ...this.configArgs(), '-']
      : ['exec', ...imgs, '--json', '--skip-git-repo-check', ...this.configArgs(), '-']
    // Codex는 자기 샌드박스를 거는데 겹쳐 걸 수 없다: 샌드박스를 끈 세션만 감싼다
    const [bin, argv] = this.sandbox === 'danger-full-access' ? guardSpawn(BIN.codex, args, this.opts.remotePort, privatePaths({ agent: 'codex', cwd: this.info.cwd, ownDir: this.opts.env.CODEX_HOME }), bridgeOpen(this.opts.mcp?.env)) : [BIN.codex, args]
    const proc = spawn(bin, argv, { cwd: this.info.cwd, env: this.opts.env, stdio: ['pipe', 'pipe', 'pipe'] })
    this.proc = proc
    proc.stdin.on('error', () => {}) // 읽기 전에 죽은 CLI에 쓰면 EPIPE가 난다. 까닭은 종료 처리(close)가 알린다
    proc.stdin.end(this.outgoing(text + attachmentNote(attachments)))
    let failed = false
    this.readLines(proc, (m) => {
      if (m.type === 'turn.failed' || m.type === 'error') failed = true
      this.handle(m)
    }, (err) => {
      // 사용자가 중지한 경우의 종료 메시지는 오류로 보이지 않는다
      if (this.info.status === 'stopped') return
      if (failed || proc.exitCode) this.emit({ type: 'error', message: err.slice(-1500) })
    })
    proc.on('error', (e) => {
      this.emit({ type: 'error', message: `GPT(Codex)를 실행하지 못했습니다: ${e.message}` })
      this.setStatus('failed')
    })
    proc.on('close', (code) => {
      if (this.proc === proc) this.proc = null
      if (this.info.status !== 'running') return
      this.scanNewImages(this.codexImageDirs(), `t${this.turn}`)
      this.emit({ type: 'turn-done' })
      this.setStatus(failed || code ? 'failed' : 'done')
    })
  }

  private handle(m: any): void {
    if (m.type === 'thread.started' && m.thread_id) return this.setSessionId(m.thread_id)
    if (m.type === 'turn.completed') {
      return this.addTotal({ inputTokens: m.usage?.input_tokens, outputTokens: m.usage?.output_tokens, cacheReadTokens: m.usage?.cached_input_tokens })
    }
    if (m.type === 'turn.failed') return this.emit({ type: 'error', message: stringify(m.error?.message ?? m.error ?? m) })
    if (m.type === 'error') return this.emit({ type: 'error', message: stringify(m.message ?? m) })
    if (m.type !== 'item.started' && m.type !== 'item.updated' && m.type !== 'item.completed') return
    const it = { ...(m.item || {}) }
    const rawId = String(it.id ?? '')
    it.id = `t${this.turn}:${it.id}`
    const done = m.type === 'item.completed'
    // 항목이 끝날 때마다 새 이미지 파일을 확인한다 (이미지 항목에 경로가 없어도 만들어지는 즉시 보이게)
    if (done && this.turnStartedAt) this.scanNewImages(this.codexImageDirs(), `t${this.turn}`)
    // 이미지 생성 항목(type/kind에 image가 들어간다): 파일은 generated_images/<thread>/<항목 id>.png 에 저장돼 있다
    if (done && it.type !== 'agent_message' && /image/i.test(`${it.type ?? ''} ${it.kind ?? ''}`)) return this.emitImages(this.imageCandidates(it, rawId), `t${this.turn}`, typeof it.revisedPrompt === 'string' ? it.revisedPrompt : undefined)
    switch (it.type) {
      case 'reasoning':
        this.track.setPhase(done ? 'working' : 'thinking') // 생각의 내용은 보이지 않는다
        break
      case 'agent_message':
        if (done) {
          this.emit({ type: 'text', msgId: it.id, key: it.id, text: it.text || '' })
          // 글에 적힌 generated_images 경로도 이미지로 보여 준다
          this.emitTextImages(String(it.text || ''), `t${this.turn}`)
        }
        break
      case 'command_execution':
        this.emit({
          type: 'tool', toolId: it.id, name: '셸 명령', input: it.command || '',
          status: !done ? 'running' : it.exit_code === 0 ? 'done' : 'failed',
          output: done ? `${it.aggregated_output || ''}${it.exit_code != null ? `\n(exit ${it.exit_code})` : ''}`.trim() : undefined
        })
        break
      case 'file_change':
        this.emit({ type: 'tool', toolId: it.id, name: '파일 변경', input: stringify(it.changes ?? it), status: done ? (it.status === 'failed' ? 'failed' : 'done') : 'running' })
        break
      case 'mcp_tool_call':
        this.emit({
          type: 'tool', toolId: it.id, name: `${it.server ?? 'mcp'}.${it.tool ?? ''}`, input: stringify(it.arguments ?? ''),
          status: !done ? 'running' : it.status === 'failed' || it.error || it.result?.isError ? 'failed' : 'done',
          output: done
            ? Array.isArray(it.result?.content)
              ? it.result.content.map(contentText).join('\n')
              : stringify(it.error ?? it.result ?? '')
            : undefined
        })
        break
      case 'web_search':
        this.emit({ type: 'tool', toolId: it.id, name: '웹 검색', input: it.query || '', status: done ? 'done' : 'running' })
        break
      case 'todo_list':
        this.emit({ type: 'tool', toolId: it.id, name: '할 일 목록', input: stringify(it.items ?? ''), status: done ? 'done' : 'running' })
        break
      case 'error':
        this.emit({ type: 'error', message: it.message || stringify(it) })
        break
    }
  }

  private codexImageDirs(): string[] {
    const sid = this.info.sessionId
    return sid && /^[\w-]+$/.test(sid) ? [join(codexImageRoot(this.opts.env), sid)] : []
  }

  /** 이미지 항목에서 파일 경로 후보: 항목이 알려 준 경로, 없으면 규칙 위치(<이미지 폴더>/<thread>/<항목 id>.png) */
  private imageCandidates(it: any, rawId: string): string[] {
    const out: string[] = []
    for (const k of ['path', 'saved_path', 'savedPath', 'image_path', 'file_path']) if (typeof it[k] === 'string') out.push(it[k])
    const root = codexImageRoot(this.opts.env)
    const sid = this.info.sessionId
    if (sid && /^[\w-]+$/.test(rawId)) out.push(join(root, sid, `${rawId}.png`))
    return out
  }
}
