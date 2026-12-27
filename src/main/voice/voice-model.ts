/**
 * Supertonic 3 음성 모델 내려받기 (main 전용).
 *
 * - 앱에는 모델을 넣지 않는다. 음성을 처음 켤 때 크기와 OpenRAIL-M 조건을 보이고 동의를 받은 뒤에만 받는다(consent가 없으면 거절).
 * - 주소·크기·SHA-256을 여기에 고정한다. 받은 묶음이 다르면 지우고 쓰지 않는다. 푼 파일도 하나씩 크기와 SHA-256을 확인한다.
 * - 끊기거나 취소하면 받은 데까지 남겨 두고 다음에 이어받는다(Range + If-Range). 이어받은 결과도 전체 SHA-256으로 확인한다.
 * - 풀기: /usr/bin/bunzip2로 풀어 이 모듈의 tar 읽기로 정해 둔 파일만 새 임시 폴더에 쓴다. 묶음 속 경로는 파일 이름을 고르는 데만 쓰므로 밖으로 나갈 수 없다.
 *   모두 맞으면 폴더 이름을 한 번에 바꾼다: 반쯤 풀린 모델은 설치된 것으로 보이지 않는다.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, open, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { VoiceModelErrorCode } from '@shared/types'

export interface ModelSpec {
  name: string
  /** 받는 곳. 앞에서부터 차례로 시도한다. 새 곳을 더하면 MODEL_HOSTS에도 호스트를 넣는다. 어디서 받든 크기와 SHA-256은 같아야 한다 */
  urls: string[]
  bytes: number
  sha256: string
  files: Record<string, { bytes: number; sha256: string }>
}

