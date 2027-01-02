/**
 * 받아쓰기 엔진마다 쓸 수 있는지 보고, 모델을 받고 지운다 (설정 › 음성, 그리고 모델 없이 받아쓰기를 켰을 때).
 *
 * KoASR-Nano와 TinyASR은 공식 저장소의 커밋과 SHA-256을 여기에 고정한다. 모델을 바꿀 때는 커밋, 크기, 해시를 함께 고친다.
 * 둘 다 Apache-2.0이라 따로 동의를 받지 않는다. Apple의 모델은 macOS가 관리한다.
 */
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { DICTATION_ENGINES, type DictationEngine, type DictationEngineView } from '@shared/dictation'
import { engineBin } from '../app-paths'
import { fetchFiles, filesBytes, filesReady, type ModelFile } from './model-files'
import { ensureModel, modelReady, MODELS_DIR, WHISPER_FILES, whisperBins } from './whisper'

const KOASR = 'https://huggingface.co/minpeter/koasr-nano-450m-gguf/resolve/f052263e538c844f503483e1acc9aaec262c75d9'
const TINYASR = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/688bb321efd4609a4ff1378647faba0a6ce4e48e/models'

export const KOASR_FILES: ModelFile[] = [
  { url: `${KOASR}/koasr-nano-450m-v5.1.3-Q8_0.gguf`, path: join(MODELS_DIR, 'koasr-nano-450m-v5.1.3-Q8_0.gguf'), bytes: 527_797_280, sha256: '6d622caeccf1562ae0ba5a58f62c0210abed43f0be16b093015fbf25ab18c93d' }
]
export const TINYASR_FILES: ModelFile[] = [
  {
    url: `${TINYASR}/ko.tzf.gz`,
    path: join(MODELS_DIR, 'tinyasr-ko', 'ko.tzf'),
    bytes: 37_771_646,
    sha256: '90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0',
    unpacked: { bytes: 42_241_406, sha256: 'e35c44fd5da9f41daed7a7a2f18ef5cf3c00946a828de698258a28dce367dc4b' }
  },
  {
    url: `${TINYASR}/silero_vad.onnx.gz`,
    path: join(MODELS_DIR, 'tinyasr-ko', 'silero_vad.onnx'),
    bytes: 1_936_861,
    sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
    unpacked: { bytes: 2_204_103, sha256: 'f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31' }
  }
]
const FILES: Record<DictationEngine, ModelFile[]> = { whisper: WHISPER_FILES, koasr: KOASR_FILES, tinyasr: TINYASR_FILES, apple: [] }

/** 진행 알림 간격 */
const PROGRESS_MS = 200

interface Running {
  abort: AbortController
  received: number
  done: Promise<void>
}

export interface ModelsDeps {
  onChange(v: DictationEngineView[]): void
  /** 시험용: 다른 파일 목록과 실행 파일 */
  files?: Partial<Record<DictationEngine, ModelFile[]>>
  hasProgram?(engine: DictationEngine): boolean
}

export class DictationModels {
  private running = new Map<DictationEngine, Running>()
  private errors = new Map<DictationEngine, string>()
  private sent = 0

  constructor(private d: ModelsDeps) {}

  files(engine: DictationEngine): ModelFile[] {
    return this.d.files?.[engine] ?? FILES[engine]
  }

  /** 실행 프로그램이 있나. Whisper는 사용자가 Homebrew로 설치하고, 나머지는 앱에 들어 있다 */
  hasProgram(engine: DictationEngine): boolean {
    if (this.d.hasProgram) return this.d.hasProgram(engine)
    if (engine === 'whisper') return Object.values(whisperBins()).some(Boolean)
    return engine === 'apple' || existsSync(engineBin(engine))
  }

  hasModel(engine: DictationEngine): boolean {
    return engine === 'whisper' && !this.d.files?.whisper ? modelReady() : filesReady(this.files(engine))
  }

  /** 지금 바로 받아쓸 수 있나 */
  ready(engine: DictationEngine): boolean {
    return this.hasProgram(engine) && this.hasModel(engine)
  }

  views(): DictationEngineView[] {
    return DICTATION_ENGINES.map((engine) => {
      const total = filesBytes(this.files(engine))
      const run = this.running.get(engine)
      const has = this.hasModel(engine)
      const error = this.errors.get(engine)
      const state = run ? (run.received < total ? 'downloading' : 'checking') : !this.hasProgram(engine) ? 'missing' : has ? 'ready' : 'absent'
      return { engine, state, received: run?.received ?? (has ? total : 0), total, ...(error ? { error } : {}) }
    })
  }

  /** 모델이 없으면 받는다. 이미 받는 중이면 그것을 함께 기다린다. progress는 0~1 */
  async ensure(engine: DictationEngine, progress?: (p: number) => void): Promise<void> {
    if (this.hasModel(engine)) return
    let run = this.running.get(engine)
    if (!run) {
      const abort = new AbortController()
      const r: Running = { abort, received: 0, done: Promise.resolve() }
      const got = (n: number) => {
        r.received = n
        if (Date.now() - this.sent >= PROGRESS_MS) this.push()
      }
      this.errors.delete(engine)
      this.running.set(engine, (run = r))
      const files = this.files(engine)
      r.done = (engine === 'whisper' && files === WHISPER_FILES ? ensureModel(got, abort.signal) : fetchFiles(files, got, abort.signal))
        .catch((e: Error) => {
          if (abort.signal.aborted) throw new Error('모델 내려받기를 취소했습니다')
          // Node의 fetch는 진짜 까닭(주소를 못 찾음, 끊김)을 cause에 둔다. 사람에게는 연결 문제라고만 알린다
          const why = e instanceof TypeError ? new Error('모델을 받지 못했습니다. 인터넷 연결을 확인하세요') : e
          this.errors.set(engine, why.message)
          throw why
        })
        .finally(() => {
          this.running.delete(engine)
          this.push()
        })
      this.push()
    }
    const mine = run
    const total = filesBytes(this.files(engine))
    const timer = progress && setInterval(() => progress(mine.received / total), PROGRESS_MS)
    try {
      await mine.done
    } finally {
      clearInterval(timer)
    }
  }

  cancel(engine: DictationEngine): void {
    this.running.get(engine)?.abort.abort()
  }

  /** 받은 모델을 지운다. 이 목록의 파일만 지운다. stop은 그 엔진을 내리는 일이고, 쓰는 중이면 던진다 */
  async remove(engine: DictationEngine, stop: () => void): Promise<void> {
    if (this.running.has(engine)) return
    try {
      stop()
      for (const f of this.files(engine)) await rm(f.path, { force: true })
      this.errors.delete(engine)
    } catch (e) {
      this.errors.set(engine, (e as Error).message)
    }
    this.push()
  }

  private push(): void {
    this.sent = Date.now()
    this.d.onChange(this.views())
  }
}
