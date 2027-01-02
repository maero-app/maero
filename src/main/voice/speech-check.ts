/**
 * 받아쓰기 조각에 사람 말소리가 얼마나 있는지 잰다 (Silero VAD, sherpa-onnx-node. 음성 대화가 쓰는 것과 같은 모델).
 *
 * 쓰는 곳 (index.ts)
 * - 아주 짧은 조각: 도우미의 크기 기반 감지만으로는 "네" 한마디와 딸깍 소리를 가를 수 없다.
 * - Whisper가 "네", "감사합니다"만 적었을 때: 정말 말한 것인지, 잡음에서 지어낸 것인지 가른다 (whisper.ts의 cleanText).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const RATE = 16000
const WINDOW = 512

type Sherpa = any
// 네이티브 모듈이라 번들에 넣지 않고 실행할 때 읽는다 (conversation/native.ts와 같다. main 번들은 CJS라 require가 있다). 시험은 직접 넘긴다
const nodeRequire: NodeJS.Require = typeof require === 'function' ? require : createRequire(join(process.cwd(), 'noop.js'))
const loadSherpa = (): Sherpa => nodeRequire('sherpa-onnx-node')

/** 16kHz 모노 16비트 WAV의 소리. 형식이 다르면 null */
export function readPcm(wav: string): Float32Array | null {
  const b = readFileSync(wav)
  if (b.length < 44 || b.toString('latin1', 0, 4) !== 'RIFF') return null
  let ok = false
  for (let at = 12; at + 8 <= b.length; ) {
    const id = b.toString('latin1', at, at + 4)
    const size = Math.min(b.readUInt32LE(at + 4), b.length - at - 8)
    const d = at + 8
    if (id === 'fmt ' && size >= 16) ok = b.readUInt16LE(d + 2) === 1 && b.readUInt32LE(d + 4) === RATE && b.readUInt16LE(d + 14) === 16
    if (id === 'data') {
      if (!ok) return null
      const out = new Float32Array(size >> 1)
      for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(d + i * 2) / 32768
      return out
    }
    at = d + size + (size & 1)
  }
  return null
}

/** 말소리로 판정된 길이(ms). 모델을 올리지 못했거나 파일을 읽지 못하면 null (부르는 쪽은 예전처럼 거른다) */
export function speechMs(wav: string, model: string, load: () => Sherpa = loadSherpa): number | null {
  try {
    const pcm = readPcm(wav)
    if (!pcm) return null
    const sherpa = load()
    const vad = new sherpa.Vad({ sileroVad: { model, threshold: 0.5, minSilenceDuration: 0.05, minSpeechDuration: 0.064, windowSize: WINDOW, maxSpeechDuration: 120 }, sampleRate: RATE, debug: 0, numThreads: 1 }, 120)
    let n = 0
    for (let i = 0; i + WINDOW <= pcm.length; i += WINDOW) {
      vad.acceptWaveform(pcm.slice(i, i + WINDOW))
      while (!vad.isEmpty()) vad.pop()
      if (vad.isDetected()) n++
    }
    return Math.round((n * WINDOW * 1000) / RATE)
  } catch {
    return null
  }
}