export const SUPERTONIC_MODEL: ModelSpec = {
  name: 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11',
  urls: ['https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2'],
  bytes: 128_774_318,
  sha256: '82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427',
  files: {
    'duration_predictor.int8.onnx': { bytes: 3_700_147, sha256: 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db' },
    'text_encoder.int8.onnx': { bytes: 36_416_150, sha256: 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff' },
    'vector_estimator.int8.onnx': { bytes: 78_400_833, sha256: '20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd' },
    'vocoder.int8.onnx': { bytes: 25_991_073, sha256: 'e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152' },
    'voice.bin': { bytes: 517_168, sha256: '67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8' },
    'unicode_indexer.bin': { bytes: 262_144, sha256: '8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30' },
    'tts.json': { bytes: 8_253, sha256: '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09' },
    'README.md': { bytes: 19_518, sha256: 'a96c347945f7c8bc1673bea3525b1ac8d36fdde556e1e0a6a186052429caf863' },
    LICENSE: { bytes: 1_070, sha256: '0dfe0d0ba84416fe3879d9a34f4909d8d0137c78d1e95834177b0414ac096fa2' }
  }
}

/** 보여 준 라이선스 글(licenses/SUPERTONIC-3-LICENSE.txt)의 SHA-256. 글이 바뀌면 동의를 다시 받는다 */
export const MODEL_LICENSE = { id: 'OpenRAIL-M', file: 'SUPERTONIC-3-LICENSE.txt', sha256: '0d944a9110fed9a9602d60e0423a272903e7bd21ab060490774efc77c2275e9f' }

/** 설정에 저장하는 동의 기록 */
export interface ModelConsent {
  licenseSha256: string
  /** 동의한 시각 (ISO) */
  at: string
}

export class ModelError extends Error {
  constructor(
    readonly code: VoiceModelErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'ModelError'
  }
}

export type ModelProgress = { phase: 'download'; received: number; total: number } | { phase: 'verify' } | { phase: 'extract' }
export type ModelStatus = { state: 'ready'; dir: string } | { state: 'downloading' } | { state: 'partial'; received: number; total: number } | { state: 'absent' }

export interface ModelStoreOptions {
  /** 모델을 두는 폴더 (앱 데이터 폴더 아래) */
  root: string
  /** OpenRAIL-M 전문. 모델 폴더에 사본을 함께 둔다 */
  licenseText(): string
  spec?: ModelSpec
  /** 앱에서는 Electron net.fetch (시스템 프록시를 따른다) */
  fetch?: typeof fetch
  /** 넘겨진 주소가 이 검사를 지나야 받는다 */
  allowUrl?(url: URL): boolean
  /** 이만큼 아무것도 오지 않으면 끊고 다시 잇는다 */
  stallMs?: number
  /** 끊겼을 때 다시 잇는 간격. 길이가 곧 횟수다 */
  retryMs?: number[]
}

/** 모델을 받아도 되는 호스트 (넘겨진 주소도 여기에 있어야 한다). `.`으로 시작하면 하위 이름 전체 */
const MODEL_HOSTS = ['github.com', '.githubusercontent.com']
const knownHost = (u: URL): boolean => u.protocol === 'https:' && MODEL_HOSTS.some((h) => (h.startsWith('.') ? u.hostname.endsWith(h) : u.hostname === h))
const MARGIN = 50 * 1024 * 1024

export class ModelStore {
  private readonly spec: ModelSpec
  private running: AbortController | null = null

  constructor(private o: ModelStoreOptions) {
    this.spec = o.spec ?? SUPERTONIC_MODEL
  }

  get dir(): string {
    return join(this.o.root, this.spec.name)
  }
  private get tmp(): string {
    return join(this.o.root, '.download')
  }
  private get part(): string {
    return join(this.tmp, `${this.spec.name}.part`)
  }

  /** 파일이 모두 있고 크기가 맞나 (켤 때마다 부르는 빠른 검사). 내용까지 보려면 verify() */
  private installed(): boolean {
    return Object.entries(this.spec.files).every(([n, f]) => sizeOf(join(this.dir, n)) === f.bytes)
  }

  status(): ModelStatus {
    if (this.running) return { state: 'downloading' }
    if (this.installed()) return { state: 'ready', dir: this.dir }
    const received = sizeOf(this.part)
    return received > 0 ? { state: 'partial', received, total: this.spec.bytes } : { state: 'absent' }
  }

  /** 설치된 파일의 내용을 모두 확인한다 (합성기가 모델을 못 올릴 때) */
  async verify(): Promise<boolean> {
    for (const [n, f] of Object.entries(this.spec.files)) {
      const h = await hashFile(join(this.dir, n)).catch(() => '')
      if (h !== f.sha256) return false
    }
    return true
  }

  /** 받던 것을 멈춘다. 받은 데까지는 남는다 */
  cancel(): void {
    this.running?.abort()
  }

  /** 설치된 모델과 받다 만 파일을 지운다. 이 모듈이 만든 두 곳만 지운다 */
  async remove(): Promise<void> {
    if (this.running) throw new ModelError('busy', '내려받는 중입니다')
    await rm(this.tmp, { recursive: true, force: true })
    await rm(this.dir, { recursive: true, force: true })
  }

  /** 받고 확인하고 푼다. 이미 있으면 바로 끝난다. fresh면 있던 것을 지우고 처음부터 */
  async install(consent: ModelConsent | null, o: { onProgress?(p: ModelProgress): void; fresh?: boolean } = {}): Promise<string> {
    if (consent?.licenseSha256 !== MODEL_LICENSE.sha256) throw new ModelError('consent', '사용 조건에 동의해야 내려받을 수 있습니다')
    if (this.running) throw new ModelError('busy', '이미 내려받는 중입니다')
    const ac = (this.running = new AbortController())
    try {
      if (o.fresh) {
        await rm(this.tmp, { recursive: true, force: true })
      } else if (this.installed()) return this.dir
      await mkdir(this.tmp, { recursive: true })
      await this.checkDisk()
      await this.download(ac.signal, (received) => o.onProgress?.({ phase: 'download', received, total: this.spec.bytes }))
      o.onProgress?.({ phase: 'verify' })
      const got = await hashFile(this.part, ac.signal)
      if (got !== this.spec.sha256) {
        await rm(this.part, { force: true })
        throw new ModelError('hash', '받은 파일이 원본과 다릅니다. 지웠으니 다시 내려받아 주세요')
      }
      o.onProgress?.({ phase: 'extract' })
      await this.extract(ac.signal)
      await rm(this.tmp, { recursive: true, force: true })
      return this.dir
    } catch (e) {
      throw toModelError(e, ac.signal)
    } finally {
      this.running = null
    }
  }

  private async checkDisk(): Promise<void> {
    const s = await statfs(this.tmp)
    const unpacked = Object.values(this.spec.files).reduce((a, f) => a + f.bytes, 0)
    const need = this.spec.bytes - sizeOf(this.part) + unpacked + MARGIN
    const free = s.bavail * s.bsize
    if (free < need) throw new ModelError('disk', `저장 공간이 부족합니다 (필요 ${mb(need)}MB, 남음 ${mb(free)}MB)`)
  }

  /** 받는 곳을 차례로 시도한다. 앞에서 받다 만 것은 뒤에서 이어받지 않는다(ETag가 달라 처음부터) */
  private async download(signal: AbortSignal, onBytes: (n: number) => void): Promise<void> {
    const { urls } = this.spec
    for (const [i, url] of urls.entries()) {
      try {
        return await this.downloadFrom(url, signal, onBytes)
      } catch (e) {
        const next = e instanceof ModelError && (e.code === 'network' || e.code === 'http' || e.code === 'hash')
        if (signal.aborted || !next || i === urls.length - 1) throw e
      }
    }
  }

  private async downloadFrom(url: string, signal: AbortSignal, onBytes: (n: number) => void): Promise<void> {
    const waits = this.o.retryMs ?? [1_000, 3_000, 8_000]
    let before = sizeOf(this.part)
    for (let tries = 0; ; ) {
      try {
        await this.fetchRest(url, signal, onBytes)
        return
      } catch (e) {
        if (signal.aborted || (e instanceof ModelError && e.code !== 'network')) throw e
        const now = sizeOf(this.part)
        if (now > before) tries = 0 // 조금이라도 받았으면 횟수를 다시 센다
        before = now
        if (tries >= waits.length) throw e
        await sleep(waits[tries++], signal)
      }
    }
  }

  /** 남은 부분을 받아 붙인다. 정확히 정해진 크기가 되면 끝난다 */
  private async fetchRest(url: string, signal: AbortSignal, onBytes: (n: number) => void): Promise<void> {
    const { bytes: total } = this.spec
    let have = sizeOf(this.part)
    const tag = join(this.tmp, 'etag')
    if (have > total) {
      await rm(this.part, { force: true })
      have = 0
    }
    onBytes(have)
    if (have === total) return

    const ac = new AbortController()
    const stop = (): void => ac.abort()
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    let stalled = false
    const stallMs = this.o.stallMs ?? 30_000
    const watch = setInterval(() => {
      if (Date.now() - last > stallMs) {
        stalled = true
        stop()
      }
    }, Math.min(1_000, stallMs / 2))
    let last = Date.now()
    try {
      const etag = have ? await readFile(tag, 'utf8').catch(() => '') : ''
      // 어느 판의 앞부분인지 모르면 잇지 않고 처음부터 받는다
      const resume = have > 0 && !!etag
      const res = await (this.o.fetch ?? fetch)(url, { signal: ac.signal, headers: resume ? { Range: `bytes=${have}-`, 'If-Range': etag } : {} })
      if (!(this.o.allowUrl ?? knownHost)(new URL(res.url || url))) throw new ModelError('http', '정해진 곳이 아닌 주소로 넘어갔습니다')
      if (res.status === 416) {
        await rm(this.part, { force: true })
        throw new ModelError('network', '이어받을 수 없어 처음부터 다시 받습니다')
      }
      if (res.status !== 200 && res.status !== 206) {
        // 서버 쪽 일시 오류는 다시 시도하고, 없는 주소(404 등)는 바로 알린다
        const again = res.status >= 500 || res.status === 429 || res.status === 408
        throw new ModelError(again ? 'network' : 'http', `서버가 파일을 주지 않았습니다 (HTTP ${res.status})`)
      }
      const start = res.status === 206 ? have : 0
      if (res.status === 206 && !(res.headers.get('content-range') ?? '').startsWith(`bytes ${have}-`)) throw new ModelError('network', '서버가 다른 부분을 보냈습니다')
      const len = Number(res.headers.get('content-length') ?? NaN)
      if (Number.isFinite(len) && !res.headers.get('content-encoding') && start + len !== total) throw new ModelError('hash', '서버의 파일 크기가 정해진 값과 다릅니다')
      if (!res.body) throw new ModelError('network', '서버가 빈 답을 보냈습니다')
      const f = await open(this.part, start ? 'a' : 'w')
      try {
        await writeFile(tag, strongTag(res.headers.get('etag')))
        let at = start
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          last = Date.now()
          at += chunk.length
          if (at > total) throw new ModelError('hash', '서버가 정해진 크기보다 많이 보냈습니다')
          await f.appendFile(chunk)
          onBytes(at)
        }
        if (at !== total) throw new ModelError('network', '연결이 중간에 끊겼습니다')
      } finally {
        await f.close()
      }
    } catch (e) {
      if (signal.aborted) throw new ModelError('cancelled', '내려받기를 취소했습니다')
      if (stalled) throw new ModelError('network', '서버가 응답하지 않습니다')
      if (e instanceof ModelError) {
        if (e.code === 'hash') await rm(this.part, { force: true })
        throw e
      }
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'ENOSPC') throw new ModelError('disk', '저장 공간이 부족합니다')
      if (code === 'EACCES' || code === 'EROFS') throw e
      throw new ModelError('network', `내려받지 못했습니다: ${(e as Error).message}`)
    } finally {
      clearInterval(watch)
      signal.removeEventListener('abort', stop)
      ac.abort() // 남은 본문을 버린다
    }
  }

  private async extract(signal: AbortSignal): Promise<void> {
    const out = await mkdtemp(join(this.tmp, 'x-'))
    try {
      await unpack(this.part, out, this.spec, signal)
      await writeFile(join(out, `${MODEL_LICENSE.id}.txt`), this.o.licenseText())
      signal.throwIfAborted()
      // 망가진 옛 폴더가 있으면 옆으로 치운 뒤 바꾼다 (.download와 함께 지워진다)
      if (existsSync(this.dir)) await rename(this.dir, join(this.tmp, `old-${Date.now()}`))
      await rename(out, this.dir)
    } catch (e) {
      await rm(out, { recursive: true, force: true })
      throw e
    }
  }
}

