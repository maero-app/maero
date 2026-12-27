import { existsSync } from 'node:fs'
import { BIN } from './paths'

export type GeminiBackend = 'agy' | 'gemini'

/** Gemini 채팅이 쓸 CLI. agy(Antigravity CLI)가 설치돼 있으면 agy, 아니면 기존 gemini. MAERO_GEMINI_BACKEND=gemini|agy로 고정할 수 있다 */
export function geminiBackend(env: NodeJS.ProcessEnv = process.env): GeminiBackend {
  const f = env.MAERO_GEMINI_BACKEND
  if (f === 'agy' || f === 'gemini') return f
  return existsSync(BIN.agy) ? 'agy' : 'gemini'
}

/** "Gemini 로그인"이 여는 것: 채팅이 쓰는 CLI에 로그인해야 한다 (agy는 맥 키링의 로그인만 쓰고 gemini의 로그인을 보지 않는다) */
export const geminiLogin = (b: GeminiBackend = geminiBackend()): { name: string; file: string; args: string[] } =>
  b === 'agy' ? { name: 'agy', file: BIN.agy, args: ['login'] } : { name: 'gemini', file: BIN.gemini, args: [] }
