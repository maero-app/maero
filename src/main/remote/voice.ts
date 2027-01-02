// 폰 음성 입력(녹음 → 맥의 받아쓰기 엔진으로 변환). 폰이 보낸 녹음을 임시 파일로 쓰고, 16kHz mono WAV로 바꿔
// 데스크톱 받아쓰기와 같은 엔진(설정 › 음성)에 넘긴 뒤 파일을 바로 지운다. 로그에는 길이·소요시간·글자 수와 실패 종류만 남긴다.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { failureKind, KeptError } from '../voice/whisper'

export const MAX_AUDIO_BYTES = 4 * 1024 * 1024
export const MAX_AUDIO_SEC = 75
const WAV_HEADER = 44
const BYTES_PER_SEC = 16000 * 2

export class VoiceError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

/** 업로드 Content-Type → 임시 파일 확장자. 목록 밖은 거부한다 */
const EXT: Record<string, string> = {
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3'
}

export function audioExt(contentType: string | undefined): string | null {
  const base = (contentType ?? '').split(';')[0].trim().toLowerCase()
  return EXT[base] ?? null
}

export interface VoiceDeps {
  /** 16kHz mono WAV를 글자로 (데스크톱 받아쓰기와 같은 엔진·후처리) */
  transcribe(wav: string): Promise<string>
  /** 맥에서 받아쓰기 중이면 true: 같은 엔진을 두고 다투지 않도록 거절한다 */
  busy?(): boolean
  /** 오디오 파일 → WAV. 기본은 afconvert, 안 되면 설치돼 있는 ffmpeg */
  convert?(src: string, dst: string, ext: string): Promise<void>
  tmpRoot?: string
  log?(rec: Record<string, number | string>): void
  now?(): number
}

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => execFile(bin, args, { timeout: 30_000 }, (e) => (e ? reject(e) : resolve())))
}

const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg']
export const ffmpegBin = (): string | undefined => FFMPEG.find((p) => existsSync(p))

/** afconvert(macOS 내장) 우선. 조각난 mp4·webm처럼 못 읽는 입력은 이미 설치된 ffmpeg로 한 번 더 시도한다 */
export async function convertToWav(src: string, dst: string, ext: string): Promise<void> {
  const canAf = ext !== 'webm' && ext !== 'ogg' && existsSync('/usr/bin/afconvert')
  if (canAf) {
    try {
      await run('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', src, dst])
      return
    } catch {
      /* ffmpeg로 */
    }
  }
  const ff = ffmpegBin()
  if (!ff) throw new VoiceError(500, 'convert-failed', '녹음 파일을 변환하지 못했어요. 맥에 ffmpeg를 설치하면 될 수 있어요 (brew install ffmpeg)')
  try {
    await run(ff, ['-v', 'error', '-y', '-i', src, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', dst])
  } catch {
    throw new VoiceError(500, 'convert-failed', '녹음 파일을 변환하지 못했어요')
  }
}

/** 동시에 한 건만 변환한다. 이미 변환 중이면 기다리지 않고 바로 거절한다 */
export class VoiceTranscriber {
  private working = false

  constructor(private d: VoiceDeps) {}

  get inFlight(): boolean {
    return this.working
  }

  async transcribe(audio: Buffer, contentType: string | undefined): Promise<{ text: string; audioMs: number }> {
    const ext = audioExt(contentType)
    if (!ext) throw new VoiceError(415, 'unsupported-type', '지원하지 않는 녹음 형식이에요')
    if (audio.length === 0) throw new VoiceError(400, 'empty', '녹음이 비어 있어요')
    if (audio.length > MAX_AUDIO_BYTES) throw new VoiceError(413, 'too-large', '녹음이 너무 길어요 (최대 60초)')
    if (this.working) throw new VoiceError(503, 'busy', '다른 음성을 변환 중이에요. 잠시 뒤 다시 눌러 주세요')
    if (this.d.busy?.()) throw new VoiceError(503, 'desktop-busy', '맥에서 받아쓰기를 쓰는 중이에요. 끝난 뒤 다시 눌러 주세요')
    this.working = true
    const now = this.d.now ?? Date.now
    const t0 = now()
    let dir = ''
    let audioMs = 0
    let chars = -1
    let error = ''
    try {
      dir = await mkdtemp(join(this.d.tmpRoot ?? tmpdir(), 'maero-remote-voice-'))
      const src = join(dir, `in.${ext}`)
      const wav = join(dir, 'out.wav')
      await writeFile(src, audio, { mode: 0o600 })
      await (this.d.convert ?? convertToWav)(src, wav, ext)
      const size = (await stat(wav)).size
      audioMs = Math.max(0, Math.round(((size - WAV_HEADER) / BYTES_PER_SEC) * 1000))
      if (audioMs > MAX_AUDIO_SEC * 1000) throw new VoiceError(413, 'too-long', '녹음이 너무 길어요 (최대 60초)')
      if (audioMs < 300) throw new VoiceError(422, 'too-short', '녹음이 너무 짧아요')
      let text: string
      try {
        text = await this.d.transcribe(wav)
      } catch (e) {
        if (e instanceof VoiceError) throw e
        error = failureKind(e)
        if (error === 'missing-engine') throw new VoiceError(503, error, '맥에 받아쓰기 프로그램(whisper-cpp)이 없어요. 맥 터미널에서 brew install whisper-cpp를 실행해 주세요.')
        if (error === 'missing-helper') throw new VoiceError(503, error, '맥의 마에로에 고른 받아쓰기 엔진이 들어 있지 않아요. 맥의 설정 › 음성에서 다른 엔진을 골라 주세요')
        throw new VoiceError(500, 'engine-failed', e instanceof KeptError ? '맥의 받아쓰기 엔진이 응답하지 않았어요. 녹음은 맥의 마에로 데이터 폴더(dictation-failed)에 남겼어요' : '맥의 받아쓰기 엔진이 응답하지 않았어요')
      }
      chars = text.length
      return { text, audioMs }
    } catch (e) {
      error ||= e instanceof VoiceError ? e.code : 'other'
      throw e
    } finally {
      this.working = false
      if (dir) await rm(dir, { recursive: true, force: true })
      this.d.log?.({ audioMs, tookMs: now() - t0, chars, ...(error ? { error } : {}) })
    }
  }
}
