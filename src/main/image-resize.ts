// 이미지 축소·썸네일. macOS 기본 도구 sips를 쓴다 (png·jpeg·gif·webp를 읽고 JPEG로 쓴다, 외부 전송 없음, 이벤트 루프를 막지 않는다).
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ImageLimit } from '@shared/attachments'

const SIPS = '/usr/bin/sips'

function sips(args: string[]): Promise<string> {
  return new Promise((res, rej) => {
    execFile(SIPS, args, { timeout: 30_000 }, (err, out) => (err ? rej(new Error('이미지를 읽을 수 없습니다')) : res(out)))
  })
}

/** 긴 변 길이(px). 열 수 없는 이미지면 오류 */
export async function longEdge(path: string): Promise<number> {
  const out = await sips(['-g', 'pixelWidth', '-g', 'pixelHeight', path])
  const n = [...out.matchAll(/pixel(?:Width|Height): (\d+)/g)].map((m) => Number(m[1]))
  if (n.length < 2 || !n.every((x) => x > 0)) throw new Error('이미지를 읽을 수 없습니다')
  return Math.max(...n)
}

/** 긴 변을 edge 이하로 맞춘 JPEG 본문 (원본은 그대로, 키우지는 않는다) */
export async function jpegCopy(path: string, edge: number, quality: number, long?: number): Promise<Buffer> {
  const max = Math.min(edge, long ?? (await longEdge(path)))
  const dir = mkdtempSync(join(tmpdir(), 'maero-img-'))
  try {
    const out = join(dir, 'o.jpg')
    await sips(['-Z', String(max), '-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), path, '--out', out])
    return readFileSync(out)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** 한도를 넘는 이미지를 한도 안의 JPEG로. 이미 안이면 null */
export async function shrinkImage(path: string, limit: ImageLimit): Promise<Buffer | null> {
  const long = await longEdge(path)
  if (statSync(path).size <= limit.bytes && long <= limit.trigger) return null
  let edge = Math.min(limit.edge, long)
  let q = 85
  let out = await jpegCopy(path, edge, q, long)
  while (out.length > limit.bytes && edge > 400) {
    edge = Math.round(edge * 0.8)
    q = Math.max(55, q - 10)
    out = await jpegCopy(path, edge, q, long)
  }
  if (out.length > limit.bytes) throw new Error('이미지를 보낼 크기로 줄이지 못했습니다')
  return out
}

/** 최대 n개씩 동시에 처리한다 (결과 순서 유지) */
export async function mapLimit<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++
        out[k] = await fn(items[k])
      }
    })
  )
  return out
}
