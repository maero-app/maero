/**
 * 핸즈프리에 필요한데 없는 것을 찾아 안내 글로 돌려준다 (문구는 shared/voice.ts).
 * macOS 권한(손쉬운 사용·화면 기록)은 엔진 앱이 받으므로 미리 알 수 없고, 첫 조작이 실패하면 HandsFreeExecutor가 알린다.
 */
import { NEED_CLAUDE_LOGIN_SAY, NEED_CLAUDE_SAY, NEED_ENGINE_SAY, NEED_MAC_CONTROL_SAY } from '@shared/voice'
import type { SetupState } from '@shared/first-run'

/** 앱 조작에 필요한 것: 설정의 Mac 앱 조작 허용과 화면 제어 엔진. engine은 엔진을 띄워 보고 없으면 던진다 */
export async function macNeed(o: { allowed(): boolean; engine(): Promise<unknown>; log?(m: Record<string, unknown>): void }): Promise<string | null> {
  if (!o.allowed()) return NEED_MAC_CONTROL_SAY
  try {
    await o.engine()
    return null
  } catch (e) {
    o.log?.({ t: 'hands_free_no_engine', message: (e as Error).message })
    return NEED_ENGINE_SAY
  }
}

/** Claude CLI가 없거나 로그인되지 않았으면 그 안내. 있거나 알 수 없으면 null */
export async function claudeNeed(check: () => Promise<SetupState>): Promise<string | null> {
  const st = await check()
  return st === 'none' ? NEED_CLAUDE_SAY : st === 'login' ? NEED_CLAUDE_LOGIN_SAY : null
}
