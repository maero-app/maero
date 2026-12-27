import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ChatAgent } from '@shared/types'

/**
 * 모델 플래그 없이 CLI를 띄울 때 실제로 쓰는 모델 (화면 표시용).
 * 설정 파일(Claude settings.json, Codex config.toml)의 최상위 `model` 값 하나만 읽는다. 인증 파일은 건드리지 않는다.
 * profileDir은 프로필의 CLAUDE_CONFIG_DIR/CODEX_HOME (없으면 기본 위치).
 */
export function cliDefaultModel(agent: ChatAgent, profileDir: string | null): string | undefined {
  try {
    if (agent === 'claude') {
      const j = JSON.parse(readFileSync(join(profileDir ?? join(homedir(), '.claude'), 'settings.json'), 'utf8')) as { model?: unknown }
      return typeof j.model === 'string' && j.model ? j.model : undefined
    }
    if (agent === 'codex') {
      const text = readFileSync(join(profileDir ?? join(homedir(), '.codex'), 'config.toml'), 'utf8')
      for (const line of text.split('\n')) {
        if (/^\s*\[/.test(line)) break // 최상위 키만 (첫 표 이전)
        const m = /^\s*model\s*=\s*"([^"]+)"/.exec(line)
        if (m) return m[1]
      }
    }
  } catch {
    /* 설정 파일이 없거나 읽을 수 없으면 표시만 "기본" */
  }
  return undefined
}
