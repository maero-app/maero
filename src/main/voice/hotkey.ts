/**
 * 대화 모드 전역 단축키 (기본 Alt+Space = Option+Space). 마에로 창이 뒤에 있어도 동작하도록 globalShortcut으로 등록한다.
 *
 * - 눌리면 onPress만 부른다. 켜고 끄기는 렌더러가 한다(일을 넘길 세션 = 포커스된 채팅을 렌더러가 알기 때문).
 * - 등록 실패(다른 앱이 이미 쓰는 키, 모르는 모양)면 registered=false로 알린다. 렌더러는 창이 앞에 있을 때 창 단축키로 대신한다.
 * - 한글 입력 상태와 상관없다: macOS 전역 단축키는 입력 소스 앞단의 물리 키 조합으로 잡힌다.
 * - globalShortcut은 테스트에서 바꿔 끼울 수 있게 주입받는다.
 */
import type { ConvHotkeyStatus } from '@shared/types'
import { isHotkeyAccelerator } from '@shared/voice'

export interface ShortcutRegistry {
  register(accelerator: string, cb: () => void): boolean
  unregister(accelerator: string): void
}

export class VoiceHotkey {
  private current: string | null = null
  status: ConvHotkeyStatus = { accelerator: '', registered: false }

  constructor(
    private gs: ShortcutRegistry,
    private onPress: () => void,
    private onStatus: (s: ConvHotkeyStatus) => void = () => {}
  ) {}

  /** 단축키를 (다시) 건다. 같은 키면 그대로 둔다 */
  apply(accelerator: string): ConvHotkeyStatus {
    if (this.current === accelerator && this.status.registered) return this.status
    this.dispose()
    let st: ConvHotkeyStatus
    if (!isHotkeyAccelerator(accelerator)) st = { accelerator, registered: false, message: '알 수 없는 단축키 모양입니다' }
    else {
      let ok = false
      let err = ''
      try {
        ok = this.gs.register(accelerator, () => this.onPress())
      } catch (e) {
        err = String((e as Error).message ?? e)
      }
      if (ok) this.current = accelerator
      st = ok ? { accelerator, registered: true } : { accelerator, registered: false, message: err || '다른 앱이 이미 이 단축키를 쓰고 있을 수 있습니다' }
    }
    this.status = st
    this.onStatus(st)
    return st
  }

  /** 앱을 끝낼 때·키를 바꿀 때 해제 */
  dispose(): void {
    if (this.current) {
      try {
        this.gs.unregister(this.current)
      } catch {
        /* 이미 풀림 */
      }
    }
    this.current = null
    this.status = { ...this.status, registered: false }
  }
}
