/**
 * 음성 대화 준비 (main 전용): 이 Mac에서 쓸 수 있는지, 음성 모델을 내려받았는지.
 *
 * - 지원 여부는 macOS 판 → 헬퍼 파일 → Apple 음성 인식 지원 순서로 본다. 마지막 것은 헬퍼에 한 번 물어 기억한다(권한을 묻지 않는다).
 * - 내려받기는 사용자가 조건에 동의하고 단추를 눌렀을 때만 한다. 진행은 onModel로 흘리고, 실패 이유는 다음 시도까지 남긴다.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { VoiceChatInfo, VoiceModelView, VoiceSupport } from '@shared/types'
import { VOICE_POLICY, voiceMacOk } from '@shared/voice'
import { MODEL_LICENSE, ModelError, SUPERTONIC_MODEL, type ModelConsent, type ModelProgress, type ModelStatus } from './voice-model'

export interface VoiceChatDeps {
  macOS: string
  /** rvaudio·appleasr가 있는 폴더 */
  helperDir: string
  store: {
    status(): ModelStatus
    install(consent: ModelConsent | null, o: { onProgress?(p: ModelProgress): void; fresh?: boolean }): Promise<string>
    cancel(): void
    remove(): Promise<void>
  }
  saveConsent(c: ModelConsent): void
  onModel(m: VoiceModelView): void
  log(rec: Record<string, unknown>): void
  /** 테스트용: 이 Mac이 음성 인식을 지원하나 */
  checkDevice?(): Promise<boolean>
}

/** 진행 알림 간격 */
const PROGRESS_MS = 200

export class VoiceChatSetup {
  private phase: ModelProgress | null = null
  private error: VoiceModelView['error']
  private device: Promise<boolean> | null = null
  private deviceOk: boolean | null = null

  constructor(private d: VoiceChatDeps) {}

  /** 바로 알 수 있는 것만 본다. 인식 지원은 한 번 확인한 뒤부터 들어간다 */
  get support(): VoiceSupport {
    if (!voiceMacOk(this.d.macOS)) return 'macos'
    if (!existsSync(join(this.d.helperDir, 'rvaudio')) || !existsSync(join(this.d.helperDir, 'appleasr'))) return 'helper'
    return this.deviceOk === false ? 'device' : 'ok'
  }

  async info(): Promise<VoiceChatInfo> {
    if (this.support === 'ok' && this.deviceOk === null) this.deviceOk = await (this.device ??= (this.d.checkDevice ?? (() => askHelper(this.d.helperDir)))())
    return { support: this.support, model: this.model() }
  }

  model(): VoiceModelView {
    const total = SUPERTONIC_MODEL.bytes
    const p = this.phase
    if (p) return p.phase === 'download' ? { state: 'downloading', received: p.received, total: p.total } : { state: p.phase === 'verify' ? 'verifying' : 'extracting', received: total, total }
    const s = this.d.store.status()
    const received = s.state === 'partial' ? s.received : s.state === 'ready' ? total : 0
    return { state: s.state, received, total, ...(this.error ? { error: this.error } : {}) }
  }

  /** 합성기에 줄 모델 폴더. 없으면 null */
  get modelDir(): string | null {
    const s = this.d.store.status()
    return s.state === 'ready' ? s.dir : null
  }

  /** 사용자가 조건에 동의하고 내려받기를 눌렀다 */
  async install(fresh = false): Promise<void> {
    if (this.phase || this.support !== 'ok') return
    const consent: ModelConsent = { licenseSha256: MODEL_LICENSE.sha256, at: new Date().toISOString() }
    this.d.saveConsent(consent)
    this.error = undefined
    this.phase = { phase: 'download', received: 0, total: SUPERTONIC_MODEL.bytes }
    this.push()
    let last = 0
    try {
      await this.d.store.install(consent, {
        fresh,
        onProgress: (p) => {
          const now = Date.now()
          const same = p.phase === 'download' && this.phase?.phase === 'download'
          this.phase = p
          if (same && now - last < PROGRESS_MS) return
          last = now
          this.push()
        }
      })
      this.d.log({ t: 'voice_model', ok: true })
    } catch (e) {
      const code = e instanceof ModelError ? e.code : 'disk'
      this.d.log({ t: 'voice_model', ok: false, code, message: (e as Error).message })
      if (code !== 'cancelled') this.error = { code, message: (e as Error).message }
    } finally {
      this.phase = null
      this.push()
    }
  }

  cancel(): void {
    this.d.store.cancel()
  }

  async remove(): Promise<VoiceModelView> {
    if (!this.phase) {
      await this.d.store.remove()
      this.error = undefined
      this.push()
    }
    return this.model()
  }

  private push(): void {
    this.d.onModel(this.model())
  }
}

/** 헬퍼에 이 Mac이 음성 인식을 지원하는지 묻는다. 답을 못 받으면 막지 않는다 (켤 때 이유가 나온다) */
function askHelper(dir: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(join(dir, 'appleasr'), ['--locale', VOICE_POLICY.asrLocale, '--check'], { timeout: 10_000 }, (_e, out) => {
      try {
        const m = JSON.parse(out.trim().split('\n').pop() ?? '') as { t?: string; available?: boolean; locale?: boolean }
        resolve(m.t !== 'check' || (m.available !== false && m.locale !== false))
      } catch {
        resolve(true)
      }
    })
  })
}
