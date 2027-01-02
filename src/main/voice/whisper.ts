/**
 * 로컬 Whisper(whisper.cpp) 받아쓰기 엔진.
 *
 * - 실행 파일: Homebrew `whisper-cpp`의 whisper-server(모델을 한 번 올려 두고 HTTP로 조각을 받음).
 *   없으면 whisper-cli로 조각마다 실행한다(모델을 매번 올려 느리다).
 * - 모델: ggml-large-v3-turbo. 공식 Hugging Face 저장소(ggerganov/whisper.cpp)에서 데이터 폴더의 models/로 받고
 *   코드에 적어 둔 SHA-256과 비교한다 (같은 서버가 알려 주는 해시는 파일과 함께 바뀔 수 있어 믿지 않는다).
 * - 용어: 데이터 폴더의 dictation-words.txt의 줄들을 initial prompt로 넣는다 (바뀌면 서버를 다시 띄운다).
 */
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { DATA_DIR, ensureDir } from '../paths'
import { tagProc } from '../proc-tags'
import { fetchFiles, type ModelFile } from './model-files'
import { parseWords } from './words'

export const MODEL_NAME = 'ggml-large-v3-turbo.bin'
/** 모델을 바꿀 때는 커밋과 해시를 함께 고친다 */
const MODEL_COMMIT = '5359861c739e955e79d9a303bcbc70fb988958b1'
export const MODEL_SHA256 = '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69'
export const MODEL_URL = `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_COMMIT}/${MODEL_NAME}`
export const MODELS_DIR = join(DATA_DIR, 'models')
export const MODEL_PATH = join(MODELS_DIR, MODEL_NAME)
export const WHISPER_FILES: ModelFile[] = [{ url: MODEL_URL, path: MODEL_PATH, bytes: 1_624_555_275, sha256: MODEL_SHA256 }]
export const WORDS_FILE = join(DATA_DIR, 'dictation-words.txt')

const DEFAULT_WORDS = `# 받아쓰기(Whisper)가 잘 알아듣게 할 용어. 한 줄에 하나. #으로 시작하면 무시.
# 고치면 다음 받아쓰기부터 반영된다.
# KoASR-Nano와 TinyASR은 한글로 적은 용어를 바꿔 준다. "표기 = 소리 나는 대로"로 적는다. 예: Supabase = 수파베이스, 슈파베이스
Claude
Claude Code
Codex
ego lite
마에로
IDE
Electron
오케스트레이터
작업자
TypeScript
React
`

function findBin(name: string): string | null {
  const dirs = [process.env.MAERO_WHISPER_DIR, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean) as string[]
  for (const d of dirs) if (existsSync(join(d, name))) return join(d, name)
  return null
}

export function whisperBins(): { server: string | null; cli: string | null } {
  return { server: findBin('whisper-server'), cli: findBin('whisper-cli') }
}

/** 받아쓰기가 안 된 까닭의 종류. 로그에는 이것만 남긴다 (오류 글에는 경로나 엔진 출력이 섞일 수 있다) */
export type WhisperFailure = 'missing-engine' | 'missing-helper' | 'server-exited' | 'server-not-ready' | 'server-error' | 'cli-failed' | 'timeout' | 'other'

export class WhisperError extends Error {
  constructor(readonly kind: WhisperFailure, message: string) {
    super(message)
  }
}

/** 어느 엔진으로도 못 바꿨고 녹음은 dictation-failed에 남겼다 */
export class KeptError extends WhisperError {
  constructor(message: string) {
    super('server-error', message)
  }
}

export function failureKind(e: unknown): WhisperFailure {
  if (e instanceof WhisperError) return e.kind
  return e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'other'
}

/** whisper-cpp가 설치돼 있지 않으면 던진다 */
export function requireWhisper(): void {
  const { server, cli } = whisperBins()
  if (!server && !cli) throw new WhisperError('missing-engine', 'whisper.cpp가 설치돼 있지 않습니다 (brew install whisper-cpp)')
}

/** 용어 파일의 글. 없으면 기본 목록으로 만든다 */
export function readWords(): string {
  ensureDir(DATA_DIR)
  if (!existsSync(WORDS_FILE)) writeFileSync(WORDS_FILE, DEFAULT_WORDS)
  return readFileSync(WORDS_FILE, 'utf8')
}

