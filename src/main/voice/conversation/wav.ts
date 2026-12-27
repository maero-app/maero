/** 이보다 작은 소리는 무음으로 본다 */
const SILENCE = 0.003
/** 뒤에 남기는 무음 (Supertonic은 짧은 글에도 뒤에 0.2~0.6초 무음을 붙인다) */
const TAIL_S = 0.08

/** 앞 무음을 자르고 뒤 무음은 80ms만 남긴다. 모두 무음이면 빈 배열 */
export function trimSilence(s: Float32Array, rate: number): Float32Array {
  let a = 0
  while (a < s.length && !(Math.abs(s[a]) > SILENCE)) a++
  if (a === s.length) return s.subarray(0, 0)
  let b = s.length - 1
  while (!(Math.abs(s[b]) > SILENCE)) b--
  return s.subarray(a, Math.min(s.length, b + 1 + Math.floor(rate * TAIL_S)))
}

/** 16비트 모노 WAV */
export function pcmWav(s: Float32Array, rate: number): Buffer {
  const b = Buffer.alloc(44 + s.length * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + s.length * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(s.length * 2, 40)
  // Python판과 같이 자르고(clip) 소수점을 버린다
  for (let i = 0; i < s.length; i++) b.writeInt16LE(Math.trunc(Math.max(-1, Math.min(1, s[i] || 0)) * 32767), 44 + i * 2)
  return b
}