function toModelError(e: unknown, signal: AbortSignal): ModelError {
  if (signal.aborted) return new ModelError('cancelled', '내려받기를 취소했습니다')
  if (e instanceof ModelError) return e
  const { code, message } = e as NodeJS.ErrnoException
  return new ModelError('disk', code === 'ENOSPC' ? '저장 공간이 부족합니다' : `파일을 쓰지 못했습니다: ${message}`)
}

/** 약한 ETag(W/)로는 이어받기를 할 수 없다 */
const strongTag = (t: string | null): string => (t && !t.startsWith('W/') ? t : '')
const mb = (n: number): number => Math.ceil(n / 1e6)

function sizeOf(p: string): number {
  try {
    const s = statSync(p)
    return s.isFile() ? s.size : -1
  } catch {
    return 0
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = (): void => (clearTimeout(t), reject(new ModelError('cancelled', '내려받기를 취소했습니다')))
    if (signal.aborted) return reject(new ModelError('cancelled', '내려받기를 취소했습니다'))
    const t = setTimeout(() => (signal.removeEventListener('abort', stop), resolve()), ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}

async function hashFile(path: string, signal?: AbortSignal): Promise<string> {
  const h = createHash('sha256')
  for await (const c of createReadStream(path, { highWaterMark: 1 << 20, signal })) h.update(c as Buffer)
  return h.digest('hex')
}

// ── tar 풀기 ──────────────────────────────────────────

/** 흘러오는 조각에서 정한 바이트 수만큼 꺼낸다 */
class ByteReader {
  private buf: Buffer = Buffer.alloc(0)
  constructor(private it: AsyncIterator<Buffer>) {}

  /** 최대 max바이트. 끝이면 null */
  async some(max: number): Promise<Buffer | null> {
    while (!this.buf.length) {
      const n = await this.it.next()
      if (n.done) return null
      this.buf = n.value
    }
    const r = this.buf.subarray(0, max)
    this.buf = this.buf.subarray(r.length)
    return r
  }

  async exact(n: number): Promise<Buffer> {
    const parts: Buffer[] = []
    for (let left = n; left > 0; ) {
      const b = await this.some(left)
      if (!b) throw new ModelError('archive', '묶음 파일이 중간에 끝났습니다')
      parts.push(b)
      left -= b.length
    }
    return Buffer.concat(parts)
  }
}

const cstr = (b: Buffer, at: number, n: number): string => {
  const s = b.subarray(at, at + n)
  const z = s.indexOf(0)
  return s.toString('utf8', 0, z < 0 ? n : z)
}

/** 묶음에서 정해 둔 파일만 out에 쓴다. 정해 두지 않은 것이 하나라도 있으면 멈춘다 */
export async function unpack(archive: string, out: string, spec: ModelSpec, signal?: AbortSignal): Promise<void> {
  const p = spawn('/usr/bin/bunzip2', ['-c', archive], { stdio: ['ignore', 'pipe', 'pipe'], signal })
  let err = ''
  p.stderr.on('data', (d) => (err = (err + String(d)).slice(-200)))
  const exit = new Promise<number | null>((resolve) => {
    p.on('error', () => resolve(-1))
    p.on('close', (code) => resolve(code))
  })
  try {
    const r = new ByteReader(p.stdout[Symbol.asyncIterator]() as AsyncIterator<Buffer>)
    const done = new Set<string>()
    for (;;) {
      const h = await r.exact(512)
      if (h.every((x) => x === 0)) break
      let sum = 0
      for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i]
      if (parseInt(cstr(h, 148, 8).trim(), 8) !== sum) throw new ModelError('archive', '묶음 파일의 머리글이 깨졌습니다')
      const prefix = cstr(h, 345, 155)
      const path = (prefix ? `${prefix}/` : '') + cstr(h, 0, 100)
      const type = String.fromCharCode(h[156])
      const size = parseInt(cstr(h, 124, 12).trim() || '0', 8)
      if (type === '5' && path.replace(/\/$/, '') === spec.name && !size) continue
      const name = path.startsWith(`${spec.name}/`) ? path.slice(spec.name.length + 1) : ''
      const want = Object.hasOwn(spec.files, name) ? spec.files[name] : null
      if ((type !== '0' && type !== '\0') || !want || done.has(name)) throw new ModelError('archive', `묶음에 예상하지 않은 항목이 있습니다: ${JSON.stringify(path.slice(0, 120))}`)
      if (size !== want.bytes) throw new ModelError('archive', `${name}의 크기가 정해진 값과 다릅니다`)
      const hash = createHash('sha256')
      const f = await open(join(out, name), 'wx', 0o644)
      try {
        for (let left = size; left > 0; ) {
          const b = await r.some(left)
          if (!b) throw new ModelError('archive', '묶음 파일이 중간에 끝났습니다')
          hash.update(b)
          await f.appendFile(b)
          left -= b.length
        }
      } finally {
        await f.close()
      }
      if (hash.digest('hex') !== want.sha256) throw new ModelError('hash', `${name}의 내용이 정해진 값과 다릅니다`)
      done.add(name)
      if (size % 512) await r.exact(512 - (size % 512))
    }
    const missing = Object.keys(spec.files).filter((n) => !done.has(n))
    if (missing.length) throw new ModelError('archive', `묶음에 빠진 파일이 있습니다: ${missing.join(', ')}`)
  } catch (e) {
    if (e instanceof ModelError && e.code === 'archive' && err) throw new ModelError('archive', `${e.message} (${err.trim()})`)
    throw e
  } finally {
    p.stdout.destroy()
    if (p.exitCode === null) p.kill('SIGKILL')
    await exit
  }
}
