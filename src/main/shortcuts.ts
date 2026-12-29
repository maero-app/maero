import { GlobalHotkey, type ShortcutRegistry } from './voice/hotkey'
import { pressOf, sameKey, shortcutMap, shortcutOf, type ShortcutId, type ShortcutMap, type ShortcutSettings } from '@shared/shortcuts'
import type { ConvHotkeyStatus, GlobalShortcutStatus } from '@shared/types'

interface Hooks {
  voice(): void
  summon(): void
  voiceStatus(s: ConvHotkeyStatus): void
  status(s: GlobalShortcutStatus): void
}
type Input = { type: string; code: string; meta: boolean; alt: boolean; shift: boolean; control: boolean }

/** 지금 쓰는 단축키 (main 쪽 한 곳). 어디서나 쓰는 둘을 등록하고, 창과 내장 브라우저의 키 입력을 단축키로 바꾼다. electron에 기대지 않는다 */
export class Shortcuts {
  map: ShortcutMap = shortcutMap(null)
  private summonOn = true
  private voiceOn = true
  private paused = false
  private readonly voice: GlobalHotkey
  private readonly summon: GlobalHotkey

  constructor(gs: ShortcutRegistry, private hooks: Hooks) {
    this.voice = new GlobalHotkey(gs, () => hooks.voice(), (s) => hooks.voiceStatus(s))
    this.summon = new GlobalHotkey(gs, () => hooks.summon())
  }

  get status(): GlobalShortcutStatus {
    return { voice: this.voice.status, summon: this.summonOn ? this.summon.status : null }
  }

  /** 설정 값대로 (다시) 건다. 새 키를 받는 중이면 끝난 뒤에 건다. voiceOn이 false면(음성 대화를 켜지 않음) 음성 대화 키는 잡지 않는다 */
  apply(s: ShortcutSettings & { summonOn: boolean }, voiceOn = true): void {
    this.map = shortcutMap(s)
    this.summonOn = s.summonOn
    this.voiceOn = voiceOn
    if (!this.paused) this.register()
  }

  /** 설정에서 새 키를 받는 동안에는 이미 쓰는 키도 화면까지 와야 한다 */
  pause(on: boolean): void {
    if (this.paused === on) return
    this.paused = on
    if (on) {
      this.voice.dispose()
      this.summon.dispose()
    } else this.register()
  }

  get recording(): boolean {
    return this.paused
  }

  private register(): void {
    // 바꾼 키를 서로 맞바꿔도 되게 먼저 모두 푼다
    if (!sameKey(this.summon.status.accelerator, this.map.summon) || !this.summonOn) this.summon.dispose()
    if (this.voiceOn) this.voice.apply(this.map.voice)
    else {
      // 켜지 않은 것이지 등록에 실패한 것이 아니다: 빈 키로 두면 화면이 경고하지 않는다
      this.voice.dispose()
      this.voice.status = { accelerator: '', registered: false }
      this.hooks.voiceStatus(this.voice.status)
    }
    if (this.summonOn) {
      if (this.voiceOn && sameKey(this.map.voice, this.map.summon)) {
        this.summon.dispose()
        this.summon.status = { accelerator: this.map.summon, registered: false, message: '음성 대화 단축키와 같은 키입니다' }
      } else this.summon.apply(this.map.summon)
    }
    this.hooks.status(this.status)
  }

  match<T extends ShortcutId>(ids: readonly T[], i: Input): T | null {
    return i.type === 'keyDown' && !this.paused ? shortcutOf(this.map, ids, pressOf(i)) : null
  }

  dispose(): void {
    this.voice.dispose()
    this.summon.dispose()
  }
}
