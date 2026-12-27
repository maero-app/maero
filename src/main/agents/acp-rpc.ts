import type { ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'

/** ACP 오류 응답 */
export class AcpError extends Error {
  constructor(message: string, readonly code = 0, readonly data?: unknown) {
    super(message)
  }
}

export interface AcpHandlers {
  /** 에이전트가 보낸 요청. null이면 지원하지 않는 메서드로 답한다 */
  request(method: string, params: any): Promise<unknown> | null
  notify(method: string, params: any): void
}

/** 표준 입출력으로 오가는 줄 단위 JSON-RPC 2.0 (ACP 규격의 stdio 전송) */
export class AcpRpc {
  private seq = 0
  private waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void; timer?: NodeJS.Timeout }>()
  private closed: Error | null = null

  constructor(private proc: ChildProcess, private on: AcpHandlers) {
    createInterface({ input: proc.stdout! }).on('line', (l) => this.line(l))
    // 끝난 프로세스에 쓰면 EPIPE가 온다: close에서 한 번에 처리한다
    proc.stdin?.on('error', () => {})
  }

  request<T = any>(method: string, params: unknown, timeoutMs = 0): Promise<T> {
    if (this.closed) return Promise.reject(this.closed)
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs ? setTimeout(() => {
        this.waiting.delete(id)
        reject(new AcpError(`${method} 응답이 없습니다 (${Math.round(timeoutMs / 1000)}초)`))
      }, timeoutMs) : undefined
      this.waiting.set(id, { resolve, reject, timer })
      this.write({ id, method, params })
    })
  }

  notify(method: string, params: unknown): void {
    this.write({ method, params })
  }

  /** 프로세스가 끝났다: 기다리던 요청을 모두 실패로 */
  close(e: Error): void {
    if (this.closed) return
    this.closed = e
    for (const w of this.waiting.values()) {
      if (w.timer) clearTimeout(w.timer)
      w.reject(e)
    }
    this.waiting.clear()
  }

  private write(m: Record<string, unknown>): void {
    if (!this.closed && this.proc.stdin?.writable) this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  }

  private line(l: string): void {
    let m: any
    try {
      m = JSON.parse(l)
    } catch {
      return // 규격 밖 출력은 버린다
    }
    if (!m || typeof m !== 'object') return
    if (typeof m.method === 'string') {
      if (m.id === undefined || m.id === null) return this.on.notify(m.method, m.params ?? {})
      const r = this.on.request(m.method, m.params ?? {})
      if (!r) return this.write({ id: m.id, error: { code: -32601, message: `Method not supported: ${m.method}` } })
      r.then(
        (result) => this.write({ id: m.id, result: result ?? {} }),
        (e: Error) => this.write({ id: m.id, error: { code: -32603, message: e.message } })
      )
      return
    }
    const w = this.waiting.get(m.id)
    if (!w) return
    this.waiting.delete(m.id)
    if (w.timer) clearTimeout(w.timer)
    if (m.error) w.reject(new AcpError(String(m.error.message ?? 'error'), Number(m.error.code) || 0, m.error.data))
    else w.resolve(m.result ?? {})
  }
}
