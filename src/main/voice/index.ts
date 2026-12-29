/**
 * 받아쓰기 — 네이티브 헬퍼(native/dictation)를 자식 프로세스로 띄운다. 무료·오프라인만 쓴다.
 *
 * 엔진 (설정 dictationEngine)
 * - whisper (기본): 헬퍼는 마이크와 VAD만 맡아 말 조각을 WAV로 떨군다(--engine vad).
 *   이 모듈이 조각을 순서대로 로컬 whisper.cpp(whisper.ts)에 보내 확정 구간(final)으로 넘긴다.
 * - apple: 헬퍼가 Apple 온디바이스 인식으로 partial/final을 직접 낸다.
 *
 * 헬퍼는 stdout에 JSON 한 줄씩 내고 stdin "stop"으로 멈춘다. 줄은 형식 검사 후 VoiceEvent로 렌더러에 넘긴다.
 * 입력창에 넣는 일은 렌더러가 한다.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DictationEngine, VoiceErrorCode, VoiceEvent, VoiceStartResult } from '@shared/types'
import { dictationBin } from '../app-paths'
import { DATA_DIR, ensureDir } from '../paths'
import { ensureModel, failureKind, modelReady, MODEL_NAME, WhisperEngine, whisperBins } from './whisper'
import { tagProc } from '../proc-tags'

const ERROR_CODES: VoiceErrorCode[] = ['mic-denied', 'speech-denied', 'unsupported', 'failed', 'missing-helper', 'missing-engine']
const LOG = join(DATA_DIR, 'logs', 'dictation.jsonl')

export function helperPath(): string {
  const override = process.env.MAERO_DICTATION_BIN
  if (override) return override
  return dictationBin()
}

/** 헬퍼 줄의 내부 형태 (segment·vad는 whisper 경로에서 이 모듈만 쓴다) */
type HelperLine = VoiceEvent | { type: 'segment'; path: string; ms: number; at: number } | { type: 'vad'; speaking: boolean }

