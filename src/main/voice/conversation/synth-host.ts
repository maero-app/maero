/** 합성 프로세스를 띄우는 방법. 앱은 electronFork(electron-fork.ts), 시험과 벤치는 nodeFork를 쓴다 */
import { fork } from 'node:child_process'

export interface SynthProc {
  readonly pid: number | undefined
  post(m: unknown): void
  onMessage(fn: (m: any) => void): void
  onExit(fn: (code: number | null) => void): void
  onError(fn: (message: string) => void): void
  onStderr(fn: (s: string) => void): void
  kill(): void
}
export type SynthFork = (entry: string, args: string[]) => SynthProc

/** 합성 프로세스에는 필요한 환경 변수만 준다 (토큰 같은 값이 넘어가지 않게) */
export function synthEnv(env: Record<string, string | undefined> = process.env): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of ['HOME', 'TMPDIR', 'LANG', 'PATH']) if (env[k]) out[k] = env[k]
  return out
}

export const nodeFork: SynthFork = (entry, args) => {
  const p = fork(entry, args, { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], env: synthEnv(), execArgv: [] })
  return {
    pid: p.pid,
    post: (m) => {
      if (p.connected) p.send(m as object, () => {})
    },
    onMessage: (fn) => p.on('message', fn),
    onExit: (fn) => p.on('exit', (code) => fn(code)),
    onError: (fn) => p.on('error', (e) => fn(e.message)),
    onStderr: (fn) => p.stderr!.on('data', (d) => fn(String(d))),
    kill: () => p.kill('SIGTERM')
  }
}
