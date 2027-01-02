/**
 * 받아쓰기 모델 파일 내려받기 (main 전용).
 *
 * 주소(커밋까지), 크기, SHA-256을 코드에 고정한다. 서버가 알려 주는 해시는 파일과 함께 바뀔 수 있어 믿지 않는다.
 * 임시 이름(.part)으로 받아 확인이 끝난 뒤에만 제 이름을 붙인다: 받다 만 파일은 준비된 것으로 보이지 않는다.
 */
import { createHash } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createGunzip } from 'node:zlib'
import { ensureDir } from '../paths'

export interface ModelFile {
  url: string
  path: string
  /** 받는 파일의 크기와 해시 */
  bytes: number
  sha256: string
  /** gzip이면 푼 뒤의 크기와 해시. path에는 푼 것을 둔다 */
  unpacked?: { bytes: number; sha256: string }
}

const size = (p: string): number => statSync(p, { throwIfNoEntry: false })?.size ?? -1
export const filesReady = (files: ModelFile[]): boolean => files.every((f) => size(f.path) === (f.unpacked ?? f).bytes)
export const filesBytes = (files: ModelFile[]): number => files.reduce((n, f) => n + f.bytes, 0)

/** 이만큼 아무것도 오지 않으면 끊는다 */
const STALL_MS = 60_000

/** 없는 파일만 받는다. progress는 받은 바이트(모든 파일을 합친 것) */
export async function fetchFiles(files: ModelFile[], progress: (received: number) => void, signal?: AbortSignal): Promise<void> {
  let done = 0
  for (const f of files) {
    if (!filesReady([f])) await fetchFile(f, (n) => progress(done + n), signal)
    done += f.bytes
    progress(done)
  }
}

async function fetchFile(f: ModelFile, progress: (n: number) => void, signal?: AbortSignal): Promise<void> {
  ensureDir(dirname(f.path))
  const part = `${f.path}.part`
  const raw = `${f.path}.unpacking`
  const stall = new AbortController()
  let timer = setTimeout(() => stall.abort(), STALL_MS)
  try {
    const res = await fetch(f.url, { signal: signal ? AbortSignal.any([signal, stall.signal]) : stall.signal })
    if (!res.ok || !res.body) throw new Error(`모델을 받지 못했습니다 (HTTP ${res.status})`)
    await save(res.body as unknown as AsyncIterable<Uint8Array>, part, f, (n) => {
      clearTimeout(timer)
      timer = setTimeout(() => stall.abort(), STALL_MS)
      progress(n)
    })
    clearTimeout(timer)
    if (f.unpacked) {
      await save(createReadStream(part).pipe(createGunzip()), raw, f.unpacked, () => signal?.throwIfAborted())
      await rename(raw, f.path)
    } else await rename(part, f.path)
  } catch (e) {
    if (stall.signal.aborted && !signal?.aborted) throw new Error('모델 서버가 응답하지 않습니다')
    if ((e as NodeJS.ErrnoException).code === 'ENOSPC') throw new Error('저장 공간이 부족합니다')
    throw e
  } finally {
    clearTimeout(timer)
    await rm(part, { force: true })
    await rm(raw, { force: true })
  }
}

/** 흘러오는 대로 쓰면서 크기와 해시를 확인한다 */
async function save(from: AsyncIterable<Uint8Array>, to: string, want: { bytes: number; sha256: string }, progress: (n: number) => void): Promise<void> {
  const hash = createHash('sha256')
  const out = await open(to, 'w')
  let got = 0
  try {
    for await (const chunk of from) {
      got += chunk.length
      if (got > want.bytes) break // 정해 둔 것보다 길면 더 받을 것도 없이 다른 파일이다
      hash.update(chunk)
      await out.appendFile(chunk)
      progress(got)
    }
  } finally {
    await out.close()
  }
  if (got !== want.bytes || hash.digest('hex') !== want.sha256) throw new Error('내려받은 모델의 SHA-256이 정해 둔 값과 다릅니다')
}