/** 헬퍼의 한 줄을 해석한다. 모르는 형식은 버린다 */
export function parseHelperLine(line: string): HelperLine | null {
  let o: unknown
  try {
    o = JSON.parse(line)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object') return null
  const r = o as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  switch (r.type) {
    case 'ready':
      return { type: 'ready', engine: r.engine === 'analyzer' ? 'analyzer' : r.engine === 'vad' ? 'whisper' : 'sfspeech' }
    case 'status':
      return { type: 'status', message: str(r.message) }
    case 'partial':
      return { type: 'partial', text: str(r.text) }
    case 'final':
      return { type: 'final', text: str(r.text) }
    case 'segment':
      return { type: 'segment', path: str(r.path), ms: num(r.ms), at: num(r.at) }
    case 'vad':
      return { type: 'vad', speaking: r.speaking === true }
    case 'error': {
      const code = ERROR_CODES.includes(r.code as VoiceErrorCode) ? (r.code as VoiceErrorCode) : 'failed'
      return { type: 'error', code, message: str(r.message) }
    }
    case 'stopped':
      return { type: 'stopped' }
    default:
      return null
  }
}

export class DictationService {
  private proc: ChildProcess | null = null
  private killTimer: NodeJS.Timeout | null = null
  /** whisper 준비(모델 받기·서버 띄우기) 중인 세션 번호. stop하면 바뀐다 */
  private session = 0
  private preparing = false
  /** 지금 헬퍼의 받아쓰기 상태. discard면 남은 결과를 버린다 (채팅을 보내서 멈춘 경우). 헬퍼마다 따로 둬서 다음 받아쓰기에 새지 않는다 */
  private run = { discard: false }
  readonly whisper = new WhisperEngine()

  constructor(
    private emit: (ev: VoiceEvent) => void,
    private engine: () => DictationEngine
  ) {}

  get active(): boolean {
    return this.proc !== null || this.preparing
  }

  /** 폰 원격 음성 입력용: WAV 파일 하나를 같은 Whisper 엔진으로 글자로 바꾼다 (맥에서 받아쓰는 중이면 부르지 않는다) */
  async transcribeFile(wav: string): Promise<string> {
    await this.whisper.prepare()
    try {
      return await this.whisper.transcribe(wav)
    } finally {
      if (!this.active) this.whisper.idleLater()
    }
  }

  start(locale = 'ko-KR'): VoiceStartResult {
    if (this.active) return { ok: true }
    if (process.platform !== 'darwin') return { ok: false, code: 'unsupported', message: '받아쓰기는 macOS에서만 됩니다' }
    const bin = helperPath()
    if (!existsSync(bin)) return { ok: false, code: 'missing-helper', message: '받아쓰기 도우미가 없습니다. 소스로 실행 중이면 도우미를 먼저 빌드하세요' }
    if (this.engine() === 'apple') {
      this.spawnHelper(bin, ['--locale', locale], null)
      return { ok: true }
    }
    const { server, cli } = whisperBins()
    if (!server && !cli) log({ error: 'missing-engine' })
    if (!server && !cli) return { ok: false, code: 'missing-engine', message: 'whisper.cpp가 없습니다. 터미널에서 brew install whisper-cpp 를 실행하세요' }
    void this.startWhisper(bin)
    return { ok: true }
  }

  private async startWhisper(bin: string) {
    const my = ++this.session
    this.preparing = true
    try {
      if (!modelReady()) {
        this.emit({ type: 'status', message: `Whisper 모델(${MODEL_NAME}, 약 1.6GB)을 처음 한 번 내려받는 중`, download: 0 })
        let lastPct = -1
        await ensureModel((p) => {
          const pct = Math.floor(p * 100)
          if (pct !== lastPct && my === this.session) {
            lastPct = pct
            this.emit({ type: 'status', message: `Whisper 모델 내려받는 중 ${pct}%`, download: p })
          }
        })
      }
      if (my !== this.session) return
      this.emit({ type: 'status', message: 'Whisper 모델 불러오는 중' })
      await this.whisper.prepare()
      if (my !== this.session) return
      const dir = mkdtempSync(join(tmpdir(), 'maero-dictation-'))
      this.spawnHelper(bin, ['--engine', 'vad', '--out-dir', dir], dir)
    } catch (e) {
      if (my !== this.session) return
      log({ error: failureKind(e) })
      this.emit({ type: 'error', code: 'failed', message: `Whisper를 준비하지 못했습니다: ${(e as Error).message}` })
      this.emit({ type: 'stopped' })
    } finally {
      if (my === this.session) this.preparing = false
    }
  }

  /** whisperDir가 있으면 whisper 경로: segment를 순서대로 인식하고, 다 끝난 뒤 stopped를 낸다 */
  private spawnHelper(bin: string, args: string[], whisperDir: string | null) {
    const proc = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    const run = (this.run = { discard: false })
    this.proc = proc
    tagProc(proc, 'voice')
    let buf = ''
    let stoppedSent = false
    let stderr = ''
    // whisper 조각 처리 줄 (순서 보장)
    let queue: Promise<void> = Promise.resolve()
    let pending = 0
    const finish = () => {
      if (stoppedSent) return
      stoppedSent = true
      void queue.then(() => {
        if (whisperDir) {
          rmSync(whisperDir, { recursive: true, force: true })
          this.whisper.idleLater()
        }
        this.emit({ type: 'stopped' })
      })
    }
    const onLine = (ev: HelperLine) => {
      if (ev.type === 'segment') {
        if (!whisperDir) return
        pending++
        this.emit({ type: 'activity', speaking: false, pending })
        queue = queue.then(async () => {
          const t0 = Date.now()
          try {
            if (run.discard) return
            const text = await this.whisper.transcribe(ev.path)
            if (text && !run.discard) this.emit({ type: 'final', text })
            log({ segMs: ev.ms, waitMs: t0 - ev.at, inferMs: Date.now() - t0, chars: text.length })
          } catch (e) {
            log({ segMs: ev.ms, error: failureKind(e) })
            this.emit({ type: 'error', code: 'failed', message: `인식하지 못했습니다: ${(e as Error).message}` })
          } finally {
            rmSync(ev.path, { force: true })
            pending--
            this.emit({ type: 'activity', speaking: false, pending })
          }
        })
        return
      }
      if (ev.type === 'vad') {
        this.emit({ type: 'activity', speaking: ev.speaking, pending })
        return
      }
      if (ev.type === 'stopped') return finish()
      if (run.discard && (ev.type === 'partial' || ev.type === 'final')) return
      this.emit(ev)
    }
    proc.stdout?.setEncoding('utf8')
    proc.stdout?.on('data', (chunk: string) => {
      buf += chunk
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        const ev = line ? parseHelperLine(line) : null
        if (ev) onLine(ev)
      }
    })
    proc.stderr?.setEncoding('utf8')
    proc.stderr?.on('data', (c: string) => {
      stderr = (stderr + c).slice(-2000)
    })
    proc.on('error', (err) => {
      this.emit({ type: 'error', code: 'failed', message: `받아쓰기 도우미를 실행하지 못했습니다: ${err.message}` })
    })
    proc.on('exit', (code, signal) => {
      if (this.proc === proc) this.proc = null
      if (this.killTimer) clearTimeout(this.killTimer)
      this.killTimer = null
      if (!stoppedSent && code !== 0) {
        // 권한 문구 없이 TCC가 프로세스를 죽인 경우 등
        this.emit({ type: 'error', code: 'failed', message: `받아쓰기 도우미가 갑자기 끝났습니다 (${signal ?? code})${stderr ? `: ${stderr.trim().split('\n').pop()}` : ''}` })
      }
      finish()
    })
  }

  stop(discard = false): void {
    if (discard) this.run.discard = true
    if (this.preparing && !this.proc) {
      // 모델 받기는 뒤에서 계속한다 (다음 사용 때 쓰도록). 이번 받아쓰기만 취소
      this.session++
      this.preparing = false
      this.emit({ type: 'stopped' })
      return
    }
    const p = this.proc
    if (!p) return
    try {
      p.stdin?.write('stop\n')
      p.stdin?.end()
    } catch {
      /* 이미 닫힘 */
    }
    // 남은 음성을 확정할 시간을 주고, 안 끝나면 끝낸다. 버릴 때는 기다리지 않는다
    // (SIGTERM은 헬퍼가 자식에게 넘겨 정리한다. SIGKILL은 자식을 고아로 남길 수 있어 쓰지 않는다)
    if (discard) p.kill('SIGTERM')
    else if (!this.killTimer) this.killTimer = setTimeout(() => p.kill('SIGTERM'), 4000)
  }

  dispose(): void {
    this.session++
    this.proc?.kill('SIGTERM')
    this.proc = null
    this.whisper.dispose()
  }
}

/** 지연과 실패 종류 로그 (글자 내용과 오류 글은 넣지 않는다) */
function log(rec: Record<string, number | string>) {
  try {
    ensureDir(join(DATA_DIR, 'logs'))
    appendFileSync(LOG, JSON.stringify({ ts: Date.now(), ...rec }) + '\n')
  } catch {
    /* 로그 실패는 무시 */
  }
}
