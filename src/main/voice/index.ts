/**
 * 받아쓰기 — 네이티브 헬퍼(native/dictation)를 자식 프로세스로 띄운다. 무료·오프라인만 쓴다.
 *
 * 엔진 (설정 dictationEngine)
 * - whisper (기본): 헬퍼는 마이크와 VAD만 맡아 말 조각을 WAV로 떨군다(--engine vad).
 *   이 모듈이 조각을 순서대로 로컬 whisper.cpp(whisper.ts)에 보내 확정 구간(final)으로 넘긴다.
 * - koasr, tinyasr: whisper와 같은 길이고, 조각을 앱에 든 도우미(helper-engine.ts)에 보낸다.
 * - apple: 헬퍼가 Apple 온디바이스 인식으로 partial/final을 직접 낸다. 폰에서 온 녹음은 음성 대화의 appleasr로 바꾼다.
 *
 * 설정은 받아쓰기를 시작할 때 읽는다: 바꾸면 다음 받아쓰기부터 새 엔진을 쓰고, 쓰지 않는 엔진은 내린다.
 * 조각 하나를 못 바꾸면 엔진을 다시 띄워 한 번 더 하고, 그래도 안 되면 준비된 다른 엔진으로, 모두 안 되면 녹음 파일을 남긴다.
 *
 * 헬퍼는 stdout에 JSON 한 줄씩 내고 stdin "stop"으로 멈춘다. 줄은 형식 검사 후 VoiceEvent로 렌더러에 넘긴다.
 * 입력창에 넣는 일은 렌더러가 한다.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { release, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DictationEngine, VoiceErrorCode, VoiceEvent, VoiceStartResult } from '@shared/types'
import { DICTATION_NAME } from '@shared/dictation'
import { dictationBin, engineBin, vadModel, voiceDir } from '../app-paths'
import { DATA_DIR, ensureDir } from '../paths'
import type { DictationModels } from './dictation-models'
import { HelperEngine, type Recognizer } from './helper-engine'
import { speechMs } from './speech-check'
import { failureKind, KeptError, longEnough, readWords, requireWhisper, WhisperEngine, WhisperError } from './whisper'
import { fixTerms, parseWords } from './words'
import { tagProc } from '../proc-tags'

const ERROR_CODES: VoiceErrorCode[] = ['mic-denied', 'speech-denied', 'unsupported', 'failed', 'missing-helper', 'missing-engine']
const LOG = join(DATA_DIR, 'logs', 'dictation.jsonl')
/** 어느 엔진으로도 못 바꾼 녹음을 남기는 곳. 새것부터 KEEP_FAILED개만 둔다 */
export const FAILED_DIR = join(DATA_DIR, 'dictation-failed')
const KEEP_FAILED = 20
/** 유성음이 이보다 짧은 조각은 말소리인지 한 번 더 확인한다 ("네" 한마디와 딸깍 소리를 가른다) */
const SHORT_VOICED_MS = 360
/** 실패했을 때 대신 쓸 엔진의 순서. 가벼운 것부터 */
const FALLBACK: DictationEngine[] = ['koasr', 'tinyasr', 'whisper', 'apple']

/** appleasr는 macOS 26(Darwin 25)부터 된다 */
const appleFile = (): boolean => Number.parseInt(release(), 10) >= 25 && existsSync(join(voiceDir(), 'appleasr'))

export function helperPath(): string {
  const override = process.env.MAERO_DICTATION_BIN
  if (override) return override
  return dictationBin()
}

