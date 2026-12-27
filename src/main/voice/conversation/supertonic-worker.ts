/**
 * Supertonic 3 (sherpa-onnx int8) 상주 합성 프로세스. native/voice/supertonic_server.py를 Node로 옮긴 것이다.
 * 메인 프로세스를 막지 않게 Electron utilityProcess(시험은 child_process.fork)로 따로 띄운다. 합성만 하고 재생은 하지 않는다.
 *
 * 실행 인자: --model <모델 폴더> [--sid 5] [--steps 5] [--threads 2] [--lang ko]
 * 받는 말: {cmd:'synth',id,text,out,steps?} | {cmd:'warm'} | {cmd:'cancel'} | {cmd:'quit'}
 * 내는 말: {t:'ready',voice,rate} {t:'fatal',message} {t:'synth',id,path,ms,samples} {t:'error',id,message}
 *
 * - 조각은 받은 순서대로 하나씩 합성한다. 합성은 네이티브 스레드에서 돌아 그동안에도 cancel·quit을 받는다.
 * - 앞 무음을 자르고 뒤 무음은 80ms만 남겨 16비트 모노 WAV로 쓴다(다 쓴 뒤 이름을 바꾸므로 반쪽 파일이 보이지 않는다).
 * - cancel이면 기다리던 조각을 버린다. 합성 중이던 조각은 중간에 끊을 수 없어(진행 콜백이 끝에 한 번만 온다) 끝까지 하고 버린다.
 * - enableExternalBuffer는 꼭 false: Electron은 외부 메모리 버퍼를 막아 합성이 "TTS settlement failed"로 실패한다.
 * - 부모가 사라지면 끝낸다.
 */
import { renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pcmWav, trimSilence } from './wav'

export interface SynthJob {
  id: string
  text: string
  out: string
  steps?: number
}
export type ToWorker = ({ cmd: 'synth' } & SynthJob) | { cmd: 'warm' } | { cmd: 'cancel' } | { cmd: 'quit' }
export type FromWorker =
  | { t: 'ready'; voice: string; rate: number }
  | { t: 'fatal'; message: string }
  | { t: 'synth'; id: string; path: string; ms: number; samples: number }
  | { t: 'error'; id: string; message: string }

type Port = { postMessage(m: unknown): void; on(ev: 'message', fn: (e: { data: unknown }) => void): unknown; start?(): void }
const parentPort = (process as unknown as { parentPort?: Port }).parentPort

const send = (m: FromWorker): void => {
  if (parentPort) parentPort.postMessage(m)
  else if (process.connected) process.send!(m)
}

const arg = (name: string, d: string): string => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? (process.argv[i + 1] ?? d) : d
}
const model = arg('model', '')
const sid = Number(arg('sid', '5'))
const steps = Number(arg('steps', '5'))
const threads = Number(arg('threads', '2'))
const lang = arg('lang', 'ko')

let busy = false
let generation = 0
const jobs: ({ gen: number } & ({ warm: true } | ({ warm?: false } & SynthJob)))[] = []
let gen: ((text: string, n?: number) => Promise<{ samples: Float32Array; sampleRate: number }>) | null = null

/** 합성 중에 정상 종료하면 네이티브 스레드가 정리 도중 죽어 충돌 보고서가 남을 수 있다. 그때는 바로 끊는다 */
function quit(): void {
  if (busy) process.kill(process.pid, 'SIGKILL')
  process.exit(0)
}

async function pump(): Promise<void> {
  if (busy || !gen) return
  busy = true
  try {
    for (let j = jobs.shift(); j; j = jobs.shift()) {
      if (j.warm) {
        // 기다리는 조각이 있으면 예열은 건너뛴다
        if (!jobs.length) await gen('음.').catch(() => {})
        continue
      }
      if (j.gen !== generation) continue
      try {
        const t = performance.now()
        const a = await gen(j.text, j.steps)
        const ms = Math.round(performance.now() - t)
        if (j.gen !== generation) continue
        const s = trimSilence(a.samples, a.sampleRate)
        const tmp = `${j.out}.part`
        writeFileSync(tmp, pcmWav(s, a.sampleRate))
        renameSync(tmp, j.out)
        send({ t: 'synth', id: j.id, path: j.out, ms, samples: s.length })
      } catch (e) {
        if (j.gen === generation) send({ t: 'error', id: j.id, message: (e as Error).message })
      }
    }
  } finally {
    busy = false
  }
}

function onMessage(m: ToWorker): void {
  switch (m?.cmd) {
    case 'synth':
      jobs.push({ gen: generation, id: String(m.id), text: String(m.text ?? ''), out: String(m.out), steps: m.steps })
      return void pump()
    case 'warm':
      jobs.push({ gen: generation, warm: true })
      return void pump()
    case 'cancel':
      generation++
      jobs.length = 0
      return
    case 'quit':
      return quit()
  }
}

if (parentPort) parentPort.on('message', (e) => onMessage(e.data as ToWorker))
else {
  process.on('message', onMessage)
  process.on('disconnect', quit)
}

/** sherpa-onnx-node는 올리지 못한 진짜 이유(서명, 없는 파일)를 숨긴다. 실패하면 플랫폼 꾸러미를 직접 올려 이유를 얻는다 */
function loadSherpa(): any {
  try {
    return require('sherpa-onnx-node')
  } catch (e) {
    const name = `sherpa-onnx-${process.platform}-${process.arch}`
    try {
      require(name)
    } catch (why) {
      throw new Error(`합성 라이브러리를 올리지 못했습니다: ${(why as Error).message}`)
    }
    throw e
  }
}

async function main(): Promise<void> {
  const { OfflineTts } = loadSherpa()
  const f = (n: string): string => join(model, n)
  const tts = await OfflineTts.createAsync({
    model: {
      supertonic: {
        durationPredictor: f('duration_predictor.int8.onnx'),
        textEncoder: f('text_encoder.int8.onnx'),
        vectorEstimator: f('vector_estimator.int8.onnx'),
        vocoder: f('vocoder.int8.onnx'),
        ttsJson: f('tts.json'),
        unicodeIndexer: f('unicode_indexer.bin'),
        voiceStyle: f('voice.bin')
      },
      numThreads: threads,
      debug: 0
    }
  })
  const run = (text: string, n?: number): Promise<{ samples: Float32Array; sampleRate: number }> =>
    tts.generateAsync({ text, sid, speed: 1, enableExternalBuffer: false, generationConfig: { sid, speed: 1, numSteps: n || steps, extra: { lang } } })
  // 예열(첫 호출이 느리다)
  busy = true
  for (const w of ['음.', '안녕하세요, 반가워요.']) await run(w)
  busy = false
  gen = run
  send({ t: 'ready', voice: `supertonic3-int8-sid${sid}-s${steps}`, rate: tts.sampleRate })
  void pump()
}

main().catch((e: Error) => {
  send({ t: 'fatal', message: `${e.name}: ${e.message}`.replace(/\s+/g, ' ').slice(0, 600) })
  // 보낸 말이 나갈 틈을 준다
  setTimeout(() => process.exit(2), 50)
})
