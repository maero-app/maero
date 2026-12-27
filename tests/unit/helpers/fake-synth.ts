/** 음성 대화 시험용 합성기: 모델 없이 바로 끝난다. 기본은 무음 WAV를 쓰고, text면 경로 자리에 읽을 글을 그대로 넣는다(`text:…`) */
import { writeFileSync } from 'node:fs'
import type { TtsSetup } from '../../../src/main/voice/conversation/service'
import type { SynthFork } from '../../../src/main/voice/conversation/synth-host'
import { pcmWav } from '../../../src/main/voice/conversation/wav'

export function fakeTts(o: { text?: boolean; ms?: number } = {}): () => TtsSetup {
  const fork: SynthFork = () => {
    let tell: (m: unknown) => void = () => {}
    let exit: (code: number | null) => void = () => {}
    setTimeout(() => tell({ t: 'ready', voice: 'fake', rate: 16000 }), 1)
    return {
      pid: undefined,
      post: (raw) => {
        const m = raw as { cmd: string; id: string; text: string; out: string }
        if (m.cmd === 'quit') return void setTimeout(() => exit(0), 1)
        if (m.cmd !== 'synth') return
        if (!o.text) writeFileSync(m.out, pcmWav(new Float32Array((16 * (o.ms ?? 100)) | 0).fill(0.1), 16000))
        setTimeout(() => tell({ t: 'synth', id: m.id, path: o.text ? `text:${m.text}` : m.out, ms: 1, samples: 1 }), 1)
      },
      onMessage: (fn) => (tell = fn),
      onExit: (fn) => (exit = fn),
      onError: () => {},
      onStderr: () => {},
      kill: () => {}
    }
  }
  return () => ({ supertonic: { entry: 'fake', model: 'fake', fork } })
}