/** 헬퍼 줄의 내부 형태 (segment·vad는 조각으로 인식하는 경로에서 이 모듈만 쓴다) */
type HelperLine = VoiceEvent | { type: 'segment'; path: string; ms: number; at: number; voicedMs?: number } | { type: 'vad'; speaking: boolean }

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
      return { type: 'segment', path: str(r.path), ms: num(r.ms), at: num(r.at), ...(typeof r.voicedMs === 'number' ? { voicedMs: num(r.voicedMs) } : {}) }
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
  /** 멈추라고 한 헬퍼 → 안 끝나면 끝낼 타이머. 앞 헬퍼가 끝나는 사이 다음 받아쓰기가 시작될 수 있어 헬퍼마다 따로 둔다 */
  private ending = new Map<ChildProcess, NodeJS.Timeout>()
  /** whisper 준비(모델 받기·서버 띄우기) 중인 세션 번호. stop하면 바뀐다 */
  private session = 0
  private preparing = false
  /** 마지막으로 켠 받아쓰기의 엔진 */
  private current: DictationEngine | null = null
  /** 지금 헬퍼의 받아쓰기 상태. discard면 남은 결과를 버린다 (채팅을 보내서 멈춘 경우). 헬퍼마다 따로 둬서 다음 받아쓰기에 새지 않는다 */
  private run = { discard: false }
  private engines: Record<DictationEngine, Recognizer>
  /** 엔진마다 인식 중인 조각 수. 쓰는 중인 엔진은 내리지 않는다 */
  private busy = new Map<DictationEngine, number>()

  constructor(
    private emit: (ev: VoiceEvent) => void,
    private engine: () => DictationEngine,
    private models: DictationModels,
    /** 시험용: 엔진과 말소리 재기 */
    over: { engines?: Partial<Record<DictationEngine, Recognizer>>; speechMs?(wav: string): number | null } = {}
  ) {
    this.speech = over.speechMs ?? ((wav) => speechMs(wav, vadModel()))
    const model = (e: DictationEngine) => this.models.files(e).map((f) => f.path)
    this.engines = {
      whisper: new WhisperEngine((wav, text) => longEnough(this.speech(wav) ?? 0, text)),
      koasr: new HelperEngine(DICTATION_NAME.koasr, () => ({ bin: engineBin('koasr'), args: model('koasr') })),
      tinyasr: new HelperEngine(DICTATION_NAME.tinyasr, () => ({ bin: engineBin('tinyasr'), args: model('tinyasr') })),
      apple: new HelperEngine(DICTATION_NAME.apple, () => ({ bin: join(voiceDir(), 'appleasr'), args: ['--locale', 'ko-KR', '--stdin'] })),
      ...over.engines
    }
  }

  private speech: (wav: string) => number | null

  get active(): boolean {
    return this.proc !== null || this.preparing
  }

  /** 폰 녹음에 쓸 엔진. 설정을 따르되, 이 macOS에서 Apple이 파일을 못 바꾸면 예전처럼 Whisper를 쓴다 */
  private fileEngine(): DictationEngine {
    const e = this.engine()
    return e === 'apple' && !appleFile() ? 'whisper' : e
  }

  /** 폰 녹음을 지금 못 바꾸는 까닭. 모델이 없으면 그 엔진의 이름. Whisper 프로그램이 없으면 던진다 */
  missingModel(): string | null {
    const e = this.fileEngine()
    if (e === 'whisper') requireWhisper() // 프로그램이 없으면 모델을 받아도 쓸 수 없다: 먼저 알린다
    else if (!this.models.hasProgram(e)) throw new WhisperError('missing-helper', `${DICTATION_NAME[e]} 도우미가 없습니다`)
    return this.models.hasModel(e) ? null : DICTATION_NAME[e]
  }

  /** 폰 원격 음성 입력용: WAV 파일 하나를 설정에서 고른 엔진으로 글자로 바꾼다 (맥에서 받아쓰는 중이면 부르지 않는다) */
  async transcribeFile(wav: string): Promise<string> {
    const engine = this.fileEngine()
    this.releaseOthers(engine)
    try {
      return (await this.recognize(engine, wav)).text
    } catch (e) {
      // 폰에는 녹음이 남지 않는다
      if (keepRecording(wav)) throw new KeptError((e as Error).message)
      throw e
    } finally {
      if (!this.active) for (const e of Object.values(this.engines)) e.idleLater()
    }
  }

  private async run1(engine: DictationEngine, wav: string): Promise<string> {
    this.busy.set(engine, (this.busy.get(engine) ?? 0) + 1)
    try {
      await this.engines[engine].prepare()
      const text = await this.engines[engine].transcribe(wav)
      return engine === 'koasr' || engine === 'tinyasr' ? fixTerms(text, parseWords(readWords()).aliases) : text
    } finally {
      this.busy.set(engine, this.busy.get(engine)! - 1)
    }
  }

  /** 글자로 바꾼다. 실패하면 다시 띄워 한 번 더, 그래도 안 되면 준비된 다른 엔진으로. failed는 고른 엔진이 실패한 까닭 */
  private async recognize(engine: DictationEngine, wav: string): Promise<{ text: string; used: DictationEngine; failed?: Error }> {
    let failed: Error
    try {
      return { text: await this.run1(engine, wav), used: engine }
    } catch (e) {
      log({ engine, error: failureKind(e), retry: 1 })
      this.engines[engine].dispose()
    }
    try {
      return { text: await this.run1(engine, wav), used: engine }
    } catch (e) {
      failed = e as Error
      log({ engine, error: failureKind(e) })
      this.engines[engine].dispose()
    }
    for (const used of FALLBACK) {
      if (used === engine || !this.models.ready(used) || (used === 'apple' && !appleFile())) continue
      try {
        return { text: await this.run1(used, wav), used, failed }
      } catch (e) {
        log({ engine: used, error: failureKind(e) })
        this.engines[used].dispose()
      }
    }
    throw failed
  }

  /** 안 쓰는 엔진의 메모리를 돌려준다 */
  private releaseOthers(engine: DictationEngine): void {
    for (const [e, r] of Object.entries(this.engines)) if (e !== engine && !this.busy.get(e as DictationEngine)) r.dispose()
  }

  /** 모델을 지우기 전에 그 엔진을 내린다. 쓰는 중이면 던진다 */
  release(engine: DictationEngine): void {
    if (this.busy.get(engine) || (this.active && this.current === engine)) throw new Error('받아쓰는 중에는 모델을 지울 수 없습니다')
    this.engines[engine].dispose()
  }

  start(locale = 'ko-KR'): VoiceStartResult {
    if (this.active) return { ok: true }
    if (process.platform !== 'darwin') return { ok: false, code: 'unsupported', message: '받아쓰기는 macOS에서만 됩니다' }
    const bin = helperPath()
    if (!existsSync(bin)) return { ok: false, code: 'missing-helper', message: '받아쓰기 도우미가 없습니다. 소스로 실행 중이면 도우미를 먼저 빌드하세요' }
    const engine = (this.current = this.engine())
    this.releaseOthers(engine)
    if (engine === 'apple') {
      this.spawnHelper(bin, ['--locale', locale], null)
      return { ok: true }
    }
    if (!this.models.hasProgram(engine)) {
      log({ engine, error: 'missing-engine' })
      if (engine === 'whisper') return { ok: false, code: 'missing-engine', message: 'whisper.cpp가 없습니다. 터미널에서 brew install whisper-cpp 를 실행하세요' }
      return { ok: false, code: 'missing-helper', message: `이 앱에 ${DICTATION_NAME[engine]} 도우미가 없습니다. 설정에서 다른 받아쓰기 엔진을 고르세요` }
    }
    void this.startSegments(bin, engine)
    return { ok: true }
  }

  private async startSegments(bin: string, engine: DictationEngine) {
    const my = ++this.session
    const name = DICTATION_NAME[engine]
    this.preparing = true
    try {
      if (!this.models.hasModel(engine)) {
        this.emit({ type: 'status', message: `${name} 모델을 처음 한 번 내려받는 중`, download: 0 })
        let lastPct = -1
        await this.models.ensure(engine, (p) => {
          const pct = Math.floor(p * 100)
          if (pct !== lastPct && my === this.session) {
            lastPct = pct
            this.emit({ type: 'status', message: `${name} 모델 내려받는 중 ${pct}%`, download: p })
          }
        })
      }
      if (my !== this.session) return
      this.emit({ type: 'status', message: `${name} 모델 불러오는 중` })
      await this.engines[engine].prepare()
      if (my !== this.session) return
      const dir = mkdtempSync(join(tmpdir(), 'maero-dictation-'))
      this.spawnHelper(bin, ['--engine', 'vad', '--out-dir', dir], { engine, dir })
    } catch (e) {
      if (my !== this.session) return
      log({ engine, error: failureKind(e) })
      this.emit({ type: 'error', code: 'failed', message: `${name} 엔진을 준비하지 못했습니다: ${(e as Error).message}` })
      this.emit({ type: 'stopped' })
    } finally {
      // 준비만 하고 시작하지 않은 경우에도 모델이 메모리에 남지 않게 한다
      if (this.current === engine && !this.proc) this.engines[engine].idleLater()
      if (my === this.session) this.preparing = false
    }
  }

  /** segments가 있으면 조각으로 인식하는 경로: segment를 순서대로 인식하고, 다 끝난 뒤 stopped를 낸다 */
  private spawnHelper(bin: string, args: string[], segments: { engine: DictationEngine; dir: string } | null) {
    const proc = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    const run = (this.run = { discard: false })
    this.proc = proc
    tagProc(proc, 'voice')
    let buf = ''
    let stoppedSent = false
    let stderr = ''
    // 조각 처리 줄 (순서 보장)
    let queue: Promise<void> = Promise.resolve()
    let pending = 0
    let told = false
    const finish = () => {
      if (stoppedSent) return
      stoppedSent = true
      // 마이크를 놓았으므로 프로세스가 끝나기를 기다리지 않고 자리를 비운다. 아니면 stopped를 받고 바로 다시 켠 것이 조용히 무시되어 말한 것이 사라진다
      if (this.proc === proc) this.proc = null
      if (proc.exitCode === null && proc.signalCode === null) this.endSoon(proc)
      void queue.then(() => {
        if (segments) {
          rmSync(segments.dir, { recursive: true, force: true })
          // 대신 쓴 엔진도 함께. 그사이 다시 켰으면 그 받아쓰기가 끝날 때 내린다
          if (!this.active) for (const e of Object.values(this.engines)) e.idleLater()
        }
        this.emit({ type: 'stopped' })
      })
    }
    const onLine = (ev: HelperLine) => {
      if (ev.type === 'segment') {
        if (!segments) return
        const { engine } = segments
        if (ev.voicedMs !== undefined && ev.voicedMs < SHORT_VOICED_MS && !longEnough(this.speech(ev.path) ?? 0, '')) {
          rmSync(ev.path, { force: true })
          return
        }
        pending++
        this.emit({ type: 'activity', speaking: false, pending })
        queue = queue.then(async () => {
          const t0 = Date.now()
          try {
            if (run.discard) return
            const { text, used, failed } = await this.recognize(engine, ev.path)
            if (text && !run.discard) this.emit({ type: 'final', text })
            log({ engine: used, segMs: ev.ms, waitMs: t0 - ev.at, inferMs: Date.now() - t0, chars: text.length })
            if (failed && !told && !run.discard) {
              told = true // 조각마다 되풀이하지 않는다
              this.emit({ type: 'error', code: 'failed', message: `${DICTATION_NAME[engine]} 대신 ${DICTATION_NAME[used]}로 받아썼습니다: ${failed.message}` })
            }
          } catch (e) {
            if (run.discard) return
            const kept = keepRecording(ev.path)
            this.emit({ type: 'error', code: 'failed', message: kept ? `인식하지 못해 녹음을 ${kept}에 남겼습니다: ${(e as Error).message}` : `인식하지 못했습니다: ${(e as Error).message}` })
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
      this.emit(ev.type === 'ready' && segments && segments.engine !== 'apple' ? { type: 'ready', engine: segments.engine } : ev)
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
      clearTimeout(this.ending.get(proc))
      this.ending.delete(proc)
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
    else this.endSoon(p)
  }

  private endSoon(p: ChildProcess): void {
    if (!this.ending.has(p)) this.ending.set(p, setTimeout(() => p.kill('SIGTERM'), 4000))
  }

  dispose(): void {
    this.session++
    this.proc?.kill('SIGTERM')
    for (const p of this.ending.keys()) p.kill('SIGTERM')
    this.proc = null
    for (const e of Object.values(this.engines)) e.dispose()
  }
}

/** 못 바꾼 조각을 남긴다. 남긴 파일의 경로, 못 남기면 null */
function keepRecording(wav: string): string | null {
  try {
    ensureDir(FAILED_DIR)
    const path = join(FAILED_DIR, `${new Date().toISOString().replace(/[:.]/g, '-')}.wav`)
    copyFileSync(wav, path)
    const old = readdirSync(FAILED_DIR).filter((f) => f.endsWith('.wav')).sort().slice(0, -KEEP_FAILED)
    for (const f of old) rmSync(join(FAILED_DIR, f), { force: true })
    return path
  } catch {
    return null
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