/** 용어 파일을 읽어 initial prompt로 */
export const loadPrompt = (): string => `${parseWords(readWords()).terms.join(', ')}.`

// ── 모델 내려받기 ─────────────────────────────────────

export function modelReady(): boolean {
  return existsSync(MODEL_PATH) && statSync(MODEL_PATH).size > 100_000_000
}

/** 모델이 없으면 받는다. 한 번에 하나만 받게 하는 일은 dictation-models.ts가 한다 */
export async function ensureModel(progress: (received: number) => void, signal?: AbortSignal): Promise<void> {
  if (!modelReady()) await fetchFiles(WHISPER_FILES, progress, signal)
}

// ── whisper-server ────────────────────────────────────

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => resolve(port))
    })
    s.on('error', reject)
  })
}

export class WhisperEngine {
  /** spoken: 이 WAV에 정말 그만큼 말한 소리가 있나 (cleanText) */
  constructor(private spoken: (wav: string, text: string) => boolean = () => false) {}

  private server: ChildProcess | null = null
  private url = ''
  private prompt = ''
  private starting: Promise<void> | null = null
  private idleTimer: NodeJS.Timeout | null = null

  /** 서버를 띄워 둔다 (용어가 바뀌었으면 다시 띄운다). whisper-server가 없으면 아무것도 안 한다 */
  async prepare(): Promise<void> {
    this.cancelIdle()
    const prompt = loadPrompt()
    const { server } = whisperBins()
    if (!server) {
      this.prompt = prompt
      return
    }
    if (this.server && this.prompt === prompt) return this.starting ?? undefined
    this.stopServer()
    this.prompt = prompt
    this.starting = this.startServer(server, prompt).finally(() => (this.starting = null))
    return this.starting
  }

  private async startServer(bin: string, prompt: string): Promise<void> {
    const port = await freePort()
    const args = ['-m', MODEL_PATH, '-l', 'ko', '--host', '127.0.0.1', '--port', String(port), '-t', '4', '-nt']
    if (prompt) args.push('--prompt', prompt)
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    this.server = p
    tagProc(p, 'voice')
    let log = ''
    const keep = (c: Buffer) => (log = (log + c.toString()).slice(-4000))
    p.stdout?.on('data', keep)
    p.stderr?.on('data', keep)
    p.on('exit', () => {
      if (this.server === p) this.server = null
    })
    this.url = `http://127.0.0.1:${port}`
    // 모델을 올릴 때까지 기다린다 (최대 120초)
    const until = Date.now() + 120_000
    while (Date.now() < until) {
      if (this.server !== p) throw new WhisperError('server-exited', `whisper-server가 끝났습니다: ${log.trim().split('\n').slice(-2).join(' ')}`)
      try {
        const r = await fetch(this.url, { signal: AbortSignal.timeout(1000) })
        if (r.ok) return
      } catch {
        /* 아직 */
      }
      await new Promise((r) => setTimeout(r, 300))
    }
    this.stopServer()
    throw new WhisperError('server-not-ready', 'whisper-server가 120초 안에 준비되지 않았습니다')
  }

  /** WAV 조각 하나를 글자로 */
  async transcribe(wav: string): Promise<string> {
    requireWhisper()
    const { server, cli } = whisperBins()
    let text: string
    if (server && this.server) {
      const form = new FormData()
      form.append('file', new Blob([await readFile(wav)], { type: 'audio/wav' }), 'seg.wav')
      form.append('response_format', 'json')
      form.append('temperature', '0')
      const r = await fetch(`${this.url}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) })
      if (!r.ok) throw new WhisperError('server-error', `whisper-server 응답 오류 (HTTP ${r.status})`)
      const j = (await r.json()) as { text?: unknown; error?: unknown }
      if (typeof j.error === 'string') throw new WhisperError('server-error', j.error)
      text = typeof j.text === 'string' ? j.text : ''
    } else if (!cli) {
      throw new WhisperError('server-exited', 'whisper-server가 떠 있지 않습니다')
    } else {
      const args = ['-m', MODEL_PATH, '-l', 'ko', '-f', wav, '-nt', '-np', '-t', '4']
      if (this.prompt) args.push('--prompt', this.prompt)
      text = await new Promise((resolve, reject) =>
        execFile(cli, args, { timeout: 120_000, maxBuffer: 4 << 20 }, (e, out) => (e ? reject(new WhisperError(e.killed ? 'timeout' : 'cli-failed', e.message)) : resolve(out)))
      )
    }
    return cleanText(text, this.prompt, (t) => this.spoken(wav, t))
  }

  /** 받아쓰기가 끝나면 10분 뒤 서버를 내린다 (그 사이 다시 쓰면 모델을 다시 올리지 않는다) */
  idleLater(): void {
    this.cancelIdle()
    this.idleTimer = setTimeout(() => this.stopServer(), 10 * 60_000)
    this.idleTimer.unref?.()
  }

  private cancelIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  stopServer(): void {
    this.server?.kill('SIGTERM')
    this.server = null
  }

  dispose(): void {
    this.cancelIdle()
    this.stopServer()
  }
}

// Whisper가 무음·잡음에서 지어내는 흔한 문구 (한국어 방송 자막 학습 흔적).
// 조각 전체가 이 문구들로만 이뤄지면 거른다 ("오케이, 오케이."처럼 반복돼도). 문장 안에 섞이면 그대로 둔다.
/** 받아쓰기에서 이 말만 할 일이 없는 것: 늘 버린다 */
const BROADCAST_PHRASES = ['시청해주셔서감사합니다', '시청해주셔서고맙습니다', '구독과좋아요', '좋아요와구독', 'mbc뉴스', 'kbs뉴스', 'sbs뉴스', '자막제공']
/** 사람이 그대로 말할 수도 있는 것: 실제 말소리가 있으면 남긴다 */
const REPLY_PHRASES = ['구독', '좋아요', '알림설정', '자막', '감사합니다', '고맙습니다', '오케이', 'okay', 'ok', '네', '예']
const HALLUCINATION_PHRASES = [...BROADCAST_PHRASES, ...REPLY_PHRASES].sort((a, b) => b.length - a.length)

// 이름이 붙어 변형되는 방송 자막 환각 ("MBC 뉴스 ○○○입니다")
const HALLUCINATION_PATTERNS = [/^(mbc|kbs|sbs|ytn|jtbc)뉴스.{0,8}(입니다|였습니다)$/, /^자막(제공|제작|by).{0,20}$/]

function norm(t: string): string {
  return t.toLowerCase().replace(/[\s.,!?~…·'"“”‘’\-]+/g, '')
}

/** 조각 전체가 환각 문구만으로 이뤄졌는지. reply는 모두 사람이 그대로 말할 수 있는 말일 때 */
export function hallucination(t: string): 'broadcast' | 'reply' | null {
  let rest = norm(t)
  if (!rest || HALLUCINATION_PATTERNS.some((r) => r.test(rest))) return 'broadcast'
  let kind: 'broadcast' | 'reply' = 'reply'
  while (rest) {
    const hit = HALLUCINATION_PHRASES.find((p) => rest.startsWith(p))
    if (!hit) return null
    if (BROADCAST_PHRASES.includes(hit)) kind = 'broadcast'
    rest = rest.slice(hit.length)
  }
  return kind
}

/** 말소리 길이(ms)가 그 글을 말하기에 충분한가. 아주 빠른 말도 한 글자에 60ms는 걸린다 */
export const longEnough = (speechMs: number, text: string): boolean => speechMs >= Math.max(96, 60 * norm(text).length)

/** spoken: 사람이 정말 그 말을 했을 만큼 말소리가 있나. 그럴 수 있는 문구일 때만 묻는다 */
export function cleanText(raw: string, prompt: string, spoken: (text: string) => boolean = () => false): string {
  const t = raw
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ') // [음악] (웃음) 같은 표시
    .replace(/\s+/g, ' ')
    .trim()
  if (!t) return ''
  const made = hallucination(t)
  if (made === 'broadcast' || (made === 'reply' && !spoken(t))) return ''
  if (prompt && t === prompt.trim()) return '' // 프롬프트를 그대로 되뇌는 경우
  return t
}
